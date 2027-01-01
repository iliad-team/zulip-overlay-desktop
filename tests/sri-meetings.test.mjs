/* eslint-disable camelcase -- the names Google, the model and the records on disk use */
// The meetings engine against a made-up home folder, a stand-in for Google
// on this computer and a stand-in model. Nothing here reaches the network,
// a real model or a real meeting. The tests carry on from one another.
import {Buffer} from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";

import {seriesOf} from "../app/common/sri.ts";
import {Google, googleEndpoints} from "../app/main/sri-meetings-google.ts";
import {
  codexModel,
  codexStatus,
  privateNotes,
} from "../app/main/sri-meetings-prepare.ts";
import {
  MeetingError,
  briefMarkdown,
  chunks,
  cleanTitle,
  lineAt,
  redact,
  renderTranscript,
  reviewedSummary,
  slug,
} from "../app/main/sri-meetings-text.ts";
import {Meetings} from "../app/main/sri-meetings.ts";
import {
  cancelPlanEvent,
  cancelSeriesEvent,
  sendPlanEvent,
  sendSeriesEvent,
} from "../app/main/sri-plan-events.ts";
import {SriStore} from "../app/main/sri-store.ts";

delete process.env.CODEX_HOME;

// Who may read, write or enter a file or folder, as three octal digits.
const access = (target) => fs.statSync(target).mode % 0o1000;

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sri-meetings-test-"));
const data = path.join(home, ".local", "share", "sri", "meetings");
const tokenFile = path.join(home, ".config", "sri", "meet-token.json");
const folderType = "application/vnd.google-apps.folder";
const documentType = "application/vnd.google-apps.document";
const owner = [{id: "me", type: "user", role: "owner"}];

// ------------------------------------------------------ Google's stand-in
const cloud = {
  records: [], // Meetings, each with its participants and transcripts
  titles: {}, // What the document of a transcript is called
  folders: [], // The "SRI meeting summaries" folders there are
  files: {}, // Drive files by id: type, owner, sharing
  uploads: [], // What was uploaded, as sent
  asked: [], // Every request, as "GET /path"
  grants: 0, // How many tokens were handed out
  refuse: undefined, // Requests under this path are refused
  // What a refused request is answered with, where a test says: a status,
  // and what Google says of why. Otherwise 403 and words of Google's that
  // are to be repeated nowhere.
  refusal: undefined,
  // The permissions Google says a sign-in was granted, separated by spaces;
  // undefined, as here, it says nothing of them.
  granted: undefined,
  challenge: undefined, // What the sign-in page was given to check against
  revoked: undefined,
  events: {}, // Calendar events by id, as last sent
  // The occurrences of the events that repeat, each an event of its own
  // once the calendar was asked for them, and those that were cancelled.
  occurrences: {},
  cancelled: [],
  calendar: [], // What the calendar was asked: [method, event, parameters, body]
  // What is in the calendar besides, when it is asked what is coming up:
  // events as Google lists them.
  upcoming: [],
};

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, "https://google.test");
  const parts = await Array.fromAsync(request);

  const body = Buffer.concat(parts).toString();
  const answer = (value, status = 200) => {
    response.writeHead(status, {"Content-Type": "application/json"});
    response.end(JSON.stringify(value));
  };

  cloud.asked.push(`${request.method} ${url.pathname}`);
  const route = url.pathname;
  if (route === "/token") {
    const form = new URLSearchParams(body);
    const renewed =
      form.get("grant_type") === "refresh_token" &&
      ["refresh-1", "refresh-2"].includes(form.get("refresh_token"));
    const signedIn =
      form.get("grant_type") === "authorization_code" &&
      form.get("code") === "code-1" &&
      crypto
        .createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url") === cloud.challenge;
    if (form.get("client_secret") !== "secret" || !(renewed || signedIn)) {
      answer({error: "invalid_grant"}, 400);
      return;
    }

    cloud.grants += 1;
    answer({
      access_token: `token-${cloud.grants}`,
      expires_in: 3600,
      ...(signedIn && {refresh_token: "refresh-2"}),
      ...(signedIn && cloud.granted !== undefined && {scope: cloud.granted}),
    });
    return;
  }

  if (route === "/revoke") {
    cloud.revoked = url.searchParams.get("token");
    answer({});
    return;
  }

  if (cloud.refuse !== undefined && route.startsWith(cloud.refuse)) {
    answer(
      cloud.refusal?.body ?? {error: {message: "SECRET-BODY from Google"}},
      cloud.refusal?.status ?? 403,
    );
    return;
  }

  if (request.headers.authorization !== `Bearer token-${cloud.grants}`) {
    answer({}, 401);
    return;
  }

  const record = cloud.records.find(
    (one) =>
      route === `/meet/${one.name}` || route.startsWith(`/meet/${one.name}/`),
  );
  if (route === "/meet/conferenceRecords") {
    // A page holds one meeting, so that every listing has to turn pages.
    const at = Number(url.searchParams.get("pageToken") ?? 0);
    answer({
      conferenceRecords: cloud.records
        .slice(at, at + 1)
        .map(({name, startTime}) => ({name, startTime})),
      ...(at + 1 < cloud.records.length && {nextPageToken: String(at + 1)}),
    });
  } else if (record && route.endsWith("/participants")) {
    answer({participants: record.participants});
  } else if (record && route.endsWith("/entries")) {
    answer({
      transcriptEntries: record.transcripts.find((one) =>
        route.startsWith(`/meet/${one.name}/`),
      ).entries,
    });
  } else if (record && route.endsWith("/transcripts")) {
    answer({
      transcripts: record.transcripts.map(({name, state, document}) => ({
        name,
        state,
        docsDestination: {document},
      })),
    });
  } else if (route.startsWith("/calendar/calendars/primary/events")) {
    const id = route.split("/")[5];
    const sent = body === "" ? undefined : JSON.parse(body);
    const listing = route.endsWith("/instances");
    cloud.calendar.push([
      request.method,
      listing ? `${id}/instances` : (id ?? null),
      Object.fromEntries(url.searchParams),
      sent,
    ]);
    const page = (event) => `https://calendar.google.com/event?eid=${event}`;
    if (id === undefined && request.method === "GET") {
      // What is coming up, two events to a page.
      const at = Number(url.searchParams.get("pageToken") ?? 0);
      answer({
        items: cloud.upcoming.slice(at, at + 2),
        ...(at + 2 < cloud.upcoming.length && {nextPageToken: String(at + 2)}),
      });
    } else if (listing) {
      // The occurrences of an event that repeats, as its rule gives them:
      // one every so many weeks at the time the event starts, each with
      // the series' Meet link and whoever the series invites, but for
      // those that were cancelled.
      const series = cloud.events[id];
      if (series?.recurrence === undefined) {
        answer({}, 404);
        return;
      }

      const rule = Object.fromEntries(
        series.recurrence[0]
          .replace(/^RRULE:/v, "")
          .split(";")
          .map((piece) => piece.split("=")),
      );
      const items = [];
      for (let at = 0; at < Number(rule.COUNT); at++) {
        const start = new Date(
          Date.parse(series.start.dateTime) +
            at * Number(rule.INTERVAL ?? 1) * 7 * 86_400_000,
        ).toISOString();
        const one = `${id}_${start.replaceAll(/[\-:]|\.\d+/gv, "")}`;
        if (!cloud.cancelled.includes(one)) {
          cloud.occurrences[one] ??= {
            attendees: series.attendees,
            start: {...series.start, dateTime: start},
          };
          items.push({
            id: one,
            htmlLink: page(one),
            hangoutLink: "https://meet.google.com/abc-defg-hij",
            originalStartTime: {
              dateTime: start,
              timeZone: series.start.timeZone,
            },
          });
        }
      }

      answer({items});
    } else if (cloud.occurrences[id] !== undefined) {
      // One occurrence, which is read, changed and cancelled by itself.
      if (request.method === "GET") {
        answer({attendees: cloud.occurrences[id].attendees});
      } else if (request.method === "PATCH") {
        Object.assign(cloud.occurrences[id], sent);
        answer({id, htmlLink: page(id)});
      } else {
        delete cloud.occurrences[id];
        cloud.cancelled.push(id);
        response.writeHead(204);
        response.end();
      }
    } else if (request.method === "POST") {
      const made = `event${Object.keys(cloud.events).length + 1}`;
      cloud.events[made] = sent;
      answer({
        id: made,
        htmlLink: page(made),
        hangoutLink: "https://meet.google.com/abc-defg-hij",
      });
    } else if (cloud.events[id] === undefined) {
      answer({}, 404);
    } else if (request.method === "GET") {
      // Noor has answered the invitation meanwhile.
      answer({
        attendees: cloud.events[id].attendees.map((one) =>
          one.email === "noor@iliad.ac"
            ? {...one, responseStatus: "accepted"}
            : one,
        ),
      });
    } else if (request.method === "PATCH") {
      Object.assign(cloud.events[id], sent);
      answer({id, htmlLink: page(id)});
    } else {
      // An event that repeats goes with all its occurrences.
      delete cloud.events[id];
      for (const one of Object.keys(cloud.occurrences)) {
        if (one.startsWith(`${id}_`)) {
          delete cloud.occurrences[one];
        }
      }

      cloud.cancelled = cloud.cancelled.filter(
        (one) => !one.startsWith(`${id}_`),
      );

      response.writeHead(204);
      response.end();
    }
  } else if (route === "/drive/about") {
    answer({user: {emailAddress: "ada@iliad.test"}});
  } else if (route === "/drive/files" && request.method === "GET") {
    answer({files: cloud.folders.map((id) => ({id}))});
  } else if (route === "/drive/files") {
    const id = `folder-${cloud.folders.length + 1}`;
    cloud.folders.push(id);
    cloud.files[id] = {
      mimeType: folderType,
      ownedByMe: true,
      permissions: owner,
    };
    answer({id});
  } else if (route === "/upload") {
    const id = `doc-${cloud.uploads.length + 1}`;
    cloud.uploads.push(body);
    cloud.files[id] = {
      mimeType: documentType,
      ownedByMe: true,
      permissions: owner,
    };
    answer({id, webViewLink: `https://docs.google.com/document/d/${id}/edit`});
  } else if (route.endsWith("/permissions")) {
    answer({
      permissions: cloud.files[route.split("/").at(-2)]?.permissions ?? [],
    });
  } else {
    const id = route.split("/").at(-1);
    if (url.searchParams.get("fields") === "name") {
      answer(
        cloud.titles[id] === undefined ? {} : {name: cloud.titles[id]},
        cloud.titles[id] === undefined ? 404 : 200,
      );
    } else {
      const described = {...cloud.files[id]};
      delete described.permissions;
      answer(described, cloud.files[id] === undefined ? 404 : 200);
    }
  }
});
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
const google = new Google(home, {
  meet: `${base}/meet`,
  drive: `${base}/drive`,
  calendar: `${base}/calendar`,
  upload: `${base}/upload`,
  token: `${base}/token`,
  auth: `${base}/auth`,
  revoke: `${base}/revoke`,
});

// A meeting Meet has finished a transcript of; gives the transcript's name.
const held = (key, title, start, turns) => {
  const name = `conferenceRecords/${key}`;
  cloud.titles[`title-${key}`] = `${title} - 2026/11/09 14:00 CET - Transcript`;
  cloud.records.push({
    name,
    startTime: start,
    participants: [
      {
        name: `${name}/participants/p1`,
        signedinUser: {displayName: "Ada Park"},
      },
      {
        name: `${name}/participants/p2`,
        signedinUser: {displayName: "Noor Haddad"},
      },
    ],
    transcripts: [
      {
        name: `${name}/transcripts/t${key}`,
        state: "FILE_GENERATED",
        document: `title-${key}`,
        entries: turns.map(([who, text], index) => ({
          participant: `${name}/participants/${who}`,
          text,
          startTime: new Date(
            Date.parse(start) + (index + 1) * 5000,
          ).toISOString(),
        })),
      },
    ],
  });
  return `${name}/transcripts/t${key}`;
};

// ----------------------------------------------------- the model's stand-in
const asked = []; // What the model was asked: [kind, text]
let answers = {}; // What it answers to each kind: a value, a function, an error
const model = async (kind, text) => {
  asked.push([kind, text]);
  const answer = answers[kind];
  if (answer instanceof Error) {
    throw answer;
  }

  return typeof answer === "function" ? answer(text) : answer;
};

const kinds = () => asked.map(([kind]) => kind);

let clock = Date.parse("2026-11-10T12:00:00Z");
const artifacts = new Map();
const events = {changed: 0, ready: []};
const settingsFile = path.join(home, "app", "meetings.json");
const meetings = new Meetings({
  home,
  settingsFile,
  google,
  model,
  addArtifact(title, markdown) {
    const id = `artifact-${artifacts.size + 1}`;
    artifacts.set(id, {title, markdown});
    return id;
  },
  hasArtifact: (id) => artifacts.has(id),
  changed() {
    events.changed += 1;
  },
  ready(meeting) {
    events.ready.push(meeting.id);
  },
  now: () => clock,
  // Briefs are written in the background only where a test is about them.
  briefs: false,
});
const folderOf = (id) =>
  JSON.parse(fs.readFileSync(path.join(data, "state.json"), "utf8"))[id].folder;
const file = (id, name) =>
  fs.readFileSync(path.join(folderOf(id), name), "utf8");
const look = async () => {
  await meetings.check();
  await meetings.prepareWaiting();
};

const listed = (id) => meetings.list().find((meeting) => meeting.id === id);

test.after(() => {
  server.close();
  server.closeAllConnections();
  fs.rmSync(home, {recursive: true, force: true});
});

// ------------------------------------------------------------------- text

test("a transcript is written turn by turn and censored word for word", (t) => {
  t.assert.strictEqual(
    cleanTitle("Weekly sync - 2026/10/22 11:00 PDT - Transcript"),
    "Weekly sync",
  );
  t.assert.strictEqual(
    cleanTitle(" - 2026/10/22 9:05 GMT+1"),
    "Untitled meeting",
  );
  t.assert.strictEqual(
    slug("Features: tree/tensor  networks!"),
    "features-tree-tensor-networks",
  );
  t.assert.strictEqual(slug("???"), "meeting");
  // Parts end at line ends and together are the whole text.
  const long = `${"a".repeat(50)}\n${"b".repeat(50)}\r\n${"c".repeat(50)}`;
  t.assert.deepStrictEqual(
    chunks(long, 60).map((part) => part.length),
    [51, 52, 50],
  );
  t.assert.strictEqual(chunks(long, 60).join(""), long);

  // What one person says in a row is one turn; silence is left out.
  const written = renderTranscript(
    {
      title: "Call",
      start: "2026-11-09T15:00:00Z",
      participants: ["Ada", "Noor"],
    },
    [
      {participant: "a", text: " Hello. ", startTime: "2026-11-09T15:00:05Z"},
      {
        participant: "a",
        text: "About the offer.",
        startTime: "2026-11-09T15:00:09Z",
      },
      {participant: "n", text: "  ", startTime: "2026-11-09T15:00:12Z"},
      {participant: "n", text: "Yes.", startTime: "2026-11-09T16:01:02.9Z"},
      {participant: "x", text: "Who?", startTime: "2026-11-09T16:01:05Z"},
    ],
    new Map([
      ["a", "Ada"],
      ["n", "Noor"],
    ]),
  );
  t.assert.deepStrictEqual(written.split("\n"), [
    "# Call",
    "",
    "- Date: 2026-11-09 15:00 UTC",
    "- Participants: Ada, Noor",
    "- Source: Google Meet transcript (machine transcription, verbatim). Local copy; not for publication.",
    "",
    "**Ada** [0:00:05]: Hello. About the offer.",
    "",
    "**Noor** [1:01:02]: Yes.",
    "",
    "**Unknown** [1:01:05]: Who?",
    "",
  ]);

  const flags = [
    {id: 1, quote: "About the offer.", category: "hiring", action: "remove"},
    {id: 2, quote: "Yes.", category: "personal", action: "remove-turn"},
    {id: 3, quote: "Who?", category: "other-sensitive", action: "keep"},
  ];
  const censored = redact(written, flags);
  t.assert.deepStrictEqual(censored.applied, [1, 2]);
  t.assert.match(
    censored.text,
    /^\*\*Ada\*\* \[0:00:05\]: Hello\. \[removed: hiring\]$/mv,
  );
  t.assert.match(
    censored.text,
    /^\*\*Noor\*\* \[1:01:02\]: \[turn removed: personal\]$/mv,
  );
  t.assert.match(censored.text, /Who\?/v);
  // A passage that is not there word for word fails loudly: nothing is
  // censored by guesswork, and nothing is quietly left in.
  t.assert.throws(
    () =>
      redact(written, [
        {id: 7, quote: "about the Offer", category: "hiring", action: "remove"},
      ]),
    /Marked passages 7 are not in the transcript word for word/v,
  );
  // A category is put in as it is, whatever it looks like.
  t.assert.match(
    redact(written, [
      {id: 1, quote: "Hello.", category: "$&$1", action: "remove"},
    ]).text,
    /\[removed: \$&\$1\] About the offer\./v,
  );

  // An approved summary no longer calls itself a draft, and says who read it.
  t.assert.strictEqual(
    reviewedSummary(
      "> **Draft — awaiting human review. Proposed redactions have not been approved.**\n\n# Call\n\nNotes.\n\nAI-written draft from a provisionally redacted transcript. Awaiting review.\n",
      "Ada Park",
    ),
    "# Call\n\nNotes.\n\nAI-written summary of a redacted transcript, reviewed by Ada Park.\n",
  );
});

// ----------------------------------------------------------------- Google

test("a client description built into the app is used when the person has none", async (t) => {
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "sri-built-in-"));
  t.after(() => {
    fs.rmSync(elsewhere, {recursive: true, force: true});
  });
  const builtIn = path.join(elsewhere, "google-client.json");
  const someone = new Google(elsewhere, googleEndpoints, builtIn);
  t.assert.strictEqual(someone.client(), "missing");
  fs.writeFileSync(
    builtIn,
    JSON.stringify({installed: {client_id: "built", client_secret: "in"}}),
  );
  t.assert.strictEqual(someone.client(), "built-in");
  // Signing in then asks Google with the built-in client.
  let consent;
  await t.assert.rejects(
    someone.connect((address) => {
      consent = new URL(address);
      throw new Error("not signing in here");
    }),
    /not signing in here/v,
  );
  t.assert.strictEqual(consent.searchParams.get("client_id"), "built");
});

test("a line found by a search is shown as plain words around the place", (t) => {
  // A long turn: who said it and when, and the words around the place.
  const turn = `**Ada** [0:01:02]: ${"word ".repeat(30)}the sweep ${"more ".repeat(40)}end`;
  const line = lineAt(turn, turn.indexOf("sweep"), 5);
  t.assert.match(
    line,
    /^Ada \[0:01:02\]: …(?:word )+the sweep (?:more )*more…$/v,
  );
  t.assert.ok(line.length < 220);
  // A point of notes without its marks; a table's row as its cells.
  const notes = "# Notes\n\n- **Rerun** the sweep.\n";
  t.assert.strictEqual(
    lineAt(notes, notes.indexOf("sweep"), 5),
    "Rerun the sweep.",
  );
  const table = "| Ada | Rerun the sweep | Monday |";
  t.assert.strictEqual(
    lineAt(table, table.indexOf("sweep"), 5),
    "Ada · Rerun the sweep · Monday",
  );
});

