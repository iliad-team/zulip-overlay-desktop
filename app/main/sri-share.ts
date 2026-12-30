// Shared projects, on this computer's side: what was last seen of each on
// the overlay service, and the bringing together of what the service says
// with what the library holds. Nothing here talks to the service. The window
// carries the service's answers here and the changes to send back there
// (app/renderer/js/pages/sri.ts, `syncShared`), because the sign-in to the
// service lives in the Zulip page.
//
// Beside the library, `share.json` keeps for each shared project the `rev`
// it was last read at and, for each of its documents, the version and the
// body the service had then. That body is what both sides' changes are
// measured against (`merge3` in app/common/sri-share.ts).
//
// The library's own place on the service, where the person lets agents see
// all of it (`agents.space`), is kept up to date the same way, as if it
// were a project: `spaceDocs` says what it holds. What agents ask of the
// app arrives there as documents of kind "request"; `share.json` also
// keeps the app's answers to them until the service has them.

import fs from "node:fs";
import path from "node:path";

import {z} from "zod";

import {
  type AgentRequest,
  type HeldMeeting,
  type ShareBody,
  type ShareChange,
  type ShareDocs,
  type SharePulled,
  type SharePushed,
  agentRequestSchema,
  applyDocs,
  applySpaceDocs,
  keepUnread,
  merge3,
  same,
  shareKey,
  sharedDocs,
  spaceDocs,
  splitKey,
} from "../common/sri-share.ts";
import type {SriLibrary} from "../common/sri.ts";

import type {SriStore} from "./sri-store.ts";

const stateSchema = z.object({
  projects: z.record(
    z.string(),
    z.object({
      rev: z.number().int().nonnegative(),
      docs: z.record(
        z.string(),
        z.object({
          version: z.number().int().nonnegative(),
          // Null for a document that is deleted on the service.
          body: z.record(z.string(), z.unknown()).nullable(),
          // The agent that wrote it, where one did.
          via: z.string().optional(),
          // It could not be read here (a form or a kind of a later version
          // of the app): the library does not hold it as it is there, and
          // nothing is sent in its place until it can be read.
          unread: z.boolean().optional(),
          // With `unread`: the document as it was when it was last read
          // here (null: it was not there), which is what the person's
          // changes since are changes to.
          was: z.record(z.string(), z.unknown()).nullable().optional(),
        }),
      ),
    }),
  ),
  // What the app answered to agents' requests, by "request/<id>", until
  // the service has it.
  answers: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});
type State = z.infer<typeof stateSchema>;
type Seen = State["projects"][string];

// What the window is handed back: the library as it now is, the changes to
// send to the service for this project, and the rev to ask from next time.
export type ShareStep = {
  library: SriLibrary;
  changes: ShareChange[];
};

// A request stays on the service this long after it was answered.
const requestDays = 14;

export class SriShare {
  // The meetings that were held, for the library's own place. Whoever has
  // them (app/main/sri.ts) says so; without, there are none.
  held: () => HeldMeeting[] = () => [];

  private readonly store: SriStore;

  constructor(store: SriStore) {
    this.store = store;
  }

  // What agents asked of the app and it has not answered yet.
  requests(): Array<{id: string; request: AgentRequest; via: string}> {
    const state = this.read();
    const {space} = this.store.read().agents;
    const seen = space === null ? undefined : state.projects[space];
    return Object.entries(seen?.docs ?? {}).flatMap(([key, doc]) => {
      const {kind, id} = splitKey(key);
      const read = agentRequestSchema.safeParse(doc.body);
      return kind === "request" &&
        read.success &&
        read.data.state === "asked" &&
        !(key in state.answers)
        ? [{id, request: read.data, via: doc.via ?? ""}]
        : [];
    });
  }

  // The app's answer to one of them: sent at the next bringing up to date.
  answer(id: string, request: AgentRequest): void {
    const state = this.read();
    state.answers[shareKey("request", id)] = request;
    this.write(state);
  }

  // A project as the documents that are kept of it on the service: the
  // library's own place, or a shared project.
  private docs(library: SriLibrary, projectId: string): ShareDocs {
    return library.agents.space === projectId
      ? spaceDocs(
          library,
          this.held(),
          new Date(Math.floor(Date.now() / 900_000) * 900_000).toISOString(),
        )
      : sharedDocs(library, projectId);
  }

