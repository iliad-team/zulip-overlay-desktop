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
//
// The tool for agents (sri-cli) keeps a library of its own with the same
// code, on the agent's side of it (`side`): the projects the person is in
// are brought together as they are in the app, and of the library's own
// place the agent writes only the kinds that go both ways
// (`spaceBothWays`), reads the rest as the app wrote it (`seen`), and keeps
// nothing of what the person is no longer in.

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
  type ShareStepAsked,
  type ShareStepDone,
  agentRequestSchema,
  applyDocs,
  applySpaceDocs,
  forgetProject,
  shareKinds,
  merge3,
  same,
  shareKey,
  sharedDocs,
  spaceBothWays,
  spaceDocs,
  splitKey,
  withUnknown,
} from "../common/sri-share.ts";
import {type SriLibrary, paperProjects} from "../common/sri.ts";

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
  private readonly agent: boolean;

  constructor(store: SriStore, side: "app" | "agent" = "app") {
    this.store = store;
    this.agent = side === "agent";
  }

  // One step of a bringing up to date (`shareRound` in sri-round.ts): what
  // the service said is taken in, and what to send it is handed back.
  step(asked: ShareStepAsked): ShareStepDone {
    switch (asked.step) {
      case "revs": {
        return {library: this.store.read(), changes: [], revs: this.revs()};
      }

      case "begin": {
        return {...this.begin(asked.id), revs: this.revs()};
      }

      case "end": {
        return {library: this.end(asked.id), changes: [], revs: this.revs()};
      }

      case "gone": {
        return {library: this.gone(asked.id), changes: [], revs: this.revs()};
      }

      case "pulled": {
        return {...this.pulled(asked.id, asked.answer), revs: this.revs()};
      }

      case "pushed": {
        return {
          ...this.pushed(asked.id, asked.sent, asked.answer),
          revs: this.revs(),
        };
      }
    }
  }

  // The documents of a project, or of the library's own place, as the
  // service was last seen to have them: what an agent reads of the kinds
  // that are not written into its library (meetings that were held, what
  // was said in them, what it asked of the app).
  seen(projectId: string): Map<string, {body: ShareBody; via: string}> {
    const docs = new Map<string, {body: ShareBody; via: string}>();
    for (const [key, doc] of Object.entries(
      this.read().projects[projectId]?.docs ?? {},
    )) {
      if (doc.body !== null) {
        docs.set(key, {body: doc.body, via: doc.via ?? ""});
      }
    }

    return docs;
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
  private docs(library: SriLibrary, projectId: string, seen?: Seen): ShareDocs {
    if (library.agents.space !== projectId) {
      return sharedDocs(library, projectId);
    }

    const docs = spaceDocs(
      library,
      this.held(),
      new Date(Math.floor(Date.now() / 900_000) * 900_000).toISOString(),
    );
    if (!this.agent) {
      return docs;
    }

    // On an agent's side: only what goes both ways. Which answer an
    // artifact is the file of is the app's to say, so it stays as it was
    // last seen.
    const both: ShareDocs = new Map();
    for (const [key, body] of docs) {
      const {kind} = splitKey(key);
      if (spaceBothWays.has(kind)) {
        const was = seen?.docs[key]?.body;
        both.set(
          key,
          kind === "paper" && was ? {...body, answerId: was.answerId} : body,
        );
      }
    }

    return both;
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

  // On an agent's side nothing stays of what the person is no longer in:
  // the library there is what the service has, not a library of its own.
  private forget(draft: SriLibrary, projectId: string): void {
    if (draft.agents.space === projectId) {
      const loose = new Set(
        draft.questions
          .filter((one) => one.projectId === null)
          .map((one) => one.id),
      );
      draft.agents = {
        see: false,
        act: false,
        approve: false,
        space: null,
        kept: [],
      };
      draft.events = [];
      draft.schedule = null;
      // The artifacts that are shared in a project the person is in are
      // still the agent's to see, through that project: they stay, as
      // ones that came from it. The rest were of this place alone.
      draft.papers = draft.papers.flatMap((paper) => {
        const within = paperProjects(paper).filter((id) =>
          draft.projects.some((one) => one.id === id),
        );
        return paper.ofAnswer || within.length === 0
          ? []
          : [
              {
                ...paper,
                projectId: within[0]!,
                shares: within.slice(1),
                here: false,
                origin: "shared" as const,
              },
            ];
      });
      draft.questions = draft.questions.filter((one) => !loose.has(one.id));
      draft.answers = draft.answers.filter((one) => !loose.has(one.questionId));
      return;
    }

    const questions = new Set(
      draft.questions
        .filter((one) => one.projectId === projectId)
        .map((one) => one.id),
    );
    draft.projects = draft.projects.filter((one) => one.id !== projectId);
    draft.plans = draft.plans.filter((one) => one.projectId !== projectId);
    draft.questions = draft.questions.filter((one) => !questions.has(one.id));
    draft.answers = draft.answers.filter(
      (one) => !questions.has(one.questionId),
    );
  }

  // The project is shared no longer, as far as this computer goes: the
  // person left it or was taken out of it. What the library holds of it
  // stays, as a project of their own.
  end(projectId: string): SriLibrary {
    const state = this.read();
    delete state.projects[projectId];
    this.write(state);
    return this.store.change((draft) => {
      if (this.agent) {
        this.forget(draft, projectId);
        return;
      }

      const project = draft.projects.find((one) => one.id === projectId);
      if (project) {
        project.shared = false;
        // Not put back there unasked (see `left` in sri.ts).
        project.left = true;
      }
    });
  }

  // The service has the project no more for this person: they were taken
  // out of it (by its manager, or because they left its Zulip channel), or
  // it is gone there. It leaves this computer too, with its meetings, its
  // topics and their answers; nothing is a project on this computer alone.
  // The person's own artifacts stay, in no project; those that came from
  // the project go. What it held is first written beside the library
  // (`removed/`, the last twenty), so that a service emptied by mistake
  // does not take everyone's copy with it. On an agent's side no copy is
  // written: the library there is only what the service has, and the
  // person's own computer keeps theirs.
  gone(projectId: string): SriLibrary {
    const state = this.read();
    delete state.projects[projectId];
    this.write(state);
    const library = this.store.read();
    if (
      library.agents.space === projectId ||
      library.projects.every((one) => one.id !== projectId)
    ) {
      return library;
    }

    if (this.agent) {
      return this.store.change((draft) => {
        forgetProject(draft, projectId);
      });
    }

    try {
      const folder = path.join(path.dirname(this.file), "removed");
      fs.mkdirSync(folder, {recursive: true});
      fs.writeFileSync(
        path.join(
          folder,
          `${new Date().toISOString().replaceAll(":", "")}-${projectId}.json`,
        ),
        JSON.stringify(Object.fromEntries(sharedDocs(library, projectId))),
        {mode: 0o600},
      );
      for (const old of fs.readdirSync(folder).toSorted().slice(0, -20)) {
        fs.rmSync(path.join(folder, old), {force: true});
      }
    } catch {
      // The copy is a precaution; without it the project goes all the same.
    }

    return this.store.change((draft) => {
      forgetProject(draft, projectId);
    });
  }

  // What differs here from what the service was last seen to have.
  private changes(library: SriLibrary, projectId: string): ShareChange[] {
    const seen = this.read().projects[projectId];
    if (!seen) {
      return [];
    }

    const here = this.docs(library, projectId, seen);
    const space = library.agents.space === projectId;
    if (here.size === 0 && !(this.agent && space)) {
      // Not in the library (yet): nothing of it is this computer's to say.
      return [];
    }

    const {answers} = this.read();
    const keys = new Set([...here.keys(), ...Object.keys(seen.docs)]);
    return [...keys].flatMap((key) => {
      const local = here.get(key);
      const base = seen.docs[key];
      const {kind} = splitKey(key);
      if (this.agent) {
        // An agent writes, of the library's own place, the kinds that go
        // both ways and nothing else (what it asks of the app it sends
        // itself); an artifact it neither makes nor takes away there,
        // since the file is the app's. Of a project it writes everything
        // but who has which Google account, which it only changes where
        // it is said already: it does not know the accounts the apps know.
        const changeOnly = !local || !base?.body;
        if (
          space
            ? !spaceBothWays.has(kind) || (kind === "paper" && changeOnly)
            : kind === "person" && changeOnly
        ) {
          return [];
        }
      }

      if (kind === "request") {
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
      // What an agent's tool sends keeps what it does not know of the
      // document (`withUnknown`).
      const mine =
        this.agent && local && base?.body
          ? (withUnknown(base.body, local) as ShareBody)
          : local;
      if (same(mine, base?.body ?? undefined)) {
        return [];
      }

      // A kind of document this version of the app does not write is a
      // later version's: it is left as it is there, not taken away.
      if (local === undefined && !shareKinds.has(splitKey(key).kind)) {
        return [];
      }

      return [{...splitKey(key), body: mine ?? null, base: base?.version ?? 0}];
    });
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
      if (this.agent) {
        // The library's own place is known by the document that says
        // whose it is, and that says whether the app acts for agents.
        const about = arrived.find((doc) => splitKey(doc.key).kind === "space");
        if (about) {
          if (about.body === null) {
            this.forget(draft, projectId);
          } else {
            draft.agents = {
              see: true,
              act: about.body.act === true,
              approve: about.body.approve === true,
              space: projectId,
              kept: [],
            };
          }
        }
      }

      const here = this.docs(draft, projectId, seen);
      const apply = new Map<string, ShareBody | undefined>();
      for (const doc of arrived) {
        const before = seen.docs[doc.key];
        // Known already: this computer's own change, come back. A change
        // the service refused is never that, whatever its version.
        if (!refused && before && doc.version <= before.version) {
          continue;
        }

        const merged = merge3(
          before?.body ?? undefined,
          here.get(doc.key),
          doc.body ?? undefined,
        );
        apply.set(
          doc.key,
          merged === undefined ? undefined : (merged as ShareBody),
        );
        seen.docs[doc.key] = {
          version: doc.version,
          body: doc.body,
          ...(doc.via && {via: doc.via}),
        };
      }

      if (draft.agents.space === projectId) {
        applySpaceDocs(draft, apply, this.agent);
      } else if (apply.size > 0 || members) {
        applyDocs(draft, projectId, apply, members);
      }

      if (this.agent && draft.agents.space !== null) {
        // Which answer an artifact is the file of, as the app says it.
        const {space} = draft.agents;
        const docs =
          space === projectId ? seen.docs : this.read().projects[space]?.docs;
        for (const [key, doc] of Object.entries(docs ?? {})) {
          const {kind, id} = splitKey(key);
          const answer = draft.answers.find(
            (one) => one.id === doc.body?.answerId,
          );
          if (
            kind === "paper" &&
            answer &&
            draft.papers.some((one) => one.id === id)
          ) {
            answer.paperId = id;
          }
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