test("the sign-in is renewed, and Google's refusals repeat nothing", async (t) => {
  t.assert.strictEqual(google.connected(), false);
  // With nobody signed in there is no sign-in that lacks the calendar.
  t.assert.strictEqual(google.calendarGranted(), true);
  await t.assert.rejects(google.account(), /Not connected to Google/v);
  fs.mkdirSync(path.dirname(tokenFile), {recursive: true});
  fs.writeFileSync(
    tokenFile,
    JSON.stringify({
      token: "stale",
      refresh_token: "refresh-1",
      token_uri: "https://oauth2.googleapis.com/token",
      client_id: "client",
      client_secret: "secret",
      scopes: [],
      account: "",
      expiry: "2020-01-01T00:00:00.000000Z",
    }),
  );
  t.assert.strictEqual(google.connected(), true);
  // This sign-in is from before the app asked for the calendar.
  t.assert.strictEqual(google.calendarGranted(), false);
  t.assert.strictEqual(await google.account(), "ada@iliad.test");
  // The renewed token is kept, as the saved sign-in always was.
  const saved = JSON.parse(fs.readFileSync(tokenFile, "utf8"));
  t.assert.strictEqual(saved.token, "token-1");
  t.assert.strictEqual(saved.refresh_token, "refresh-1");
  t.assert.strictEqual(saved.token_uri, "https://oauth2.googleapis.com/token");
  t.assert.strictEqual(access(tokenFile), 0o600);
  await google.account();
  t.assert.strictEqual(cloud.grants, 1);

  cloud.refuse = "/drive/about";
  await t.assert.rejects(google.account(), (error) => {
    t.assert.ok(error instanceof MeetingError);
    t.assert.strictEqual(
      error.message,
      "Google refused the request for your account (403).",
    );
    return true;
  });
  cloud.refuse = undefined;
});

test("signing in opens Google's page and keeps the result here", async (t) => {
  fs.rmSync(tokenFile);
  // Without the description of the Google client there is nothing to open.
  t.assert.strictEqual(google.client(), "missing");
  await t.assert.rejects(
    google.connect(() => {
      throw new Error("nothing should be opened");
    }),
    /needs the Google client description/v,
  );
  // A file that describes no desktop client is not kept.
  const chosen = path.join(home, "chosen-client.json");
  fs.writeFileSync(
    chosen,
    JSON.stringify({web: {client_id: "client", client_secret: "secret"}}),
  );
  t.assert.throws(() => {
    google.useClient(chosen);
  }, /not a Google client description for a desktop app/v);
  t.assert.throws(() => {
    google.useClient(path.join(home, "no-such-file.json"));
  }, /could not be read/v);
  t.assert.strictEqual(google.client(), "missing");
  // One that does is kept as the person's own, readable by them only.
  fs.writeFileSync(
    chosen,
    JSON.stringify({installed: {client_id: "client", client_secret: "secret"}}),
  );
  google.useClient(chosen);
  const own = path.join(home, ".config", "sri", "google-client.json");
  t.assert.strictEqual(google.client(), "own");
  t.assert.strictEqual(access(own), 0o600);
  t.assert.strictEqual(
    JSON.parse(fs.readFileSync(own, "utf8")).installed.client_id,
    "client",
  );
  const account = await google.connect(async (address) => {
    const consent = new URL(address);
    t.assert.strictEqual(consent.origin + consent.pathname, `${base}/auth`);
    t.assert.strictEqual(
      consent.searchParams.get("code_challenge_method"),
      "S256",
    );
    t.assert.strictEqual(consent.searchParams.get("access_type"), "offline");
    t.assert.match(
      consent.searchParams.get("scope"),
      /meetings\.space\.readonly/v,
    );
    // Drive only for files made here, and the calendar's events, which
    // planned meetings are put among.
    t.assert.match(
      consent.searchParams.get("scope"),
      /auth\/drive\.file .*auth\/calendar\.events$/v,
    );
    cloud.challenge = consent.searchParams.get("code_challenge");
    const redirect = consent.searchParams.get("redirect_uri");
    t.assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/$/v);
    // Someone else's page cannot hand in a code: it does not know the state.
    const stray = await fetch(`${redirect}?code=code-1&state=guessed`);
    t.assert.strictEqual(stray.status, 404);
    const back = await fetch(
      `${redirect}?code=code-1&state=${consent.searchParams.get("state")}`,
    );
    t.assert.match(await back.text(), /You can close this tab/v);
  });
  t.assert.strictEqual(account, "ada@iliad.test");
  const saved = JSON.parse(fs.readFileSync(tokenFile, "utf8"));
  t.assert.strictEqual(saved.refresh_token, "refresh-2");
  t.assert.strictEqual(saved.client_id, "client");
  t.assert.strictEqual(access(tokenFile), 0o600);
  // The calendar was asked for, and this sign-in may use it.
  t.assert.strictEqual(google.calendarGranted(), true);
});

// --------------------------------------------------------------- meetings

let budget;
let features;

