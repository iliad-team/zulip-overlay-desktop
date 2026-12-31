// A library as words for a reader. Nothing here knows the fields of a
// project, a meeting or anything else: every thing is printed as the app
// keeps it, field by field, with each id followed by what it is the id of.
// So what the app adds to a thing shows here without a change to the tool.

import type {SriLibrary} from "../../app/common/sri.ts";

import {Fail} from "./service.ts";

// Everything in a library that has an id: what it is, what it is called,
// and what it is in.
export type Thing = {
  id: string;
  kind: string; // As the app's code calls it: project, question, plan, …
  label: string;
  raw: Record<string, unknown>;
  in: Thing | undefined;
};

// The code's word for a kind, and the word the app shows people.
const shown: Record<string, string> = {
  question: "topic",
  plan: "meeting",
  task: "to-do",
  paper: "artifact",
  person: "person",
};
export const kindWord = (kind: string): string => shown[kind] ?? kind;
// What is said at the command line for a kind, as the code's word.
const said: Record<string, string> = {
  topic: "question",
  topics: "question",
  questions: "question",
  meeting: "plan",
  meetings: "plan",
  plans: "plan",
  todo: "task",
  todos: "task",
  "to-do": "task",
  "to-dos": "task",
  step: "task",
  steps: "task",
  tasks: "task",
  artifact: "paper",
  artifacts: "paper",
  papers: "paper",
  people: "person",
  persons: "person",
  projects: "project",
  answers: "answer",
  events: "event",
  owner: "person",
  member: "project",
  follow: "plan",
};
export const kindSaid = (word: string): string => said[word] ?? word;

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && uuid.test(value);
export const short = (id: string): string => id.slice(0, 8);
export const quote = (value: unknown): string => JSON.stringify(value);
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;
export const brief = (value: string, most = 90): string => {
  const line = value.replaceAll(/\s+/g, " ").trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};

const singular = (key: string): string =>
  key === "people"
    ? "person"
    : key === "series"
      ? key
      : key.replace(/ies$/, "y").replace(/s$/, "");

export function indexOf(library: SriLibrary): Map<string, Thing> {
  const things = new Map<string, Thing>();
  const walk = (value: unknown, key: string, within: Thing | undefined) => {
    if (Array.isArray(value)) {
      for (const one of value) {
        walk(one, key, within);
      }

      return;
    }

    if (value === null || typeof value !== "object") {
      return;
    }

    const raw = value as Record<string, unknown>;
    let here = within;
    if (isUuid(raw.id)) {
      const label = [raw.title, raw.text, raw.label, raw.name, raw.url].find(
        (one) => typeof one === "string" && one !== "",
      );
      here = {
        id: raw.id,
        kind: singular(key),
        label: typeof label === "string" ? label : "",
        raw,
        in: within,
      };
      // The first to have an id keeps it: a thing is named where it is.
      if (!things.has(raw.id)) {
        things.set(raw.id, here);
      }
    }

    for (const [inner, child] of Object.entries(raw)) {
      walk(child, inner, here);
    }
  };

  for (const [key, value] of Object.entries(library)) {
    walk(value, key, undefined);
  }

  return things;
}

export const naming = (thing: Thing): string =>
  `${kindWord(thing.kind)} ${thing.label === "" ? "" : `${quote(brief(thing.label, 60))} `}(${short(thing.id)})`;

// The thing that is meant by what was said: an id or its first characters,
// or its name, or a part of its name that only it has. `kinds` are the
// kinds it is likely to be, by which more than one match is told apart.
export function pick(
  things: Map<string, Thing>,
  word: string,
  kinds: string[] = [],
  what = "thing",
  within?: string,
): Thing {
  const all = [...things.values()];
  const lower = word.trim().toLowerCase();
  if (lower === "") {
    throw new Fail(`Say which ${what}: its id, or its name.`);
  }

  const exact = things.get(lower);
  if (exact) {
    return exact;
  }

  const sets = [
    /^[\da-f-]{4,}$/.test(lower)
      ? all.filter((one) => one.id.startsWith(lower))
      : [],
    all.filter((one) => one.label.toLowerCase() === lower),
    all.filter((one) => one.label.toLowerCase().includes(lower)),
  ];
  for (const found of sets) {
    const likely = found.filter((one) => kinds.includes(one.kind));
    let narrowed = likely.length > 0 ? likely : found;
    // A project before what is in it and has the project's name in its
    // own words.
    const project = narrowed.find((one) => one.kind === "project");
    if (
      project &&
      narrowed.every(
        (one) =>
          one === project ||
          one.raw.projectId === project.id ||
          one.in?.id === project.id,
      )
    ) {
      narrowed = [project];
    }

    // Of several, the one in the project that was said with it.
    const inside = narrowed.filter(
      (one) => one.raw.projectId === within || one.in?.id === within,
    );
    narrowed = inside.length === 1 ? inside : narrowed;
    if (narrowed.length === 1) {
      return narrowed[0]!;
    }

    if (narrowed.length > 1) {
      throw new Fail(`${quote(word)} is more than one ${what}:`, [
        ...narrowed.slice(0, 12).map((one) => `  ${naming(one)}`),
        ...(narrowed.length > 12 ? [`  and ${narrowed.length - 12} more`] : []),
        "Say it by its id.",
      ]);
    }
  }

  throw new Fail(
    `There is no ${what} ${quote(word)}.`,
    "sri projects lists the projects, and sri show PROJECT what is in one.",
  );
}