  // Beside the library, wherever that is now: each account has its own.
  private get file(): string {
    return path.join(this.store.where(), "share.json");
  }

  private read(): State {
    try {
      return stateSchema.parse(JSON.parse(fs.readFileSync(this.file, "utf8")));
    } catch {
      return {projects: {}, answers: {}};
    }
  }

  private write(state: State): void {
    fs.mkdirSync(path.dirname(this.file), {recursive: true});
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(state), {mode: 0o600});
    fs.renameSync(temporary, this.file);
  }

  // The rev each shared project was last read at.
  revs(): Record<string, number> {
    return Object.fromEntries(
      Object.entries(this.read().projects).map(([id, seen]) => [id, seen.rev]),
    );
  }

  // A project begins to be shared from this computer, or is first heard of
  // from the service: nothing has been seen of it yet.
  begin(projectId: string): ShareStep {
    const state = this.read();
    state.projects[projectId] ??= {rev: 0, docs: {}};
    this.write(state);
    const library = this.store.change((draft) => {
      const project = draft.projects.find((one) => one.id === projectId);
      if (project) {
        project.shared = true;
        project.left = false;
      }
    });
    return {library, changes: this.changes(library, projectId)};
  }

  // The project is shared no longer, as far as this computer goes: the
  // person left it or was taken out of it. What the library holds of it
  // stays, as a project of their own.
  end(projectId: string): SriLibrary {
    const state = this.read();
    delete state.projects[projectId];
    this.write(state);
    return this.store.change((draft) => {
      const project = draft.projects.find((one) => one.id === projectId);
      if (project) {
        project.shared = false;
        // Not put back there unasked (see `left` in sri.ts).
        project.left = true;
      }
    });
  }

  // What differs here from what the service was last seen to have.
  private changes(library: SriLibrary, projectId: string): ShareChange[] {
    const seen = this.read().projects[projectId];
    if (!seen) {
      return [];
    }

    const here = this.docs(library, projectId);
    if (here.size === 0) {
      // Not in the library (yet): nothing of it is this computer's to say.
      return [];
    }

    const {answers} = this.read();
    const keys = new Set([...here.keys(), ...Object.keys(seen.docs)]);
    return [...keys].flatMap((key) => {
      const local = here.get(key);
      const base = seen.docs[key];
      if (splitKey(key).kind === "request") {
        // An agent's request is the agent's: the app writes only its
        // answer into it, and takes it away some days after.
        const answer = answers[key];
        if (!base) {
          return [];
        }

        if (answer && !same(answer, base.body ?? undefined)) {
          return [{...splitKey(key), body: answer, base: base.version}];
        }

        const done = agentRequestSchema.safeParse(base.body);
        return done.success &&
          done.data.doneAt !== "" &&
          Date.parse(done.data.doneAt) < Date.now() - requestDays * 86_400_000
          ? [{...splitKey(key), body: null, base: base.version}]
          : [];
      }
      // What could not be read here is left as it is there: neither what
      // the library still holds in its place nor its absence is the
      // person's change to it. What the person did change of it waits
      // here until it can be read (`merge`).
      if (base?.unread) {
        return [];
      }

      // And of what could be read, what this version has no form for stays
      // (`keepUnread`).
      const mine =
        local && base?.body
          ? keepUnread(splitKey(key).kind, base.body, local)
          : local;
      if (same(mine, base?.body ?? undefined)) {
        return [];
      }

      return [{...splitKey(key), body: mine ?? null, base: base?.version ?? 0}];
    });
  }

  // How many documents of shared projects this version of the app could
  // not read, and so neither shows as they are nor changes.
  unread(): number {
    const {space} = this.store.read().agents;
    return Object.entries(this.read().projects)
      .filter(([id]) => id !== space)
      .flatMap(([, seen]) => Object.values(seen.docs))
      .filter((doc) => doc.unread).length;
  }

  // Documents as the service now has them are brought together with the
  // library: for each, what the service had before (`seen`), what is here,
  // and what the service has now.
  private merge(
    projectId: string,
    seen: Seen,
    arrived: Array<{
      key: string;
      version: number;
      body: ShareBody | null;
      via?: string | undefined;
    }>,
    members?: SharePulled["members"],
    refused = false,
  ): SriLibrary {
    return this.store.change((draft) => {
      const here = this.docs(draft, projectId);
      const apply = new Map<string, ShareBody | undefined>();
      // A document that cannot be read (a form or a kind of a later
      // version of the app) is brought together with what is here all the
      // same, from the state in which it was last read (`was`): what the
      // person changed here since is neither sent nor shown as long as the
      // result cannot be read either, and is not lost when it can. Before,
      // it was taken as it was on the service, and the person's changes
      // went without a word. One that was never read here (`never`) has
      // nothing here that is a change to it, and is taken as it is there.
      const whole = (
        was: ShareBody | null | undefined,
        key: string,
        now: ShareBody | null,
        never = false,
      ): ShareBody | undefined =>
        (never
          ? (now ?? undefined)
          : merge3(was ?? undefined, here.get(key), now ?? undefined)) as
          ShareBody | undefined;
      const lastRead = new Map<string, ShareBody | null | undefined>();
      for (const doc of arrived) {
        const before = seen.docs[doc.key];
        // Known already: this computer's own change, come back. A change
        // the service refused is never that, whatever its version.
        if (!refused && before && doc.version <= before.version) {
          continue;
        }

        const was = before?.unread ? before.was : before?.body;
        lastRead.set(doc.key, was);
        apply.set(
          doc.key,
          whole(was, doc.key, doc.body, before?.unread && was === undefined),
        );
        seen.docs[doc.key] = {
          version: doc.version,
          body: doc.body,
          ...(doc.via && {via: doc.via}),
          ...(before?.unread && {unread: true}),
        };
      }

      if (draft.agents.space === projectId) {
        applySpaceDocs(draft, apply);
        return;
      }

      // What could not be read is tried again each time: the app may have
      // been updated since.
      const unread = new Set<string>();
      for (const [key, doc] of Object.entries(seen.docs)) {
        if (doc.unread) {
          unread.add(key);
          if (!apply.has(key) && doc.body !== null) {
            lastRead.set(key, doc.was);
            apply.set(
              key,
              whole(doc.was, key, doc.body, doc.was === undefined),
            );
          }
        }
      }

      if (apply.size > 0 || members) {
        applyDocs(draft, projectId, apply, members, unread);
      }

      for (const [key, doc] of Object.entries(seen.docs)) {
        if (unread.has(key)) {
          doc.unread = true;
          const was = lastRead.get(key);
          if (was === undefined) {
            delete doc.was;
          } else {
            doc.was = was;
          }
        } else {
          delete doc.unread;
          delete doc.was;
        }
      }
    });
  }

  // The service's answer to "what changed since the rev I last saw".
  pulled(projectId: string, answer: SharePulled): ShareStep {
    const state = this.read();
    const seen = (state.projects[projectId] ??= {rev: 0, docs: {}});
    const library = this.merge(
      projectId,
      seen,
      answer.docs.map((doc) => ({
        key: shareKey(doc.kind, doc.id),
        version: doc.version,
        body: doc.body,
        via: doc.updated_via,
      })),
      answer.members,
    );
    seen.rev = answer.rev;
    this.write(state);
    return {library, changes: this.changes(library, projectId)};
  }

  // The service's answer to changes sent. One it took is what the service
  // now has. One it refused comes back as the service has it, and is
  // brought together with what is here; what then still differs is sent
  // again. The rev is left alone: others may have written in between, and
  // the next reading has to fetch that.
  pushed(
    projectId: string,
    sent: ShareChange[],
    answer: SharePushed,
  ): ShareStep {
    const state = this.read();
    const seen = (state.projects[projectId] ??= {rev: 0, docs: {}});
    const refused = [];
    for (const result of answer.results) {
      const key = shareKey(result.kind, result.id);
      const change = sent.find(
        (one) => one.kind === result.kind && one.id === result.id,
      );
      if (result.accepted && change) {
        if (result.version > 0) {
          seen.docs[key] = {
            ...seen.docs[key],
            version: result.version,
            body: change.body,
          };
        }

        delete state.answers[key];
      } else if (!result.accepted) {
        refused.push({
          key,
          version: result.version,
          body: result.current ?? null,
        });
      }
    }

    const library = this.merge(projectId, seen, refused, undefined, true);
    this.write(state);
    return {library, changes: this.changes(library, projectId)};
  }
}