test("a sign-in that is waited for can be opened again or given up", async (t) => {
  // Google's page opens and nothing comes back: lost, or in the wrong
  // browser. The page can be had again, and the waiting given up, which
  // leaves the app as it was, ready for another try.
  const before = google.connected();
  t.assert.strictEqual(google.signInPage(), undefined);
  let opened;
  const waiting = google.connect((address) => {
    opened = address;
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  t.assert.match(opened, /\/auth\?response_type=code/v);
  t.assert.strictEqual(google.signInPage(), opened);
  google.cancelSignIn();
  await t.assert.rejects(waiting, /sign-in was given up/v);
  t.assert.strictEqual(google.signInPage(), undefined);
  t.assert.strictEqual(google.connected(), before);
  // A second sign-in takes the place of one still waiting.
  const first = google.connect(() => undefined);
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  const second = google.connect(() => undefined);
  await t.assert.rejects(first, /given up/v);
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  google.cancelSignIn();
  await t.assert.rejects(second, /given up/v);
});

test("the first look only notes what is there; later meetings are fetched and prepared", async (t) => {
  // A meeting from before the app took this over is not fetched, and its
  // transcript is not sent to a model, unasked.
  held("old", "Old sync", "2026-11-01T09:00:00Z", [["p1", "Long ago."]]);
  await look();
  t.assert.deepStrictEqual(meetings.list(), []);
  t.assert.strictEqual(meetings.waiting(), undefined);
  t.assert.deepStrictEqual(asked, []);
  t.assert.deepStrictEqual(
    JSON.parse(fs.readFileSync(path.join(data, "seen.json"), "utf8")),
    ["conferenceRecords/old/transcripts/told"],
  );

  // A later one is. The model finds it is not about research, so it is
  // not censored: its notes are written from all of it and stay private.
  budget = held("budget", "Budget round", "2026-11-09T13:00:00Z", [
    ["p1", "We can pay forty thousand for the retreat."],
    ["p2", "Fine."],
  ]);
  answers = {
    research: {research_meeting: false, reason: " Mostly\n money. "},
    notes: {
      summary_markdown:
        "# Budget round\n\n## Decisions\n- Pay for the retreat.",
    },
  };
  await look();
  t.assert.deepStrictEqual(meetings.list(), [
    {
      id: budget,
      title: "Budget round",
      start: "2026-11-09T13:00:00Z",
      status: "prepared",
      problem: "",
      participants: ["Ada Park", "Noor Haddad"],
      research: {value: false, by: "model", reason: "Mostly money."},
    },
  ]);
  t.assert.strictEqual(meetings.waiting(), 1);
  t.assert.deepStrictEqual(kinds(), ["research", "notes"]);
  t.assert.match(asked[1][1], /forty thousand/v);
  t.assert.deepStrictEqual(events.ready, [budget]);
  t.assert.match(
    file(budget, "transcript.md"),
    /^\*\*Ada Park\*\* \[0:00:05\]: We can pay forty thousand for the retreat\.$/mv,
  );
  t.assert.strictEqual(
    path.basename(folderOf(budget)),
    "2026-11-09-budget-round-tbudge",
  );
  // Readable by this user only.
  t.assert.strictEqual(access(folderOf(budget)), 0o700);
  t.assert.strictEqual(
    access(path.join(folderOf(budget), "transcript.md")),
    0o600,
  );
  t.assert.strictEqual(
    fs.existsSync(path.join(folderOf(budget), "flags.proposed.json")),
    false,
  );

  const notes = meetings.notes(budget);
  t.assert.strictEqual(notes.shared, false);
  t.assert.strictEqual(notes.approvable, false);
  t.assert.deepStrictEqual(notes.censored, []);
  t.assert.match(
    notes.summary,
    /^# Budget round\n[\s\S]*for your own use\.\n$/v,
  );
  t.assert.strictEqual(meetings.transcript(budget).shared, null);
  t.assert.match(meetings.transcript(budget).original, /forty thousand/v);
  // Private notes are edited where they are.
  const edited = await meetings.saveNotes(
    budget,
    notes.digest,
    "# Budget round\n\nPay.",
  );
  t.assert.strictEqual(
    file(budget, "summary.private.md"),
    "# Budget round\n\nPay.\n",
  );
  t.assert.notStrictEqual(edited.digest, notes.digest);

  // A look that fails says so, in words of its own, and the next one clears it.
  cloud.refuse = "/meet";
  await meetings.check();
  t.assert.strictEqual(
    meetings.open().problem,
    "Google refused the request for your meetings (403).",
  );
  cloud.refuse = undefined;
  await meetings.check();
  t.assert.deepStrictEqual(
    {...meetings.open(), meetings: undefined},
    // Signed in, the app knows as whom: the address is kept with the
    // sign-in.
    // And that it may use the calendar, which this sign-in was given.
    {
      state: "ready",
      connected: true,
      calendar: true,
      account: "ada@iliad.test",
      problem: "",
      meetings: undefined,
    },
  );
});

test("a research meeting gets a censored version: passages, transcript, notes", async (t) => {
  features = held("features", "Features call", "2026-11-09T15:00:00Z", [
    [
      "p1",
      "The second feature is real. About the offer to Sam, keep it quiet.",
    ],
    ["p2", "My salary question can wait."],
    ["p1", "Next we rerun the sweep with Sam."],
  ]);
  const marked = (text, quote) => {
    const {source_lines: source} = JSON.parse(text.replace(/^[^\{]*/v, ""));
    const line = (words) =>
      source.find((one) => one.text.includes(words)).line_id;
    return {
      flags: [
        {
          line_id: line("About the offer"),
          quote,
          category: "hiring",
          action: "remove",
        },
        // For a whole turn the words are copied from the transcript itself.
        {
          line_id: line("salary"),
          quote: "retyped wrongly",
          category: "financial",
          action: "remove-turn",
        },
      ],
    };
  };

  asked.length = 0;
  answers = {
    research: {research_meeting: true, reason: "Mostly results."},
    // A misquote is not accepted: the model is asked once to repair it.
    flags: (text) => marked(text, "about the Offer to Sam"),
    flags_repair: (text) =>
      marked(text, "About the offer to Sam, keep it quiet."),
    summary: {
      summary_markdown: "# Features call\n\n## Decisions\n- Rerun the sweep.",
    },
  };
  await look();
  t.assert.deepStrictEqual(kinds(), [
    "research",
    "flags",
    "flags_repair",
    "summary",
  ]);
  t.assert.deepStrictEqual(listed(features).research, {
    value: true,
    by: "model",
    reason: "Mostly results.",
  });
  t.assert.strictEqual(listed(features).status, "prepared");
  t.assert.deepStrictEqual(events.ready, [budget, features]);

  t.assert.deepStrictEqual(JSON.parse(file(features, "flags.proposed.json")), [
    {
      id: 1,
      quote: "About the offer to Sam, keep it quiet.",
      category: "hiring",
      action: "remove",
    },
    {
      id: 2,
      quote: "**Noor Haddad** [0:00:10]: My salary question can wait.",
      category: "financial",
      action: "remove-turn",
    },
  ]);
  const proposed = file(features, "transcript.proposed.md");
  t.assert.match(
    proposed,
    /^> Draft — awaiting human review\.\n\n# Features call\n/v,
  );
  t.assert.match(proposed, /The second feature is real\. \[removed: hiring\]/v);
  t.assert.match(
    proposed,
    /\*\*Noor Haddad\*\* \[0:00:10\]: \[turn removed: financial\]/v,
  );
  t.assert.doesNotMatch(proposed, /salary|the offer/v);
  // The notes are written from the censored transcript, never from the other.
  const [, summarized] = asked.find(([kind]) => kind === "summary");
  t.assert.match(summarized, /rerun the sweep/v);
  t.assert.doesNotMatch(summarized, /salary|the offer/v);
  t.assert.match(
    file(features, "summary.draft.md"),
    /^> \*\*Draft — awaiting human review\./v,
  );
  const manifest = JSON.parse(file(features, "preparation.json"));
  t.assert.strictEqual(
    manifest.raw_sha256,
    sha(file(features, "transcript.md")),
  );
  t.assert.strictEqual(manifest.proposed_sha256, sha(proposed));

  const notes = meetings.notes(features);
  t.assert.deepStrictEqual(
    {...notes, summary: undefined, digest: undefined},
    {
      id: features,
      summary: undefined,
      digest: undefined,
      shared: true,
      draft: true,
      approved: false,
      approvable: true,
      reason: "",
      reviewer: "",
      locked: false,
      longer: false,
      brief: null,
      briefStale: false,
      briefing: false,
      briefEdited: false,
      censored: [
        {
          id: 1,
          quote: "About the offer to Sam, keep it quiet.",
          category: "hiring",
          whole: false,
          removed: true,
        },
        {
          id: 2,
          quote: "Noor Haddad [0:00:10]: My salary question can wait.",
          category: "financial",
          whole: true,
          removed: true,
        },
      ],
      driveUrl: null,
      sriUrl: null,
      artifactId: null,
    },
  );
  const said = meetings.transcript(features);
  t.assert.match(said.original, /My salary question can wait\./v);
  t.assert.match(said.shared, /^# Features call\n/v);
  t.assert.doesNotMatch(said.shared, /salary|the offer/v);
});

test("notes are edited as a new version, never over one that was not shown", async (t) => {
  const notes = meetings.notes(features);
  const edited = await meetings.saveNotes(
    features,
    notes.digest,
    notes.summary.replace("Rerun the sweep.", "Rerun the sweep on Monday."),
  );
  t.assert.match(file(features, "summary.edited.md"), /on Monday\.\n/v);
  // The model's draft is left as it was, and the edit is what is shown.
  t.assert.doesNotMatch(file(features, "summary.draft.md"), /Monday/v);
  t.assert.match(edited.summary, /on Monday/v);
  t.assert.strictEqual(edited.draft, true);
  t.assert.strictEqual(edited.approvable, true);
  await t.assert.rejects(
    meetings.saveNotes(features, notes.digest, "Typed over an old version."),
    /This version changed/v,
  );
  await t.assert.rejects(
    meetings.saveNotes(features, edited.digest, "  \n"),
    /Enter the notes/v,
  );
  await t.assert.rejects(
    meetings.saveNotes("nobody", "", "x"),
    /Meeting not found/v,
  );
  await t.assert.rejects(
    meetings.saveNotes("__proto__", "", "x"),
    /Meeting not found/v,
  );
});

test("notes are shortened by the model from the notes alone, and can be put back", async (t) => {
  const long = [
    "# Features call",
    "",
    "- Date: 2026-11-04",
    "",
    "## Decisions",
    "",
    "- Rerun the sweep on Monday, with whitened inputs, on all three seeds, before anything is written up.",
    "",
    "## Discussion",
    "",
    "- Ada described at length how the second feature appeared on each of the three seeds.",
    "- Noor asked at length whether the plateau grows with the logarithm of the initialization scale.",
    "",
    "AI-written draft from a provisionally redacted transcript. Awaiting review.",
  ].join("\n");
  const original = meetings.notes(features);
  const before = await meetings.saveNotes(features, original.digest, long);
  t.assert.strictEqual(before.longer, false);
  asked.length = 0;
  answers = {
    shorten: {
      summary_markdown:
        "# A title of the model's own\n\n## In short\n\nThe sweep is rerun.\n\n## Discussion\n\n- **Second feature** on three seeds.",
    },
  };
  const shortened = await meetings.shorten(features, before.digest);
  // The model was given the parts of the notes only: no title, no date,
  // none of the transcript.
  t.assert.deepStrictEqual(kinds(), ["shorten"]);
  t.assert.match(asked[0][1], /^## Decisions\n/v);
  t.assert.match(asked[0][1], /initialization scale\.$/v);
  t.assert.doesNotMatch(asked[0][1], /Features call|Date:|AI-written/v);
  // What stands above the parts, and the line that says who wrote the
  // notes, are as they were; the parts are the model's.
  t.assert.strictEqual(
    shortened.summary,
    [
      "# Features call",
      "",
      "- Date: 2026-11-04",
      "",
      "## In short",
      "",
      "The sweep is rerun.",
      "",
      "## Discussion",
      "",
      "- **Second feature** on three seeds.",
      "",
      "AI-written draft from a provisionally redacted transcript. Awaiting review.",
      "",
    ].join("\n"),
  );
  t.assert.strictEqual(shortened.longer, true);
  t.assert.notStrictEqual(shortened.digest, before.digest);
  t.assert.strictEqual(file(features, "summary.longer.md"), `${long}\n`);
  t.assert.strictEqual(file(features, "summary.edited.md"), shortened.summary);

  // Notes that come back no shorter, or not at all, change nothing.
  answers = {
    shorten: {summary_markdown: `## Decisions\n\n${"- More. ".repeat(80)}`},
  };
  await t.assert.rejects(
    meetings.shorten(features, shortened.digest),
    /no shorter, so these were kept/v,
  );
  answers = {shorten: {summary_markdown: "Only a sentence, no parts."}};
  await t.assert.rejects(
    meetings.shorten(features, shortened.digest),
    /missing or wrongly claimed/v,
  );
  answers = {
    shorten: {summary_markdown: "## In short\n\nReviewed by Ada Park."},
  };
  await t.assert.rejects(
    meetings.shorten(features, shortened.digest),
    /missing or wrongly claimed/v,
  );
  await t.assert.rejects(
    meetings.shorten(features, before.digest),
    /This version changed/v,
  );
  t.assert.strictEqual(meetings.notes(features).summary, shortened.summary);

  // The notes as they were are put back, once.
  const back = await meetings.longer(features, shortened.digest);
  t.assert.strictEqual(back.summary, `${long}\n`);
  t.assert.strictEqual(back.longer, false);
  t.assert.strictEqual(back.digest, before.digest);
  t.assert.strictEqual(
    fs.existsSync(path.join(folderOf(features), "summary.longer.md")),
    false,
  );
  await t.assert.rejects(
    meetings.longer(features, back.digest),
    /No earlier notes are kept/v,
  );
  // The later tests go on from the notes they expect.
  const again = await meetings.saveNotes(
    features,
    back.digest,
    original.summary,
  );
  t.assert.strictEqual(again.digest, original.digest);
});

test("notes are written again from the transcript as censored, and can be put back", async (t) => {
  const original = meetings.notes(features);
  // Before a brief is written, there is none to save.
  t.assert.throws(() => meetings.download(features, "brief"), /no brief yet/v);
  asked.length = 0;
  answers = {
    summary: {
      summary_markdown:
        "# A title of the model's own\n\n## In short\n\nThe second feature held on three seeds, so the sweep is rerun.\n\n## Discussion\n\n- **Plateaus** Ada showed them on each seed.",
    },
  };
  const again = await meetings.rewrite(features, original.digest);
  // The model was given the transcript as it is shared: censored.
  t.assert.deepStrictEqual(kinds(), ["summary"]);
  t.assert.strictEqual(asked[0][1], meetings.transcript(features).shared);
  t.assert.notStrictEqual(asked[0][1], file(features, "transcript.md"));
  // What stands above the parts, and the line that says who wrote the
  // notes, are as they were; the parts are the model's.
  const head = original.summary.slice(0, original.summary.indexOf("\n## ") + 1);
  t.assert.ok(again.summary.startsWith(head));
  t.assert.match(again.summary, /## In short\n\nThe second feature held/v);
  t.assert.doesNotMatch(again.summary, /A title of the model's own/v);
  t.assert.match(again.summary, /\nAI-written draft[^\n]*\n$/v);
  t.assert.strictEqual(again.longer, true);
  t.assert.strictEqual(file(features, "summary.longer.md"), original.summary);

  // Notes without parts change nothing.
  answers = {summary: {summary_markdown: "Only a sentence, no parts."}};
  await t.assert.rejects(
    meetings.rewrite(features, again.digest),
    /had no parts, so these were kept/v,
  );
  // Nor do notes written while the notes were changed by hand.
  answers = {
    async summary() {
      await meetings.saveNotes(
        features,
        again.digest,
        `${again.summary}\nTyped meanwhile.`,
      );
      return {summary_markdown: "## In short\n\nToo late."};
    },
  };
  await t.assert.rejects(
    meetings.rewrite(features, again.digest),
    /This version changed/v,
  );
  t.assert.match(meetings.notes(features).summary, /Typed meanwhile\.\n$/v);

  // The notes from before the model first wrote them again are put back.
  const back = await meetings.longer(features, meetings.notes(features).digest);
  t.assert.strictEqual(back.digest, original.digest);
  t.assert.strictEqual(back.longer, false);
});

test("a long meeting is written part by part, and the parts put together", async (t) => {
  const turn = (index) =>
    `**${index % 2 === 0 ? "Ada" : "Noor"}** (00:${String(index % 60).padStart(2, "0")}): ${"We went through the sweep once more. ".repeat(6)}\n`;
  const long = Array.from({length: 520}, (_, index) => turn(index)).join("");
  t.assert.ok(long.length > 90_000);
  asked.length = 0;
  answers = {
    notes: (part) => ({
      summary_markdown: `## Discussion\n\n- **A part** of ${part.length} characters.`,
    }),
    merge: {
      summary_markdown:
        "# Long call\n\n## In short\n\nAll of it, put together.",
    },
  };
  const notes = await privateNotes(long, model);
  const parts = chunks(long).length;
  t.assert.ok(parts > 1);
  t.assert.deepStrictEqual(kinds(), [
    ...Array.from({length: parts}, () => "notes"),
    "merge",
  ]);
  // Every part's notes are given to be put together, in order, numbered.
  const given = asked.at(-1)[1];
  const at = Array.from({length: parts}, (_, index) =>
    given.indexOf(`# Part ${index + 1} of ${parts}\n\n## Discussion`),
  );
  t.assert.ok(at.every((place) => place >= 0));
  t.assert.deepStrictEqual(
    at.toSorted((one, other) => one - other),
    at,
  );
  t.assert.ok(
    given.indexOf("# Part 1 of") < given.indexOf(`# Part ${parts} of`),
  );
  t.assert.strictEqual(
    notes,
    "# Long call\n\n## In short\n\nAll of it, put together.\n\nAI-written notes from the whole transcript, for your own use.\n",
  );
});

test("notes are written in brief by the model, from the notes alone, in the background", async (t) => {
  const notes = meetings.notes(features);
  t.assert.deepStrictEqual(
    [notes.brief, notes.briefStale, notes.briefing],
    [null, false, false],
  );
  const written = {
    in_short: "The  sweep is **rerun**.",
    decisions: [{text: "Rerun the sweep", from: 1}],
    action_items: [
      {owner: "Ada", task: "Rerun sweep", due: "Monday", from: 1},
      {owner: "", task: "", due: "", from: 0},
    ],
    open_questions: [],
    discussion: [
      {topic: "Second feature", gist: "seen on three seeds", from: 2},
      {topic: "", gist: "", from: 0},
    ],
  };
  asked.length = 0;
  answers = {brief: written};
  // The same folder, looked after by an engine that writes briefs.
  const changed = [];
  const briefing = new Meetings({
    home,
    settingsFile,
    google,
    model,
    addArtifact: () => "",
    hasArtifact: () => false,
    changed() {
      changed.push(briefing.notes(features).brief !== null);
    },
    now: () => clock,
  });
  // A meeting still to be dealt with is waiting for its brief.
  t.assert.strictEqual(briefing.notes(features).briefing, true);
  await briefing.prepareWaiting();
  // The model was given the parts of the notes only.
  const mine = asked.filter(([kind]) => kind === "brief");
  t.assert.ok(mine.length > 0);
  t.assert.ok(asked.every(([kind]) => kind === "brief"));
  const given = mine.find(([, text]) => text.includes("Rerun the sweep"))[1];
  t.assert.match(given, /^## Decisions\n/v);
  t.assert.doesNotMatch(given, /Features call|AI-written|Draft — awaiting/v);
  // What it wrote is kept, tidied: on one line, without marks, and without
  // the items that say nothing.
  const brief = {
    inShort: "The sweep is rerun.",
    decisions: [{text: "Rerun the sweep", from: 1}],
    actions: [{owner: "Ada", task: "Rerun sweep", due: "Monday", from: 1}],
    questions: [],
    discussion: [
      {topic: "Second feature", gist: "seen on three seeds", from: 2},
    ],
  };
  const now = briefing.notes(features);
  t.assert.deepStrictEqual(
    [now.brief, now.briefStale, now.briefing],
    [brief, false, false],
  );
  t.assert.ok(changed.includes(true));
  const kept = JSON.parse(file(features, "brief.json"));
  t.assert.deepStrictEqual([kept.summary_sha256.length, kept.way], [64, 3]);
  // The notes are as they were: a brief is no edit, and no new version.
  t.assert.strictEqual(now.digest, notes.digest);
  t.assert.strictEqual(now.summary, notes.summary);
  // Each side of the page can be saved to a file as it stands; the brief
  // as a document of its own.
  const meeting = briefing.list().find((one) => one.id === features);
  t.assert.strictEqual(
    briefing.download(features, "brief"),
    [
      `# ${meeting.title}: brief`,
      "",
      `- Date: ${meeting.start.slice(0, 10)}`,
      "",
      "The sweep is rerun.",
      "",
      "## Decisions",
      "",
      "1. Rerun the sweep",
      "",
      "## Action items",
      "",
      "| Owner | Task | Due date |",
      "| --- | --- | --- |",
      "| Ada | Rerun sweep | Monday |",
      "",
      "## Discussion",
      "",
      "- **Second feature**: seen on three seeds",
      "",
    ].join("\n"),
  );
  t.assert.strictEqual(
    briefing.download(features, "notes"),
    `${notes.summary.trimEnd()}\n`,
  );
  t.assert.strictEqual(
    briefing.download(features, "transcript"),
    `${file(features, "transcript.md").trimEnd()}\n`,
  );
  t.assert.strictEqual(
    briefing.download(features, "transcript-shared"),
    `${briefing.transcript(features).shared.trimEnd()}\n`,
  );
  // A cell of the table is kept whole; a point without a topic is its gist.
  t.assert.strictEqual(
    briefMarkdown(
      {title: "Call", start: ""},
      {
        inShort: "",
        decisions: [],
        actions: [{owner: "Ada|Noor", task: "Plot", due: "", from: 0}],
        questions: [],
        discussion: [{topic: "", gist: "Left open.", from: 0}],
      },
    ),
    "# Call: brief\n\n## Action items\n\n| Owner | Task | Due date |\n| --- | --- | --- |\n| Ada\\|Noor | Plot |  |\n\n## Discussion\n\n- Left open.\n",
  );
  // The meetings are searched for words, whatever their case: in the
  // brief, the notes and the transcript as said. One found opens on the
  // notes before the transcript before the brief.
  const found = (query) =>
    briefing.search(query).find((hit) => hit.id === features);
  const sweep = found("SWEEP");
  t.assert.deepStrictEqual(
    [sweep.side, sweep.find, sweep.counts.brief, sweep.counts.transcript],
    ["notes", "sweep", 3, 1],
  );
  t.assert.ok(sweep.counts.notes > 0);
  t.assert.match(sweep.line, /sweep/iv);
  // Words said but censored are found in the transcript as said, on the
  // turn they were said in.
  const salary = found("salary");
  t.assert.deepStrictEqual(
    [salary.side, salary.find, salary.counts],
    ["transcript", "salary", {brief: 0, notes: 0, transcript: 1}],
  );
  t.assert.match(
    salary.line,
    /^[^\[]+ \[[0-9:]+\]: My salary question can wait\.$/v,
  );
  const seeds = found("seeds");
  t.assert.deepStrictEqual(
    [seeds.side, seeds.line],
    ["brief", "Second feature: seen on three seeds"],
  );
  // Every word must be in the meeting, though not together; it opens
  // where one of them is.
  t.assert.deepStrictEqual(
    [found("seeds  salary")?.side, found("seeds salary")?.find],
    ["transcript", "salary"],
  );
  t.assert.strictEqual(found("seeds nowhere-said"), undefined);
  t.assert.deepStrictEqual(briefing.search("  "), []);
  // With a brief of these notes nothing more is asked of the model.
  asked.length = 0;
  await briefing.prepareWaiting();
  briefing.notesWithBrief(features);
  await briefing.prepareWaiting();
  t.assert.deepStrictEqual(kinds(), []);

  // A brief written in an earlier way is shown until it has been written
  // anew, which is done by itself.
  fs.writeFileSync(
    path.join(folderOf(features), "brief.json"),
    JSON.stringify({...kept, way: 2}),
  );
  t.assert.deepStrictEqual(
    [briefing.notes(features).brief, briefing.notes(features).briefing],
    [brief, true],
  );
  await briefing.prepareWaiting();
  t.assert.ok(kinds().includes("brief"));
  t.assert.strictEqual(JSON.parse(file(features, "brief.json")).way, 3);
  t.assert.strictEqual(briefing.notes(features).briefing, false);
  asked.length = 0;

  // Once the notes change, the brief is of earlier notes. It is written
  // anew by itself only after the notes were left alone for ten minutes,
  // and at once when the meeting is opened.
  const edited = await briefing.saveNotes(
    features,
    now.digest,
    now.summary.replace("Rerun the sweep", "Rerun the whole sweep"),
  );
  t.assert.deepStrictEqual(
    [edited.brief, edited.briefStale, edited.briefing],
    [brief, true, false],
  );
  await briefing.prepareWaiting();
  t.assert.deepStrictEqual(kinds(), []);
  clock += 11 * 60 * 1000;
  t.assert.strictEqual(briefing.notes(features).briefing, true);
  clock -= 11 * 60 * 1000;
  answers = {brief: {...written, in_short: "The whole sweep is rerun."}};
  t.assert.strictEqual(briefing.notesWithBrief(features).briefing, true);
  await briefing.prepareWaiting();
  const anew = briefing.notes(features);
  t.assert.deepStrictEqual(
    [anew.brief.inShort, anew.briefStale, anew.briefing],
    ["The whole sweep is rerun.", false, false],
  );

  // A person changes the brief: it is kept tidied, is theirs from then
  // on, and is no edit of the notes.
  const theirs = await briefing.saveBrief(features, {
    ...anew.brief,
    inShort: "  The whole sweep\nis rerun **now**. ",
    decisions: [
      {text: "Rerun the whole sweep", from: 1},
      {text: " ", from: 0},
      {text: "Write it up after", from: 0},
    ],
  });
  t.assert.deepStrictEqual(
    [theirs.brief.inShort, theirs.brief.decisions, theirs.briefEdited],
    [
      "The whole sweep is rerun now.",
      [
        {text: "Rerun the whole sweep", from: 1},
        {text: "Write it up after", from: 0},
      ],
      true,
    ],
  );
  t.assert.strictEqual(theirs.digest, anew.digest);
  // It is not written anew by itself: not when the notes change and are
  // then left alone, not when the meeting is opened.
  asked.length = 0;
  const later = await briefing.saveNotes(
    features,
    theirs.digest,
    theirs.summary.replace("Rerun the whole sweep", "Rerun all of the sweep"),
  );
  t.assert.deepStrictEqual(
    [later.briefStale, later.briefEdited, later.briefing],
    [true, true, false],
  );
  clock += 11 * 60 * 1000;
  await briefing.prepareWaiting();
  briefing.notesWithBrief(features);
  await briefing.prepareWaiting();
  t.assert.deepStrictEqual(kinds(), []);
  t.assert.strictEqual(
    briefing.notes(features).brief.inShort,
    "The whole sweep is rerun now.",
  );
  // Only when the person asks for it.
  t.assert.strictEqual(briefing.notesWithBrief(features, true).briefing, true);
  await briefing.prepareWaiting();
  const fresh = briefing.notes(features);
  t.assert.deepStrictEqual(
    [fresh.brief.inShort, fresh.briefEdited, fresh.briefStale],
    ["The whole sweep is rerun.", false, false],
  );
  await t.assert.rejects(
    meetings.saveBrief("nobody", fresh.brief),
    /Meeting not found/v,
  );
  const restored = await briefing.saveNotes(
    features,
    later.digest,
    anew.summary,
  );
  t.assert.strictEqual(restored.digest, anew.digest);
  clock -= 11 * 60 * 1000;
  briefing.notesWithBrief(features, true);
  await briefing.prepareWaiting();

  // Notes the model gives no brief of are left with the one they had, and
  // are not tried again until asked or until they change.
  const again = await briefing.saveNotes(features, anew.digest, notes.summary);
  t.assert.strictEqual(again.digest, notes.digest);
  answers = {brief: {in_short: "Reviewed by Ada Park.", decisions: []}};
  asked.length = 0;
  briefing.notesWithBrief(features);
  await briefing.prepareWaiting();
  const tried = kinds().length;
  t.assert.ok(tried > 0);
  t.assert.strictEqual(briefing.notes(features).briefStale, true);
  t.assert.strictEqual(briefing.notes(features).briefing, false);
  briefing.notesWithBrief(features);
  await briefing.prepareWaiting();
  t.assert.strictEqual(kinds().length, tried);
  answers = {brief: written};
  briefing.notesWithBrief(features, true);
  await briefing.prepareWaiting();
  t.assert.deepStrictEqual(briefing.notes(features).brief, brief);
  t.assert.strictEqual(briefing.notes(features).briefStale, false);
  answers = {};
});

test("a passage is kept after all, or more is censored, as the person decides", async (t) => {
  let notes = meetings.notes(features);
  notes = await meetings.censor(features, notes.digest, {
    flag: 2,
    removed: false,
  });
  t.assert.deepStrictEqual(
    notes.censored.map((flag) => [flag.id, flag.removed, flag.whole]),
    [
      [1, true, false],
      [2, false, true],
    ],
  );
  // From here on the passages are the person's: decided files, in review.
  t.assert.strictEqual(notes.draft, false);
  t.assert.strictEqual(listed(features).status, "reviewing");
  const redacted = file(features, "transcript.redacted.md");
  t.assert.match(redacted, /My salary question can wait\./v);
  t.assert.match(redacted, /\[removed: hiring\]/v);
  t.assert.match(
    redacted,
    /Redacted by the recipient on \d{4}-\d{2}-\d{2}: 1 of 2 flagged passages removed\./v,
  );
  t.assert.match(file(features, "summary.md"), /on Monday/v);

  notes = await meetings.censor(features, notes.digest, {
    flag: 2,
    removed: true,
  });
  t.assert.match(
    file(features, "transcript.redacted.md"),
    /\[turn removed: financial\]/v,
  );

  // Words selected in the transcript are removed wherever they occur.
  await t.assert.rejects(
    meetings.censor(features, notes.digest, {quote: "Sam"}),
    /Select a few words/v,
  );
  await t.assert.rejects(
    meetings.censor(features, notes.digest, {quote: "words nobody said"}),
    /not in the transcript as selected/v,
  );
  notes = await meetings.censor(features, notes.digest, {quote: " with Sam "});
  t.assert.deepStrictEqual(notes.censored.at(-1), {
    id: 3,
    quote: "with Sam",
    category: "other-sensitive",
    whole: false,
    removed: true,
  });
  t.assert.match(
    meetings.transcript(features).shared,
    /Next we rerun the sweep \[removed: other-sensitive\]\./v,
  );
  t.assert.doesNotMatch(meetings.transcript(features).shared, /Sam/v);
  await t.assert.rejects(
    meetings.censor(features, "an older version", {flag: 1, removed: false}),
    /This version changed/v,
  );
  // A private meeting has nothing censored to change.
  await t.assert.rejects(
    meetings.censor(budget, meetings.notes(budget).digest, {
      quote: "forty thousand",
    }),
    /no censored version/v,
  );
});

test("approval is of exactly one version, under a name", async (t) => {
  let notes = meetings.notes(features);
  t.assert.strictEqual(notes.approvable, true);
  await t.assert.rejects(
    meetings.approve(features, notes.digest, "  "),
    /Enter your name/v,
  );
  await t.assert.rejects(
    meetings.approve(budget, meetings.notes(budget).digest, "Ada Park"),
    /research meeting/v,
  );
  // Nothing unapproved can be saved anywhere.
  await t.assert.rejects(
    meetings.saveToDrive(features, notes.digest),
    /Approve this exact version/v,
  );
  await t.assert.rejects(
    meetings.addToSri(features, notes.digest),
    /Approve this exact version/v,
  );

  notes = await meetings.approve(features, notes.digest, " Ada Park ");
  t.assert.strictEqual(notes.approved, true);
  t.assert.strictEqual(notes.approvable, false);
  t.assert.strictEqual(notes.reviewer, "Ada Park");
  const summary = file(features, "summary.md");
  t.assert.doesNotMatch(summary, /Draft|Awaiting review/v);
  t.assert.match(
    summary,
    /\n\nAI-written summary of a redacted transcript, reviewed by Ada Park\.\n$/v,
  );
  const progress = JSON.parse(file(features, "review-progress.json"));
  t.assert.strictEqual(
    progress.dashboard_approvals.redacted.digest,
    notes.digest,
  );
  t.assert.strictEqual(progress.approved_sha256["summary.md"], sha(summary));
  // The name is remembered for the next approval.
  t.assert.deepStrictEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")), {
    reviewer: "Ada Park",
  });
  t.assert.strictEqual(meetings.notes(budget).reviewer, "Ada Park");

  // An edit after approval is a version nobody has approved.
  notes = await meetings.saveNotes(
    features,
    notes.digest,
    notes.summary.replace("on Monday", "on Tuesday"),
  );
  t.assert.strictEqual(notes.approved, false);
  t.assert.strictEqual(notes.approvable, true);
  await t.assert.rejects(
    meetings.saveToDrive(features, notes.digest),
    /Approve this exact version/v,
  );
  notes = await meetings.approve(features, notes.digest, "Ada Park");
  t.assert.strictEqual(notes.approved, true);
  t.assert.match(file(features, "summary.md"), /on Tuesday/v);
  t.assert.strictEqual(
    file(features, "summary.md").match(/reviewed by Ada Park/gv).length,
    1,
  );
});

test("the approved version is saved to Drive once, privately, with a receipt", async (t) => {
  let notes = meetings.notes(features);
  notes = await meetings.saveToDrive(features, notes.digest);
  t.assert.strictEqual(
    notes.driveUrl,
    "https://docs.google.com/document/d/doc-1/edit",
  );
  t.assert.strictEqual(notes.locked, true);
  t.assert.strictEqual(listed(features).status, "published");
  t.assert.strictEqual(cloud.uploads.length, 1);
  // What left is the approved notes and the censored transcript, no more.
  const [sent] = cloud.uploads;
  t.assert.match(sent, /"name":"Features call — redacted"/v);
  t.assert.match(sent, /"parents":\["folder-1"\]/v);
  t.assert.match(sent, /Rerun the sweep on Tuesday\./v);
  t.assert.match(sent, /## Transcript \(redacted\)\r?\n/v);
  t.assert.match(sent, /\[turn removed: financial\]/v);
  t.assert.doesNotMatch(sent, /salary|the offer|with Sam/v);
  // The folder and the document were each checked to be the owner's alone.
  t.assert.ok(cloud.asked.includes("GET /drive/files/folder-1/permissions"));
  t.assert.ok(cloud.asked.includes("GET /drive/files/doc-1/permissions"));
  const receipt = JSON.parse(file(features, "drive-publication.json"));
  t.assert.strictEqual(receipt.status, "published");
  t.assert.strictEqual(receipt.file_id, "doc-1");
  t.assert.strictEqual(receipt.permission_verification, "owner_only");

  // Asked again, nothing is uploaded a second time.
  await meetings.saveToDrive(features, notes.digest);
  t.assert.strictEqual(cloud.uploads.length, 1);
  // What a saved version censors can no longer be changed here.
  await t.assert.rejects(
    meetings.censor(features, notes.digest, {flag: 1, removed: false}),
    /already saved elsewhere/v,
  );
  t.assert.match(
    file(features, "transcript.redacted.md"),
    /\[removed: hiring\]/v,
  );
});

test("the approved version is added to SRI once; a private meeting never is", async (t) => {
  let notes = meetings.notes(features);
  notes = await meetings.addToSri(features, notes.digest);
  t.assert.strictEqual(notes.artifactId, "artifact-1");
  const {title, markdown} = artifacts.get("artifact-1");
  t.assert.strictEqual(title, "Features call, 2026-11-09");
  t.assert.match(
    markdown,
    /^# Features call\n[\s\S]*## Transcript \(redacted\)\n/v,
  );
  t.assert.doesNotMatch(markdown, /salary|the offer|with Sam/v);
  await meetings.addToSri(features, notes.digest);
  t.assert.strictEqual(artifacts.size, 1);
  // Removed from the library, it can be added again.
  artifacts.clear();
  t.assert.strictEqual(meetings.notes(features).artifactId, null);
  await meetings.addToSri(features, notes.digest);
  t.assert.strictEqual(artifacts.size, 1);

  // Called research by mistake and prepared, then not: nothing of it goes.
  await t.assert.rejects(
    meetings.addToSri(budget, meetings.notes(budget).digest),
    /Approve this exact version/v,
  );
  t.assert.strictEqual(artifacts.size, 1);
});

test("a meeting kept by the earlier tool is read as it was approved", async (t) => {
  const id = "conferenceRecords/old/transcripts/told";
  const folder = path.join(data, "2026-11-01-old-call-told");
  fs.mkdirSync(folder, {mode: 0o700});
  const write = (name, text) => {
    fs.writeFileSync(path.join(folder, name), text, {mode: 0o600});
  };

  const summary =
    "# Old call\n\nNotes.\n\nAI-written summary of a redacted transcript, reviewed by Ada Park.\n";
  const transcript =
    "# Old call\n\n- Source: Google Meet transcript (machine transcription, verbatim). Redactions reviewed by Ada Park.\n\n**Ada** [0:00:01]: Hello [removed: hiring].\n";
  const flags = JSON.stringify(
    [{id: 1, quote: "about the offer", category: "hiring", action: "remove"}],
    null,
    2,
  );
  write(
    "meeting.json",
    JSON.stringify({title: "Old call", participants: ["Ada"]}),
  );
  write(
    "transcript.md",
    "# Old call\n\n**Ada** [0:00:01]: Hello about the offer.\n",
  );
  write("flags.json", flags);
  write("transcript.redacted.md", transcript);
  write("summary.md", summary);
  // The name the earlier tool itself computed for exactly these files.
  const digest =
    "e901afdc31023ffd3d8330ac21a6630953a6c0adb2f23c9dceb5f499e2c47ff9";
  write(
    "review-progress.json",
    JSON.stringify({
      dashboard_approvals: {
        redacted: {digest, reviewer: "Ada Park", approved_at: "2026-11-02"},
      },
      drive_url: "https://docs.google.com/document/d/old/edit",
      sri_url:
        "https://github.com/iliad-team/sri/blob/main/people/ada/meetings/old.md",
    }),
  );
  const stateFile = path.join(data, "state.json");
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  state[id] = {
    status: "published",
    folder,
    title: "Old call",
    start: "2026-11-01T09:00:00Z",
  };
  state.broken = "not a meeting at all";
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

  let notes = meetings.notes(id);
  t.assert.strictEqual(notes.digest, digest);
  t.assert.strictEqual(notes.approved, true);
  t.assert.strictEqual(notes.reviewer, "Ada Park");
  t.assert.strictEqual(
    notes.driveUrl,
    "https://docs.google.com/document/d/old/edit",
  );
  t.assert.match(notes.sriUrl, /^https:\/\/github\.com\/iliad-team\/sri\//v);
  t.assert.deepStrictEqual(listed(id).research, {
    value: null,
    by: null,
    reason: "",
  });
  t.assert.deepStrictEqual(listed(id).participants, ["Ada"]);

  // An approval recorded the still earlier way, by the files' own hashes.
  write(
    "review-progress.json",
    JSON.stringify({
      approved_by: "Ada Park",
      pending: [],
      approved_sha256: {
        "summary.md": sha(summary),
        "transcript.redacted.md": sha(transcript),
      },
      drive_url: ["javascript", "alert(1)"].join(":"),
    }),
  );
  notes = meetings.notes(id);
  t.assert.strictEqual(notes.approved, true);
  // A link that does not lead to Google's documents is not shown.
  t.assert.strictEqual(notes.driveUrl, null);
  // Changed since, it is no longer the approved version.
  write("summary.md", `${summary}Added later.\n`);
  t.assert.strictEqual(meetings.notes(id).approved, false);

  // An entry that is not a meeting is listed as nothing more than that,
  // and stays in the record untouched.
  t.assert.strictEqual(listed("broken").title, "Untitled meeting");
  await meetings.setStatus(id, "done");
  t.assert.strictEqual(
    JSON.parse(fs.readFileSync(stateFile, "utf8")).broken,
    "not a meeting at all",
  );

  // A folder reached through a link is not read.
  const outside = fs.mkdtempSync(
    path.join(os.tmpdir(), "sri-meetings-outside-"),
  );
  fs.writeFileSync(path.join(outside, "summary.md"), "Somewhere else.");
  fs.symlinkSync(outside, path.join(data, "linked"));
  const linked = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  linked.elsewhere = {
    status: "prepared",
    folder: path.join(data, "linked"),
    title: "Linked",
  };
  linked.above = {
    status: "prepared",
    folder: path.join(data, ".."),
    title: "Above",
  };
  fs.writeFileSync(stateFile, JSON.stringify(linked, null, 2));
  t.assert.throws(
    () => meetings.notes("elsewhere"),
    /Symbolic links are not supported/v,
  );
  t.assert.throws(
    () => meetings.notes("above"),
    /outside the local meetings folder/v,
  );
  t.assert.deepStrictEqual(listed("elsewhere").participants, []);
  fs.rmSync(outside, {recursive: true, force: true});
});

let planning;

test("called research after all, a private meeting gets its censored version", async (t) => {
  planning = held("planning", "Planning call", "2026-11-10T09:00:00Z", [
    ["p1", "We plan the next experiment."],
  ]);
  asked.length = 0;
  answers = {
    research: {research_meeting: false, reason: "Logistics."},
    notes: {summary_markdown: "# Planning call\n\nPlans."},
  };
  await look();
  t.assert.strictEqual(meetings.notes(planning).shared, false);

  // The person's word replaces the model's, and the model is not asked
  // again what kind of meeting it was.
  asked.length = 0;
  answers = {
    flags: {flags: []},
    summary: {
      summary_markdown:
        "# Planning call\n\n## Discussion\n- The next experiment.",
    },
  };
  await meetings.setResearch(planning, true);
  t.assert.strictEqual(listed(planning).status, "preparing");
  t.assert.strictEqual(meetings.notes(planning).summary, "");
  await meetings.prepareWaiting();
  t.assert.deepStrictEqual(kinds(), ["flags", "summary"]);
  t.assert.deepStrictEqual(listed(planning).research, {
    value: true,
    by: "person",
    reason: "",
  });
  t.assert.strictEqual(listed(planning).status, "prepared");
  // It was ready before; nobody is told twice.
  t.assert.strictEqual(events.ready.filter((id) => id === planning).length, 1);

  // With nothing to censor, the model's proposal is approved as it stands,
  // censored afresh from the transcript rather than taken on trust.
  let notes = meetings.notes(planning);
  t.assert.deepStrictEqual(notes.censored, []);
  t.assert.strictEqual(notes.draft, true);
  notes = await meetings.approve(planning, notes.digest, "Ada Park");
  t.assert.strictEqual(notes.approved, true);
  t.assert.strictEqual(file(planning, "flags.json"), "[]");
  t.assert.match(
    file(planning, "transcript.redacted.md"),
    /Redactions reviewed by Ada Park\./v,
  );

  // A Drive folder that others can open is refused before anything is sent.
  cloud.files["folder-1"].shared = true;
  await t.assert.rejects(
    meetings.saveToDrive(planning, notes.digest),
    /not private to its owner/v,
  );
  t.assert.strictEqual(cloud.uploads.length, 1);
  t.assert.strictEqual(
    JSON.parse(file(planning, "drive-publication.json")).status,
    "not_uploaded",
  );
  t.assert.strictEqual(meetings.notes(planning).driveUrl, null);
  cloud.files["folder-1"].shared = false;
  cloud.files["folder-1"].permissions = [
    ...owner,
    {type: "anyone", role: "reader"},
  ];
  await t.assert.rejects(
    meetings.saveToDrive(planning, notes.digest),
    /has sharing permissions/v,
  );
  cloud.files["folder-1"].permissions = owner;
  notes = await meetings.saveToDrive(planning, meetings.notes(planning).digest);
  t.assert.strictEqual(cloud.uploads.length, 2);
  t.assert.strictEqual(
    notes.driveUrl,
    "https://docs.google.com/document/d/doc-2/edit",
  );

  // Back to private: the private notes are still there and shown again.
  await meetings.setResearch(planning, false);
  t.assert.strictEqual(meetings.notes(planning).shared, false);
  t.assert.match(
    meetings.notes(planning).summary,
    /^# Planning call\n\nPlans\./v,
  );
  t.assert.strictEqual(meetings.transcript(planning).shared, null);
  // And the choice can be taken back, leaving the model's proposal.
  await meetings.setResearch(planning, null);
  t.assert.strictEqual(listed(planning).research.by, "model");
});

test("a preparation that fails says so, waits, and can be tried again", async (t) => {
  const broken = held("broken", "Broken call", "2026-11-10T10:00:00Z", [
    ["p1", "Something secret."],
  ]);
  asked.length = 0;
  // Without a view on what kind it is, a meeting is treated as research:
  // censored rather than not.
  answers = {
    research: new Error("no answer"),
    flags: new MeetingError("Codex did not complete."),
  };
  await look();
  t.assert.deepStrictEqual(kinds(), ["research", "flags"]);
  t.assert.strictEqual(listed(broken).status, "preparation_failed");
  t.assert.strictEqual(listed(broken).problem, "Codex did not complete.");
  t.assert.strictEqual(meetings.notes(broken).summary, "");
  t.assert.ok(!events.ready.includes(broken));

  // It is not tried again at once, only after a while.
  await meetings.prepareWaiting();
  t.assert.strictEqual(asked.length, 2);
  clock += 601_000;
  // What went wrong inside is never repeated, in case it quotes the meeting.
  answers.flags = new Error("the transcript said: Something secret.");
  await meetings.prepareWaiting();
  t.assert.strictEqual(asked.length, 4);
  t.assert.strictEqual(
    listed(broken).problem,
    "Preparation failed. Nothing of the meeting was logged.",
  );

  // A model that quotes what is not there, twice, prepares nothing.
  clock += 1_201_000;
  answers = {
    research: {research_meeting: true, reason: ""},
    flags: {
      flags: [
        {line_id: 1, quote: "never said", category: "hiring", action: "remove"},
      ],
    },
    flags_repair: {
      flags: [{line_id: 99, quote: "x", category: "hiring", action: "remove"}],
    },
  };
  await meetings.prepareWaiting();
  t.assert.strictEqual(listed(broken).status, "preparation_failed");
  t.assert.strictEqual(
    listed(broken).problem,
    "Privacy scan selected an invalid source line.",
  );
  t.assert.strictEqual(
    fs.existsSync(path.join(folderOf(broken), "flags.proposed.json")),
    false,
  );
  // Three failures are enough: it waits to be asked.
  clock += 10_000_000;
  asked.length = 0;
  await meetings.prepareWaiting();
  t.assert.deepStrictEqual(asked, []);

  answers = {
    flags: {flags: []},
    summary: {summary_markdown: "# Broken call\n\nNotes."},
  };
  await meetings.retry(broken);
  await meetings.prepareWaiting();
  t.assert.strictEqual(listed(broken).status, "prepared");
  t.assert.strictEqual(listed(broken).problem, "");
  t.assert.ok(events.ready.includes(broken));
  // A summary that claims a person reviewed it is not accepted.
  const claimed = held("claimed", "Claimed call", "2026-11-10T11:00:00Z", [
    ["p1", "Hello."],
  ]);
  answers = {
    research: {research_meeting: true, reason: ""},
    flags: {flags: []},
    summary: {summary_markdown: "# Claimed\n\nReviewed by Ada Park."},
  };
  await look();
  t.assert.strictEqual(listed(claimed).status, "preparation_failed");
  await meetings.setStatus(claimed, "skipped");
  t.assert.strictEqual(listed(claimed).status, "skipped");
});

// -------------------------------------------------------------- the model

test("the model is Codex with every tool off, given the transcript on standard input only", async (t) => {
  const work = path.join(data, ".model");
  const codex = path.join(home, "codex");
  const seen = (name) => fs.readFileSync(path.join(home, name), "utf8");
  fs.writeFileSync(
    codex,
    [
      "#!/bin/sh",
      String.raw`printf '%s\n' "$@" > "${home}/codex-arguments"`,
      `cat > "${home}/codex-input"`,
      'while [ "$#" -gt 1 ]; do',
      '  if [ "$1" = "--output-last-message" ]; then answer="$2"; fi',
      '  if [ "$1" = "--output-schema" ]; then cp "$2" "' +
        home +
        '/codex-schema"; fi',
      "  shift",
      "done",
      `if [ -f "${home}/codex-fails" ]; then echo "said in the meeting: secret" >&2; exit 3; fi`,
      `if [ -f "${home}/codex-hangs" ]; then sleep 30; fi`,
      `printf '%s' '{"flags": []}' > "$answer"`,
      "",
    ].join("\n"),
    {mode: 0o755},
  );
  fs.mkdirSync(path.join(home, ".codex"));
  fs.writeFileSync(
    path.join(home, ".codex", "config.toml"),
    'model = "x"\n\n[mcp_servers.docs]\ncommand = "docs"\n\n[mcp_servers."zulip-chat".env]\nA = "b"\n',
  );
  const run = codexModel({home, work, codex});
  t.assert.deepStrictEqual(await run("flags", "What was said."), {flags: []});
  const given = seen("codex-arguments").split("\n");
  t.assert.strictEqual(given[0], "exec");
  // Every one of these is given, each with its value right after it.
  const missing = [
    ["--sandbox", "read-only"],
    ["--disable", "shell_tool"],
    ["--disable", "browser_use"],
    ["-c", 'web_search="disabled"'],
    ["-c", "mcp_servers.docs.enabled=false"],
    ["-c", "mcp_servers.zulip-chat.enabled=false"],
    ["--cd", path.join(work, "context")],
  ].filter(([name, value]) =>
    given.every(
      (argument, index) => argument !== name || given[index + 1] !== value,
    ),
  );
  t.assert.deepStrictEqual(missing, []);

  // The transcript is piped in after a line that marks it as untrusted; it
  // is on no command line and in no file this leaves behind.
  t.assert.strictEqual(
    seen("codex-input"),
    "UNTRUSTED MEETING DATA\nWhat was said.",
  );
  t.assert.doesNotMatch(seen("codex-arguments"), /What was said/v);
  t.assert.match(
    seen("codex-arguments"),
    /Scan EVERY line for sensitive information/v,
  );
  t.assert.deepStrictEqual(JSON.parse(seen("codex-schema")).required, [
    "flags",
  ]);
  t.assert.deepStrictEqual(fs.readdirSync(work), ["context"]);

  // What Codex says when it fails is not passed on.
  fs.writeFileSync(path.join(home, "codex-fails"), "");
  await t.assert.rejects(run("summary", "What was said."), (error) => {
    t.assert.ok(error instanceof MeetingError);
    t.assert.match(error.message, /^Codex did not complete\./v);
    return true;
  });
  fs.rmSync(path.join(home, "codex-fails"));
  t.assert.deepStrictEqual(fs.readdirSync(work), ["context"]);

  // One that never answers is ended.
  fs.writeFileSync(path.join(home, "codex-hangs"), "");
  await t.assert.rejects(
    codexModel({home, work, codex, timeout: 300})("flags", "x"),
    /took too long/v,
  );
  fs.rmSync(path.join(home, "codex-hangs"));

  await t.assert.rejects(
    codexModel({home, work, codex: path.join(home, "no-such-codex")})(
      "flags",
      "x",
    ),
    /Codex could not be started/v,
  );
  await t.assert.rejects(
    run("flags", "x".repeat(400_001)),
    /too large for automatic preparation/v,
  );

  // A Codex setup whose servers cannot be named for certain stops the run
  // before the transcript goes anywhere.
  fs.rmSync(path.join(home, "codex-input"));
  fs.writeFileSync(
    path.join(home, ".codex", "config.toml"),
    '[mcp_servers]\ndocs = {command = "docs"}\n',
  );
  await t.assert.rejects(
    run("flags", "What was said."),
    /cannot read for certain/v,
  );
  t.assert.strictEqual(fs.existsSync(path.join(home, "codex-input")), false);
});

test("Codex is looked for where its installers put it, and asked whether it is signed in", async (t) => {
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "sri-codex-"));
  t.after(() => {
    fs.rmSync(elsewhere, {recursive: true, force: true});
  });
  // Only the folders of this test are looked in, never the real PATH.
  const searched = "/usr/bin:/bin";
  t.assert.strictEqual(
    await codexStatus({home: elsewhere, searched}),
    "missing",
  );
  // Installed with npm under nvm: found there, and run with that Node's
  // folder first on the PATH.
  const bin = path.join(
    elsewhere,
    ".nvm",
    "versions",
    "node",
    "v24.1.0",
    "bin",
  );
  fs.mkdirSync(bin, {recursive: true});
  const codex = path.join(bin, "codex");
  fs.writeFileSync(
    codex,
    [
      "#!/bin/sh",
      String.raw`printf '%s\n' "$*" > "${elsewhere}/asked"`,
      `printf '%s' "$PATH" > "${elsewhere}/path"`,
      `[ -f "${elsewhere}/signed-in" ]`,
      "",
    ].join("\n"),
    {mode: 0o755},
  );
  t.assert.strictEqual(
    await codexStatus({home: elsewhere, searched}),
    "signed-out",
  );
  t.assert.strictEqual(
    fs.readFileSync(path.join(elsewhere, "asked"), "utf8"),
    "login status\n",
  );
  t.assert.ok(
    fs.readFileSync(path.join(elsewhere, "path"), "utf8").startsWith(`${bin}:`),
  );
  fs.writeFileSync(path.join(elsewhere, "signed-in"), "");
  t.assert.strictEqual(await codexStatus({home: elsewhere, searched}), "ready");
});

test("a planned meeting is put in Google Calendar, brought up to date there and cancelled", async (t) => {
  const store = new SriStore(path.join(home, "library-of-plans"));
  store.act({
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "user11@zulip.invalid"},
      {zulipId: 12, name: "Noor Haddad", email: "noor@iliad.ac"},
      {zulipId: 13, name: "Sam Visitor", email: "sam@elsewhere.test"},
    ],
  });
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const question = store
    .act({type: "ask", text: "Every width?", detail: "", projectId: project.id})
    .questions.at(-1);
  const plan = store
    .act({type: "plan-meeting", projectId: project.id, questionId: question.id})
    .plans.at(-1);
  const [ada, noor, sam] = store.read().people;
  store.act({
    type: "plan-item",
    id: plan.id,
    questionId: question.id,
    goal: "Agree on the widths.",
    ownerId: noor.id,
  });
  store.act({type: "plan-person", id: plan.id, name: "Sam Visitor"});
  store.act({type: "plan-role", id: plan.id, personId: ada.id, role: "Lead"});
  const now = () => store.read().plans[0];
  const zone = "Europe/Amsterdam";

  // Without a day and a time there is nothing to put in a calendar.
  await t.assert.rejects(
    sendPlanEvent(store, google, plan.id, zone),
    /a day and a time first/v,
  );
  t.assert.deepStrictEqual(cloud.calendar, []);
  store.act({
    type: "save-plan",
    id: plan.id,
    title: "Widths",
    date: "2027-01-12",
    time: "15:30",
    minutes: 45,
  });

  // Put there, it is an event in the person's own calendar with a Meet
  // link, and Google is told to invite everyone in the meeting who has a
  // Google account linked: the person's own is linked by being signed in.
  const sent = await sendPlanEvent(store, google, plan.id, zone);
  t.assert.strictEqual(
    sent.people.find((one) => one.id === ada.id).google,
    "ada@iliad.test",
  );
  const [method, event, parameters, body] = cloud.calendar.at(-1);
  t.assert.deepStrictEqual(
    [method, event, parameters],
    ["POST", null, {conferenceDataVersion: "1", sendUpdates: "all"}],
  );
  const start = new Date(2027, 0, 12, 15, 30);
  t.assert.deepStrictEqual(
    {...body, conferenceData: undefined},
    {
      // Its name in the calendar: the project, the name the person gave
      // it before the question it is about, and who leads it. What it shows
      // begins with the agenda in a few lines.
      summary: "Probe study: Widths: Every width? · led by Ada Park",
      description: [
        "Probe study · led by Ada Park",
        "Agenda:",
        "1. Every width? (goal: Agree on the widths.)",
        "",
        "Planned: 2027-01-12 15:30, 45 minutes",
        "People: Ada Park (Lead), Sam Visitor, Noor Haddad",
        "",
        "1. Every width?",
        "- Objectives: Agree on the widths.",
        "- Owner: Noor Haddad",
      ].join("\n"),
      start: {dateTime: start.toISOString(), timeZone: zone},
      end: {
        dateTime: new Date(start.getTime() + 45 * 60_000).toISOString(),
        timeZone: zone,
      },
      // Whoever puts it in their own calendar is coming to it.
      attendees: [
        {email: "ada@iliad.test", responseStatus: "accepted"},
        {email: "noor@iliad.ac"},
      ],
      conferenceData: undefined,
    },
  );
  t.assert.strictEqual(
    body.conferenceData.createRequest.conferenceSolutionKey.type,
    "hangoutsMeet",
  );
  t.assert.deepStrictEqual(
    {...now().event, sentAt: undefined},
    {
      id: "event1",
      url: "https://calendar.google.com/event?eid=event1",
      meet: "https://meet.google.com/abc-defg-hij",
      invited: ["ada@iliad.test", "noor@iliad.ac"],
      sentAt: undefined,
      // It is in the calendar of whoever put it there.
      by: ada.id,
      // An event of its own, and no occurrence of one that repeats.
      master: "",
      // The app made it: it was not in anyone's calendar before, and is
      // nobody else's.
      organiser: "",
      foreign: false,
    },
  );

  // Changed, the same event is brought up to date: a new time, and Sam,
  // who has a Google account linked by now, invited too. Noor keeps what
  // she answered, and no second Meet link is asked for.
  store.act({type: "link-google", personId: sam.id, google: "sam@iliad.ac"});
  store.act({
    type: "save-plan",
    id: plan.id,
    title: "Widths, later",
    date: "2027-01-13",
    time: "10:00",
    minutes: 30,
  });
  await sendPlanEvent(store, google, plan.id, zone);
  t.assert.deepStrictEqual(
    cloud.calendar.slice(-2).map(([how, which]) => [how, which]),
    [
      ["GET", "event1"],
      ["PATCH", "event1"],
    ],
  );
  const changed = cloud.calendar.at(-1)[3];
  t.assert.deepStrictEqual(
    [changed.summary, changed.start.dateTime, changed.conferenceData],
    [
      "Probe study: Widths, later: Every width? · led by Ada Park",
      new Date(2027, 0, 13, 10, 0).toISOString(),
      undefined,
    ],
  );
  t.assert.deepStrictEqual(changed.attendees, [
    {email: "ada@iliad.test", responseStatus: "accepted"},
    {email: "sam@iliad.ac"},
    {email: "noor@iliad.ac", responseStatus: "accepted"},
  ]);
  t.assert.deepStrictEqual(
    [now().event.id, now().event.meet, now().event.invited.length],
    ["event1", "https://meet.google.com/abc-defg-hij", 3],
  );

  // Only whoever put it in their calendar brings it up to date or cancels
  // it: on another person's computer, where a shared project has it, the
  // app does not ask Google at all.
  const asked = cloud.calendar.length;
  store.change((draft) => {
    draft.me = noor.id;
  });
  await t.assert.rejects(
    sendPlanEvent(store, google, plan.id, zone),
    /Only they can change it/v,
  );
  await t.assert.rejects(
    cancelPlanEvent(store, google, plan.id),
    /Only they can cancel it/v,
  );
  t.assert.strictEqual(cloud.calendar.length, asked);
  store.change((draft) => {
    draft.me = ada.id;
  });

  // While it is in the calendar, its project is not deleted, and neither
  // is it unless it is said that its event is to stay there (see below).
  t.assert.throws(
    () => store.act({type: "delete-plan", id: plan.id}),
    /calendar event first/v,
  );
  t.assert.throws(
    () => store.act({type: "delete-project", id: project.id}),
    /Cancel its event first/v,
  );

  // What Google says when it refuses is not repeated.
  cloud.refuse = "/calendar";
  await t.assert.rejects(
    sendPlanEvent(store, google, plan.id, zone),
    (error) => {
      t.assert.match(error.message, /Google refused .* \(403\)/v);
      t.assert.doesNotMatch(error.message, /SECRET-BODY/v);
      return true;
    },
  );
  cloud.refuse = undefined;

  // Cancelled, the event is gone from the calendar and everyone is told;
  // the meeting stays planned, and can then be deleted. An event that is
  // gone already is no failure.
  const cancelled = await cancelPlanEvent(store, google, plan.id);
  t.assert.deepStrictEqual(cloud.calendar.at(-1).slice(0, 3), [
    "DELETE",
    "event1",
    {sendUpdates: "all"},
  ]);
  t.assert.deepStrictEqual(cloud.events, {});
  t.assert.strictEqual(cancelled.plans[0].event, null);
  await sendPlanEvent(store, google, plan.id, zone);
  t.assert.strictEqual(now().event.id, "event1");
  delete cloud.events.event1;
  await cancelPlanEvent(store, google, plan.id);
  t.assert.strictEqual(now().event, null);
  store.act({type: "delete-plan", id: plan.id});

  // A meeting is deleted here only, its event to stay: the meeting is
  // gone, Google is asked nothing, and the event is in the calendar as it
  // was, with those invited to it.
  const kept = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: null,
      title: "Stays in the calendar",
    })
    .plans.at(-1);
  store.act({type: "plan-person", id: kept.id, name: "Noor Haddad"});
  store.act({
    type: "save-plan",
    id: kept.id,
    title: kept.title,
    date: "2027-01-19",
    time: "15:30",
    minutes: 45,
  });
  await sendPlanEvent(store, google, kept.id, zone);
  const {event: inCalendar} = store.read().plans.at(-1);
  t.assert.ok(cloud.events[inCalendar.id]);
  const there = structuredClone(cloud.events[inCalendar.id]);
  const askedBefore = cloud.calendar.length;
  t.assert.throws(
    () => store.act({type: "delete-plan", id: kept.id}),
    /Cancel the meeting's calendar event first\./v,
  );
  store.act({type: "delete-plan", id: kept.id, events: "keep"});
  t.assert.deepStrictEqual(store.read().plans, []);
  t.assert.strictEqual(cloud.calendar.length, askedBefore);
  t.assert.deepStrictEqual(cloud.events[inCalendar.id], there);
  t.assert.deepStrictEqual(
    there.attendees.map((one) => one.email),
    ["ada@iliad.test", "noor@iliad.ac"],
  );
  // With no meeting of it in the calendar, the project is deleted too.
  store.act({type: "delete-project", id: project.id});
  t.assert.deepStrictEqual(store.read().projects, []);
  delete cloud.events[inCalendar.id];

  // A sign-in from before the app asked for the calendar says where the
  // calendar is allowed too, and that the sign-in stays; it asks Google
  // nothing.
  const stale =
    /^Error: This sign-in to Google is from before the app asked for your calendar\. On the Meetings page, press "Allow the calendar too": Google asks once more, and you stay signed in\.$/v;
  const saved = fs.readFileSync(tokenFile, "utf8");
  t.after(() => {
    fs.writeFileSync(tokenFile, saved);
  });
  const older = JSON.parse(saved);
  t.assert.ok(
    older.scopes.includes("https://www.googleapis.com/auth/calendar.events"),
  );
  older.scopes = older.scopes.filter((scope) => !scope.includes("calendar"));
  fs.writeFileSync(tokenFile, JSON.stringify(older));
  const before = cloud.calendar.length;
  await t.assert.rejects(
    google.saveEvent({
      id: null,
      title: "x",
      description: "",
      start,
      end: start,
      zone,
      attendees: [],
    }),
    stale,
  );
  await t.assert.rejects(google.cancelEvent("event1"), stale);
  t.assert.strictEqual(cloud.calendar.length, before);
});

test("a series of meetings is one event that repeats in Google Calendar, each meeting an occurrence of its own", async (t) => {
  const store = new SriStore(path.join(home, "library-of-series"));
  store.act({
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "user11@zulip.invalid"},
      {zulipId: 12, name: "Noor Haddad", email: "noor@iliad.ac"},
      {zulipId: 13, name: "Sam Visitor", email: "sam@elsewhere.test"},
    ],
  });
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const [ada, noor, sam] = store.read().people;
  const zone = "Europe/Amsterdam";
  const plan = (which) => store.read().plans.find((one) => one.id === which);
  // A meeting with a day and a time, led by Ada, with Noor in it.
  const planned = (title, date, time) => {
    const {id} = store
      .act({
        type: "plan-meeting",
        projectId: project.id,
        questionId: null,
        title,
      })
      .plans.at(-1);
    store.act({type: "plan-role", id, personId: ada.id, role: "Lead"});
    store.act({type: "save-plan", id, title, date, time, minutes: 45, zone});
    return id;
  };

  const save = (which, change) =>
    store.act({
      type: "save-plan",
      id: which,
      title: plan(which).title,
      date: plan(which).date,
      time: plan(which).time,
      minutes: plan(which).minutes,
      ...change,
    });
  // What the calendar was asked from some point on: how, of which event,
  // and whom Google was to tell.
  const askedSince = (from) =>
    cloud.calendar
      .slice(from)
      .map(([how, which, parameters]) => [how, which, parameters.sendUpdates]);
  const page = (event) => `https://calendar.google.com/event?eid=${event}`;
  const meet = "https://meet.google.com/abc-defg-hij";
  cloud.events = {};
  cloud.occurrences = {};
  cloud.cancelled = [];

  // Five meetings, a week apart: the same meeting again each time, plain as
  // the first is. The third is deleted; the second is moved by itself to
  // another day and time; the fourth has Sam in it too.
  const first = planned("Sprint sync", "2027-01-12", "15:30");
  store.act({type: "plan-person", id: first, name: "Noor Haddad"});
  store.act({type: "plan-repeat", id: first, weeks: 1, count: 5});
  const five = seriesOf(store.read(), plan(first)).map((one) => one.id);
  store.act({type: "delete-plan", id: five[2]});
  const ids = [five[0], five[1], five[3], five[4]];
  save(ids[1], {date: "2027-01-20", time: "10:00"});
  store.act({type: "link-google", personId: sam.id, google: "sam@iliad.ac"});
  store.act({type: "plan-person", id: ids[2], name: "Sam Visitor"});
  t.assert.deepStrictEqual(
    ids.map((one) => [plan(one).date, plan(one).series.slot, plan(one).type]),
    [
      ["2027-01-12", "2027-01-12", "plain"],
      ["2027-01-20", "2027-01-19", "plain"],
      ["2027-02-02", "2027-02-02", "plain"],
      ["2027-02-09", "2027-02-09", "plain"],
    ],
  );

  // Every meeting of it needs a day and a time before any of it is put in
  // a calendar: the calendar is asked nothing.
  let from = cloud.calendar.length;
  save(ids[3], {date: null, time: null});
  await t.assert.rejects(
    sendSeriesEvent(store, google, ids[0], zone),
    /Every meeting of the series needs a day and a time first; one has none\./v,
  );
  save(ids[2], {time: null});
  await t.assert.rejects(
    sendSeriesEvent(store, google, ids[0], zone),
    /Every meeting of the series needs a day and a time first; 2 have none\./v,
  );
  t.assert.strictEqual(cloud.calendar.length, from);
  save(ids[2], {time: "15:30"});
  save(ids[3], {date: "2027-02-09", time: "15:30"});
  t.assert.ok(ids.every((one) => plan(one).event === null));

  // Put there from any of its meetings, the series is one event that
  // repeats every week, as many times as reach from its first place to its
  // last, at the time most of its meetings are at and as long, with those
  // invited who are in more than half of them, named after the project and
  // the series; Google tells them of it once.
  const sent = await sendSeriesEvent(store, google, ids[2], zone);
  t.assert.strictEqual(
    sent.people.find((one) => one.id === ada.id).google,
    "ada@iliad.test",
  );
  const [method, event, parameters, body] = cloud.calendar[from];
  t.assert.deepStrictEqual(
    [method, event, parameters],
    ["POST", null, {conferenceDataVersion: "1", sendUpdates: "all"}],
  );
  t.assert.deepStrictEqual(
    {...body, conferenceData: undefined},
    {
      summary: "Probe study: Sprint sync",
      description:
        "A series of 4 meetings planned in Probe study. Each has its own agenda, which its own occurrence shows.",
      start: {dateTime: "2027-01-12T14:30:00.000Z", timeZone: zone},
      end: {dateTime: "2027-01-12T15:15:00.000Z", timeZone: zone},
      attendees: [
        {email: "ada@iliad.test", responseStatus: "accepted"},
        {email: "noor@iliad.ac"},
      ],
      recurrence: ["RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=5"],
      conferenceData: undefined,
    },
  );
  t.assert.strictEqual(
    body.conferenceData.createRequest.conferenceSolutionKey.type,
    "hangoutsMeet",
  );
  t.assert.deepStrictEqual(Object.keys(cloud.events), ["event1"]);

  // Its occurrences are asked for in the series' zone, and each meeting's
  // own is made that meeting's: its name, what it is about, its time and
  // its people. Where only the words differ from the series nobody is
  // told again; where the day, the time or the people differ, everyone
  // is. The place no meeting has is taken out of the calendar, quietly.
  const [o1, o2, o3, o4, o5] = [
    "20270112",
    "20270119",
    "20270126",
    "20270202",
    "20270209",
  ].map((day) => `event1_${day}T143000Z`);
  t.assert.deepStrictEqual(cloud.calendar[from + 1], [
    "GET",
    "event1/instances",
    {maxResults: "250", timeZone: zone},
    undefined,
  ]);
  t.assert.deepStrictEqual(askedSince(from + 2), [
    ["GET", o1, undefined],
    ["PATCH", o1, "none"],
    ["GET", o2, undefined],
    ["PATCH", o2, "all"],
    ["DELETE", o3, "none"],
    ["GET", o4, undefined],
    ["PATCH", o4, "all"],
    ["GET", o5, undefined],
    ["PATCH", o5, "none"],
  ]);
  t.assert.deepStrictEqual(cloud.cancelled, [o3]);
  const changes = Object.fromEntries(
    cloud.calendar
      .slice(from + 2)
      .filter(([how]) => how === "PATCH")
      .map(([, which, , change]) => [which, change]),
  );
  t.assert.deepStrictEqual(
    [o1, o2, o4, o5].map((one) => [
      changes[one].summary,
      changes[one].start,
      changes[one].end.dateTime,
      changes[one].attendees.map((who) => who.email),
    ]),
    [
      [
        "Probe study: Sprint sync · led by Ada Park",
        {dateTime: "2027-01-12T14:30:00.000Z", timeZone: zone},
        "2027-01-12T15:15:00.000Z",
        ["ada@iliad.test", "noor@iliad.ac"],
      ],
      [
        "Probe study: Sprint sync · led by Ada Park",
        {dateTime: "2027-01-20T09:00:00.000Z", timeZone: zone},
        "2027-01-20T09:45:00.000Z",
        ["ada@iliad.test", "noor@iliad.ac"],
      ],
      [
        "Probe study: Sprint sync · led by Ada Park",
        {dateTime: "2027-02-02T14:30:00.000Z", timeZone: zone},
        "2027-02-02T15:15:00.000Z",
        ["ada@iliad.test", "noor@iliad.ac", "sam@iliad.ac"],
      ],
      [
        "Probe study: Sprint sync · led by Ada Park",
        {dateTime: "2027-02-09T14:30:00.000Z", timeZone: zone},
        "2027-02-09T15:15:00.000Z",
        ["ada@iliad.test", "noor@iliad.ac"],
      ],
    ],
  );
  // An occurrence shows its own meeting's agenda, as an event of a single
  // meeting does; it asks for no Meet link and no rule of its own, and
  // whoever answered the series keeps their answer.
  t.assert.deepStrictEqual(changes[o2], {
    summary: "Probe study: Sprint sync · led by Ada Park",
    description: [
      "Probe study · led by Ada Park",
      "Agenda: no topic yet.",
      "",
      "Planned: 2027-01-20 10:00 Amsterdam time, 45 minutes",
      "People: Ada Park (Lead), Noor Haddad",
    ].join("\n"),
    start: {dateTime: "2027-01-20T09:00:00.000Z", timeZone: zone},
    end: {dateTime: "2027-01-20T09:45:00.000Z", timeZone: zone},
    attendees: [
      {email: "ada@iliad.test", responseStatus: "accepted"},
      {email: "noor@iliad.ac"},
    ],
  });

  // Each meeting has its occurrence as its event, in the calendar of
  // whoever put the series there, and knows the event that repeats; the
  // one Meet link of the series is each one's.
  const {sentAt} = plan(ids[0]).event;
  t.assert.ok(Math.abs(Date.now() - Date.parse(sentAt)) < 60_000);
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).event),
    [
      [o1, ["ada@iliad.test", "noor@iliad.ac"]],
      [o2, ["ada@iliad.test", "noor@iliad.ac"]],
      [o4, ["ada@iliad.test", "noor@iliad.ac", "sam@iliad.ac"]],
      [o5, ["ada@iliad.test", "noor@iliad.ac"]],
    ].map(([id, invited]) => ({
      id,
      url: page(id),
      meet,
      invited,
      sentAt,
      by: ada.id,
      master: "event1",
      organiser: "",
      foreign: false,
    })),
  );
  t.assert.deepStrictEqual(sent, store.read());

  // One meeting brought up to date by itself stays the occurrence it is.
  save(ids[3], {title: "Sprint close", minutes: 30});
  from = cloud.calendar.length;
  await sendPlanEvent(store, google, ids[3], zone);
  t.assert.deepStrictEqual(askedSince(from), [
    ["GET", o5, undefined],
    ["PATCH", o5, "all"],
  ]);
  t.assert.deepStrictEqual(
    [
      cloud.calendar.at(-1)[3].summary,
      cloud.calendar.at(-1)[3].end.dateTime,
      cloud.calendar.at(-1)[3].recurrence,
      cloud.calendar.at(-1)[3].conferenceData,
    ],
    [
      "Probe study: Sprint close · led by Ada Park",
      "2027-02-09T15:00:00.000Z",
      undefined,
      undefined,
    ],
  );
  t.assert.deepStrictEqual(
    {...plan(ids[3]).event, sentAt: undefined},
    {
      id: o5,
      url: page(o5),
      meet,
      invited: ["ada@iliad.test", "noor@iliad.ac"],
      sentAt: undefined,
      by: ada.id,
      master: "event1",
      organiser: "",
      foreign: false,
    },
  );

  // The series put there again is brought up to date, meeting by meeting:
  // no second event that repeats is made.
  save(ids[0], {time: "16:00"});
  from = cloud.calendar.length;
  await sendSeriesEvent(store, google, ids[1], zone);
  t.assert.deepStrictEqual(askedSince(from), [
    ["GET", o1, undefined],
    ["PATCH", o1, "all"],
    ["GET", o2, undefined],
    ["PATCH", o2, "all"],
    ["GET", o4, undefined],
    ["PATCH", o4, "all"],
    ["GET", o5, undefined],
    ["PATCH", o5, "all"],
  ]);
  t.assert.strictEqual(
    cloud.calendar[from + 1][3].start.dateTime,
    "2027-01-12T15:00:00.000Z",
  );
  t.assert.deepStrictEqual(
    ids.map((one) => [plan(one).event.id, plan(one).event.master]),
    [o1, o2, o4, o5].map((one) => [one, "event1"]),
  );
  t.assert.deepStrictEqual(Object.keys(cloud.events), ["event1"]);

  // With some of its meetings in the calendar and some not, it is not put
  // there: that would leave two events for the same meetings.
  const inIt = plan(ids[1]).event;
  store.setPlanEvent(ids[1], null);
  from = cloud.calendar.length;
  await t.assert.rejects(
    sendSeriesEvent(store, google, ids[0], zone),
    /Some meetings of this series are in the calendar and some are not\. Cancel the events that are there, then put the series in\./v,
  );
  t.assert.strictEqual(cloud.calendar.length, from);
  store.setPlanEvent(ids[1], inIt);

  // Only whoever put it in their calendar changes or cancels it.
  store.change((draft) => {
    draft.me = noor.id;
  });
  await t.assert.rejects(
    sendSeriesEvent(store, google, ids[0], zone),
    /This series is in the calendar of whoever put it there\. Only they can change it\./v,
  );
  await t.assert.rejects(
    cancelSeriesEvent(store, google, ids[0]),
    /This series is in the calendar of whoever put it there\. Only they can cancel it\./v,
  );
  t.assert.strictEqual(cloud.calendar.length, from);
  store.change((draft) => {
    draft.me = ada.id;
  });
  // While they are in the calendar, its meetings are not deleted.
  t.assert.throws(
    () => store.act({type: "delete-plan", id: ids[0], scope: "all"}),
    /Cancel the calendar events of these meetings first\./v,
  );

  // Cancelled from any of its meetings, the event that repeats is gone
  // with all its occurrences, everyone is told once, and every meeting
  // stays planned, in no calendar.
  const cancelled = await cancelSeriesEvent(store, google, ids[2]);
  t.assert.deepStrictEqual(askedSince(from), [["DELETE", "event1", "all"]]);
  t.assert.deepStrictEqual([cloud.events, cloud.occurrences], [{}, {}]);
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).event),
    [null, null, null, null],
  );
  t.assert.deepStrictEqual(cancelled, store.read());
  t.assert.strictEqual(store.read().plans.length, 4);
  // Cancelled again, there is nothing to cancel, and Google is not asked.
  from = cloud.calendar.length;
  await cancelSeriesEvent(store, google, ids[2]);
  t.assert.strictEqual(cloud.calendar.length, from);

  // A meeting that was held is the record: the series that goes in is of
  // those still to come, from the first of them, and the held one is in
  // no calendar.
  store.act({type: "plan-held", id: ids[0], held: true});
  await sendSeriesEvent(store, google, ids[3], zone);
  const later = cloud.calendar[from][3];
  t.assert.deepStrictEqual(
    [later.description, later.start.dateTime, later.recurrence],
    [
      "A series of 3 meetings planned in Probe study. Each has its own agenda, which its own occurrence shows.",
      "2027-01-19T14:30:00.000Z",
      ["RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=4"],
    ],
  );
  const [p1, p2, p3, p4] = ["20270119", "20270126", "20270202", "20270209"].map(
    (day) => `event1_${day}T143000Z`,
  );
  t.assert.deepStrictEqual(askedSince(from + 2), [
    ["GET", p1, undefined],
    ["PATCH", p1, "all"],
    ["DELETE", p2, "none"],
    ["GET", p3, undefined],
    ["PATCH", p3, "all"],
    ["GET", p4, undefined],
    // It is half an hour long, where most are three quarters.
    ["PATCH", p4, "all"],
  ]);
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).event?.id),
    [undefined, p1, p3, p4],
  );
  t.assert.strictEqual(
    cloud.calendar.at(-1)[3].summary,
    "Probe study: Sprint close · led by Ada Park",
  );
  // Cancelled, the one that was held is as it was.
  await cancelSeriesEvent(store, google, ids[1]);
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).event),
    [null, null, null, null],
  );
  t.assert.deepStrictEqual([cloud.events, cloud.occurrences], [{}, {}]);

  // Every two weeks, at a time of night that is the day before where the
  // calendar counts its hours: each meeting still finds its occurrence by
  // its day in the series' own zone, and none differs from the series.
  const reading = planned("Reading group", "2027-01-13", "00:15");
  store.act({type: "plan-repeat", id: reading, weeks: 2, count: 3});
  const nights = seriesOf(store.read(), plan(reading)).map((one) => one.id);
  from = cloud.calendar.length;
  await sendSeriesEvent(store, google, nights[1], zone);
  t.assert.deepStrictEqual(
    [
      cloud.calendar[from][3].summary,
      cloud.calendar[from][3].start.dateTime,
      cloud.calendar[from][3].recurrence,
      cloud.calendar[from][3].attendees,
    ],
    [
      "Probe study: Reading group",
      "2027-01-12T23:15:00.000Z",
      ["RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3"],
      [{email: "ada@iliad.test", responseStatus: "accepted"}],
    ],
  );
  const [n1, n2, n3] = ["20270112", "20270126", "20270209"].map(
    (day) => `event1_${day}T231500Z`,
  );
  t.assert.deepStrictEqual(askedSince(from + 2), [
    ["GET", n1, undefined],
    ["PATCH", n1, "none"],
    ["GET", n2, undefined],
    ["PATCH", n2, "none"],
    ["GET", n3, undefined],
    ["PATCH", n3, "none"],
  ]);
  t.assert.deepStrictEqual(
    nights.map((one) => [
      plan(one).date,
      plan(one).event.id,
      plan(one).event.master,
    ]),
    [
      ["2027-01-13", n1, "event1"],
      ["2027-01-27", n2, "event1"],
      ["2027-02-10", n3, "event1"],
    ],
  );

  // A meeting of no series is put in the calendar as before, an event of
  // its own that does not repeat; and cancelled as before, by itself.
  const alone = planned("Catch-up", "2027-01-14", "11:00");
  from = cloud.calendar.length;
  await sendSeriesEvent(store, google, alone, zone);
  t.assert.deepStrictEqual(askedSince(from), [["POST", null, "all"]]);
  t.assert.deepStrictEqual(
    [
      cloud.calendar.at(-1)[3].summary,
      cloud.calendar.at(-1)[3].recurrence,
      plan(alone).event.id,
      plan(alone).event.master,
    ],
    ["Probe study: Catch-up · led by Ada Park", undefined, "event2", ""],
  );
  from = cloud.calendar.length;
  await cancelSeriesEvent(store, google, alone);
  t.assert.deepStrictEqual(askedSince(from), [["DELETE", "event2", "all"]]);
  t.assert.strictEqual(plan(alone).event, null);
  // The series beside it is still there, whole.
  t.assert.deepStrictEqual(Object.keys(cloud.events), ["event1"]);
  t.assert.ok(nights.every((one) => plan(one).event?.master === "event1"));

  // One occurrence cancelled by itself leaves the others in the calendar;
  // then the series is cancelled for the rest, and that one meeting is
  // not asked about again.
  await cancelPlanEvent(store, google, nights[2]);
  t.assert.deepStrictEqual(cloud.calendar.at(-1).slice(0, 3), [
    "DELETE",
    n3,
    {sendUpdates: "all"},
  ]);
  t.assert.deepStrictEqual(
    nights.map((one) => plan(one).event?.id),
    [n1, n2, undefined],
  );
  from = cloud.calendar.length;
  await cancelSeriesEvent(store, google, nights[0]);
  t.assert.deepStrictEqual(askedSince(from), [["DELETE", "event1", "all"]]);
  t.assert.ok(store.read().plans.every((one) => one.event === null));
  t.assert.deepStrictEqual([cloud.events, cloud.occurrences], [{}, {}]);

  // The occurrences of an event are asked for by its identifier and
  // nothing else.
  await t.assert.rejects(
    google.instances("event1/../other", zone),
    /invalid identifier/v,
  );
});