// A value as lines, in the manner of YAML. `name` says what an id is the
// id of. What is empty is left out unless `all`.
export function lines(
  value: unknown,
  name: (id: string) => string | undefined,
  all = false,
  indent = "",
): string[] {
  const empty = (one: unknown): boolean =>
    one === null ||
    one === "" ||
    one === undefined ||
    (Array.isArray(one) && one.length === 0) ||
    // A thing all of whose parts are empty.
    (typeof one === "object" &&
      one !== null &&
      !Array.isArray(one) &&
      Object.values(one).every((inner) => empty(inner)));
  const scalar = (one: unknown): string => {
    if (isUuid(one)) {
      const named = name(one);
      return named === undefined ? one : `${short(one)} (${named})`;
    }

    return typeof one === "string" ? one : JSON.stringify(one);
  };

  const out: string[] = [];
  const field = (key: string, one: unknown, lead: string, rest: string) => {
    if (typeof one === "string" && one.includes("\n")) {
      out.push(`${lead}${key}: |`);
      for (const line of one.split("\n")) {
        out.push(`${rest}  ${line}`);
      }
    } else if (Array.isArray(one) && !empty(one)) {
      if (one.every((each) => typeof each !== "object" || each === null)) {
        out.push(
          `${lead}${key}: ${one.map((each) => scalar(each)).join(", ")}`,
        );
      } else {
        out.push(`${lead}${key}:`);
        for (const each of one) {
          const inner = lines(each, name, all, `${rest}    `);
          if (inner.length > 0) {
            out.push(`${rest}  - ${inner[0]!.trimStart()}`, ...inner.slice(1));
          }
        }
      }
    } else if (typeof one === "object" && one !== null && !empty(one)) {
      out.push(`${lead}${key}:`, ...lines(one, name, all, `${rest}  `));
    } else {
      out.push(`${lead}${key}: ${empty(one) ? "" : scalar(one)}`.trimEnd());
    }
  };

  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [`${indent}${scalar(value)}`];
  }

  for (const [key, one] of Object.entries(value)) {
    if (all || !empty(one)) {
      field(key, one, indent, indent);
    }
  }

  return out;
}

// ------------------------------------------------------- what changed

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

// What tells one thing of a list from another: its id, or whom or what it
// is about.
const keyOf = (one: unknown): string | undefined => {
  if (one === null || typeof one !== "object") {
    return undefined;
  }

  const raw = one as Record<string, unknown>;
  return [raw.id, raw.personId, raw.questionId].find(
    (key): key is string => typeof key === "string",
  );
};

const identified = (value: unknown): value is Array<Record<string, unknown>> =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((one) => keyOf(one) !== undefined);

const labelOf = (raw: Record<string, unknown>): string => {
  const label = [raw.title, raw.text, raw.label, raw.name, raw.url].find(
    (one) => typeof one === "string" && one !== "",
  );
  return `${typeof label === "string" ? `${quote(brief(label, 60))} ` : ""}(${short(String(raw.id))})`;
};

// What differs between two states of a thing, as lines: field by field,
// and for a list of things with ids, thing by thing.
export function differences(
  before: unknown,
  after: unknown,
  name: (id: string) => string | undefined,
  indent = "  ",
): string[] {
  const out: string[] = [];
  const word = (value: unknown): string =>
    value === null || value === undefined || value === ""
      ? "nothing"
      : isUuid(value)
        ? `${short(value)}${name(value) === undefined ? "" : ` (${name(value)})`}`
        : typeof value === "string"
          ? quote(brief(value, 240))
          : brief(JSON.stringify(value), 240);
  const a = (before ?? {}) as Record<string, unknown>;
  const b = (after ?? {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const was = a[key];
    const is = b[key];
    if (same(was, is)) {
      continue;
    }

    if (
      typeof was === "string" &&
      typeof is === "string" &&
      (was.includes("\n") || is.includes("\n"))
    ) {
      const old = new Set(was.split("\n"));
      const now = new Set(is.split("\n"));
      const added = is.split("\n").filter((line) => !old.has(line));
      const gone = was.split("\n").filter((line) => !now.has(line));
      out.push(
        `${indent}${key}: ${plural(added.length, "line")} added, ${gone.length} taken out`,
        ...added.slice(0, 12).map((line) => `${indent}  + ${brief(line, 100)}`),
        ...gone.slice(0, 12).map((line) => `${indent}  - ${brief(line, 100)}`),
      );
    } else if (identified(was) || identified(is)) {
      const old = new Map(
        (identified(was) ? was : []).map((one) => [keyOf(one)!, one]),
      );
      const now = new Map(
        (identified(is) ? is : []).map((one) => [keyOf(one)!, one]),
      );
      // A thing with a name of its own by that; one that is about a person
      // or a topic by theirs.
      const called = (id: string, one: Record<string, unknown>): string =>
        `${typeof one.id === "string" ? labelOf(one) : (name(id) ?? short(id))}${
          typeof one.projectId === "string" && name(one.projectId)
            ? ` in ${name(one.projectId)}`
            : ""
        }`;
      out.push(`${indent}${key}:`);
      for (const [id, one] of now) {
        const earlier = old.get(id);
        if (!earlier) {
          out.push(`${indent}  added ${called(id, one)}`);
        } else if (!same(earlier, one)) {
          out.push(
            `${indent}  changed ${called(id, one)}`,
            ...differences(earlier, one, name, `${indent}    `),
          );
        }
      }

      for (const [id, one] of old) {
        if (!now.has(id)) {
          out.push(`${indent}  taken out ${called(id, one)}`);
        }
      }
    } else {
      out.push(`${indent}${key}: ${word(was)} -> ${word(is)}`);
    }
  }

  return out;
}
