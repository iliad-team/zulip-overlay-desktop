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

import fs from "node:fs";
import path from "node:path";

import {z} from "zod";

import {
  type ShareBody,
  type ShareChange,
  type SharePulled,
  type SharePushed,
  applyDocs,
  merge3,
  same,
  shareKey,
  sharedDocs,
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
        }),
      ),
    }),
  ),
});
type State = z.infer<typeof stateSchema>;
type Seen = State["projects"][string];

// What the window is handed back: the library as it now is, the changes to
// send to the service for this project, and the rev to ask from next time.
export type ShareStep = {
  library: SriLibrary;
  changes: ShareChange[];
};

export class SriShare {
  private readonly store: SriStore;

  constructor(store: SriStore) {
    this.store = store;
  }

  // Beside the library, wherever that is now: each account has its own.
  private get file(): string {
    return path.join(this.store.where(), "share.json");
  }

  private read(): State {
    try {
      return stateSchema.parse(JSON.parse(fs.readFileSync(this.file, "utf8")));
    } catch {
      return {projects: {}};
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
      }
    });
  }

  // What differs here from what the service was last seen to have.
  private changes(library: SriLibrary, projectId: string): ShareChange[] {
    const seen = this.read().projects[projectId];
    if (!seen) {
      return [];
    }

    const here = sharedDocs(library, projectId);
    if (here.size === 0) {
      // Not in the library (yet): nothing of it is this computer's to say.
      return [];
    }

    const keys = new Set([...here.keys(), ...Object.keys(seen.docs)]);
    return [...keys].flatMap((key) => {
      const local = here.get(key);
      const base = seen.docs[key];
      if (same(local, base?.body ?? undefined)) {
        return [];
      }

      return [
        {...splitKey(key), body: local ?? null, base: base?.version ?? 0},
      ];
    });
  }

  // Documents as the service now has them are brought together with the
  // library: for each, what the service had before (`seen`), what is here,
  // and what the service has now.
  private merge(
    projectId: string,
    seen: Seen,
    arrived: Array<{key: string; version: number; body: ShareBody | null}>,
    members?: SharePulled["members"],
    refused = false,
  ): SriLibrary {
    return this.store.change((draft) => {
      const here = sharedDocs(draft, projectId);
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
        seen.docs[doc.key] = {version: doc.version, body: doc.body};
      }

      if (apply.size > 0 || members) {
        applyDocs(draft, projectId, apply, members);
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
          seen.docs[key] = {version: result.version, body: change.body};
        }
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