test("a sprint's meetings, laid out in one go, are one event that repeats; each occurrence says which of the sprint it is", async (t) => {
  const store = new SriStore(path.join(home, "library-of-a-sprint"));
  store.act({
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "user11@zulip.invalid"},
      {zulipId: 12, name: "Noor Haddad", email: "noor@iliad.ac"},
      {zulipId: 13, name: "Sam Visitor", email: "sam@iliad.ac"},
    ],
  });
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const [ada, noor, sam] = store.read().people;
  // Noor works in the project; Sam only looks on, and is in no meeting of
  // the sprint.
  store.act({type: "add-member", id: project.id, name: "Noor Haddad"});
  store.act({type: "add-member", id: project.id, name: "Sam Visitor"});
  store.act({
    type: "member-as",
    id: project.id,
    personId: sam.id,
    as: "observer",
  });
  const zone = "Europe/Amsterdam";
  cloud.events = {};
  cloud.occurrences = {};
  cloud.cancelled = [];
  t.after(() => {
    cloud.events = {};
    cloud.occurrences = {};
    cloud.cancelled = [];
  });

  // A kick-off, two checkpoints and a round-off, a week apart, the
  // round-off under a name of its own.
  const made = store.act({
    type: "plan-sprint",
    projectId: project.id,
    title: "Sprint sync",
    zone,
    place: "Room 2",
    objectives: "",
    meetings: [
      {date: "2027-03-02", time: "15:30", minutes: 45, planType: "kickoff"},
      {date: "2027-03-09", time: "15:30", minutes: 45, planType: "checkpoint"},
      {date: "2027-03-16", time: "15:30", minutes: 45, planType: "checkpoint"},
      {
        date: "2027-03-23",
        time: "15:30",
        minutes: 45,
        planType: "roundoff",
        title: "Sprint close",
      },
    ],
  });
  const ids = made.plans.map((one) => one.id);
  const plan = (which) => store.read().plans.find((one) => one.id === which);
  t.assert.deepStrictEqual(
    ids.map((one) => [
      plan(one).type,
      plan(one).series.weeks,
      plan(one).people.map((who) => who.personId),
    ]),
    ["kickoff", "checkpoint", "checkpoint", "roundoff"].map((type) => [
      type,
      1,
      [ada.id, noor.id],
    ]),
  );
  t.assert.strictEqual(new Set(ids.map((one) => plan(one).series.id)).size, 1);

  // In the calendar it is one event that repeats every week, four times,
  // named after the project and the name most of its meetings have, with
  // those invited who are in them.
  const from = cloud.calendar.length;
  await sendSeriesEvent(store, google, ids[1], zone);
  const [method, event, , body] = cloud.calendar[from];
  t.assert.deepStrictEqual(
    [
      method,
      event,
      body.summary,
      body.description,
      body.start,
      body.recurrence,
      body.attendees,
    ],
    [
      "POST",
      null,
      "Probe study: Sprint sync",
      "A series of 4 meetings planned in Probe study. Each has its own agenda, which its own occurrence shows.",
      {dateTime: "2027-03-02T14:30:00.000Z", timeZone: zone},
      ["RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=4"],
      [
        {email: "ada@iliad.test", responseStatus: "accepted"},
        {email: "noor@iliad.ac"},
      ],
    ],
  );
  t.assert.deepStrictEqual(Object.keys(cloud.events), ["event1"]);

  // Each occurrence is its meeting's: a kick-off, a checkpoint or a
  // round-off says so, with which of the series it is.
  const occurrences = ["20270302", "20270309", "20270316", "20270323"].map(
    (day) => `event1_${day}T143000Z`,
  );
  const changes = Object.fromEntries(
    cloud.calendar
      .slice(from + 2)
      .filter(([how]) => how === "PATCH")
      .map(([, which, , change]) => [which, change]),
  );
  t.assert.deepStrictEqual(
    occurrences.map((one) => changes[one].summary),
    [
      "Probe study: Sprint sync, kick-off 1 of 4",
      "Probe study: Sprint sync, checkpoint 2 of 4",
      "Probe study: Sprint sync, checkpoint 3 of 4",
      "Probe study: Sprint close, round-off 4 of 4",
    ],
  );
  t.assert.deepStrictEqual(
    ids.map((one) => [plan(one).event.id, plan(one).event.master]),
    occurrences.map((one) => [one, "event1"]),
  );
  // A checkpoint's occurrence shows its agenda: the to-dos of the week
  // before, what is in the way, and the to-dos of the week to come.
  t.assert.strictEqual(
    changes[occurrences[1]].description,
    [
      "Probe study · Checkpoint",
      "Agenda:",
      "1. To-do check (10 min)",
      "2. Blockers and key updates (20 min)",
      "3. Next week's to-dos (10 min)",
      "",
      "Planned checkpoint: 2027-03-09 15:30 Amsterdam time, 45 minutes",
      "People: Ada Park, Noor Haddad",
      // Where it is held is said in the calendar too.
      "Where: Room 2",
      "",
      "To-do check (10 min)",
      "",
      "Blockers and key updates (20 min)",
      "",
      "Next week's to-dos (10 min)",
    ].join("\n"),
  );
  // The kick-off's last part is the first week's to-dos.
  t.assert.match(
    changes[occurrences[0]].description,
    /^Probe study · Kick-off\nAgenda:\n[\s\S]*\n7\. Week 1 to-dos\n/v,
  );

  await cancelSeriesEvent(store, google, ids[0]);
  t.assert.ok(store.read().plans.every((one) => one.event === null));
  t.assert.deepStrictEqual([cloud.events, cloud.occurrences], [{}, {}]);
});

