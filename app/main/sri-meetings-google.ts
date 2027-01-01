/* eslint-disable @typescript-eslint/naming-convention -- Google's names, and those of the saved sign-in */
// Google, as far as meetings need it: signing in once, listing the Meet
// transcripts the signed-in person can see, fetching one, and saving an
// approved version as a Google Doc that only they can open. The sign-in is
// kept in ~/.config/sri/meet-token.json, readable by this user only. Signing
// in needs a client description: the person's own, or one a release was
// built with (see "Setting up meetings" in development.md).

import {Buffer} from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import {z} from "zod";

import {
  MeetingError,
  type TranscriptEntry,
  cleanTitle,
  privateWrite,
} from "./sri-meetings-text.ts";

export type GoogleEndpoints = {
  meet: string;
  drive: string;
  calendar: string;
  upload: string;
  token: string;
  auth: string;
  revoke: string;
};

export const googleEndpoints: GoogleEndpoints = {
  meet: "https://meet.googleapis.com/v2",
  drive: "https://www.googleapis.com/drive/v3",
  calendar: "https://www.googleapis.com/calendar/v3",
  upload: "https://www.googleapis.com/upload/drive/v3/files",
  token: "https://oauth2.googleapis.com/token",
  auth: "https://accounts.google.com/o/oauth2/auth",
  revoke: "https://oauth2.googleapis.com/revoke",
};

const calendarScope = "https://www.googleapis.com/auth/calendar.events";
const scopes = [
  // Conference records, participants, transcripts
  "https://www.googleapis.com/auth/meetings.space.readonly",
  // Transcript titles and the account's address
  "https://www.googleapis.com/auth/drive.metadata.readonly",
  // Only files made here: the saved summaries
  "https://www.googleapis.com/auth/drive.file",
  // Events in the person's calendars: planned meetings are made, changed
  // and cancelled there, and people invited to them
  calendarScope,
];
const driveFolder = "SRI meeting summaries";
const folderType = "application/vnd.google-apps.folder";
export const documentType = "application/vnd.google-apps.document";
// The account chooser's hint only; Google itself refuses other domains.
const domain = "iliad.ac";

const recordName = /^conferenceRecords\/[\w\-]+$/v;
export const transcriptName =
  /^conferenceRecords\/[\w\-]+\/transcripts\/[\w\-]+$/v;
const fileId = /^[\w\-]+$/v;
const eventId = /^[\w\-]+$/v;

// A meeting as it goes into the calendar, and what the calendar says of it
// once it is there: its event, the event's page and its Meet link.
export type CalendarEvent = {
  id: string | null; // The event to change; null makes a new one
  title: string;
  description: string;
  start: Date;
  end: Date;
  zone: string; // The time zone it is planned in, as "Europe/Amsterdam"
  attendees: string[]; // The addresses invited
  // The address of the account whose calendar it is, if it is among them:
  // whoever puts a meeting in their own calendar is coming to it.
  own?: string;
  // For a new event that repeats: how, as the calendar says it
  // ("RRULE:FREQ=WEEKLY;COUNT=5").
  recurrence?: string[];
};
// An event that is in the calendar already, as far as a meeting is made of
// it: for one that repeats, each occurrence is one of these, with `master`
// the repeating event it is of.
export type CalendarFound = {
  id: string;
  master: string;
  title: string;
  start: string; // ISO
  end: string;
  zone: string; // "" if the calendar does not say
  url: string;
  meet: string;
  organiser: string;
  mine: boolean;
  attendees: string[];
};

// One occurrence of a repeating event: its own event, and the day the
// series gives it (in the series' time zone), whatever day it was moved to.
export type CalendarInstance = CalendarSaved & {slot: string};
export type CalendarSaved = {id: string; url: string; meet: string};
const savedEventSchema = z.looseObject({
  id: z.string().regex(eventId),
  htmlLink: z.string().catch(""),
  hangoutLink: z.string().catch(""),
});

const tokenSchema = z.looseObject({
  token: z.string().nullish(),
  refresh_token: z.string().min(1),
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
  expiry: z.string().nullish(),
});
const clientSchema = z.object({
  installed: z.object({
    client_id: z.string().min(1),
    client_secret: z.string().min(1),
  }),
});
const grantSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  // The permissions granted, separated by spaces.
  scope: z.string().optional(),
});

