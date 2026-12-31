// Artifacts shared in projects: their files on the overlay service.
//
// What is said of a shared artifact travels with its project's documents
// (app/common/sri-share.ts, kind "paper"). Its file is kept with the
// project on the service, under the artifact's id, which is the same on
// every computer. This file sends the files that are on this computer and
// not yet there, a few at each bringing up to date, and fetches one that
// someone else shared when it is first opened here.
//
// The same bytes are not sent twice where the service can help it: a file
// that is there already under that id with that hash is left alone, and a
// file the person can already reach in another project is asked to be
// copied there by its hash before its bytes are sent (a service that
// cannot do that says so, and the bytes go).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {z} from "zod";

import {type SriLibrary, paperProjects} from "../common/sri.ts";

import {type SriStore, fileHash} from "./sri-store.ts";

// The service's answer to one request: its status, and its body as JSON
// where it is that, as bytes where a file was asked for.
export type FilesAnswer = {status: number; json?: unknown; bytes?: Buffer};
export type FilesAsk = (
  method: "GET" | "PUT" | "POST" | "DELETE",
  pathname: string,
  body?: Buffer | Record<string, unknown>,
) => Promise<FilesAnswer>;

// Asks the service at `base` as whoever `token` signs in.
export function filesAsk(base: string, token: string): FilesAsk {
  return async (method, pathname, body) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined && {
          "Content-Type": Buffer.isBuffer(body)
            ? "application/octet-stream"
            : "application/json",
        }),
      },
      ...(body !== undefined && {
        body: Buffer.isBuffer(body)
          ? new Uint8Array(body)
          : JSON.stringify(body),
      }),
    });
    if (
      method === "GET" &&
      response.ok &&
      !(response.headers.get("content-type") ?? "").includes("json")
    ) {
      return {
        status: response.status,
        bytes: Buffer.from(await response.arrayBuffer()),
      };
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      json = undefined;
    }

    return {status: response.status, json};
  };
}

const listSchema = z.object({
  files: z.array(
    z.object({
      id: z.string(),
      size: z.number(),
      sha256: z.string().optional(),
      updated: z.number().optional(),
    }),
  ),
});

export type FilesSent = {
  sent: number;
  left: number;
  tooLarge: number;
  problem: string;
};

// A file that is on the service for no artifact of the project is taken
// away there once it is this old: not sooner, because whoever shared an
// artifact a moment ago may have sent its file before this computer heard
// of the artifact.
const strayAfter = 3600;