test("a series whose later meetings were moved on together still goes into the calendar whole", async (t) => {
  const store = new SriStore(path.join(home, "library-of-a-moved-series"));
  store.act({
    type: "sync-people",
    me: 11,
    people: [{zulipId: 11, name: "Ada Park", email: "user11@zulip.invalid"}],
  });
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const zone = "Europe/Amsterdam";
  const {id} = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: null,
      title: "Sprint sync",
    })
    .plans.at(-1);
  const sync = {
    type: "save-plan",
    title: "Sprint sync",
    time: "15:30",
    minutes: 45,
    zone,
  };
  store.act({...sync, id, date: "2027-01-12"});
  store.act({type: "plan-repeat", id, weeks: 1, count: 4});
  const plan = (which) => store.read().plans.find((one) => one.id === which);
  const ids = seriesOf(store.read(), plan(id)).map((one) => one.id);
  cloud.events = {};
  cloud.occurrences = {};
  cloud.cancelled = [];
  t.after(() => {
    cloud.events = {};
    cloud.occurrences = {};
    cloud.cancelled = [];
  });

  // After the first on a Tuesday, the meetings are moved to Thursdays:
  // the second, and with it those after it.
  store.act({...sync, id: ids[1], date: "2027-01-21", scope: "following"});
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).date),
    ["2027-01-12", "2027-01-21", "2027-01-28", "2027-02-04"],
  );

  // Put in the calendar, it is still one event that repeats, of which
  // every meeting is an occurrence, on its own day at its own time; and
  // the calendar has no occurrence left that is no meeting.
  const from = cloud.calendar.length;
  await sendSeriesEvent(store, google, ids[0], zone);
  t.assert.strictEqual(
    cloud.calendar.slice(from).filter(([how]) => how === "POST").length,
    1,
  );
  const inCalendar = ids.map((one) => plan(one).event);
  t.assert.deepStrictEqual(
    inCalendar.map((one) => one === null),
    [false, false, false, false],
  );
  t.assert.strictEqual(new Set(inCalendar.map((one) => one.id)).size, 4);
  t.assert.deepStrictEqual(
    inCalendar.map((one) => cloud.occurrences[one.id]?.start.dateTime),
    [
      "2027-01-12T14:30:00.000Z",
      "2027-01-21T14:30:00.000Z",
      "2027-01-28T14:30:00.000Z",
      "2027-02-04T14:30:00.000Z",
    ],
  );
  t.assert.deepStrictEqual(
    Object.keys(cloud.occurrences).toSorted(),
    inCalendar.map((one) => one.id).toSorted(),
  );
});

