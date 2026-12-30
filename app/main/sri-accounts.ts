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
//                       A move that cannot be done is undone, so that the
//                       library stays whole where it was, and the app says
//                       so; one that was cut short by the app stopping is
//                       finished, into the same account's folder, the next
//                       time an account is told.
//
// Meetings with a transcript and the Google sign-in are not kept here (see
// sri-meetings.ts) and are this computer's, whoever is signed in to Zulip.

import fs from "node:fs";
import path from "node:path";

import {z} from "zod";

import type {SriOtherLibrary} from "../common/sri.ts";

const noteSchema = z.object({id: z.number().int().positive().nullable()});

// What the library's own folder holds, for moving it. In this order: the
// file that says what the library holds goes last, so that a move that is
// cut short leaves a library that still reads whole where it was.
const kept = ["papers", "share.json", "library.json"];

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

  // The folders under `accounts`, by name.
  private folders(): string[] {
    try {
      return fs.readdirSync(path.join(this.base, "accounts")).toSorted();
    } catch {
      return [];
    }
  }

  // Whether the library from before accounts were told apart is still owed
  // to an account: for as long as no account has a library of its own.
  // (Not: for as long as there is no `accounts` folder or no note of who is
  // signed in. Either can be there with the move not done: the folder is
  // made before the move, and someone signed out is noted without one.)
  private owed(): boolean {
    return !this.folders().some((name) =>
      fs.existsSync(path.join(this.base, "accounts", name, "library.json")),
    );
  }

  // The account a move that was cut short was moving the library to: the
  // one whose folder holds files of a library and not yet the library.
  private halfMoved(): number | undefined {
    const name = this.folders().find(
      (one) =>
        /^[1-9]\d*$/v.test(one) &&
        kept.some(
          (piece) =>
            piece !== "library.json" &&
            fs.existsSync(path.join(this.base, "accounts", one, piece)),
        ),
    );
    return name === undefined ? undefined : Number(name);
  }

  // Moves the library from before into `into`, the files first. If
  // something cannot be moved (a file of it open in another program, on
  // Windows), what this call moved is put back and the failure is thrown:
  // the library is then whole where it was, and nothing of it is in two
  // places.
  private move(into: string): void {
    const done: Array<[from: string, to: string]> = [];
    const step = (from: string, to: string): void => {
      fs.renameSync(from, to);
      done.push([from, to]);
    };

    try {
      for (const name of kept) {
        const from = path.join(this.base, name);
        const to = path.join(into, name);
        if (!fs.existsSync(from)) {
          continue;
        }

        if (!fs.existsSync(to)) {
          step(from, to);
        } else if (name === "papers") {
          // Files were moved by a move that was cut short, and others were
          // added where the library still was: they join the first.
          for (const file of fs.readdirSync(from)) {
            if (!fs.existsSync(path.join(to, file))) {
              step(path.join(from, file), path.join(to, file));
            }
          }

          if (fs.readdirSync(from).length === 0) {
            fs.rmdirSync(from);
          }
        }
      }
    } catch (error) {
      for (const [from, to] of done.toReversed()) {
        fs.mkdirSync(path.dirname(from), {recursive: true});
        fs.renameSync(to, from);
      }

      throw error;
    }
  }

  // Notes who is signed in now, or with null that nobody is, and says where
  // their library is. The first account ever told takes over the library
  // from before accounts were told apart. Throws, with nothing changed and
  // nobody noted, if that library cannot be moved.
  use(id: number | null): string | undefined {
    fs.mkdirSync(this.base, {recursive: true});
    if (id !== null && this.owed()) {
      // The library from before is that of the account a move that was cut
      // short was taking it to; else of the account it says it is of, if
      // it says; else of whoever signs in first.
      const into = path.join(
        this.base,
        "accounts",
        String(this.halfMoved() ?? this.ownerOfOld() ?? id),
      );
      fs.mkdirSync(into, {recursive: true});
      this.move(into);
    }

    if (id !== null) {
      fs.mkdirSync(path.join(this.base, "accounts", String(id)), {
        recursive: true,
      });
    }

    const temporary = path.join(this.base, "account.json.tmp");
    fs.writeFileSync(temporary, JSON.stringify({id}), {mode: 0o600});
    fs.renameSync(temporary, path.join(this.base, "account.json"));
    return this.directory();
  }

  // What a library holds, read without minding its exact form: how much is
  // in it, whose it says it is, and when it was last written. Undefined if
  // there is none there.
  private summary(directory: string): Omit<SriOtherLibrary, "id"> | undefined {
    try {
      const file = path.join(directory, "library.json");
      const library = z
        .looseObject({
          me: z.string().nullable().catch(null),
          people: z
            .array(z.looseObject({id: z.string(), name: z.string()}))
            .catch([]),
          projects: z.array(z.unknown()).catch([]),
          plans: z.array(z.unknown()).catch([]),
          papers: z.array(z.unknown()).catch([]),
          questions: z
            .array(z.looseObject({sample: z.boolean().catch(false)}))
            .catch([]),
        })
        .parse(JSON.parse(fs.readFileSync(file, "utf8")));
      return {
        owner: library.people.find((one) => one.id === library.me)?.name ?? "",
        projects: library.projects.length,
        meetings: library.plans.length,
        questions: library.questions.filter((one) => !one.sample).length,
        artifacts: library.papers.length,
        changed: fs.statSync(file).mtime.toISOString(),
      };
    } catch {
      return undefined;
    }
  }

  private static holds(
    summary: Omit<SriOtherLibrary, "id"> | undefined,
  ): boolean {
    return (
      summary !== undefined &&
      summary.projects +
        summary.meetings +
        summary.questions +
        summary.artifacts >
        0
    );
  }

  // The other libraries on this computer that hold something: those of
  // other Zulip accounts, and the one from before accounts were told apart
  // if it is still where it was (`id` null). For someone whose own library
  // is empty to find what they made under another account.
  others(): SriOtherLibrary[] {
    const mine = this.last();
    const found: SriOtherLibrary[] = [];
    const old = this.summary(this.base);
    if (mine !== undefined && SriAccounts.holds(old)) {
      found.push({id: null, ...old!});
    }

    let ids: string[] = [];
    try {
      ids = fs.readdirSync(path.join(this.base, "accounts"));
    } catch {}

    for (const name of ids) {
      const id = Number(name);
      const summary = this.summary(path.join(this.base, "accounts", name));
      if (Number.isInteger(id) && id !== mine && SriAccounts.holds(summary)) {
        found.push({id, ...summary!});
      }
    }

    return found.toSorted((a, b) => b.changed.localeCompare(a.changed));
  }

  // Gives the account that is signed in a copy of another library on this
  // computer (see `others`), files and all. Only into a library that holds
  // nothing, and the other one stays as it is.
  adopt(from: number | null): void {
    const own = this.directory();
    const mine = this.last();
    if (own === undefined || mine === undefined || mine === null) {
      throw new Error("Nobody is signed in to Zulip.");
    }

    if (SriAccounts.holds(this.summary(own))) {
      throw new Error("This account's library is not empty.");
    }

    const source =
      from === null
        ? this.base
        : path.join(this.base, "accounts", String(from));
    if (from === mine || !SriAccounts.holds(this.summary(source))) {
      throw new Error("That library is not there.");
    }

    fs.mkdirSync(own, {recursive: true});
    for (const name of kept) {
      if (fs.existsSync(path.join(source, name))) {
        fs.rmSync(path.join(own, name), {recursive: true, force: true});
        fs.cpSync(path.join(source, name), path.join(own, name), {
          recursive: true,
        });
      }
    }
  }
}