// Sends the files of the artifacts shared in projects that are on this
// computer and not on the service, at most a few at a time, and takes away
// there what belongs to no artifact any more. `most` is the largest file
// the service takes.
//
// `settled`, where it is given, remembers for each project what was there
// to send when everything of it was found on the service, so that the
// service is not asked for its list at every bringing up to date: only
// when what is here changed, and otherwise every ten minutes, which is
// when stray files are looked for.
export type FilesSettled = Map<string, {mark: string; at: number}>;
export async function sendProjectFiles(
  store: SriStore,
  ask: FilesAsk,
  most: number,
  settled?: FilesSettled,
): Promise<FilesSent> {
  const done: FilesSent = {sent: 0, left: 0, tooLarge: 0, problem: ""};
  let bytes = 0;
  for (const project of store.read().projects) {
    if (!project.shared) {
      continue;
    }

    const mark = store
      .read()
      .papers.filter(
        (paper) =>
          !paper.ofAnswer &&
          paper.here &&
          paperProjects(paper).includes(project.id),
      )
      .map((paper) => `${paper.id}:${paper.sha256}:${paper.size}`)
      .toSorted()
      .join(" ");
    const last = settled?.get(project.id);
    if (last && last.mark === mark && Date.now() - last.at < 600_000) {
      // Too large for the service is still said, each time.
      done.tooLarge += store
        .read()
        .papers.filter(
          (paper) =>
            !paper.ofAnswer &&
            paper.here &&
            paper.size > most &&
            paperProjects(paper).includes(project.id),
        ).length;
      continue;
    }

    const before = {left: done.left, problem: done.problem};

    const papers = store
      .read()
      .papers.filter(
        (paper) => !paper.ofAnswer && paperProjects(paper).includes(project.id),
      );
    const at = `/projects/${project.id}/files`;
    // eslint-disable-next-line no-await-in-loop
    const listed = await ask("GET", at);
    const there = listSchema.safeParse(listed.json);
    if (listed.status !== 200 || !there.success) {
      if (papers.length > 0) {
        done.problem = `the service's files (${listed.status})`;
      }

      continue;
    }

    const kept = new Map(there.data.files.map((file) => [file.id, file]));
    for (const paper of papers) {
      if (!paper.here) {
        continue;
      }

      const file = store.paperFile(paper);
      let hash = paper.sha256;
      if (hash === "") {
        // One from before hashes were kept: worked out once, and noted.
        try {
          // eslint-disable-next-line no-await-in-loop
          hash = await fileHash(file);
          store.notePaper(paper.id, {sha256: hash});
        } catch {
          continue;
        }
      }

      const has = kept.get(paper.id);
      if (
        has &&
        (has.sha256 === undefined
          ? has.size === paper.size
          : has.sha256 === hash)
      ) {
        continue;
      }

      if (paper.size > most) {
        done.tooLarge += 1;
        continue;
      }

      if (done.sent >= 4 || bytes > 60_000_000) {
        done.left += 1;
        continue;
      }

      // By its hash first: the bytes may be on the service already, for
      // another project the person is in.
      // eslint-disable-next-line no-await-in-loop
      const copied = await ask("POST", `${at}/${paper.id}/copy`, {
        sha256: hash,
      });
      if (copied.status !== 200) {
        let body: Buffer;
        try {
          // eslint-disable-next-line no-await-in-loop
          body = await fs.promises.readFile(file);
        } catch {
          continue;
        }

        // eslint-disable-next-line no-await-in-loop
        const put = await ask("PUT", `${at}/${paper.id}`, body);
        if (put.status !== 200) {
          done.problem = `a file was not taken (${put.status})`;
          break;
        }

        bytes += body.length;
      }

      done.sent += 1;
    }

    const ids = new Set(papers.map((paper) => paper.id));
    for (const [id, file] of kept) {
      if (
        !ids.has(id) &&
        file.updated !== undefined &&
        file.updated < Date.now() / 1000 - strayAfter
      ) {
        // eslint-disable-next-line no-await-in-loop
        await ask("DELETE", `${at}/${encodeURIComponent(id)}`);
      }
    }

    // Everything of this project that is here is there (or too large to
    // be): not asked about again until that changes, or for a while.
    if (done.left === before.left && done.problem === before.problem) {
      settled?.set(project.id, {mark, at: Date.now()});
    } else {
      settled?.delete(project.id);
    }
  }

  return done;
}

// Fetches the file of an artifact that someone else shared, from whichever
// of its projects has it, and notes that it is on this computer now.
export async function fetchPaperFile(
  store: SriStore,
  ask: FilesAsk,
  id: string,
): Promise<SriLibrary> {
  const library = store.read();
  const paper = library.papers.find((one) => one.id === id);
  if (!paper) {
    throw new Error("Artifact not found.");
  }

  const file = store.paperFile(paper);
  if (fs.existsSync(file)) {
    return paper.here ? library : store.notePaper(id, {here: true});
  }

  let status = 404;
  for (const projectId of paperProjects(paper)) {
    // eslint-disable-next-line no-await-in-loop
    const got = await ask("GET", `/projects/${projectId}/files/${id}`);
    status = got.status;
    if (got.status === 200 && got.bytes) {
      // eslint-disable-next-line no-await-in-loop
      await fs.promises.mkdir(path.dirname(file), {recursive: true});
      const arriving = `${file}.arriving`;
      // eslint-disable-next-line no-await-in-loop
      await fs.promises.writeFile(arriving, got.bytes, {mode: 0o600});
      // eslint-disable-next-line no-await-in-loop
      await fs.promises.rename(arriving, file);
      return store.notePaper(id, {
        here: true,
        size: got.bytes.length,
        sha256: crypto.createHash("sha256").update(got.bytes).digest("hex"),
      });
    }
  }

  throw new Error(
    status === 404
      ? "Its file is not on Iliad's server yet. It is sent from the computer of whoever added it, while the app is open there."
      : `Its file could not be fetched (${status}).`,
  );
}