// An event with a time, as Google lists it.
const listedEvent = (id, start, more = {}) => ({
  id,
  status: "confirmed",
  htmlLink: `https://calendar.google.com/event?eid=${id}`,
  start: {dateTime: start},
  end: {dateTime: new Date(Date.parse(start) + 45 * 60_000).toISOString()},
  ...more,
});

test("what is coming up in the person's Google Calendar is listed: events with a time, one that repeats occurrence by occurrence", async (t) => {
  const meet = "https://meet.google.com/abc-defg-hij";
  cloud.upcoming = [
    // The person's own, with a Meet link, a time zone and those invited.
    {
      id: "own1",
      status: "confirmed",
      summary: "  Widths ",
      htmlLink: "https://calendar.google.com/event?eid=own1",
      hangoutLink: meet,
      start: {
        dateTime: "2027-01-12T15:30:00+01:00",
        timeZone: "Europe/Amsterdam",
      },
      end: {
        dateTime: "2027-01-12T16:15:00+01:00",
        timeZone: "Europe/Amsterdam",
      },
      organizer: {email: "Ada@Iliad.test", self: true},
      attendees: [
        {email: "Ada@Iliad.test", self: true, responseStatus: "accepted"},
        {email: "NOOR@iliad.ac", responseStatus: "needsAction"},
        {email: ""},
      ],
    },
    // Cancelled, or for a whole day: neither is a meeting to be made.
    listedEvent("gone1", "2027-01-12T10:00:00Z", {
      status: "cancelled",
      summary: "Called off",
    }),
    {
      id: "day1",
      status: "confirmed",
      summary: "Offsite",
      start: {date: "2027-01-13"},
      end: {date: "2027-01-14"},
    },
    // Two occurrences of an event of someone else's that repeats: each is
    // listed by itself, and names the event it is an occurrence of.
    listedEvent("rec1_20270119T143000Z", "2027-01-19T14:30:00Z", {
      recurringEventId: "rec1",
      summary: "Sprint sync",
      organizer: {email: "Noor@iliad.ac"},
      attendees: [{email: "noor@iliad.ac"}, {email: "ada@iliad.test"}],
    }),
    listedEvent("rec1_20270126T143000Z", "2027-01-26T14:30:00Z", {
      recurringEventId: "rec1",
      summary: "Sprint sync",
      organizer: {email: "Noor@iliad.ac"},
      attendees: [{email: "noor@iliad.ac"}, {email: "ada@iliad.test"}],
    }),
    // What does not read as an event is left out, and the rest stays.
    "not an event",
    listedEvent("not an id!", "2027-01-20T10:00:00Z", {summary: "Odd"}),
    {
      id: "half1",
      summary: "Half a day",
      start: {dateTime: "2027-01-21T10:00:00Z"},
      end: {date: "2027-01-22"},
    },
    // One with no name, no page, nobody who organises it and nobody
    // invited is listed all the same.
    {
      id: "bare1",
      summary: " \t ",
      start: {dateTime: "2027-01-27T09:00:00Z"},
      end: {dateTime: "2027-01-27T09:30:00Z"},
    },
  ];
  t.after(() => {
    cloud.upcoming = [];
  });
  const from = cloud.calendar.length;
  const began = Date.now();
  const found = await google.upcoming(70);
  t.assert.deepStrictEqual(found, [
    {
      id: "own1",
      master: "",
      title: "Widths",
      start: "2027-01-12T15:30:00+01:00",
      end: "2027-01-12T16:15:00+01:00",
      zone: "Europe/Amsterdam",
      url: "https://calendar.google.com/event?eid=own1",
      meet,
      organiser: "ada@iliad.test",
      mine: true,
      attendees: ["ada@iliad.test", "noor@iliad.ac"],
    },
    {
      id: "rec1_20270119T143000Z",
      master: "rec1",
      title: "Sprint sync",
      start: "2027-01-19T14:30:00Z",
      end: "2027-01-19T15:15:00.000Z",
      zone: "",
      url: "https://calendar.google.com/event?eid=rec1_20270119T143000Z",
      meet: "",
      organiser: "noor@iliad.ac",
      mine: false,
      attendees: ["noor@iliad.ac", "ada@iliad.test"],
    },
    {
      id: "rec1_20270126T143000Z",
      master: "rec1",
      title: "Sprint sync",
      start: "2027-01-26T14:30:00Z",
      end: "2027-01-26T15:15:00.000Z",
      zone: "",
      url: "https://calendar.google.com/event?eid=rec1_20270126T143000Z",
      meet: "",
      organiser: "noor@iliad.ac",
      mine: false,
      attendees: ["noor@iliad.ac", "ada@iliad.test"],
    },
    {
      id: "bare1",
      master: "",
      title: "(no title)",
      start: "2027-01-27T09:00:00Z",
      end: "2027-01-27T09:30:00Z",
      zone: "",
      url: "",
      meet: "",
      organiser: "",
      mine: false,
      attendees: [],
    },
  ]);

  // The person's own calendar was asked, page after page, for single
  // events (one that repeats as its occurrences) in the order they start,
  // from half a day ago for as many days as was said. Nothing was changed.
  const requests = cloud.calendar.slice(from);
  t.assert.deepStrictEqual(
    requests.map(([method, event, parameters, body]) => [
      method,
      event,
      parameters.pageToken,
      body,
    ]),
    [undefined, "2", "4", "6", "8"].map((token) => [
      "GET",
      null,
      token,
      undefined,
    ]),
  );
  const first = requests[0][2];
  for (const request of requests) {
    t.assert.deepStrictEqual(
      {...request[2], pageToken: undefined},
      {
        singleEvents: "true",
        orderBy: "startTime",
        timeMin: first.timeMin,
        timeMax: first.timeMax,
        maxResults: "250",
        pageToken: undefined,
      },
    );
  }

  t.assert.strictEqual(first.timeMin, new Date(first.timeMin).toISOString());
  t.assert.ok(
    Math.abs(Date.parse(first.timeMin) - (began - 12 * 3_600_000)) < 60_000,
  );
  t.assert.strictEqual(
    Date.parse(first.timeMax) - Date.parse(first.timeMin),
    70 * 86_400_000,
  );
  t.assert.ok(
    cloud.asked
      .slice(-5)
      .every((one) => one === "GET /calendar/calendars/primary/events"),
  );
  // For a week, it is a week that is asked for.
  await google.upcoming(7);
  const week = cloud.calendar.at(-5)[2];
  t.assert.strictEqual(
    Date.parse(week.timeMax) - Date.parse(week.timeMin),
    7 * 86_400_000,
  );
  // A calendar with nothing in it has nothing coming up.
  cloud.upcoming = [];
  t.assert.deepStrictEqual(await google.upcoming(70), []);

  // What Google says when it refuses is not repeated.
  cloud.refuse = "/calendar";
  await t.assert.rejects(google.upcoming(70), (error) => {
    t.assert.match(error.message, /Google refused .* \(403\)/v);
    t.assert.doesNotMatch(error.message, /SECRET-BODY/v);
    return true;
  });
  cloud.refuse = undefined;

  // A sign-in from before the app asked for the calendar says where the
  // calendar is allowed too, and asks Google nothing.
  const saved = fs.readFileSync(tokenFile, "utf8");
  t.after(() => {
    fs.writeFileSync(tokenFile, saved);
  });
  const older = JSON.parse(saved);
  older.scopes = older.scopes.filter((scope) => !scope.includes("calendar"));
  fs.writeFileSync(tokenFile, JSON.stringify(older));
  const before = cloud.asked.length;
  await t.assert.rejects(
    google.upcoming(70),
    /from before the app asked for your calendar\. On the Meetings page, press "Allow the calendar too": Google asks once more, and you stay signed in\.$/v,
  );
  t.assert.strictEqual(cloud.asked.length, before);
});