// A transcript Meet has finished, and the meeting it is of.
export type FoundTranscript = {
  id: string;
  record: string;
  start: string;
  transcriptStart: string;
  document: string | undefined;
};

function speaker(participant: unknown): string {
  const kinds = z.record(z.string(), z.unknown()).catch({}).parse(participant);
  for (const kind of ["signedinUser", "anonymousUser", "phoneUser"]) {
    if (Object.hasOwn(kinds, kind)) {
      const named = z
        .object({displayName: z.string().min(1)})
        .safeParse(kinds[kind]);
      return named.success ? named.data.displayName : kind;
    }
  }

  return "Unknown";
}

// The description of a Google client for a desktop app that a file holds,
// or undefined if it holds none.
function described(
  file: string | undefined,
): z.infer<typeof clientSchema>["installed"] | undefined {
  if (file === undefined) {
    return undefined;
  }

  try {
    return clientSchema.parse(JSON.parse(fs.readFileSync(file, "utf8")))
      .installed;
  } catch {
    return undefined;
  }
}

export class Google {
  private readonly tokenFile: string;
  private readonly clientFile: string;
  private readonly builtIn: string | undefined;
  private readonly endpoints: GoogleEndpoints;
  // A sign-in that is under way: Google's page for it, and the way to
  // give it up.
  private pending: {url: string; cancel: () => void} | undefined;

  // `builtIn` is where a release keeps the client description it was built
  // with, if it was built with one. The person's own description, in
  // ~/.config/sri/google-client.json, comes first.
  constructor(
    home: string,
    endpoints: GoogleEndpoints = googleEndpoints,
    builtIn?: string,
  ) {
    this.tokenFile = path.join(home, ".config", "sri", "meet-token.json");
    this.clientFile = path.join(home, ".config", "sri", "google-client.json");
    this.builtIn = builtIn;
    this.endpoints = endpoints;
  }

  private stored(): z.infer<typeof tokenSchema> | undefined {
    try {
      return tokenSchema.parse(
        JSON.parse(fs.readFileSync(this.tokenFile, "utf8")),
      );
    } catch {
      return undefined;
    }
  }

  // A token Google accepts right now, renewed if the saved one has run out.
  private async bearer(): Promise<string> {
    const saved = this.stored();
    if (saved === undefined) {
      throw new MeetingError("Not connected to Google.");
    }

    const stamp = saved.expiry ?? "";
    const token = saved.token ?? "";
    if (
      stamp !== "" &&
      token !== "" &&
      new Date(stamp.endsWith("Z") ? stamp : `${stamp}Z`).getTime() -
        Date.now() >
        60_000
    ) {
      return token;
    }

    const grant = await this.exchange({
      grant_type: "refresh_token",
      refresh_token: saved.refresh_token,
      client_id: saved.client_id,
      client_secret: saved.client_secret,
    });
    privateWrite(
      this.tokenFile,
      JSON.stringify({
        ...saved,
        token: grant.access_token,
        expiry: new Date(Date.now() + grant.expires_in * 1000).toISOString(),
      }),
    );
    return grant.access_token;
  }

