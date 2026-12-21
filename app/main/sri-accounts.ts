// Whose SRI library this is. The library is kept apart for each Zulip
// account that has been signed in on this computer, so that whoever signs
// in sees their own questions, projects and planned meetings, and someone
// signed out sees none.
//
// Under the app's `sri` folder:
//   account.json        who was signed in last: {"id": 123}, or {"id": null}
//                       once someone signed out
//   accounts/<id>/      that account's library: library.json, share.json,
//                       papers/
//   library.json ...    the library from before accounts were told apart.
//                       It becomes the library of the first account that
//                       signs in, by being moved, never copied or deleted.
//
// Meetings with a transcript and the Google sign-in are not kept here (see
// sri-meetings.ts) and are this computer's, whoever is signed in to Zulip.

import fs from "node:fs";
import path from "node:path";

import {z} from "zod";

const noteSchema = z.object({id: z.number().int().positive().nullable()});

// What the library's own folder holds, for moving it.
const kept = ["library.json", "share.json", "papers"];

export class SriAccounts {
  private readonly base: string;

  constructor(base: string) {
    this.base = base;
  }

  // Who was signed in last: their Zulip number; null if they signed out;
  // undefined if no account was ever told to this computer, in which case
  // the library is the one from before accounts were told apart.
  last(): number | null | undefined {
    try {
      return noteSchema.parse(
        JSON.parse(
          fs.readFileSync(path.join(this.base, "account.json"), "utf8"),
        ),
      ).id;
    } catch {
      return undefined;
    }
  }

  // The Zulip number of the person the library from before accounts were
  // told apart says it is of, if it says.
  private ownerOfOld(): number | undefined {
    try {
      const library = z
        .looseObject({
          me: z.string().nullable(),
          people: z.array(
            z.looseObject({id: z.string(), zulipId: z.number().nullable()}),
          ),
        })
        .parse(
          JSON.parse(
            fs.readFileSync(path.join(this.base, "library.json"), "utf8"),
          ),
        );
      return (
        library.people.find((one) => one.id === library.me)?.zulipId ??
        undefined
      );
    } catch {
      return undefined;
    }
  }

  // Where the library of whoever was signed in last is; undefined if they
  // signed out, so that nobody's is shown.
  directory(): string | undefined {
    const id = this.last();
    if (id === undefined) {
      return this.base;
    }

    return id === null
      ? undefined
      : path.join(this.base, "accounts", String(id));
  }

  // Notes who is signed in now, or with null that nobody is, and says where
  // their library is. The first account ever told takes over the library
  // from before accounts were told apart.
  use(id: number | null): string | undefined {
    fs.mkdirSync(this.base, {recursive: true});
    if (id !== null) {
      const first = !fs.existsSync(path.join(this.base, "accounts"));
      fs.mkdirSync(path.join(this.base, "accounts", String(id)), {
        recursive: true,
      });
      if (first) {
        // The library from before is that of the account it says it is
        // of, if it says; otherwise of whoever signs in first.
        const into = path.join(
          this.base,
          "accounts",
          String(this.ownerOfOld() ?? id),
        );
        fs.mkdirSync(into, {recursive: true});
        for (const name of kept) {
          const from = path.join(this.base, name);
          if (fs.existsSync(from) && !fs.existsSync(path.join(into, name))) {
            fs.renameSync(from, path.join(into, name));
          }
        }
      }
    }

    const temporary = path.join(this.base, "account.json.tmp");
    fs.writeFileSync(temporary, JSON.stringify({id}), {mode: 0o600});
    fs.renameSync(temporary, path.join(this.base, "account.json"));
    return this.directory();
  }
}