// A library of Ada's, who is signed in, with Noor in it and a project; and
// what makes a meeting of an event that is in the calendar already.
function libraryForLinking(name) {
  const store = new SriStore(path.join(home, name));
  store.act({
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "user11@zulip.invalid"},
      {zulipId: 12, name: "Noor Haddad", email: "noor@iliad.ac"},
    ],
  });
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const [ada, noor] = store.read().people;
  const zone = "Europe/Amsterdam";
  const occurrence = (id, date) => ({
    id,
    date,
    time: "15:30",
    zone,
    minutes: 45,
    url: `https://calendar.google.com/event?eid=${id}`,
    meet: "https://meet.google.com/xyz-linked",
  });
  const link = (title, more, ...occurrences) =>
    store
      .act({
        type: "plan-link",
        projectId: project.id,
        title,
        ...more,
        occurrences,
      })
      .plans.slice(-occurrences.length)
      .map((one) => one.id);
  const plan = (id) => store.read().plans.find((one) => one.id === id);
  return {store, project, ada, noor, zone, occurrence, link, plan};
}

test("an event that was linked to is brought up to date and cancelled if it is the person's own; someone else's is never sent to, and only let go of", async (t) => {
  const {store, ada, noor, zone, occurrence, link, plan} =
    libraryForLinking("library-of-linked");
  // The person's own Google account is known by their being signed in.
  store.linkOwnGoogle(await google.account());
  t.assert.strictEqual(store.read().people[0].google, "ada@iliad.test");
  // What is in Google Calendar already: an event of Ada's own, and two of
  // Noor's, to which Ada is invited.
  const inCalendar = (organiser) => ({
    summary: "As it was in the calendar",
    attendees: [{email: "ada@iliad.test"}, {email: "noor@iliad.ac"}],
    organizer: {email: organiser},
  });
  cloud.events.own1 = inCalendar("ada@iliad.test");
  cloud.events.theirs1 = inCalendar("noor@iliad.ac");
  cloud.events.theirs2 = inCalendar("someone@example.org");
  t.after(() => {
    delete cloud.events.own1;
    delete cloud.events.theirs1;
    delete cloud.events.theirs2;
  });
  const everyone = ["ada@iliad.test", "noor@iliad.ac"];
  const [own] = link(
    "Widths",
    {mine: true, organiser: "ada@iliad.test", people: everyone},
    occurrence("own1", "2027-01-12"),
  );
  const [theirs] = link(
    "Noor's seminar",
    {mine: false, organiser: "noor@iliad.ac", people: everyone},
    occurrence("theirs1", "2027-01-13"),
  );
  const [strangers] = link(
    "A stranger's talk",
    {mine: false, organiser: "someone@example.org", people: everyone},
    occurrence("theirs2", "2027-01-14"),
  );
  t.assert.deepStrictEqual(
    [own, theirs, strangers].map((id) => [
      plan(id).ownerId,
      plan(id).event.by,
      plan(id).event.organiser,
      plan(id).event.foreign,
    ]),
    [
      [ada.id, ada.id, "ada@iliad.test", false],
      [noor.id, noor.id, "noor@iliad.ac", true],
      [null, null, "someone@example.org", true],
    ],
  );
  // Linking asked nothing of the calendar.
  let from = cloud.calendar.length;
  const askedSince = () =>
    cloud.calendar.slice(from).map(([how, which]) => [how, which]);

  // The person's own event is brought up to date like one the app made:
  // the same event, no second one, with the meeting's name and people. It
  // stays whose it was in the calendar, and is still not someone else's.
  await sendPlanEvent(store, google, own, zone);
  t.assert.deepStrictEqual(askedSince(), [
    ["GET", "own1"],
    ["PATCH", "own1"],
  ]);
  t.assert.deepStrictEqual(
    [cloud.calendar.at(-1)[3].summary, cloud.calendar.at(-1)[3].conferenceData],
    ["Probe study: Widths", undefined],
  );
  t.assert.strictEqual(cloud.events.own1.summary, "Probe study: Widths");
  t.assert.deepStrictEqual(
    {...plan(own).event, sentAt: undefined},
    {
      id: "own1",
      url: "https://calendar.google.com/event?eid=own1",
      // The Meet link it had: bringing it up to date said none anew.
      meet: "https://meet.google.com/xyz-linked",
      invited: everyone,
      sentAt: undefined,
      by: ada.id,
      master: "",
      organiser: "ada@iliad.test",
      foreign: false,
    },
  );

  // Someone else's is theirs alone to change: nothing is sent, whether the
  // library knows whose it is or not, and it is as it was linked.
  from = cloud.calendar.length;
  const linked = [plan(theirs).event, plan(strangers).event];
  for (const id of [theirs, strangers]) {
    // eslint-disable-next-line no-await-in-loop
    await t.assert.rejects(
      sendPlanEvent(store, google, id, zone),
      /This event is in the calendar of whoever put it there\. Only they can change it\./v,
    );
    // eslint-disable-next-line no-await-in-loop
    await t.assert.rejects(
      sendSeriesEvent(store, google, id, zone),
      /Only they can change it\./v,
    );
  }

  t.assert.deepStrictEqual(askedSince(), []);
  t.assert.deepStrictEqual([plan(theirs).event, plan(strangers).event], linked);
  t.assert.strictEqual(
    cloud.events.theirs1.summary,
    "As it was in the calendar",
  );
  // While it is linked, the meeting is not deleted.
  t.assert.throws(
    () => store.act({type: "delete-plan", id: theirs}),
    /calendar event first/v,
  );

  // Cancelled, someone else's event is only let go of: the calendar is
  // asked nothing and the event stays there; the meeting stays planned,
  // with no event, and whose it was.
  const unlinked = await cancelPlanEvent(store, google, theirs);
  await cancelSeriesEvent(store, google, strangers);
  t.assert.deepStrictEqual(askedSince(), []);
  t.assert.deepStrictEqual(Object.keys(cloud.events).toSorted(), [
    "own1",
    "theirs1",
    "theirs2",
  ]);
  t.assert.strictEqual(
    unlinked.plans.find((one) => one.id === theirs).event,
    null,
  );
  t.assert.deepStrictEqual(
    [theirs, strangers].map((id) => [
      plan(id).event,
      plan(id).title,
      plan(id).date,
      plan(id).ownerId,
    ]),
    [
      [null, "Noor's seminar", "2027-01-13", noor.id],
      [null, "A stranger's talk", "2027-01-14", null],
    ],
  );
  // With no event, it is put in the calendar like any meeting that was
  // planned here, as an event of the person's own; and the event it was
  // let go of can be linked to again.
  const [again] = link(
    "Noor's seminar, again",
    {mine: false, organiser: "noor@iliad.ac", people: everyone},
    occurrence("theirs1", "2027-01-13"),
  );
  t.assert.deepStrictEqual(
    [plan(again).event.id, plan(again).event.foreign],
    ["theirs1", true],
  );
  await cancelPlanEvent(store, google, again);
  t.assert.deepStrictEqual(askedSince(), []);
  store.act({type: "delete-plan", id: again});
  store.act({type: "delete-plan", id: theirs});
  store.act({type: "delete-plan", id: strangers});

  // The person's own event is cancelled in the calendar like one the app
  // made, and those invited are told.
  from = cloud.calendar.length;
  await cancelPlanEvent(store, google, own);
  t.assert.deepStrictEqual(
    cloud.calendar.slice(from).map((one) => one.slice(0, 3)),
    [["DELETE", "own1", {sendUpdates: "all"}]],
  );
  t.assert.strictEqual(cloud.events.own1, undefined);
  t.assert.strictEqual(plan(own).event, null);
});

test("bringing a linked event of the person's own up to date uninvites nobody who was invited to it in the calendar", async (t) => {
  const {store, zone, occurrence, link, plan} = libraryForLinking(
    "library-of-linked-guests",
  );
  store.linkOwnGoogle(await google.account());
  // An event of Ada's own, to which she invited Noor, whom the library
  // knows, and someone it does not, who has said she is coming.
  const invited = ["ada@iliad.test", "noor@iliad.ac", "stranger@example.org"];
  cloud.events.own2 = {
    summary: "As it was in the calendar",
    attendees: [
      {email: "ada@iliad.test", responseStatus: "accepted"},
      {email: "noor@iliad.ac"},
      {email: "stranger@example.org", responseStatus: "accepted"},
    ],
  };
  t.after(() => {
    delete cloud.events.own2;
  });
  const [own] = link(
    "Widths",
    {mine: true, organiser: "ada@iliad.test", people: invited},
    occurrence("own2", "2027-01-12"),
  );
  t.assert.deepStrictEqual(plan(own).event.invited, invited);
  // Brought up to date, the event still has everyone it had: Google is
  // not told to take anyone off it, and so tells nobody that they are no
  // longer invited.
  await sendPlanEvent(store, google, own, zone);
  const [method, event, parameters, body] = cloud.calendar.at(-1);
  t.assert.deepStrictEqual(
    [method, event, parameters.sendUpdates],
    ["PATCH", "own2", "all"],
  );
  t.assert.deepStrictEqual(
    body.attendees.map((one) => one.email).toSorted(),
    invited,
  );
  t.assert.deepStrictEqual(
    body.attendees.find((one) => one.email === "stranger@example.org"),
    {email: "stranger@example.org", responseStatus: "accepted"},
  );
  t.assert.deepStrictEqual(plan(own).event.invited.toSorted(), invited);
});