  private async exchange(
    form: Record<string, string>,
  ): Promise<z.infer<typeof grantSchema>> {
    let response;
    try {
      response = await fetch(this.endpoints.token, {
        method: "POST",
        body: new URLSearchParams(form),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new MeetingError("Google could not be reached.");
    }

    if (response.status === 400 || response.status === 401) {
      throw new MeetingError(
        "Google no longer accepts this sign-in. Connect to Google again.",
      );
    }

    const grant = grantSchema.safeParse(
      response.ok ? await response.json().catch(() => undefined) : undefined,
    );
    if (!grant.success) {
      throw new MeetingError("Google did not complete the sign-in.");
    }

    return grant.data;
  }

  // One request to Google. What Google says when it refuses is not passed
  // on, since it can repeat what was sent.
  private async call(
    what: string,
    url: string,
    options: {
      parameters?: Record<string, string>;
      method?: "POST" | "PATCH" | "DELETE";
      body?: string | Uint8Array<ArrayBuffer>;
      type?: string;
      missingOk?: boolean;
    } = {},
  ): Promise<unknown> {
    const token = await this.bearer();
    const address = new URL(url);
    for (const [name, value] of Object.entries(options.parameters ?? {})) {
      address.searchParams.set(name, value);
    }

    let response;
    try {
      response = await fetch(address, {
        method: options.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(options.type !== undefined && {"Content-Type": options.type}),
        },
        ...(options.body !== undefined && {body: options.body}),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new MeetingError(`Google could not be reached for ${what}.`);
    }

    // Gone is as good as missing; and what is deleted is answered with
    // nothing.
    if (
      (options.missingOk && [404, 410].includes(response.status)) ||
      (response.ok && options.method === "DELETE")
    ) {
      return undefined;
    }

    if (!response.ok) {
      // Why, in Google's one word for it: a name from a short list, never
      // what was sent. Most of them have a plain reading here.
      const said = z
        .looseObject({
          error: z.looseObject({
            status: z.string().optional(),
            errors: z
              .array(z.looseObject({reason: z.string().optional()}))
              .optional(),
            details: z
              .array(z.looseObject({reason: z.string().optional()}))
              .optional(),
          }),
        })
        .safeParse(await response.json().catch(() => undefined));
      const reason = said.success
        ? (said.data.error.errors?.[0]?.reason ??
          said.data.error.details?.find((one) => one.reason !== undefined)
            ?.reason ??
          said.data.error.status ??
          "")
        : "";
      const word = /^[\w.\-]{1,60}$/v.test(reason) ? reason : "";
      if (
        response.status === 403 &&
        (word === "insufficientPermissions" ||
          word === "ACCESS_TOKEN_SCOPE_INSUFFICIENT")
      ) {
        // The sign-in does not hold this permission after all: Google lets
        // each be unticked on its page. What is kept of the sign-in is put
        // right, so that the page offers to ask again.
        if (address.href.startsWith(this.endpoints.calendar)) {
          this.withoutScope(calendarScope);
          throw new MeetingError(
            'This sign-in to Google does not include your calendar: on Google\'s page the box for the calendar was left unticked. On the Meetings page, press "Allow the calendar too", and tick every box Google shows.',
          );
        }

        throw new MeetingError(
          `This sign-in to Google does not include what is needed for ${what}: on Google's page a box was left unticked. Sign in with Google again on the Meetings page, and tick every box Google shows.`,
        );
      }

      const plain: Record<string, string> = {
        accessNotConfigured:
          "the Calendar is not switched on for the Google client this copy of the app carries, which is for whoever set the app up to put right",
        forbiddenForNonOrganizer:
          "only whoever organises this event can change it",
        rateLimitExceeded: "too many requests just now; try again in a minute",
        userRateLimitExceeded:
          "too many requests just now; try again in a minute",
        quotaExceeded: "Google's limit for today is used up; try again later",
      };
      throw new MeetingError(
        `Google refused the request for ${what} (${response.status}${
          word === "" ? "" : `, ${word}`
        })${plain[word] === undefined ? "." : `: ${plain[word]}.`}`,
      );
    }

    return response.json().catch(() => {
      throw new MeetingError(`Google gave an unreadable answer for ${what}.`);
    });
  }

  // Everything a listing has, a page at a time.
  private async all(
    what: string,
    url: string,
    key: string,
    parameters: Record<string, string> = {},
  ): Promise<unknown[]> {
    const page = z
      .looseObject({nextPageToken: z.string().optional()})
      .parse(await this.call(what, url, {parameters}));
    const items = z.array(z.unknown()).catch([]).parse(page[key]);
    const next = page.nextPageToken ?? "";
    return next === ""
      ? items
      : [
          ...items,
          ...(await this.all(what, url, key, {...parameters, pageToken: next})),
        ];
  }

  // That a file is its owner's alone: not shared, not in a shared drive.
  private async ownerOnly(id: string, type: string): Promise<void> {
    if (!fileId.test(id)) {
      throw new MeetingError("Drive gave an invalid file identifier.");
    }

    const file = z
      .looseObject({
        mimeType: z.string().optional(),
        ownedByMe: z.boolean().optional(),
        trashed: z.boolean().optional(),
        shared: z.boolean().optional(),
        driveId: z.string().optional(),
      })
      .parse(
        await this.call("a Drive file", `${this.endpoints.drive}/files/${id}`, {
          parameters: {fields: "id,mimeType,ownedByMe,trashed,shared,driveId"},
        }),
      );
    if (
      file.mimeType !== type ||
      file.ownedByMe !== true ||
      file.trashed === true ||
      file.shared === true ||
      (file.driveId ?? "") !== ""
    ) {
      throw new MeetingError(
        "The Drive destination is not private to its owner. Nothing further was uploaded.",
      );
    }

    const permissions = z
      .array(
        z.looseObject({
          type: z.string().optional(),
          role: z.string().optional(),
          deleted: z.boolean().optional(),
        }),
      )
      .parse(
        await this.all(
          "a Drive file's sharing",
          `${this.endpoints.drive}/files/${id}/permissions`,
          "permissions",
          {
            fields: "nextPageToken,permissions(id,type,role,deleted)",
            pageSize: "100",
          },
        ),
      )
      .filter((permission) => !permission.deleted);
    if (
      permissions.length === 0 ||
      permissions.some(
        (permission) =>
          permission.type !== "user" || permission.role !== "owner",
      )
    ) {
      throw new MeetingError(
        "The Drive destination has sharing permissions. Saving needs a destination only its owner can open.",
      );
    }
  }

  // Which client description signing in would use: the person's own, the
  // one built into the app, or none.
  client(): "own" | "built-in" | "missing" {
    if (described(this.clientFile) !== undefined) {
      return "own";
    }

    return described(this.builtIn) === undefined ? "missing" : "built-in";
  }

  // Keeps the client description in a file the person chose as their own,
  // if it is one, readable by this user only.
  useClient(file: string): void {
    let text;
    try {
      if (fs.statSync(file).size > 65_536) {
        throw new Error("Too large.");
      }

      text = fs.readFileSync(file, "utf8");
    } catch {
      throw new MeetingError("That file could not be read.");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
      clientSchema.parse(parsed);
    } catch {
      throw new MeetingError(
        'That file is not a Google client description for a desktop app: it should hold "installed" with a client_id and a client_secret.',
      );
    }

    privateWrite(this.clientFile, `${JSON.stringify(parsed, undefined, 2)}\n`);
  }

  connected(): boolean {
    return this.stored() !== undefined;
  }

  // The address of the account signed in, as kept at the sign-in; "" for a
  // sign-in from before it was kept, and when nobody is signed in.
  signedInAs(): string {
    const saved = z
      .looseObject({account: z.string().catch("")})
      .safeParse(this.stored());
    return saved.success ? saved.data.account : "";
  }

  // The address of the signed-in account.
  async account(): Promise<string> {
    const about = z.object({user: z.object({emailAddress: z.string()})}).parse(
      await this.call("your account", `${this.endpoints.drive}/about`, {
        parameters: {fields: "user(emailAddress)"},
      }),
    );
    return about.user.emailAddress;
  }

  // Signs in: Google's consent page opens in the browser and hands the
  // result to this computer alone. Resolves with the account's address.
  async connect(open: (url: string) => void | Promise<void>): Promise<string> {
    const client = described(this.clientFile) ?? described(this.builtIn);
    if (client === undefined) {
      throw new MeetingError(
        "Signing in needs the Google client description (google-client.json). Choose it in the first step of setting up meetings.",
      );
    }

    // One sign-in at a time: a new one takes the place of one still waiting.
    this.pending?.cancel();
    let cancel = (): void => undefined;
    const verifier = crypto.randomBytes(48).toString("base64url");
    const state = crypto.randomBytes(24).toString("base64url");
    const server = http.createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    const redirect = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const code = new Promise<string>((resolve, reject) => {
        timer = setTimeout(() => {
          reject(new MeetingError("The Google sign-in was not completed."));
        }, 300_000);
        cancel = () => {
          reject(new MeetingError("The Google sign-in was given up."));
        };
        server.on("request", (request, response) => {
          const asked = new URL(request.url ?? "/", redirect);
          const given = asked.searchParams.get("code");
          if (
            asked.pathname !== "/" ||
            asked.searchParams.get("state") !== state
          ) {
            response.writeHead(404).end();
            return;
          }

          response.writeHead(200, {
            "Content-Type": "text/plain; charset=utf-8",
          });
          clearTimeout(timer);
          if (given === null) {
            response.end(
              "The sign-in was not completed. You can close this tab.",
            );
            reject(new MeetingError("The Google sign-in was declined."));
          } else {
            response.end("Connected to SRI meetings. You can close this tab.");
            resolve(given);
          }
        });
      });
      // Not waited for if the page cannot be opened.
      code.catch(() => undefined);
      const consent = new URL(this.endpoints.auth);
      consent.search = new URLSearchParams({
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: redirect,
        scope: scopes.join(" "),
        state,
        code_challenge: crypto
          .createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
        access_type: "offline",
        prompt: "consent",
        hd: domain,
      }).toString();
      this.pending = {url: consent.href, cancel};
      await open(consent.href);
      const grant = await this.exchange({
        grant_type: "authorization_code",
        code: await code,
        client_id: client.client_id,
        client_secret: client.client_secret,
        redirect_uri: redirect,
        code_verifier: verifier,
      });
      if (grant.refresh_token === undefined) {
        throw new MeetingError("Google did not grant a lasting sign-in.");
      }

      privateWrite(
        this.tokenFile,
        JSON.stringify({
          token: grant.access_token,
          refresh_token: grant.refresh_token,
          token_uri: googleEndpoints.token,
          client_id: client.client_id,
          client_secret: client.client_secret,
          // What Google granted, which is what the person ticked on its
          // page and may be less than was asked for; where Google does not
          // say, what was asked for.
          scopes:
            grant.scope === undefined
              ? scopes
              : grant.scope.split(/\s+/v).filter(Boolean),
          universe_domain: "googleapis.com",
          account: "",
          expiry: new Date(Date.now() + grant.expires_in * 1000).toISOString(),
        }),
      );
      // Whose account it is is kept with the sign-in, for the app to say.
      const address = await this.account();
      const saved = this.stored();
      if (saved) {
        privateWrite(
          this.tokenFile,
          JSON.stringify({...saved, account: address}),
        );
      }

      return address;
    } finally {
      if (this.pending?.cancel === cancel) {
        this.pending = undefined;
      }

      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    }
  }

  // Google's page of the sign-in that is under way, for opening it again
  // or in another browser; undefined if none is.
  signInPage(): string | undefined {
    return this.pending?.url;
  }

  // Gives up the sign-in that is under way.
  cancelSignIn(): void {
    this.pending?.cancel();
  }

  // Takes the sign-in back at Google and forgets it here. Meetings already
  // on this computer stay.
  async disconnect(): Promise<void> {
    const saved = this.stored();
    if (saved !== undefined) {
      const revoke = new URL(this.endpoints.revoke);
      revoke.searchParams.set("token", saved.refresh_token);
      await fetch(revoke, {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
      }).catch(() => undefined);
    }

    fs.rmSync(this.tokenFile, {force: true});
  }

  // The finished transcripts of meetings since a moment, oldest first.
  async transcripts(since: Date): Promise<FoundTranscript[]> {
    const records = z
      .array(
        z.object({name: z.string().regex(recordName), startTime: z.string()}),
      )
      .parse(
        await this.all(
          "your meetings",
          `${this.endpoints.meet}/conferenceRecords`,
          "conferenceRecords",
          {
            filter: `start_time>="${since.toISOString().slice(0, 19)}Z"`,
            pageSize: "100",
          },
        ),
      );
    const found = await Promise.all(
      records.map(async (record) =>
        z
          .array(
            z.looseObject({
              name: z.string().regex(transcriptName),
              state: z.string().optional(),
              startTime: z.string().optional(),
              docsDestination: z
                .looseObject({document: z.string().optional()})
                .optional(),
            }),
          )
          .parse(
            await this.all(
              "a meeting's transcripts",
              `${this.endpoints.meet}/${record.name}/transcripts`,
              "transcripts",
            ),
          )
          .filter(
            (transcript) =>
              transcript.state === "FILE_GENERATED" &&
              transcript.name.startsWith(`${record.name}/`),
          )
          .map((transcript) => ({
            id: transcript.name,
            record: record.name,
            start: record.startTime,
            transcriptStart: transcript.startTime ?? record.startTime,
            document: transcript.docsDestination?.document,
          })),
      ),
    );
    return found
      .flat()
      .toSorted((one, other) => one.start.localeCompare(other.start));
  }

  // What a transcript's meeting was called, from the name of the document
  // Meet made of it.
  async title(document: string | undefined): Promise<string> {
    if (document === undefined || !fileId.test(document)) {
      return "Untitled meeting";
    }

    const file = z.object({name: z.string()}).safeParse(
      await this.call(
        "a transcript's title",
        `${this.endpoints.drive}/files/${document}`,
        {
          parameters: {fields: "name", supportsAllDrives: "true"},
          missingOk: true,
        },
      ),
    );
    return file.success ? cleanTitle(file.data.name) : "Title unavailable";
  }

  // Who was in a meeting and what was said, in order.
  async said(found: {id: string; record: string}): Promise<{
    names: Map<string, string>;
    entries: TranscriptEntry[];
  }> {
    if (!recordName.test(found.record) || !transcriptName.test(found.id)) {
      throw new MeetingError("That is not a Meet transcript.");
    }

    const [participants, entries] = await Promise.all([
      this.all(
        "a meeting's participants",
        `${this.endpoints.meet}/${found.record}/participants`,
        "participants",
      ),
      this.all(
        "a transcript",
        `${this.endpoints.meet}/${found.id}/entries`,
        "transcriptEntries",
        {pageSize: "100"},
      ),
    ]);
    const names = new Map<string, string>();
    for (const participant of participants) {
      const named = z.object({name: z.string()}).safeParse(participant);
      if (named.success) {
        names.set(named.data.name, speaker(participant));
      }
    }

    return {
      names,
      entries: z
        .array(
          z.object({
            participant: z.string().optional(),
            text: z.string().optional(),
            startTime: z.string(),
          }),
        )
        .parse(entries),
    };
  }

  // Checks that a document saved earlier is still the owner's alone.
  // Takes a permission out of what is kept of the sign-in, once Google
  // has shown that the sign-in does not hold it.
  private withoutScope(scope: string): void {
    const saved = z
      .looseObject({scopes: z.array(z.string()).catch([])})
      .safeParse(this.stored());
    if (saved.success && saved.data.scopes.includes(scope)) {
      privateWrite(
        this.tokenFile,
        JSON.stringify({
          ...saved.data,
          scopes: saved.data.scopes.filter((one) => one !== scope),
        }),
      );
    }
  }

  // Whether this sign-in may use the calendar: one from before the app
  // asked for that may not. True too where nobody is signed in, since
  // there is then nothing to add to.
  calendarGranted(): boolean {
    const granted = z
      .looseObject({scopes: z.array(z.string()).catch([])})
      .safeParse(this.stored());
    return !granted.success || granted.data.scopes.includes(calendarScope);
  }

  // That this sign-in may change the calendar. One from before the app
  // asked for that is made again, which leaves the earlier one as it is.
  private calendarAllowed(): void {
    const granted = z
      .looseObject({scopes: z.array(z.string()).catch([])})
      .safeParse(this.stored());
    if (!granted.success) {
      throw new MeetingError(
        "Not signed in to Google. Sign in with Google first.",
      );
    }

    if (!granted.data.scopes.includes(calendarScope)) {
      throw new MeetingError(
        'This sign-in to Google is from before the app asked for your calendar. On the Meetings page, press "Allow the calendar too": Google asks once more, and you stay signed in.',
      );
    }
  }

  // Puts a meeting in the person's own calendar, or changes the event it
  // already is: its name, time, description and who is invited. Google
  // sends the invitations and tells those invited of every change. A new
  // event gets a Meet link. Whoever was invited before and still is keeps
  // what they answered.
  // `tell` says whom Google tells of it: everyone invited, or nobody, which
  // is for trying this against a real calendar.
  async saveEvent(
    event: CalendarEvent,
    tell: "all" | "none" = "all",
  ): Promise<CalendarSaved> {
    this.calendarAllowed();
    if (event.id !== null && !eventId.test(event.id)) {
      throw new MeetingError("The calendar event has an invalid identifier.");
    }

    const events = `${this.endpoints.calendar}/calendars/primary/events`;
    const before =
      event.id === null
        ? []
        : z
            .looseObject({
              attendees: z.array(z.looseObject({email: z.string()})).catch([]),
            })
            .parse(
              await this.call("the calendar event", `${events}/${event.id}`, {
                parameters: {fields: "attendees"},
              }),
            ).attendees;
    const body = JSON.stringify({
      summary: event.title,
      description: event.description,
      start: {dateTime: event.start.toISOString(), timeZone: event.zone},
      end: {dateTime: event.end.toISOString(), timeZone: event.zone},
      attendees: event.attendees.map(
        (email) =>
          before.find((one) => one.email.toLowerCase() === email) ??
          (email === event.own?.toLowerCase()
            ? {email, responseStatus: "accepted"}
            : {email}),
      ),
      ...(event.id === null &&
        event.recurrence !== undefined && {recurrence: event.recurrence}),
      ...(event.id === null && {
        conferenceData: {
          createRequest: {
            requestId: crypto.randomUUID(),
            conferenceSolutionKey: {type: "hangoutsMeet"},
          },
        },
      }),
    });
    const saved = savedEventSchema.safeParse(
      await this.call(
        "your calendar",
        event.id === null ? events : `${events}/${event.id}`,
        {
          method: event.id === null ? "POST" : "PATCH",
          parameters: {conferenceDataVersion: "1", sendUpdates: tell},
          body,
          type: "application/json",
        },
      ),
    );
    if (!saved.success) {
      throw new MeetingError("The calendar returned an invalid event.");
    }

    return {
      id: saved.data.id,
      url: saved.data.htmlLink,
      meet: saved.data.hangoutLink,
    };
  }

  // What is in the person's calendar from now on for so many days: events
  // with a time (not whole days), those that repeat one by one.
  async upcoming(days: number): Promise<CalendarFound[]> {
    this.calendarAllowed();
    const from = new Date(Date.now() - 12 * 3_600_000);
    const items = await this.all(
      "your calendar",
      `${this.endpoints.calendar}/calendars/primary/events`,
      "items",
      {
        singleEvents: "true",
        orderBy: "startTime",
        timeMin: from.toISOString(),
        timeMax: new Date(from.getTime() + days * 86_400_000).toISOString(),
        maxResults: "250",
      },
    );
    const event = z.looseObject({
      id: z.string().regex(eventId),
      status: z.string().optional(),
      recurringEventId: z.string().regex(eventId).optional(),
      summary: z.string().catch(""),
      htmlLink: z.string().catch(""),
      hangoutLink: z.string().catch(""),
      start: z.looseObject({
        dateTime: z.string().optional(),
        timeZone: z.string().optional(),
      }),
      end: z.looseObject({dateTime: z.string().optional()}),
      organizer: z
        .looseObject({
          email: z.string().catch(""),
          self: z.boolean().catch(false),
        })
        .optional(),
      attendees: z
        .array(z.looseObject({email: z.string().catch("")}))
        .catch([]),
    });
    return items.flatMap((item) => {
      const read = event.safeParse(item);
      if (
        !read.success ||
        read.data.status === "cancelled" ||
        read.data.start.dateTime === undefined ||
        read.data.end.dateTime === undefined
      ) {
        return [];
      }

      const one = read.data;
      return [
        {
          id: one.id,
          master: one.recurringEventId ?? "",
          title: one.summary.trim() === "" ? "(no title)" : one.summary.trim(),
          start: one.start.dateTime!,
          end: one.end.dateTime!,
          zone: one.start.timeZone ?? "",
          url: one.htmlLink,
          meet: one.hangoutLink,
          organiser: (one.organizer?.email ?? "").toLowerCase(),
          mine: one.organizer?.self ?? false,
          attendees: one.attendees
            .map((each) => each.email.toLowerCase())
            .filter(Boolean),
        },
      ];
    });
  }

  // The occurrences of a repeating event, each an event of its own that
  // can be changed alone.
  async instances(id: string, zone: string): Promise<CalendarInstance[]> {
    this.calendarAllowed();
    if (!eventId.test(id)) {
      throw new MeetingError("The calendar event has an invalid identifier.");
    }

    const listed = z
      .looseObject({
        items: z
          .array(
            savedEventSchema.extend({
              originalStartTime: z
                .looseObject({
                  dateTime: z.string().optional(),
                  date: z.string().optional(),
                })
                .optional(),
            }),
          )
          .catch([]),
      })
      .safeParse(
        await this.call(
          "the meetings of the series",
          `${this.endpoints.calendar}/calendars/primary/events/${id}/instances`,
          {parameters: {maxResults: "250", timeZone: zone}},
        ),
      );
    if (!listed.success) {
      throw new MeetingError("The calendar returned an invalid series.");
    }

    return listed.data.items.flatMap((one) => {
      const at = one.originalStartTime?.dateTime ?? one.originalStartTime?.date;
      // Its day as the calendar says it in the series' zone.
      const slot =
        at === undefined
          ? undefined
          : at.length === 10
            ? at
            : new Intl.DateTimeFormat("en-CA", {
                timeZone: zone,
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              }).format(new Date(at));
      return slot === undefined
        ? []
        : [{id: one.id, url: one.htmlLink, meet: one.hangoutLink, slot}];
    });
  }

  // Cancels an event: it leaves the calendars of everyone invited, who are
  // told. One that is gone already is left at that.
  async cancelEvent(id: string, tell: "all" | "none" = "all"): Promise<void> {
    this.calendarAllowed();
    if (!eventId.test(id)) {
      throw new MeetingError("The calendar event has an invalid identifier.");
    }

    await this.call(
      "cancelling the calendar event",
      `${this.endpoints.calendar}/calendars/primary/events/${id}`,
      {method: "DELETE", parameters: {sendUpdates: tell}, missingOk: true},
    );
  }

  async stillPrivate(id: string): Promise<void> {
    await this.ownerOnly(id, documentType);
  }

  // Saves Markdown as a Google Doc in the "SRI meeting summaries" folder,
  // which like the document must be its owner's alone. `created` is told
  // of the document as soon as it exists, before anything else is asked of
  // Google, so that a receipt of it can be kept whatever happens next; and
  // `started` just before the upload, after which a failure no longer
  // means that nothing was uploaded.
  async saveDocument(
    markdown: string,
    title: string,
    started: () => void,
    created: (document: {id: string; url: string | undefined}) => void,
  ): Promise<string> {
    const {drive, upload} = this.endpoints;
    const folders = z
      .object({files: z.array(z.object({id: z.string()}))})
      .parse(
        await this.call("your Drive folder", `${drive}/files`, {
          parameters: {
            q: `name='${driveFolder}' and mimeType='${folderType}' and trashed=false`,
            fields: "files(id)",
          },
        }),
      ).files;
    const folder =
      folders[0]?.id ??
      z.object({id: z.string()}).parse(
        await this.call("a new Drive folder", `${drive}/files`, {
          method: "POST",
          body: JSON.stringify({name: driveFolder, mimeType: folderType}),
          type: "application/json",
        }),
      ).id;
    await this.ownerOnly(folder, folderType);

    const boundary = `sri-${crypto.randomUUID()}`;
    const body = Buffer.from(
      [
        `--${boundary}`,
        "Content-Type: application/json; charset=UTF-8",
        "",
        JSON.stringify({
          name: title,
          mimeType: documentType,
          parents: [folder],
        }),
        `--${boundary}`,
        "Content-Type: text/markdown; charset=UTF-8",
        "",
        markdown,
        `--${boundary}--`,
        "",
      ].join("\r\n"),
    );
    started();
    const made = z
      .object({
        id: z.string().regex(fileId),
        webViewLink: z.string().optional(),
      })
      .safeParse(
        await this.call("saving to Drive", upload, {
          method: "POST",
          parameters: {uploadType: "multipart", fields: "id,webViewLink"},
          body: new Uint8Array(body),
          type: `multipart/related; boundary=${boundary}`,
        }),
      );
    if (!made.success) {
      throw new MeetingError("Drive returned an invalid document identifier.");
    }

    created({id: made.data.id, url: made.data.webViewLink});
    await this.ownerOnly(made.data.id, documentType);
    return made.data.id;
  }
}