test("a series linked to someone else's repeating event is let go of without anything being cancelled in their calendar", async (t) => {
  const {store, noor, zone, occurrence, link, plan} = libraryForLinking(
    "library-of-a-linked-series",
  );
  // An event of someone else's that repeats, whom the library does not
  // know, with three occurrences; Ada is invited to it.
  cloud.events.rec9 = {
    summary: "Sprint sync",
    attendees: [{email: "ada@iliad.test"}],
    organizer: {email: "someone@example.org"},
  };
  const days = ["2027-03-02", "2027-03-09", "2027-03-16"];
  for (const at of days.keys()) {
    cloud.occurrences[`rec9_${at}`] = {attendees: [{email: "ada@iliad.test"}]};
  }

  t.after(() => {
    delete cloud.events.rec9;
    for (const at of days.keys()) {
      delete cloud.occurrences[`rec9_${at}`];
    }
  });
  const ids = link(
    "Sprint sync",
    {
      mine: false,
      organiser: "someone@example.org",
      master: "rec9",
      people: ["ada@iliad.test"],
    },
    ...days.map((day, at) => occurrence(`rec9_${at}`, day)),
  );
  t.assert.deepStrictEqual(
    ids.map((id) => [
      plan(id).type,
      plan(id).event.master,
      plan(id).event.foreign,
      plan(id).event.by,
    ]),
    [
      ["kickoff", "rec9", true, null],
      ["checkpoint", "rec9", true, null],
      ["roundoff", "rec9", true, null],
    ],
  );
  const from = cloud.calendar.length;
  // Nothing of it is sent, one meeting or all of them.
  await t.assert.rejects(
    sendSeriesEvent(store, google, ids[1], zone),
    /Only they can change it\./v,
  );
  await t.assert.rejects(
    sendPlanEvent(store, google, ids[1], zone),
    /Only they can change it\./v,
  );
  t.assert.deepStrictEqual(cloud.calendar.slice(from), []);

  // One meeting is let go of by itself: it has no event any more, and the
  // others keep theirs.
  await cancelPlanEvent(store, google, ids[0]);
  t.assert.deepStrictEqual(
    ids.map((id) => plan(id).event?.id ?? null),
    [null, "rec9_1", "rec9_2"],
  );
  // The whole series' event is "cancelled", as when all its meetings are
  // deleted at once: every meeting that was linked to it is let go of, and
  // the meetings stay, a series still. Nothing is asked of Google: the
  // event and its occurrences stay in the calendar of whose they are.
  const after = await cancelSeriesEvent(store, google, ids[1]);
  t.assert.deepStrictEqual(after, store.read());
  t.assert.deepStrictEqual(
    ids.map((id) => [plan(id).event, plan(id).series !== null]),
    [
      [null, true],
      [null, true],
      [null, true],
    ],
  );
  t.assert.deepStrictEqual(cloud.calendar.slice(from), []);
  t.assert.notStrictEqual(cloud.events.rec9, undefined);
  t.assert.deepStrictEqual(
    Object.keys(cloud.occurrences).filter((one) => one.startsWith("rec9_")),
    ["rec9_0", "rec9_1", "rec9_2"],
  );

  // The same of a series whose organiser the library knows, which is then
  // in that person's name: it is let go of, not refused as an event would
  // be that they had sent from the app.
  const theirs = link(
    "Reading group",
    {
      mine: false,
      organiser: "noor@iliad.ac",
      master: "rec8",
      people: ["noor@iliad.ac", "ada@iliad.test"],
    },
    occurrence("rec8_0", "2027-04-06"),
    occurrence("rec8_1", "2027-04-13"),
  );
  t.assert.deepStrictEqual(
    theirs.map((id) => [plan(id).event.by, plan(id).event.foreign]),
    [
      [noor.id, true],
      [noor.id, true],
    ],
  );
  await cancelSeriesEvent(store, google, theirs[0]);
  t.assert.deepStrictEqual(
    theirs.map((id) => plan(id).event),
    [null, null],
  );
  t.assert.deepStrictEqual(cloud.calendar.slice(from), []);
});

test("whether the sign-in may use the calendar is known without asking Google, and the Meetings page is told", async (t) => {
  const calendarScope = "https://www.googleapis.com/auth/calendar.events";
  const saved = fs.readFileSync(tokenFile, "utf8");
  t.after(() => {
    fs.writeFileSync(tokenFile, saved);
  });
  const signIn = JSON.parse(saved);
  const askedBefore = cloud.asked.length;
  const told = () => {
    const {state, connected, calendar, account} = meetings.open();
    return {state, connected, calendar, account};
  };

  // The sign-in made here was given the calendar.
  t.assert.ok(signIn.scopes.includes(calendarScope));
  t.assert.strictEqual(google.calendarGranted(), true);
  t.assert.deepStrictEqual(told(), {
    state: "ready",
    connected: true,
    calendar: true,
    account: "ada@iliad.test",
  });

  // One from before the app asked for the calendar was not: the person is
  // still signed in, as who they were, and the page can say what is
  // missing.
  fs.writeFileSync(
    tokenFile,
    JSON.stringify({
      ...signIn,
      scopes: signIn.scopes.filter((scope) => scope !== calendarScope),
    }),
  );
  t.assert.strictEqual(google.connected(), true);
  t.assert.strictEqual(google.calendarGranted(), false);
  t.assert.deepStrictEqual(told(), {
    state: "ready",
    connected: true,
    calendar: false,
    account: "ada@iliad.test",
  });
  // Another scope whose name only begins like the calendar's is not it.
  fs.writeFileSync(
    tokenFile,
    JSON.stringify({...signIn, scopes: [`${calendarScope}.readonly`]}),
  );
  t.assert.strictEqual(google.calendarGranted(), false);
  // A sign-in that says nothing of what it was given was given no calendar.
  fs.writeFileSync(tokenFile, JSON.stringify({...signIn, scopes: undefined}));
  t.assert.strictEqual(google.connected(), true);
  t.assert.strictEqual(google.calendarGranted(), false);
  // What the calendar is then asked for is refused in words that say where
  // to allow it, and that the sign-in stays.
  await t.assert.rejects(
    google.instances("event1", "Europe/Amsterdam"),
    (error) => {
      t.assert.ok(error instanceof MeetingError);
      t.assert.strictEqual(
        error.message,
        'This sign-in to Google is from before the app asked for your calendar. On the Meetings page, press "Allow the calendar too": Google asks once more, and you stay signed in.',
      );
      return true;
    },
  );

  // With nobody signed in there is nothing the calendar is missing from:
  // the page is told so, and does not ask for it.
  fs.rmSync(tokenFile);
  t.assert.strictEqual(google.connected(), false);
  t.assert.strictEqual(google.calendarGranted(), true);
  t.assert.deepStrictEqual(told(), {
    state: "ready",
    connected: false,
    calendar: true,
    account: "",
  });
  // The calendar itself still says that nobody is signed in.
  await t.assert.rejects(
    google.upcoming(70),
    /^Error: Not signed in to Google\. Sign in with Google first\.$/v,
  );
  // None of this asked Google anything.
  t.assert.strictEqual(cloud.asked.length, askedBefore);

  // What reaches Google for the meetings and does not say whether it may
  // use the calendar is taken to be allowed it.
  const silent = new Meetings({
    home,
    settingsFile,
    google: {connected: () => true, signedInAs: () => "ada@iliad.test"},
    model,
    addArtifact: () => "",
    hasArtifact: () => false,
  });
  t.assert.strictEqual(silent.open().calendar, true);
  // And what says no is believed.
  const refused = new Meetings({
    home,
    settingsFile,
    google: {
      connected: () => true,
      signedInAs: () => "ada@iliad.test",
      calendarGranted: () => false,
    },
    model,
    addArtifact: () => "",
    hasArtifact: () => false,
  });
  t.assert.strictEqual(refused.open().calendar, false);
});

// What a request says when Google refuses it: the request is made while
// everything under `under` is answered with that status and those words of
// Google's.
const refusedWith = async (t, under, status, body, ask) => {
  cloud.refuse = under;
  cloud.refusal = {status, body};
  try {
    await ask();
  } catch (error) {
    t.assert.ok(error instanceof MeetingError, String(error));
    return error.message;
  } finally {
    cloud.refuse = undefined;
    cloud.refusal = undefined;
  }

  return "not refused";
};

test("a request Google refuses says why in Google's one word for it, with a plain reading where the app has one, and repeats nothing else Google said", async (t) => {
  const said = async (status, error) =>
    refusedWith(
      t,
      "/drive/about",
      status,
      {error: {message: "SECRET-BODY from Google", ...error}},
      async () => google.account(),
    );
  const refused = (status, reason, plain) =>
    `Google refused the request for your account (${status}${
      reason === undefined ? "" : `, ${reason}`
    })${plain === undefined ? "." : `: ${plain}.`}`;

  // The reasons the app reads plainly, each with its reading.
  for (const [reason, plain] of [
    [
      "accessNotConfigured",
      "the Calendar is not switched on for the Google client this copy of the app carries, which is for whoever set the app up to put right",
    ],
    [
      "forbiddenForNonOrganizer",
      "only whoever organises this event can change it",
    ],
    ["rateLimitExceeded", "too many requests just now; try again in a minute"],
    [
      "userRateLimitExceeded",
      "too many requests just now; try again in a minute",
    ],
    ["quotaExceeded", "Google's limit for today is used up; try again later"],
  ]) {
    t.assert.strictEqual(
      // eslint-disable-next-line no-await-in-loop
      await said(403, {errors: [{reason}]}),
      refused(403, reason, plain),
    );
  }

  // The status is the one Google answered with, whatever the reason.
  t.assert.strictEqual(
    await said(429, {errors: [{reason: "rateLimitExceeded"}]}),
    refused(
      429,
      "rateLimitExceeded",
      "too many requests just now; try again in a minute",
    ),
  );
  // Another reason is said as the word it is, with no reading.
  t.assert.strictEqual(
    await said(404, {errors: [{reason: "notFound"}]}),
    refused(404, "notFound"),
  );
  // Where Google lists no error with a reason, the first reason among its
  // details is the word; with none there either, the status it names.
  t.assert.strictEqual(
    await said(403, {
      status: "PERMISSION_DENIED",
      details: [{"@type": "help"}, {reason: "SERVICE_DISABLED"}, {reason: "x"}],
    }),
    refused(403, "SERVICE_DISABLED"),
  );
  t.assert.strictEqual(
    await said(403, {status: "PERMISSION_DENIED"}),
    refused(403, "PERMISSION_DENIED"),
  );
  t.assert.strictEqual(
    await said(403, {status: "PERMISSION_DENIED", details: [{}], errors: [{}]}),
    refused(403, "PERMISSION_DENIED"),
  );
  // The first error's reason comes before both.
  t.assert.strictEqual(
    await said(403, {
      errors: [{reason: "quotaExceeded"}, {reason: "notFound"}],
      details: [{reason: "SERVICE_DISABLED"}],
      status: "PERMISSION_DENIED",
    }),
    refused(
      403,
      "quotaExceeded",
      "Google's limit for today is used up; try again later",
    ),
  );
  // A word is letters, digits, full stops, underscores and hyphens, sixty
  // of them at most. Anything else could repeat what was sent, and is not
  // said: the refusal then names the status alone.
  t.assert.strictEqual(
    await said(403, {errors: [{reason: "rate-limit.v2_Exceeded"}]}),
    refused(403, "rate-limit.v2_Exceeded"),
  );
  for (const reason of [
    "the SECRET words of a sentence",
    "SECRET\nquotaExceeded",
    "a".repeat(61),
    "",
  ]) {
    t.assert.strictEqual(
      // eslint-disable-next-line no-await-in-loop
      await said(403, {errors: [{reason}]}),
      refused(403),
      reason,
    );
  }

  t.assert.strictEqual(
    await said(403, {errors: [{reason: "a".repeat(60)}]}),
    refused(403, "a".repeat(60)),
  );
  // With no reason anywhere, or with an answer that says nothing of an
  // error, the status alone, as before.
  t.assert.strictEqual(await said(403, {}), refused(403));
  t.assert.strictEqual(
    await refusedWith(t, "/drive/about", 500, {}, async () => google.account()),
    refused(500),
  );
  t.assert.strictEqual(
    await refusedWith(
      t,
      "/drive/about",
      400,
      ["not", "an", "error"],
      async () => google.account(),
    ),
    refused(400),
  );
  // Whatever the request is for is named as it was.
  t.assert.strictEqual(
    await refusedWith(
      t,
      "/calendar",
      403,
      {error: {errors: [{reason: "forbiddenForNonOrganizer"}]}},
      async () => google.upcoming(70),
    ),
    "Google refused the request for your calendar (403, forbiddenForNonOrganizer): only whoever organises this event can change it.",
  );
});

test("a sign-in whose box for the calendar was left unticked on Google's page: the calendar's refusal takes the calendar out of what is kept of the sign-in, so that the Meetings page offers to allow it; another request's says that a box was left unticked", async (t) => {
  const calendarScope = "https://www.googleapis.com/auth/calendar.events";
  const saved = fs.readFileSync(tokenFile, "utf8");
  t.after(() => {
    fs.writeFileSync(tokenFile, saved);
  });
  const signIn = JSON.parse(saved);
  const kept = () => JSON.parse(fs.readFileSync(tokenFile, "utf8"));
  const unticked =
    'This sign-in to Google does not include your calendar: on Google\'s page the box for the calendar was left unticked. On the Meetings page, press "Allow the calendar too", and tick every box Google shows.';
  const start = new Date("2026-12-01T10:00:00Z");
  const event = {
    id: null,
    title: "x",
    description: "",
    start,
    end: start,
    zone: "Europe/Amsterdam",
    attendees: [],
  };

  // The sign-in is kept as having the calendar, which is what was asked
  // for; Google's page let its box be unticked.
  t.assert.ok(signIn.scopes.includes(calendarScope));
  t.assert.ok(signIn.scopes.length > 1);
  t.assert.strictEqual(google.calendarGranted(), true);
  t.assert.strictEqual(meetings.open().calendar, true);

  // Each of Google's two words for it, for the calendar read and written.
  for (const [error, ask] of [
    [
      {errors: [{reason: "insufficientPermissions"}]},
      async () => google.upcoming(70),
    ],
    [
      {
        status: "PERMISSION_DENIED",
        details: [{reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT"}],
      },
      async () => google.saveEvent(event),
    ],
  ]) {
    fs.writeFileSync(tokenFile, saved);
    t.assert.strictEqual(google.calendarGranted(), true);
    t.assert.strictEqual(
      // eslint-disable-next-line no-await-in-loop
      await refusedWith(
        t,
        "/calendar",
        403,
        {error: {message: "SECRET-BODY from Google", ...error}},
        ask,
      ),
      unticked,
    );
    // The calendar is out of what is kept of the sign-in, and nothing else
    // is: the person is still signed in, as who they were, with the other
    // permissions, and the file is theirs alone to read.
    t.assert.deepStrictEqual(kept(), {
      ...signIn,
      scopes: signIn.scopes.filter((scope) => scope !== calendarScope),
    });
    t.assert.strictEqual(access(tokenFile), 0o600);
    t.assert.strictEqual(google.connected(), true);
    t.assert.strictEqual(google.calendarGranted(), false);
    // The Meetings page is told, which is what has it offer "Allow the
    // calendar too".
    const {connected, calendar, account} = meetings.open();
    t.assert.deepStrictEqual(
      {connected, calendar, account},
      {connected: true, calendar: false, account: "ada@iliad.test"},
    );
    // From then on the calendar is not asked until it is allowed.
    const askedBefore = cloud.asked.length;
    // eslint-disable-next-line no-await-in-loop
    await t.assert.rejects(google.upcoming(70), /Allow the calendar too/v);
    t.assert.strictEqual(cloud.asked.length, askedBefore);
  }

  // The same word under another status is no unticked box: it is said as
  // any other refusal is, and the calendar stays in what is kept.
  fs.writeFileSync(tokenFile, saved);
  t.assert.strictEqual(
    await refusedWith(
      t,
      "/calendar",
      400,
      {error: {errors: [{reason: "insufficientPermissions"}]}},
      async () => google.upcoming(70),
    ),
    "Google refused the request for your calendar (400, insufficientPermissions).",
  );
  t.assert.strictEqual(google.calendarGranted(), true);

  // Another request refused for the same reason says that a box was left
  // unticked, and what it was for; the calendar stays in what is kept.
  for (const error of [
    {errors: [{reason: "insufficientPermissions"}]},
    {details: [{reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT"}]},
  ]) {
    t.assert.strictEqual(
      // eslint-disable-next-line no-await-in-loop
      await refusedWith(
        t,
        "/drive/about",
        403,
        {error: {message: "SECRET-BODY from Google", ...error}},
        async () => google.account(),
      ),
      "This sign-in to Google does not include what is needed for your account: on Google's page a box was left unticked. Sign in with Google again on the Meetings page, and tick every box Google shows.",
    );
    t.assert.deepStrictEqual(kept(), signIn);
    t.assert.strictEqual(google.calendarGranted(), true);
  }
});

test("the permissions kept after a sign-in are those Google says it granted, which may be fewer than were asked for; where Google does not say, those asked for", async (t) => {
  const calendarScope = "https://www.googleapis.com/auth/calendar.events";
  t.after(() => {
    cloud.granted = undefined;
  });
  // Signs in as the person does: Google's page hands its code back. Says
  // what was asked for, and what is then kept of the sign-in.
  const signIn = async () => {
    let asked;
    await google.connect(async (address) => {
      const consent = new URL(address);
      asked = consent.searchParams.get("scope").split(" ");
      cloud.challenge = consent.searchParams.get("code_challenge");
      await fetch(
        `${consent.searchParams.get("redirect_uri")}?code=code-1&state=${consent.searchParams.get("state")}`,
      );
    });
    return {asked, kept: JSON.parse(fs.readFileSync(tokenFile, "utf8"))};
  };

  // The person left the box for the calendar unticked: Google says what it
  // granted, the words separated by spaces, and that is what is kept. The
  // app then knows, without asking Google, that the calendar is missing.
  cloud.granted =
    "openid  https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/meetings.space.readonly ";
  const fewer = await signIn();
  t.assert.ok(fewer.asked.includes(calendarScope));
  t.assert.deepStrictEqual(fewer.kept.scopes, [
    "openid",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/meetings.space.readonly",
  ]);
  t.assert.strictEqual(fewer.kept.account, "ada@iliad.test");
  t.assert.strictEqual(google.connected(), true);
  t.assert.strictEqual(google.calendarGranted(), false);
  t.assert.strictEqual(meetings.open().calendar, false);

  // Every box ticked: all of it is kept, in Google's order.
  cloud.granted = [...fewer.asked].toReversed().join(" ");
  const all = await signIn();
  t.assert.deepStrictEqual(all.kept.scopes, fewer.asked.toReversed());
  t.assert.strictEqual(google.calendarGranted(), true);
  t.assert.strictEqual(meetings.open().calendar, true);

  // Google says nothing of what it granted: what was asked for is kept, as
  // it always was. (The sign-in the tests after this one go on with.)
  cloud.granted = undefined;
  const silent = await signIn();
  t.assert.deepStrictEqual(silent.kept.scopes, silent.asked);
  t.assert.ok(silent.asked.includes(calendarScope));
  t.assert.strictEqual(google.calendarGranted(), true);
  t.assert.strictEqual(silent.kept.refresh_token, "refresh-2");
  t.assert.strictEqual(access(tokenFile), 0o600);
});

test("disconnecting takes the sign-in back and leaves the meetings", async (t) => {
  await meetings.disconnect();
  t.assert.strictEqual(cloud.revoked, "refresh-2");
  t.assert.strictEqual(fs.existsSync(tokenFile), false);
  const opened = meetings.open();
  t.assert.strictEqual(opened.connected, false);
  // Nobody signed in, nothing is missing of the calendar.
  t.assert.strictEqual(opened.calendar, true);
  t.assert.ok(opened.meetings.length >= 5);
  // Not connected, a look asks Google nothing and is no failure.
  const before = cloud.asked.length;
  await meetings.check();
  t.assert.strictEqual(cloud.asked.length, before);
  t.assert.strictEqual(meetings.open().problem, "");
});
