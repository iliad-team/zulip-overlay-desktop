#!/usr/bin/env node
// sri: the shared projects of the Iliad app's SRI side, from a command line.
//
// It is made for an agent (a Claude) that works for a person without being at
// that person's computer: it reads and changes what the app shows on its SRI
// side (projects with their notes and next steps, questions, answers, planned
// meetings), and the app of everyone in the project shows the change within
// a quarter of a minute.
//
// How it fits together:
// - A project that is shared is kept by the overlay service as documents
//   (`project`, `question`, `answer`, `plan`, `person`), each JSON with a
//   version. What a kind holds is said in `app/common/sri-share.ts` and
//   `app/common/sri.ts`; this file writes the same forms and checks them
//   before it sends anything, because the app leaves out a document it
//   cannot read. `tests/sri-cli.test.mjs` holds this file to the app's own
//   schemas.
// - A change is made on the document as the service has it at that moment
//   and sent with the version it was made from. If someone else was first
//   the service refuses, and the change is made again on what they wrote
//   (`commit`). So nothing is written over, here or in the app.
// - The agent signs in as the person: the service gives a sentence that the
//   person sends to the overlay's bot in Zulip, which proves who they are.
//   The token is the person's for shared projects only, and what it writes
//   is marked with the agent's name (the service's `updated_via`).
//
// One file, no dependencies, Node 18 or later. `sri help` is the manual.

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import tls from "node:tls";
import {pathToFileURL} from "node:url";

export const defaultService = "https://mcp.iliad.ac/overlay";

// Something the person at the command line can act on: said without a stack.
export class Fail extends Error {
  constructor(message, hints = []) {
    super(message);
    this.hints = Array.isArray(hints) ? hints : [hints];
  }
}

// ------------------------------------------------------------- the service

function proxyFor(url, environ) {
  const proxy =
    environ.HTTPS_PROXY ??
    environ.https_proxy ??
    environ.ALL_PROXY ??
    environ.all_proxy;
  if (!proxy) {
    return undefined;
  }

  const none = (environ.NO_PROXY ?? environ.no_proxy ?? "")
    .split(",")
    .map((one) => one.trim().toLowerCase())
    .filter(Boolean);
  const host = url.hostname.toLowerCase();
  if (
    none.some(
      (one) =>
        one === "*" ||
        host === one.replace(/^\./, "") ||
        host.endsWith(one.startsWith(".") ? one : `.${one}`),
    )
  ) {
    return undefined;
  }

  return URL.canParse(proxy) ? new URL(proxy) : undefined;
}

// A connection to `url`'s host through an HTTP proxy (CONNECT), which is how
// a sandboxed agent usually reaches anything.
function tunnel(proxy, url) {
  return new Promise((resolve, reject) => {
    const target = `${url.hostname}:${url.port || 443}`;
    const headers = {Host: target};
    if (proxy.username !== "") {
      headers["Proxy-Authorization"] = `Basic ${Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
      ).toString("base64")}`;
    }

    const lib = proxy.protocol === "https:" ? https : http;
    const asked = lib.request({
      host: proxy.hostname,
      port: proxy.port || (proxy.protocol === "https:" ? 443 : 80),
      method: "CONNECT",
      path: target,
      headers,
      timeout: 30_000,
    });
    asked.on("connect", (answer, socket) => {
      if (answer.statusCode === 200) {
        resolve(socket);
      } else {
        socket.destroy();
        reject(
          new Fail(
            `the proxy (${proxy.host}) refused the way to ${url.hostname}: ${answer.statusCode} ${answer.statusMessage ?? ""}`.trim(),
            "This environment may not be allowed to reach that host: ask whoever set it up to allow it.",
          ),
        );
      }
    });
    asked.on("timeout", () => {
      asked.destroy(new Error("the proxy did not answer"));
    });
    asked.on("error", reject);
    asked.end();
  });
}

// How the service is asked: (method, path, body, token) -> {status, body}.
// `service` is its address: https://…, http://… or unix:/path/to/socket.
export function transport(service, environ = process.env) {
  return async (method, address, body, token) => {
    // A file goes as its bytes; everything else as JSON.
    const payload =
      body === undefined
        ? undefined
        : Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body);
    const headers = {
      Accept: "application/json",
      "User-Agent": "sri-cli",
      ...(payload !== undefined && {
        "Content-Type": Buffer.isBuffer(body)
          ? "application/octet-stream"
          : "application/json",
        "Content-Length": Buffer.byteLength(payload),
      }),
      ...(token && {Authorization: `Bearer ${token}`}),
    };
    let lib = http;
    let options;
    if (service.startsWith("unix:")) {
      options = {socketPath: service.slice(5), path: address};
    } else {
      const url = new URL(service.replace(/\/+$/, "") + address);
      options = {
        host: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
      };
      if (url.protocol === "https:") {
        lib = https;
        const proxy = proxyFor(url, environ);
        if (proxy) {
          const socket = await tunnel(proxy, url);
          // Node takes a connection of one's own only where no agent is
          // named at all; with `agent: false` it would connect directly.
          options.createConnection = () =>
            tls.connect({socket, servername: url.hostname});
        }
      }
    }

    return new Promise((resolve, reject) => {
      const asked = lib.request(
        {
          ...options,
          method,
          headers,
          // A file of tens of megabytes takes its time.
          timeout: Buffer.isBuffer(body) ? 600_000 : 120_000,
        },
        (answer) => {
          const parts = [];
          answer.on("data", (part) => parts.push(part));
          answer.on("end", () => {
            const bytes = Buffer.concat(parts);
            const text = bytes.toString("utf8");
            let read;
            try {
              read = JSON.parse(text);
            } catch {
              read = undefined;
            }

            resolve({status: answer.statusCode ?? 0, body: read, text, bytes});
          });
        },
      );
      asked.on("timeout", () => {
        asked.destroy(new Error("no answer in time"));
      });
      asked.on("error", reject);
      asked.end(payload);
    });
  };
}

// ------------------------------------------------------- what is kept here
//
// In SRI_HOME (~/.config/sri-cli unless said): `session.json`, the sign-in
// (the service's address, the token, who it is) and what of each project
// was last read; `login.json`, a sign-in that is under way.

class Home {
  constructor(directory) {
    this.directory = directory;
  }

  read(name) {
    try {
      return JSON.parse(
        fs.readFileSync(path.join(this.directory, name), "utf8"),
      );
    } catch {
      return undefined;
    }
  }

  write(name, value) {
    fs.mkdirSync(this.directory, {recursive: true, mode: 0o700});
    const file = path.join(this.directory, name);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), {
      mode: 0o600,
    });
    fs.renameSync(`${file}.tmp`, file);
  }

  remove(name) {
    fs.rmSync(path.join(this.directory, name), {force: true});
  }

  // The names of what is kept here that begin with `start`.
  list(start) {
    try {
      return fs
        .readdirSync(this.directory)
        .filter((name) => name.startsWith(start) && name.endsWith(".json"));
    } catch {
      return [];
    }
  }
}

// --------------------------------------------------------- forms and checks
//
// The same limits as the app's schemas (app/common/sri.ts). Each takes what
// was typed and gives what is kept, or says what is wrong with it.

const count = (text) => [...text].length;

function text(value, what, {min = 0, max, trim = false}) {
  const kept = trim ? value.trim() : value;
  if (count(kept) < min) {
    throw new Fail(`${what} cannot be empty.`);
  }

  if (kept.length > max) {
    throw new Fail(
      `${what} can be at most ${max} characters; this is ${kept.length}.`,
    );
  }

  return kept;
}

const titleOf = (value, what = "A title") =>
  text(value, what, {min: 1, max: 240, trim: true});

function dayOf(value, what) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = match && new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  if (!date || date.toISOString().slice(0, 10) !== value) {
    throw new Fail(
      `${what} is a day written as YYYY-MM-DD, such as 2026-12-24; "${value}" is not.`,
    );
  }

  return value;
}

// A day, or nothing where "none" is said.
const dayOrNone = (value, what) =>
  value === "none" || value === "" ? null : dayOf(value, what);

function clockOf(value) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new Fail(
      `A time is written as HH:MM on a 24-hour clock, such as 15:30; "${value}" is not.`,
    );
  }

  return value;
}

function zoneOf(value) {
  try {
    new Intl.DateTimeFormat("en-US", {timeZone: value}).format(0);
  } catch {
    throw new Fail(
      `"${value}" is not a time zone. Name one as a place, such as Europe/Amsterdam or America/Los_Angeles.`,
    );
  }

  if (value === "" || value.length > 60) {
    throw new Fail("Name a time zone, such as Europe/Amsterdam.");
  }

  return value;
}

function linkOf(value, what) {
  if (
    !URL.canParse(value) ||
    new URL(value).protocol !== "https:" ||
    value.length > 2000 ||
    /\s/.test(value)
  ) {
    throw new Fail(
      `${what} is a link that begins https://; "${value}" is not.`,
    );
  }

  return value;
}

function emailOf(value) {
  const address = value.trim().toLowerCase();
  if (
    !/^[a-z0-9_'+-]+(?:\.[a-z0-9_'+-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(
      address,
    ) ||
    address.length > 200
  ) {
    throw new Fail(`"${value}" is not an email address.`);
  }

  return address;
}

function oneOf(value, allowed, what) {
  if (!allowed.includes(value)) {
    throw new Fail(
      `${what} is one of: ${allowed.join(", ")}. "${value}" is not.`,
    );
  }

  return value;
}

const destinations = {anthropic: "Anthropic", swarm: "our swarm"};
const verdicts = {
  solved: "solved according to the spirit",
  letter: "solved according to the letter, spirit unclear",
  partial: "not solved / partially solved",
};
const sources = {
  self: "their own",
  anthropic: "from Anthropic",
  swarm: "from our swarm",
};

// Where a next step stands (`sriStepStatuses` in app/common/sri.ts), the
// types of a meeting, the kinds of card that say what follows from one,
// and the parts of a sprint's charter and of a checkpoint's memo.
const stepStatuses = {
  open: "open",
  done: "done",
  risk: "at risk",
  renegotiated: "renegotiated",
};
const planTypes = {
  plain: "meeting",
  kickoff: "kick-off",
  checkpoint: "checkpoint",
  roundoff: "round-off",
};
const cardKinds = {
  outcome: ["agreed on a question", "agreed on questions"],
  todo: ["to-do", "to-dos"],
  status: ["status of a to-do", "statuses of to-dos"],
  decision: ["decision", "decisions"],
  answer: ["answer", "answers"],
  meeting: ["follow-up meeting", "follow-up meetings"],
  charter: ["sprint charter", "sprint charters"],
  post: ["summary", "summaries"],
};
// What a card of each kind is given with, besides "kind" and "source".
const cardFields = {
  outcome: ["question", "text"],
  todo: ["text", "owner", "due"],
  status: ["step", "status", "text", "due"],
  decision: ["text"],
  answer: ["question", "text"],
  meeting: ["title", "date", "time", "questions", "people"],
  charter: [
    "object",
    "hypothesis",
    "success",
    "deliverables",
    "criteria",
    "decisionDay",
  ],
  post: ["text"],
};
const charterParts = {
  object: "Object of study",
  hypothesis: "Hypothesis for the month",
  success: "Success criteria",
  deliverables: "4-week deliverables",
  criteria: "Decision criteria",
};
const memoParts = {
  state: "Current state",
  changed: "What changed",
  blockers: "Blockers",
  next: "Next week's commitment",
};
const cardStates = {proposed: "open", accepted: "yes", rejected: "no"};

// Where a next step stands as the app reads it: its tick says done, and a
// status that disagrees with the tick gives way to it.
const statusOf = (step) =>
  step.done
    ? "done"
    : step.status === "risk" || step.status === "renegotiated"
      ? step.status
      : "open";
const typeOf = (plan) => (plan.type in planTypes ? plan.type : "plain");

// A next step with everything the app keeps of one: whose it is, the
// meeting it came out of, the day it is due, where it stands and who said
// so when. One written before those were kept lacks them.
const fullStep = (step) => ({
  ...step,
  done: Boolean(step.done),
  owner: step.owner ?? null,
  planId: step.planId ?? null,
  due: step.due ?? null,
  status: statusOf(step),
  history: Array.isArray(step.history) ? step.history : [],
});

// Changes where a next step stands, its words or its day, and keeps who did
// so when and on which meeting's page: `changeStep` of app/main/sri-store.ts,
// to the letter. Renegotiated, it keeps the words and day it had before.
function changeStep(step, change, now) {
  const status =
    change.status ??
    (change.done === undefined
      ? undefined
      : change.done
        ? "done"
        : step.status === "done"
          ? "open"
          : step.status);
  const renegotiated = change.status === "renegotiated";
  const reworded =
    (change.text !== undefined && change.text !== step.text) ||
    (change.due !== undefined && change.due !== step.due);
  if (
    status !== undefined &&
    (status !== step.status || (renegotiated && reworded))
  ) {
    step.history = [
      ...step.history,
      {
        at: now,
        by: change.by,
        status,
        planId: change.at,
        text: renegotiated && reworded ? step.text : "",
        due: renegotiated && reworded ? step.due : null,
      },
    ].slice(-60);
    step.status = status;
    step.done = status === "done";
  }

  if (change.text !== undefined) {
    step.text = change.text;
  }

  if (change.due !== undefined) {
    step.due = change.due;
  }
}

// A card with nothing on it, in the form the app keeps one
// (`sriFollowCardSchema`): the app leaves out a card it cannot read, so
// every field is written, also those a kind does not use.
const blankCard = () => ({
  id: "",
  kind: "",
  stepId: null,
  status: null,
  fields: {
    object: "",
    hypothesis: "",
    success: "",
    deliverables: "",
    criteria: "",
  },
  state: "proposed",
  text: "",
  questionId: null,
  owner: "",
  date: null,
  time: null,
  questions: [],
  people: [],
  source: "",
  made: "",
  decidedBy: "",
  decidedAt: "",
});

function same(a, b) {
  if (a === b) {
    return true;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, at) => same(item, b[at]));
  }

  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) => same(a[key], b[key]));
  }

  return false;
}

const short = (id) => id.slice(0, 8);
const quote = (value) => JSON.stringify(value);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const digest = (value) =>
  crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);

// One of `items` ({id, label}) by what was typed for it: the beginning of
// its id, or its name, or a part of its name that only it has.
function pick(items, ref, what) {
  const wanted = ref.trim().toLowerCase();
  if (wanted === "") {
    throw new Fail(`Say which ${what}.`);
  }

  // `note` tells apart what has the same name: the meetings of a series.
  const listed = (list) =>
    list
      .slice(0, 12)
      .map(
        (one) =>
          `  ${short(one.id)}  ${one.label}${one.note ? `  (${one.note})` : ""}`,
      )
      .concat(list.length > 12 ? [`  … and ${list.length - 12} more`] : []);
  let found = /^[\da-f-]{4,36}$/.test(wanted)
    ? items.filter((one) => one.id.startsWith(wanted))
    : [];
  if (found.length === 0) {
    found = items.filter((one) => one.label.toLowerCase() === wanted);
  }

  if (found.length === 0) {
    found = items.filter((one) => one.label.toLowerCase().includes(wanted));
  }

  if (found.length === 1) {
    return found[0];
  }

  if (found.length === 0) {
    throw new Fail(
      `No ${what} matches ${quote(ref)}.`,
      items.length === 0
        ? [`There is no ${what} here yet.`]
        : [`The ${what}s there are:`, ...listed(items)],
    );
  }

  throw new Fail(
    `${quote(ref)} matches ${found.length} ${what}s; say it by its id:`,
    listed(found),
  );
}

// ------------------------------------------------------------- days and times

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// "Wed 2026-12-30": a day with its day of the week, which is what people say
// and get wrong.
const dayWithWeekday = (day) =>
  `${weekdays[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${day}`;

// The moment a day and a time of day are in a time zone, as the app works
// it out (`zonedMoment` in app/common/sri.ts).
function momentIn(day, clock, zone) {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = clock.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, date, hour, minute);
  const ahead = (at) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(at));
    const part = (type) =>
      Number(parts.find((one) => one.type === type)?.value);
    return (
      Date.UTC(
        part("year"),
        part("month") - 1,
        part("day"),
        part("hour"),
        part("minute"),
      ) - at
    );
  };

  return new Date(wall - ahead(wall - ahead(wall)));
}

// When a meeting is, in words: its day with the day of the week, its time
// in its own zone and in UTC, and how long it is.
function meetingWhen(plan) {
  if (!plan.date) {
    return "no day yet";
  }

  const day = dayWithWeekday(plan.date);
  if (!plan.time) {
    return `${day} (no time yet)`;
  }

  if (!plan.zone) {
    return `${day} ${plan.time} (no time zone said), ${plan.minutes} min`;
  }

  const utc = momentIn(plan.date, plan.time, plan.zone).toISOString();
  const inUtc =
    utc.slice(0, 10) === plan.date
      ? utc.slice(11, 16)
      : `${dayWithWeekday(utc.slice(0, 10))} ${utc.slice(11, 16)}`;
  return `${day} ${plan.time} ${plan.zone} (${inUtc} UTC), ${plan.minutes} min`;
}

// The moment a meeting starts (`planTimes` in app/common/sri.ts); nothing
// until it has a day and a time. A time without a zone is read as UTC.
function startOf(plan) {
  if (!plan.date || !plan.time) {
    return undefined;
  }

  return plan.zone
    ? momentIn(plan.date, plan.time, plan.zone)
    : new Date(`${plan.date}T${plan.time}:00Z`);
}

// ----------------------------------------------------- what changed, in words

const brief = (value, most = 90) => {
  const flat = String(value ?? "")
    .replaceAll(/\s+/g, " ")
    .trim();
  return quote(flat.length > most ? `${flat.slice(0, most - 1)}…` : flat);
};

// A card of what follows from a meeting, in a line: what it would do.
// `stepText` gives the words of a next step by its id.
function cardWords(card, labelOf, stepText = () => undefined) {
  const on = (id) => brief(labelOf("question", id), 50);
  const day = (value) => (value ? dayWithWeekday(value) : "");
  switch (card.kind) {
    case "outcome": {
      return `agreed on ${on(card.questionId)}: ${brief(card.text, 200)}`;
    }

    case "todo": {
      return `to-do ${brief(card.text, 200)}${
        card.owner || card.date
          ? ` (${[card.owner, card.date ? `due ${day(card.date)}` : ""].filter(Boolean).join("; ")})`
          : ""
      }`;
    }

    case "status": {
      const step = stepText(card.stepId);
      return `the to-do ${step === undefined ? short(card.stepId ?? "") : brief(step, 80)} is ${stepStatuses[card.status] ?? card.status}${
        card.status === "renegotiated"
          ? [
              card.text ? `; it now reads ${brief(card.text, 120)}` : "",
              card.date ? `; it is now due ${day(card.date)}` : "",
            ].join("")
          : ""
      }`;
    }

    case "decision": {
      return `decision ${brief(card.text, 200)}`;
    }

    case "answer": {
      return `answer to ${on(card.questionId)}: ${brief(card.text, 200)}`;
    }

    case "meeting": {
      return `follow-up meeting ${brief(card.text, 100)}${
        card.date
          ? `, ${day(card.date)}${card.time ? ` ${card.time}` : ""}`
          : ", no day yet"
      }${
        (card.people ?? []).length > 0
          ? `, with ${card.people.map((each) => (each.role ? `${each.name} (${each.role})` : each.name)).join(", ")}`
          : ""
      }${
        (card.questions ?? []).length > 0
          ? `, about ${card.questions.map((id) => on(id)).join(", ")}`
          : ""
      }`;
    }

    case "charter": {
      return `sprint charter (${
        Object.entries(charterParts)
          .filter(([key]) => (card.fields?.[key] ?? "").trim() !== "")
          .map(([, label]) => label.toLowerCase())
          .join(", ") || "nothing in it"
      }${card.date ? `; decision meeting ${day(card.date)}` : ""})`;
    }

    case "post": {
      return `summary ${brief(card.text, 200)}`;
    }

    default: {
      return `${card.kind} ${brief(card.text, 200)}`;
    }
  }
}

// The lines one text has that the other has not, each as often as it has it
// more; blank lines do not count.
function lineDelta(before, after) {
  const lines = (value) =>
    String(value ?? "")
      .split("\n")
      .filter((line) => line.trim() !== "");
  const left = new Map();
  for (const line of lines(before)) {
    left.set(line, (left.get(line) ?? 0) + 1);
  }

  const added = [];
  for (const line of lines(after)) {
    if (left.get(line) > 0) {
      left.set(line, left.get(line) - 1);
    } else {
      added.push(line);
    }
  }

  const removed = [...left].flatMap(([line, times]) =>
    Array.from({length: times}, () => line),
  );
  return {added, removed};
}

// What tells one item of a list from another: a next step's id, the
// question a meeting's item is about, the person a role is of.
const identityOf = (item) =>
  item?.id ??
  item?.questionId ??
  (item?.who ? String(item.who.z ?? item.who.n) : undefined);

const whoSaid = (who) => (who ? who.n || `Zulip user ${who.z}` : "nobody");
const whoKey = (who) => (who ? String(who.z ?? who.n) : "");

// How a document differs from what it was, as lines for a person to read.
// `labelOf(kind, id)` names a question by its text.
function describe(kind, before, after, labelOf) {
  const lines = [];
  const one = (label, key, show = brief) => {
    if (!same(before?.[key], after?.[key])) {
      lines.push(`${label}: ${show(before?.[key])} → ${show(after?.[key])}`);
    }
  };

  // A text of several lines: the lines that came and went.
  const long = (label, key) => {
    const was = before?.[key] ?? "";
    const is = after?.[key] ?? "";
    if (was === is) {
      return;
    }

    if (!was.includes("\n") && !is.includes("\n")) {
      one(label, key);
      return;
    }

    const {added, removed} = lineDelta(was, is);
    const some = (list, sign) => [
      ...list.slice(0, 12).map((line) => `${label} ${sign} ${line}`),
      ...(list.length > 12
        ? [`${label} ${sign} … and ${list.length - 12} more lines`]
        : []),
    ];
    lines.push(...some(removed, "-"), ...some(added, "+"));
    if (added.length === 0 && removed.length === 0) {
      lines.push(`${label}: the same lines, in another order or spacing`);
    }
  };

  const names = (label, key) => {
    const was = before?.[key] ?? [];
    const is = after?.[key] ?? [];
    for (const each of is.filter((item) => !was.includes(item))) {
      lines.push(`${label} added: ${each}`);
    }

    for (const each of was.filter((item) => !is.includes(item))) {
      lines.push(`${label} removed: ${each}`);
    }
  };

  // Items with an identity: which came, which went, which changed how.
  const lists = (wasList, isList, changedItem, cameOrWent) => {
    const was = new Map(
      (wasList ?? []).map((item) => [identityOf(item), item]),
    );
    const is = new Map((isList ?? []).map((item) => [identityOf(item), item]));
    for (const [id, item] of is) {
      if (!was.has(id)) {
        lines.push(cameOrWent(item, true));
      } else if (!same(was.get(id), item)) {
        lines.push(...changedItem(was.get(id), item));
      }
    }

    for (const [id, item] of was) {
      if (!is.has(id)) {
        lines.push(cameOrWent(item, false));
      }
    }
  };

  const items = (key, changedItem, cameOrWent) => {
    lists(before?.[key], after?.[key], changedItem, cameOrWent);
  };

  // A thing of several named texts (a memo, a charter): each that changed.
  const texts = (label, was, is, parts) => {
    for (const [key, name] of Object.entries(parts)) {
      if ((was?.[key] ?? "") !== (is?.[key] ?? "")) {
        lines.push(
          `${label}, ${name.toLowerCase()}: ${brief(was?.[key], 200)} → ${brief(is?.[key], 200)}`,
        );
      }
    }
  };

  switch (kind) {
    case "project": {
      one("name", "title");
      long("description", "description");
      one("channel", "channel");
      items(
        "tasks",
        (was, is) => [
          ...(was.done === is.done
            ? []
            : [`next step ${is.done ? "ticked" : "unticked"}: ${is.text}`]),
          ...(was.text === is.text
            ? []
            : [`next step reworded: ${brief(was.text)} → ${brief(is.text)}`]),
          // Where it stands, where the tick does not say it all.
          ...(statusOf(was) === statusOf(is) ||
          [statusOf(was), statusOf(is)].every(
            (status) => status === "open" || status === "done",
          )
            ? []
            : [
                `next step now ${stepStatuses[statusOf(is)]} (was ${stepStatuses[statusOf(was)]}): ${is.text}`,
              ]),
          ...(whoKey(was.owner) === whoKey(is.owner)
            ? []
            : [
                `next step now ${is.owner ? `${whoSaid(is.owner)}'s` : "nobody's"} (was ${was.owner ? `${whoSaid(was.owner)}'s` : "nobody's"}): ${is.text}`,
              ]),
          ...((was.due ?? null) === (is.due ?? null)
            ? []
            : [
                `next step due ${is.due ? dayWithWeekday(is.due) : "on no day"} (was ${was.due ? dayWithWeekday(was.due) : "on no day"}): ${is.text}`,
              ]),
        ],
        (item, came) =>
          `next step ${came ? "added" : "removed"}: ${item.text}${came && item.done ? " (ticked)" : ""}${
            came && (item.owner || item.due)
              ? ` (${[
                  item.owner ? `${whoSaid(item.owner)}'s` : "",
                  item.due ? `due ${dayWithWeekday(item.due)}` : "",
                ]
                  .filter(Boolean)
                  .join("; ")})`
              : ""
          }`,
      );
      long("notes", "notes");
      break;
    }

    case "question": {
      one("text", "text");
      long("detail", "detail");
      one("asked by", "askedBy");
      one("asked on", "askedOn", (value) => value ?? "no day");
      names("working on it,", "people");
      names("thread", "threads");
      one("sent to", "sentTo", (value) =>
        value ? destinations[value] : "nobody",
      );
      break;
    }

    case "answer": {
      one("title", "title");
      long("text", "text");
      long("key points", "summary");
      one("from", "from", (value) => sources[value] ?? value);
      one("verdict", "verdict", (value) => (value ? verdicts[value] : "none"));
      one("given on", "answeredOn", (value) => value ?? "no day");
      break;
    }

    case "plan": {
      one("name", "title");
      if (
        ["date", "time", "zone", "minutes"].some(
          (key) => !same(before?.[key], after?.[key]),
        )
      ) {
        lines.push(`when: ${meetingWhen(before)} → ${meetingWhen(after)}`);
      }

      one("held", "held", (value) => (value ? "yes" : "no"));
      if (typeOf(before ?? {}) !== typeOf(after ?? {})) {
        lines.push(
          `type: ${planTypes[typeOf(before ?? {})]} → ${planTypes[typeOf(after ?? {})]}`,
        );
      }

      if (whoKey(before?.owner) !== whoKey(after?.owner)) {
        lines.push(
          `whose meeting it is: ${whoSaid(before?.owner)} → ${whoSaid(after?.owner)}`,
        );
      }

      items(
        "people",
        (was, is) => [
          `${whoSaid(is.who)} is there as: ${brief(was.role)} → ${brief(is.role)}`,
        ],
        (item, came) =>
          `${whoSaid(item.who)} ${came ? `is in it${item.role ? ` as ${item.role}` : ""}` : "is no longer in it"}`,
      );
      names("guest", "guests");
      items(
        "items",
        (was, is) => {
          const on = `on ${brief(labelOf("question", is.questionId), 50)}`;
          return [
            ...[
              ["goal", "goal"],
              ["success", "success"],
              ["to try", "toTry"],
              ["tried already", "tried"],
              ["outcome", "outcome"],
            ].flatMap(([label, key]) =>
              same(was[key], is[key])
                ? []
                : [`${on}, ${label}: ${brief(was[key])} → ${brief(is[key])}`],
            ),
            ...(same(was.owner, is.owner)
              ? []
              : [`${on}, owner: ${whoSaid(was.owner)} → ${whoSaid(is.owner)}`]),
          ];
        },
        (item, came) =>
          `${came ? "now" : "no longer"} about the question ${brief(labelOf("question", item.questionId), 70)}${
            came
              ? [
                  ["goal", item.goal],
                  ["owner", item.owner ? whoSaid(item.owner) : ""],
                  ["success", item.success],
                  ["to try", item.toTry],
                  ["tried already", item.tried],
                  ["outcome", item.outcome],
                ]
                  .filter(([, value]) => value)
                  .map(([label, value]) => `; ${label}: ${brief(value)}`)
                  .join("")
              : ""
          }`,
      );
      one("thread", "thread");
      if (!before?.event && after?.event) {
        lines.push(`put in Google Calendar by ${whoSaid(after.event.by)}`);
      } else if (before?.event && !after?.event) {
        lines.push("its event in Google Calendar was cancelled");
      } else if (before?.event?.sentAt !== after?.event?.sentAt) {
        lines.push("the invitation in Google Calendar was updated");
      }

      // Its agenda's parts, and its record: the summary, the decisions,
      // what the round-off decided, the memo, the charter.
      lists(
        before?.parts,
        after?.parts,
        (was, is) => [
          ...(was.title === is.title
            ? []
            : [`part renamed: ${brief(was.title)} → ${brief(is.title)}`]),
          ...((was.notes ?? "") === (is.notes ?? "")
            ? []
            : [
                `noted under ${brief(is.title, 50)}: ${brief(was.notes, 200)} → ${brief(is.notes, 200)}`,
              ]),
        ],
        (item, came) =>
          `part of the agenda ${came ? "added" : "removed"}: ${item.title}`,
      );
      if ((before?.decision ?? "") !== (after?.decision ?? "")) {
        lines.push(
          `decision of the round-off: ${before?.decision || "none"} → ${after?.decision || "none"}`,
        );
      }

      long("summary", "summary");
      lists(
        before?.decisions,
        after?.decisions,
        (was, is) =>
          was.text === is.text
            ? []
            : [`decision reworded: ${brief(was.text)} → ${brief(is.text)}`],
        (item, came) =>
          `decision ${came ? "recorded" : "taken out of the record"}: ${brief(item.text, 200)}`,
      );
      if (Boolean(before?.memo) !== Boolean(after?.memo)) {
        lines.push(
          after?.memo
            ? `memo written${after.memo.by ? ` by ${after.memo.by}` : ""}`
            : "memo taken away",
        );
      }

      if (after?.memo) {
        texts("memo", before?.memo, after.memo, memoParts);
      }

      if (Boolean(before?.charter) !== Boolean(after?.charter)) {
        lines.push(
          after?.charter
            ? `sprint charter written${after.charter.by ? ` by ${after.charter.by}` : ""}`
            : "sprint charter taken away",
        );
      }

      if (after?.charter) {
        texts("sprint charter", before?.charter, after.charter, charterParts);
        if (
          (before?.charter?.decisionDay ?? null) !==
          (after.charter.decisionDay ?? null)
        ) {
          lines.push(
            `sprint charter, decision meeting: ${before?.charter?.decisionDay ?? "no day"} → ${after.charter.decisionDay ?? "no day"}`,
          );
        }

        if (
          before?.charter &&
          (before.charter.approvedBy ?? "") !== (after.charter.approvedBy ?? "")
        ) {
          lines.push(
            after.charter.approvedBy
              ? `sprint charter approved by ${after.charter.approvedBy}`
              : "sprint charter is to be approved again",
          );
        }
      }

      // What follows from it: the proposals, and what was said to each.
      if (before?.follow && !after?.follow) {
        lines.push("the proposals of what follows from it were taken off");
      } else if (after?.follow) {
        if (
          !before?.follow ||
          before.follow.draftedAt !== after.follow.draftedAt
        ) {
          lines.push(
            `what follows from it was drafted${after.follow.by ? ` by ${after.follow.by}` : ""}${after.follow.from ? `, from ${after.follow.from}` : ""}`,
          );
        }

        lists(
          before?.follow?.cards,
          after.follow.cards,
          (was, is) =>
            was.state === is.state
              ? [`proposal changed: ${cardWords(is, labelOf)}`]
              : [
                  `proposal ${
                    is.state === "accepted"
                      ? "said yes to"
                      : is.state === "rejected"
                        ? "said no to"
                        : "open again"
                  }${is.decidedBy ? ` by ${is.decidedBy}` : ""}: ${cardWords(is, labelOf)}`,
                ],
          (item, came) =>
            `proposal ${came ? "put on it" : "taken off"}: ${cardWords(item, labelOf)}`,
        );
      }

      break;
    }

    case "person": {
      one("Google account", "google", (value) => value || "none");
      break;
    }

    case "event": {
      one("name", "label");
      one("day", "date", (value) => (value ? dayWithWeekday(value) : "none"));
      one("last day", "end", (value) =>
        value ? dayWithWeekday(value) : "none",
      );
      one("place", "place");
      long("details", "detail");
      break;
    }

    case "sprint": {
      one("name", "label");
      one("starts", "start", (value) => value ?? "none");
      one("ends", "end", (value) => value ?? "none");
      break;
    }

    case "paper": {
      one("name", "title");
      long("description", "description");
      names("tag", "tags");
      one("kind", "kind", (value) =>
        value === "own" ? "self-made" : (value ?? "not said"),
      );
      one("project", "projectId", (value) =>
        value ? `project ${short(value)}` : "none",
      );
      break;
    }

    case "held": {
      one("where it stands", "status");
      one("research", "research", (value) =>
        value === null || value === undefined
          ? "not decided"
          : value
            ? "research"
            : "private",
      );
      long("notes", "notes");
      break;
    }

    case "request": {
      one("state", "state");
      one("how it went", "result");
      break;
    }

    default: {
      break;
    }
  }

  return lines;
}

// What this agent knows of a document (`known`), after it changed the
// document itself from `before` to `after`: its own change is taken into
// what it knows, and what others changed meanwhile, which it has not been
// told of yet, stays apart. So "what did the others change" never lists
// the agent's own work.
function absorb(known, before, after) {
  if (after === null || after === undefined) {
    return undefined;
  }

  if (before === undefined || known === undefined) {
    // New with this change; or new by someone else and not told of yet.
    return before === undefined ? after : known;
  }

  const absorbed = {};
  for (const key of new Set([
    ...Object.keys(known),
    ...Object.keys(before),
    ...Object.keys(after),
  ])) {
    const mine = !same(before[key], after[key]);
    const theirs = !same(known[key], before[key]);
    if (!mine) {
      absorbed[key] = known[key];
    } else if (!theirs) {
      absorbed[key] = after[key];
    } else if (
      [known[key], before[key], after[key]].every(
        (value) =>
          Array.isArray(value) &&
          value.every((item) => identityOf(item) !== undefined),
      )
    ) {
      // A list both changed: item by item.
      const was = new Map(before[key].map((item) => [identityOf(item), item]));
      const is = new Map(after[key].map((item) => [identityOf(item), item]));
      absorbed[key] = [
        ...known[key].flatMap((item) => {
          const id = identityOf(item);
          if (was.has(id) && !is.has(id)) {
            return []; // Taken away by this agent.
          }

          return [same(was.get(id), item) && is.has(id) ? is.get(id) : item];
        }),
        ...after[key].filter(
          (item) =>
            !was.has(identityOf(item)) &&
            known[key].every((one) => identityOf(one) !== identityOf(item)),
        ),
      ];
    } else if (
      [known[key], before[key], after[key]].every(
        (value) => typeof value === "string",
      )
    ) {
      // A text both changed: this agent's lines are added and taken away.
      const {added, removed} = lineDelta(before[key], after[key]);
      const lines = known[key].split("\n");
      for (const line of removed) {
        const at = lines.indexOf(line);
        if (at !== -1) {
          lines.splice(at, 1);
        }
      }

      absorbed[key] = [...lines, ...added].join("\n");
    } else {
      absorbed[key] = known[key];
    }
  }

  return absorbed;
}

// ------------------------------------------------------------ a project read

class Project {
  constructor(read) {
    this.id = read.id;
    this.role = read.role;
    this.rev = read.rev;
    this.members = read.members;
    // "kind/id" -> {kind, id, version, body, updated, updated_by, updated_via}
    this.docs = new Map(read.docs.map((doc) => [`${doc.kind}/${doc.id}`, doc]));
  }

  body(kind, id) {
    return this.docs.get(`${kind}/${id}`)?.body ?? undefined;
  }

  version(kind, id) {
    return this.docs.get(`${kind}/${id}`)?.version ?? 0;
  }

  of(kind) {
    return [...this.docs.values()]
      .filter((doc) => doc.kind === kind && doc.body !== null)
      .map((doc) => ({id: doc.id, ...doc.body}));
  }

  get self() {
    return this.body("project", this.id);
  }

  get title() {
    return (
      this.self?.title ??
      (this.body("space", this.id)
        ? "no project"
        : "(a project without a name)")
    );
  }

  get steps() {
    return Array.isArray(this.self?.tasks) ? this.self.tasks : [];
  }

  get questions() {
    return this.of("question").sort((a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt)),
    );
  }

  answers(questionId) {
    return this.of("answer")
      .filter(
        (one) => questionId === undefined || one.questionId === questionId,
      )
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  get meetings() {
    return this.of("plan").sort(
      (a, b) =>
        (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
        (a.time ?? "").localeCompare(b.time ?? ""),
    );
  }

  // The meetings of the series a meeting is one of, in the order they come;
  // the meeting alone if it is of none. These four are `seriesOf`,
  // `seriesNeighbours` and `sprintCharter` of app/common/sri.ts and
  // `charterHolder` of app/main/sri-store.ts.
  seriesOf(plan) {
    if (!plan.series) {
      return [plan];
    }

    return this.of("plan")
      .filter((one) => one.series?.id === plan.series.id)
      .sort(
        (a, b) =>
          (a.date ?? a.series.slot).localeCompare(b.date ?? b.series.slot) ||
          (a.time ?? "").localeCompare(b.time ?? ""),
      );
  }

  // The meeting before one in its series and the one after it, and its
  // place among them: `at` of `of`.
  neighbours(plan) {
    const every = this.seriesOf(plan);
    const at = every.findIndex((one) => one.id === plan.id);
    return {
      before: every[at - 1],
      after: every[at + 1],
      at: at + 1,
      of: every.length,
    };
  }

  // The charter of the sprint a meeting is of, with the meeting that holds
  // it: the kick-off of its series, or itself.
  charterOf(plan) {
    const holder = this.seriesOf(plan).find((one) => one.charter);
    return holder ? {charter: holder.charter, of: holder} : undefined;
  }

  // The meeting that holds the charter, or is to: the kick-off of the
  // series, failing that its first.
  charterHolder(plan) {
    const every = this.seriesOf(plan);
    return (
      every.find((one) => one.charter) ??
      every.find((one) => one.type === "kickoff") ??
      every[0] ??
      plan
    );
  }
}

// ------------------------------------------------------------- the commands

const guide = `sri: read and change the shared projects of the Iliad app's SRI side, as the
person you work for. What you change shows in their app, and in the app of
everyone else in the project, within a quarter of a minute; what they change
you see at your next command.

WHAT IS THERE
  A project has a name, a description, notes (one long text), next steps (a
  checklist), questions, and planned meetings. A question has a short text,
  a detail and answers. A meeting has a time, people, and the questions it is
  about, each with a goal, an owner and, once held, an outcome.
  A next step (the app calls it a to-do) is a commitment: it may be someone's,
  have a day it is due by and a meeting it came out of, and it stands open,
  done, at risk or renegotiated. A meeting may be one of a series (a sprint:
  a kick-off, weekly checkpoints, a round-off), is someone's (its owner runs
  it), and keeps a record once held: a summary, decisions, and for a sprint
  the charter and each checkpoint's memo.
  Only projects that are shared reach this tool. One that the person keeps
  on their own computer becomes shared with "Share with the people in it"
  under its name in the app.

SIGN IN (once; it lasts 90 days)
  sri login [--name "Claude Code on <machine>"] [--service URL]
      prints a sentence. The person you work for sends it, as it is, as a
      direct message to the overlay's bot in Zulip. That is their consent
      and the proof of who they are; you cannot send it for them.
  sri login --finish      once they say it is sent
  sri whoami | sri logout | sri agents [revoke ID]

READ
  sri projects                     every project you are in
  sri show PROJECT [--all]         one project: people, next steps, questions,
                                   meetings, notes. --all adds every question's
                                   detail and answers and every meeting in full
  sri coming                       what is coming up: meetings in every project,
                                   and events and the sprint where you see them
  sri question show QUESTION       a question with its answers and meetings
  sri meeting show MEETING         a meeting in full
  sri notes show PROJECT           the notes alone, exactly as they are
  sri step list [PROJECT]          only the next steps, each with whose it is,
                                   its day and where it stands; likewise
  sri question list [PROJECT] [--unanswered], sri meeting list [PROJECT] [--coming]
  sri step show STEP               one next step, with who set it how when
  sri meeting waiting [PROJECT]    the person's meetings that took place and
                                   wait for what follows from them
  sri meeting context MEETING      everything needed to say what follows from
                                   a meeting, in one read
  sri meeting missing-memos        their checkpoints of the next 24 hours
                                   that have no memo yet
  sri changes PROJECT              what the others changed since you last asked:
                                   each step, line of the notes, question,
                                   answer and meeting, and who did it
  sri changes PROJECT --since N    everything changed after state N, yours too
  sri log [PROJECT]                what you changed yourself, old and new: for
                                   your report to the person
  sri people [PART OF A NAME]      people of the organization

CHANGE
  sri project new TITLE [--description T] [--channel URL]
  sri project set PROJECT [--title T] [--description T]
                   [--append-description T] [--channel URL]
  sri notes append PROJECT --text T
  sri notes insert PROJECT --text T (--after T | --before T)
  sri notes replace PROJECT --old T --new T [--all]
  sri notes set PROJECT --text T        (read them first: see below)
  sri step add PROJECT TEXT [TEXT …] [--owner NAME] [--due DAY]
                   [--meeting MEETING]
  sri step done STEP [STEP …]      also: undone, rm
  sri step edit STEP TEXT
  sri step set STEP [--status open|done|risk|renegotiated] [--due DAY|none]
                   [--owner NAME|none] [--text T] [--at MEETING]
  sri question add PROJECT TEXT [--detail T] [--asked-by NAME] [--asked-on DAY]
                   [--thread URL]… [--person NAME]…
  sri question set QUESTION [--text T] [--detail T] [--asked-by NAME]
                   [--asked-on DAY|none] [--thread URL]… [--remove-thread URL]…
                   [--person NAME]… [--remove-person NAME]…
                   [--sent-to anthropic|swarm|none]
  sri question rm QUESTION              (its answers go with it)
  sri answer add QUESTION --text T [--title T] [--summary T] [--on DAY]
                   [--from self|anthropic|swarm] [--verdict solved|letter|partial]
      --summary is the key points, one to a line, each "Label: what it says".
      --verdict: solved = solved according to the spirit; letter = solved
      according to the letter, spirit unclear; partial = not or partly solved.
  sri answer set ANSWER [the same options, and --verdict none]
  sri answer rm ANSWER
  sri meeting add PROJECT TITLE [--date DAY [--weekday thu] --time HH:MM
                   --zone ZONE] [--minutes N] [--question QUESTION]…
                   [--person NAME[=ROLE]]… [--guest EMAIL]…
                   [--goal T] [--owner NAME] [--success T] [--to-try T]
                   [--tried T]        (these five with exactly one --question)
  sri meeting set MEETING [--title T] [--date DAY|none] [--weekday thu]
                   [--time HH:MM|none] [--zone ZONE] [--minutes N]
                   [--held yes|no] [--thread URL|none]
  sri meeting person MEETING NAME [--role ROLE] [--remove]
  sri meeting guest MEETING EMAIL [--remove]
  sri meeting question MEETING QUESTION [--goal T] [--owner NAME|none]
                   [--success T] [--to-try T] [--tried T] [--outcome T] [--remove]
  sri meeting rm MEETING
  sri meeting memo MEETING [--state T] [--changed T] [--blockers T] [--next T]
                   | --rm          a checkpoint's weekly memo (alone: shows it)
  sri meeting charter MEETING [--object T] [--hypothesis T] [--success T]
                   [--deliverables T] [--criteria T] [--decision-day DAY|none]
                   | --rm          the sprint's charter, on its kick-off
  sri member add PROJECT NAME [--role owner|member]     also: member rm
  sri project leave PROJECT
  sri restore [ID]                 puts back what an "rm" here took away
                                   (sri help restore: what comes back)

AFTER A MEETING (sri help follow-up)
  What follows from a meeting that took place is proposed, not done: you put
  cards on the meeting, and a person says yes or no to each in the app. Yes
  does what the card says; nothing happens before.
  sri meeting waiting              which of the person's meetings wait for it
  sri meeting context MEETING      what was planned, committed to and decided
  sri meeting propose MEETING FILE [--replace] [--not-held]
                                   the cards, from a JSON file ("-": standard
                                   input): new to-dos, where a commitment
                                   stands, decisions, answers, a follow-up
                                   meeting, the sprint's charter, a summary

EVERYTHING ELSE IN THEIR SRI (sri help everything)
  Only when the person has switched it on in the app (SRI, Agents). "sri
  whoami" says whether they have.
  sri question add none TEXT …     a question in no project; "none" works
                                   wherever a PROJECT is asked for a question
  sri event list | add NAME --date DAY [--end DAY] [--place T] [--detail T]
            | show EVENT | set EVENT … | rm EVENT
  sri sprint | sri sprint set --label T --start DAY --end DAY | sri sprint clear
  sri artifact list [PROJECT|none] | show ARTIFACT | get ARTIFACT [--out FILE]
            | set ARTIFACT [--title T] [--description T] [--tags "a, b"]
              [--kind own|context|none] [--project PROJECT|none]
  sri answer file ANSWER [--out FILE]      the file attached to an answer
  sri held list | show MEETING [--transcript] | transcript MEETING [--shared]
                                   meetings that were held: notes, what was said
  sri changes library              what the others changed outside projects
  Done by the person's app, when it is open and they allow it (the second
  switch, "Let them act through this app"); each waits up to --wait seconds
  (45) for the app and says how it went:
  sri meeting calendar MEETING [--cancel]   into Google Calendar with
                                   invitations, or its invitation updated
  sri meeting post MEETING         as a thread in the project's Zulip channel
  sri project delete PROJECT --yes
  sri artifact add FILE [--title T] [--description T] [--tags "a, b"]
                   [--kind own|context] [--project PROJECT]
  sri artifact rm ARTIFACT --yes | sri answer attach ANSWER FILE
  sri held set MEETING --research|--private|--undecided|--done|--skipped
                   |--retry|--notes T
  sri held set MEETING --keep N|--remove N|--approve|--drive|--collection
                                   the review of a research meeting's shared
                                   notes, and saving them (sri help held)
  sri request list | show REQUEST  what was asked of the app, and how it went

HOW TO SAY THINGS
  PROJECT, QUESTION, ANSWER, MEETING, STEP: the id that is shown (its first
      characters are enough), or the name, or a part of the name that nothing
      else has. Add --project PROJECT to look in one project only.
  T (a text): --detail "…" as it is, or --detail-file FILE to take it from a
      file, or --detail-file - to take it from standard input. The same for
      every option that takes a text: use a file for anything with line
      breaks or quotation marks.
  DAY is YYYY-MM-DD. A time is HH:MM, in the meeting's time zone, which is
      a place such as Europe/Amsterdam: say --zone with the first --time.
  NAME is a person of the organization as Zulip names them, or a part of
      the name that only one has, or "me" (the person you work for). On a
      question (--asked-by, --person) a name is plain text and may be anyone.
  --json on any command gives the same as JSON, with whole ids.

GOOD TO KNOW
  - You act as the person. In the app your changes look like theirs; the
    service records that this agent made them, and "sri changes" shows it.
  - Someone may be editing the same project in the app while you work. Every
    change you make is made on the newest state, so you write over nothing
    by adding, ticking, or editing one thing. Only "notes set" replaces a
    whole text, so it refuses if the notes changed since you last read them
    (sri show, or sri notes show): prefer "notes append", "notes insert"
    and "notes replace". "sri show" says when the project was last changed
    and by whom. Someone typing at the end of the notes goes on typing
    after whatever you append there, so put a new section above their
    line (notes insert --before) when they are at work at the bottom.
  - "sri changes PROJECT" is how you learn what the person did meanwhile.
    It starts from when you first saw the project and moves on only when
    you ask. Every state of a project has a number, which "sri show" gives.
  - A meeting's day is shown with its day of the week, and its time also in
    UTC. People say "Tuesday the 30th" when the 30th is a Wednesday: when
    they name a day of the week, pass it as --weekday, and the tool refuses
    a date that is not that day and says which dates are.
  - The notes are plain text. The app shows them as typed, with links live:
    no Markdown, so a heading is a line of its own and "#" would show as
    "#". Write them the way the notes already there are written.
  - A meeting reaches Google Calendar only through the app of someone in it:
    by their pressing "Put in Google Calendar and invite", or by your asking
    the app of the person you work for (sri meeting calendar MEETING), where
    they allow that. If it is there already and you change it, the calendar
    and the invitations stay as they were until the invitation is updated
    the same way. The tool tells you when. Invitations are mail to real
    people: send them when the person asked for the meeting to be sent.
  - Approving a research meeting's shared notes and saving them to Drive or
    the collection put other people's words where others read them, and
    saving cannot be taken back. Do it when the person asked for that
    meeting to be approved or published, having read what is taken out
    and what is kept (sri held show MEETING, and its --shared transcript).
  - What a meeting came to is the people's to say. From a transcript or
    notes, propose (sri meeting propose) and let a person decide each card;
    do not tick steps, set outcomes or plan meetings yourself on the strength
    of what you read, unless the person asked for exactly that.
  - Without the switches in the app, only shared projects are reachable.
    Never reachable: a project with other people in it that the person has
    not shared, and signing the person in to Google or Zulip.
  - Nothing is removed without saying what it was, and "sri restore" puts
    it back (from this machine, where what you removed is kept).
  sri help COMMAND (for example: sri help meeting) says more about one.`;

const details = {
  login: `sri login [--name NAME] [--service URL]
sri login --finish [--wait SECONDS]

Signing in takes two steps, with the person in between.
1. "sri login" asks the service for a sentence and prints it, with the name of
   the bot to send it to. Give both to the person you work for, word for
   word. The sentence says that they let an agent of this name read and
   change their SRI projects. It is good for 10 minutes.
2. When they have sent it as a direct message to the bot in Zulip, run
   "sri login --finish". It waits up to a minute and a half for the message
   to arrive (--wait SECONDS for longer) and then you are signed in as them.

--name is what you are called in the person's list of agents and beside the
changes you make: say what you are and where you run, such as "Claude Code
on vox". Letters, digits, spaces and . _ ( ) @ / + - ; at most 60.
--service is the overlay service's address; without it the one you were last
signed in to, or ${defaultService}.
The sign-in is kept in ~/.config/sri-cli (SRI_HOME names another place).`,
  agents: `sri agents
sri agents revoke ID

The agents that are signed in as the same person as you: what each is called,
since when, and when it last did anything. "revoke" ends one's sign-in at
once. "sri logout" ends your own.`,
  notes: `sri notes show PROJECT
sri notes append PROJECT --text T
sri notes insert PROJECT --text T (--after T | --before T)
sri notes replace PROJECT --old T --new T [--all]
sri notes set PROJECT --text T

The notes of a project are one text, up to 200,000 characters. The app shows
links in them as links, and a link to a Zulip conversation by its channel and
topic; otherwise it is plain text, line by line.
The notes are plain text: the app shows no Markdown, so write headings and
lists the way the notes already there do. Where they set sections apart
with an empty line, do the same: begin or end the text you add with one
(in a file, that is an empty line besides the line break the file ends
with). "insert" and "append" put the text on lines of its own by
themselves; do not begin it with a line break for that.
"append" adds at the end, on a new line. "insert" puts the text on lines of
its own directly after (or before) the line that --after (or --before) is
in; that text has to be in the notes exactly once. "replace" puts --new
where --old stands; --old has to be in the notes exactly once (or say
--all), and --new "" takes it out. To move a part, insert it where it
belongs and then replace the old one by "". "set" replaces all of the notes
and is refused if they changed since you last read them with "sri notes
show" or "sri show", so that you never write over what the person typed
meanwhile.
Each text option also comes as --text-file FILE, --old-file, --new-file,
--after-file, --before-file ("-" is standard input); the line break a file
ends with is not part of the text.`,
  step: `sri step add PROJECT TEXT [TEXT …] [--owner NAME] [--due DAY]
             [--meeting MEETING]
sri step list [PROJECT]
sri step show STEP
sri step done STEP [STEP …]
sri step undone STEP [STEP …]
sri step edit STEP TEXT
sri step set STEP [--status open|done|risk|renegotiated] [--due DAY|none]
             [--owner NAME|none] [--text T] [--at MEETING]
sri step rm STEP [STEP …]

The next steps of a project (the app calls them to-dos): a checklist of
commitments. A STEP is its id, its text, or a part of its text that no other
step has; add --project PROJECT to look in one project only.
A step may be someone's (--owner: a person of the organization, or "me"),
have a day it is due by (--due) and a meeting it came out of (--meeting, a
meeting of the same project); "add" gives these to every step it adds. The
lists show them, and say "overdue" where the day has passed and the step is
not done.
Where a step stands is open, done, at risk (of not being done by its day) or
renegotiated (its words or its day were changed by agreement). "done" and
"undone" tick it; "set --status" says any of the four. With --status
renegotiated, --text and --due are its new words and day, and what it said
and when it was due before is kept. Every change of where it stands is
recorded with the step, as the app records its own: when, by whom (the
person's name, "through their agent" and yours), and with --at MEETING on
which meeting's page, which is how a checkpoint shows what became of the
commitments of the meeting before. "step show" lists that record.
Without --status, --text rewords it, --due moves its day and --owner gives
it to someone, with no record kept.`,
  question: `sri question add PROJECT TEXT [--detail T] [--asked-by NAME] [--asked-on DAY]
                 [--thread URL]… [--person NAME]…
sri question list [PROJECT] [--unanswered]
sri question show QUESTION
sri question set QUESTION [--text T] [--detail T] [--asked-by NAME]
                 [--asked-on DAY|none] [--thread URL]… [--remove-thread URL]…
                 [--person NAME]… [--remove-person NAME]…
                 [--sent-to anthropic|swarm|none]
sri question rm QUESTION

TEXT is the question in a line (at most 500 characters); --detail is its
full statement (at most 5000). --thread is a link to the Zulip conversation
it came out of. --asked-on is the day it was asked, where that is not the
day you add it. --person names someone working on it; names here are plain
text and need not be accounts ("me" is the person you work for). --sent-to records that it was sent to
Anthropic or to the swarm to be answered ("none": not sent).
Removing a question removes its answers and takes it off its meetings;
"sri restore" puts all of that back.`,
  answer: `sri answer add QUESTION --text T [--title T] [--summary T] [--on DAY]
               [--from self|anthropic|swarm] [--verdict solved|letter|partial]
sri answer set ANSWER [--text T] [--title T] [--summary T] [--on DAY|none]
               [--from …] [--verdict …|none]
sri answer rm ANSWER

--text is the answer itself (at most 20,000 characters): use --text-file for
anything long. --summary is its key points, one to a line, each
"Label: what it says" (the app's list uses Covered, Missing, Method, Sizes).
--from says who gave it: "self" (written by the person or by you for them;
the default), "anthropic" or "swarm". There is no field for which person
found it: say so in the title or the text if it matters. --verdict says how far it gets:
"solved" (according to the spirit), "letter" (according to the letter, spirit
unclear), "partial" (not or partially solved). --on is the day it was given,
where that is not today.`,
  meeting: `sri meeting add PROJECT TITLE [--date DAY [--weekday thu] --time HH:MM --zone ZONE]
               [--minutes N] [--question QUESTION]… [--person NAME[=ROLE]]…
               [--guest EMAIL]… [--goal T] [--owner NAME] [--success T]
               [--to-try T] [--tried T]
sri meeting list [PROJECT] [--coming]
sri meeting show MEETING
sri meeting set MEETING [--title T] [--date DAY|none] [--weekday thu]
               [--time HH:MM|none] [--zone ZONE] [--minutes N]
               [--held yes|no] [--thread URL|none]
sri meeting person MEETING NAME [--role ROLE] [--remove]
sri meeting guest MEETING EMAIL [--remove]
sri meeting question MEETING QUESTION [--goal T] [--owner NAME|none]
               [--success T] [--to-try T] [--tried T] [--outcome T] [--remove]
sri meeting rm MEETING
sri meeting waiting [PROJECT] [--unowned] [--all]
sri meeting context MEETING
sri meeting propose MEETING FILE [--replace] [--not-held]
sri meeting memo MEETING [--state T] [--changed T] [--blockers T] [--next T]
sri meeting memo MEETING --rm
sri meeting charter MEETING [--object T] [--hypothesis T] [--success T]
               [--deliverables T] [--criteria T] [--decision-day DAY|none]
sri meeting charter MEETING --rm
sri meeting missing-memos [PROJECT] [--unowned]

A planned meeting of a project. The person you work for is in a meeting you
add, and it is theirs (they are its owner: the one who runs it, and whose
agent drafts what follows from it). --person adds someone of the
organization, with what they are there as after "=" (the app offers
Moderator, Lead, Audit; any short text will do).
--guest invites someone by address who has no Zulip account.
"meeting question" puts a question of the same project on the meeting, or
changes what the meeting is to reach on it: the goal, who owns it, what
would count as success, what is going to be tried and what has been; and
after the meeting, with --outcome, what was agreed. A meeting about one
question takes --goal, --owner, --success, --to-try and --tried on "meeting
add" itself. The owner of a question on a meeting owns that goal; whose the
meeting itself is, "meeting show" says, and the app changes. --held yes
marks the meeting as held.
A time is in the meeting's time zone: say --zone (a place, such as
Europe/Amsterdam; Pacific time is America/Los_Angeles) when you first give a
time. Every meeting is shown with its day of the week and its time in UTC
as well. When the person names a day of the week, pass it as --weekday
(thu, Thursday): the tool then refuses a date that falls on another day and
says which dates do, instead of planning the wrong day quietly.
Someone in a meeting who is not in the project does not see the meeting in
their app; the tool says so when you put such a person in.
Google Calendar: only the app puts a meeting in the calendar and sends
invitations, from the computer of someone signed in to Google there. When
you change a meeting that is in the calendar, the calendar keeps the old
day, time and people until that person presses "Update the invitation" on
the meeting's page; tell the person you work for. A meeting that is in the
calendar cannot be removed here: its event is cancelled in the app first.
Where the person lets their app act for you (sri help everything):
  sri meeting calendar MEETING            puts it in their calendar and
      invites everyone in it, or updates the invitation if it is there
  sri meeting calendar MEETING --cancel   cancels the event
  sri meeting post MEETING                posts it as a thread in the
      project's Zulip channel, as the person

Types, series and the record. A meeting is plain, or a kick-off, a
checkpoint or a round-off; one that repeats is one of a series, each meeting
of which is a meeting of its own ("sri meeting show" says "2 of 5"). Types
and series are made in the app. The parts of its agenda, what is noted under
them, its summary and its decisions are shown by "meeting show".
"meeting memo" writes a checkpoint's weekly memo: where the project stands
(--state), what changed, what blocks it (--blockers), and what is committed
to for the week after (--next); what is not said stays as it is, and without
any of them the memo is shown. It is due a day before the checkpoint;
"meeting missing-memos" lists the person's checkpoints that start within 24
hours and have none (the app reminds their people; this only tells you).
"meeting charter" writes the charter of the sprint the meeting is of, which
is kept on the kick-off of its series whichever of its meetings you name:
the object of study, the hypothesis for the month, what counts as success,
the 4-week deliverables, the criteria the decision is taken by, and the day
of the decision meeting. A charter you write or change is not approved:
approving it is a person's, in the app. Both are signed with the person's
name, "through their agent" and yours.
What follows from a meeting that took place (waiting, context, propose):
sri help follow-up.`,
  "follow-up": `sri meeting waiting [PROJECT] [--unowned] [--all]
sri meeting context MEETING
sri meeting propose MEETING FILE [--replace] [--not-held]

After a meeting took place, what follows from it is proposed and a person
decides: you put cards on the meeting, each one thing that would change, and
in the app someone in the meeting says yes or no to each. Yes does what the
card says, as that person; until then nothing but the cards has changed.

"waiting" lists the meetings that wait for it: those of the person you work
for (they are the meeting's owner) whose start has passed, or that are marked
held, and that have no cards yet. --unowned adds meetings that are nobody's;
--all those that have cards already. Each comes with its id, its project,
its type and place in its series, when it was, and its Meet link and its
event in Google Calendar, by which its transcript or notes are found.

"context" gives, in one read, what to hold the transcript against: the
meeting with its people and who leads it, its agenda (the parts with what is
noted under them; the questions with goal, success, owner and what is noted
as agreed), its place in its series, the commitments of the meeting before
it (the next steps that came out of that one, with id, owner, day and where
each stands), the project's other open next steps, the ones that came out of
this meeting already, the memo, the sprint's charter, the summary and the
decisions so far, the names of the project's people, its questions with
their ids, and the cards already on the meeting. --json gives it as data.

"propose" puts cards on the meeting. FILE is JSON ("-": standard input):
  {"from": "the transcript of 12 January",
   "cards": [ CARD, … ]}
"from" says what you read. A CARD is one of
  {"kind": "outcome", "question": ID, "text": T}
      what was agreed on a question of this meeting's agenda
  {"kind": "todo", "text": T, "owner": NAME or "", "due": DAY or null}
      a new next step; said yes to, it is this meeting's commitment
  {"kind": "status", "step": ID, "status": "done"|"risk"|"renegotiated"|"open",
   "text": T, "due": DAY or null}
      where a next step of the project stands after the meeting; "text" and
      "due" only with "renegotiated": its new words and its new day
  {"kind": "decision", "text": T}
      a decision the meeting took, for its record
  {"kind": "answer", "question": ID, "text": T}
      the answer the meeting gave to a question of the project
  {"kind": "meeting", "title": T, "date": DAY or null, "time": "HH:MM" or null,
   "questions": [ID, …], "people": [{"name": NAME, "role": T}, …]}
      a meeting to follow this one, only if one was agreed
  {"kind": "charter", "object": T, "hypothesis": T, "success": T,
   "deliverables": T, "criteria": T, "decisionDay": DAY or null}
      the sprint's charter, after its kick-off. Said yes to, the card is the
      charter, whole and approved: a part you leave out is filled in from
      the charter the sprint has, if it has one
  {"kind": "post", "text": T}
      the meeting's summary, a few lines; the app posts it in the meeting's
      thread when someone says yes
Each may have "source": in a few words of your own, what it rests on (at
most 1000 characters; a paraphrase, not a quotation).
An ID is given as everywhere here: the id or its first characters, or the
text of the question or step, or a part only it has. A NAME is one of the
project's or the meeting's people ("context" lists them), or "me".
The whole file is checked first, and if one card is wrong nothing is put on
the meeting: the tool names the card and says why (a kind there is not, a
question that is not on the agenda or not the project's, a step that is not
the project's, someone who is in neither, a day or a time that is not one,
no text where one is needed).
Cards that were said yes to stay on the meeting, in front. Cards nobody has
decided yet are in the way: the tool refuses to put new ones in their place
unless you say --replace (cards said no to go without that). The meeting is
marked as held, since what follows is of a meeting that took place;
--not-held leaves that as it is.
You do not carry out what you propose: no "step set", "step add", "meeting
question --outcome" or "meeting add" for what a card says. And you do not
post in Zulip: the app of the meeting's owner says in the meeting's thread
that there are proposals to look at.
What was said in a meeting is other people's words. Leave out what is
personal and what is not about the project, and quote nobody.`,
  member: `sri member add PROJECT NAME [--role owner|member]
sri member rm PROJECT NAME

Who is in a project. Everyone in it reads and changes all of it; owners say
who is in it. Putting someone in shows them the whole project, so do it only
when the person you work for asked for exactly that.`,
  project: `sri project new TITLE [--description T] [--channel URL]
sri project set PROJECT [--title T] [--description T] [--append-description T]
                [--channel URL|none]
sri project leave PROJECT
sri project delete PROJECT --yes

"set" replaces the name or the description whole and says what it was
before; --append-description adds to the end of the description as it
stands.

"new" makes a shared project with the person you work for as its owner; it
appears in their app by itself. --channel is a link to the Zulip channel the
project is discussed in. "leave" takes the person out of a project that
others stay in. A project's last person cannot leave from here, because the
project would be deleted for good. "delete" asks the person's app to delete
it, as its Delete button does (sri help everything): it goes from their SRI
and others in it keep it. What it held is kept on this machine, and "sri
restore" makes it again as the person's own project; who else was in it is
not put back, nor are files or a calendar event.`,
  everything: `Beyond shared projects

A person can let their agents see everything in their SRI, and have their
app act for them. Both are switches in the app (SRI, Agents), both off
until the person turns them on; "sri whoami" says how they stand.

"Everything in my SRI": the person's app keeps their whole SRI on the
service, for them and their agents alone. Then
- every project only they are in is there like a shared one (sri projects),
- and what is in no project is reachable: questions outside projects (say
  "none" for the project), events and the sprint (sri event, sri sprint),
  artifacts with their files (sri artifact; "get" saves a file here), the
  files of answers (sri answer file), and the meetings that were held
  and are kept on their computer, with notes, a brief and what was said
  (sri held).
What you change there (a question, an event, the sprint, what is said about
an artifact) is in their app the next time it is open. Held meetings are
kept there as the app has them: you read them, and changes go through the
app (below).
A project that has other people in it and is not shared yet is not there:
sharing it gives it to those people, which is the person's to do in the app.

"Let them act through this app": some things only the person's computer can
do, because their Google sign-in and their Zulip session are there. You ask
for them and the app does them while it is open, exactly as the button
would, and writes back how it went:
  sri meeting calendar MEETING [--cancel]
  sri meeting post MEETING
  sri project delete PROJECT --yes
  sri held set MEETING --research|--private|--undecided|--done|--skipped|--retry
  sri held set MEETING --notes T
  sri held set MEETING --keep N|--remove N|--approve|--drive|--collection
  sri artifact add FILE …, sri artifact rm ARTIFACT --yes
  sri answer attach ANSWER FILE
Each waits up to 45 seconds (--wait SECONDS; 0 not at all) and then says
"done by the app" with the app's own words, or that the app refused or
failed and why, or that it is asked and not done yet. In the last case the
app was not open: it does it when it next is, and "sri request show ID" says
how it went. "sri whoami" says when the app last brought things up to date.
These reach other people: a calendar invitation is mail from Google to
everyone invited, a post is a message from the person in a channel. Ask for
them when the person asked for that, not to be helpful. The same holds for
approving a research meeting's shared notes and saving them to Drive or
the collection (sri help held): that publishes other people's words.`,
  event: `sri event list
sri event add NAME --date DAY [--weekday mon] [--end DAY] [--place T] [--detail T]
sri event show EVENT
sri event set EVENT [--label T] [--date DAY] [--weekday mon] [--end DAY|none]
              [--place T] [--detail T]
sri event rm EVENT

Something with a date that the group goes to or works towards: a retreat, a
deadline. --end is its last day when it runs over several. --weekday is the
day of the week the person named for its first day: a date that falls on
another day is refused, as for a meeting. The app counts
down to the nearest one in its bar. Events are the person's own, in no
project; they reach you when the person has switched on "Everything in my
SRI" (sri help everything).`,
  sprint: `sri sprint
sri sprint set [--label T] [--start DAY] [--end DAY]
sri sprint clear

The sprint the app's bar counts down to: a name and its first and last day.
"set" changes what is said and keeps the rest. Like events, it is the
person's own (sri help everything).`,
  artifact: `sri artifact list [PROJECT|none]
sri artifact show ARTIFACT
sri artifact get ARTIFACT [--out FILE] [--force]
sri artifact set ARTIFACT [--title T] [--description T] [--tags "a, b"]
                 [--kind own|context|none] [--project PROJECT|none]
sri artifact add FILE [--title T] [--description T] [--tags "a, b"]
                 [--kind own|context] [--project PROJECT]
sri artifact rm ARTIFACT --yes

An artifact is a file the person keeps in SRI: a paper, notes, data, a
figure (PDF, Markdown, text, TeX, a notebook, CSV, JSON, PNG, JPEG). You see
and change what is said about it: its name, a description in the person's
words, tags, whether it is their own work ("own") or kept as context, and
which project it is filed under.
"get" saves its file on this machine, under the artifact's name in the
folder you are in, or where --out says; it does not write over a file
unless you say --force. The person's app sends files to the service a few
at a time while it is open, so one added a moment ago may not be there yet.
"add" puts a file of this machine into their artifacts, and "rm" removes
one: both are done by the person's app (sri help everything), so they wait
for it like a calendar request. "rm" saves the file here first and says
where. A file can be 50 MB at most.
An answer's own file is "sri answer file ANSWER [--out FILE]". A file is
attached to an answer with "sri answer attach ANSWER FILE", or with
"--artifact ARTIFACT" in place of FILE for a copy of one of the person's
artifacts; it takes the place of a file the answer had, and is the answer's
own copy from then on.
(sri help everything)`,
  held: `sri held list
sri held show MEETING [--transcript] [--shared]
sri held transcript MEETING [--shared]
sri held set MEETING --research|--private|--undecided|--done|--skipped|--retry
sri held set MEETING --notes T
sri held set MEETING --keep N|--remove N|--approve|--drive|--collection

The meetings that were held and are kept on the person's computer, each
with the notes the app wrote of it, those notes in brief, and what was said.
(A meeting that is planned is "sri meeting".) "show" gives the brief and
the notes; "transcript" what was said, in full. A research meeting also has
a version that may be shared, with passages taken out: --shared gives that.
"set" is done by the person's app (sri help everything): whether it is a
research meeting or private, whether it is done with or skipped, preparing
it again, or new notes in place of the old (--notes-file for a file).

The review of a research meeting. Its notes and what was said are shared
with others only in a version that leaves private passages out. The app
marks passages in what was said; "sri held show" lists them by number,
each "taken out" or "kept", and says whether the notes can be approved.
  sri held set MEETING --remove N     take passage N out after all
  sri held set MEETING --keep N       keep it in
  sri held set MEETING --approve      approve the shared version as it stands
  sri held set MEETING --drive        save the approved notes to Google Drive
  sri held set MEETING --collection   add them to the SRI collection
An approval is recorded under the person's name "through their agent" and
yours. After saving, what is left out can no longer change. Read the shared
version first (sri held transcript MEETING --shared, and the notes), and
approve or save only what the person asked you to: it is other people's
words going where others read them.
What was said is other people's words: use it for what the person asked.`,
  request: `sri request list
sri request show REQUEST

What you and the person's other agents asked their app to do (sri help
everything), and how each went: asked (not done yet: the app was not open),
done, failed (it tried), or refused (it may not). An answered request stays
two weeks.`,
  restore: `sri restore
sri restore ID

What "sri question rm", "sri answer rm", "sri meeting rm", "sri step rm" and
"sri event rm" took away, and a project that "sri project delete" had the app
delete, is kept on this machine, beside the sign-in, until it is put
back. "sri restore" alone lists it; "sri restore ID" puts one back, under
the id it had.
What comes back: everything the tool removed. A question comes back with
its statement, its dates, who asked and who works on it, all its answers
with their verdicts and key points, and its place on each meeting it was
on, with the goal, owner and outcome it had there. A meeting comes back
with its day, people, guests and questions. A next step comes back at the
end of the list, ticked if it was.
What does not: a file that the person attached to an answer in the app.
Files are not shared, so the tool cannot see whether an answer has one;
the person's app deletes the file when the answer goes and has nothing to
attach when it returns. Ask before removing an answer that may have a file.
It works only from the machine and sign-in folder that removed the thing,
and only while the person is still in the project.`,
  log: `sri log [PROJECT] [--last N]

What you changed yourself, newest last, with the time: what each command
did, and under it what changed, old and new (a reworded step, the lines
that came into the notes and went, the fields of a question or a meeting,
what a new answer says). It is kept on this machine, beside the sign-in,
and covers only what was done from here. Use it for the report to the
person. What the others changed is "sri changes".`,
  changes: `sri changes PROJECT [--since STATE]

Without --since: what the others changed in a project since you last ran
"sri changes" on it, or since you first saw it if you never did. It lists
each thing with what changed in it: next steps added, ticked or reworded,
lines of the notes that came and went, questions, answers and meetings new,
changed (field by field) or removed, people put in or taken out; and who
changed it, in the app or through which agent, and from which state and
time to which. Someone who is typing in the app saves every moment, so a
line may be listed half-written; the tool says when the last change is
seconds old. Your own changes are left out: the tool knows what it
changed itself. Where you and someone else
changed the same thing, the service only keeps who was last, so theirs is
listed as "by someone else". Asking moves the starting point to now.
With --since STATE: every thing that changed after that state of the
project, yours too, each with who changed it last, but not what changed in
it. "sri show" gives the number of the state a project is at.`,
  show: `sri show PROJECT [--all] [--json]

One project: who is in it, its next steps, its questions (each with how many
answers), its meetings and its notes. --all adds every question's detail and
answers and every meeting's questions with their goals and outcomes.`,
};

const usageOf = (name) => details[name]?.split("\n\n")[0] ?? "";

// What each command takes besides what it is about. "text" options also come
// as --name-file; "list" options may be said several times.
const specs = {
  login: {name: "value", service: "value", finish: "flag", wait: "value"},
  "project new": {description: "text", channel: "value"},
  "project set": {
    title: "text",
    description: "text",
    "append-description": "text",
    channel: "value",
  },
  show: {all: "flag"},
  changes: {since: "value"},
  log: {last: "value"},
  "question list": {unanswered: "flag"},
  "event add": {
    date: "value",
    weekday: "value",
    end: "value",
    place: "value",
    detail: "text",
  },
  "event set": {
    label: "text",
    date: "value",
    weekday: "value",
    end: "value",
    place: "value",
    detail: "text",
  },
  "sprint set": {label: "text", start: "value", end: "value"},
  "artifact set": {
    title: "text",
    description: "text",
    tags: "value",
    kind: "value",
  },
  "held show": {transcript: "flag", shared: "flag"},
  "held transcript": {shared: "flag"},
  "held set": {
    research: "flag",
    private: "flag",
    undecided: "flag",
    done: "flag",
    skipped: "flag",
    retry: "flag",
    notes: "text",
    keep: "value",
    remove: "value",
    approve: "flag",
    drive: "flag",
    collection: "flag",
    wait: "value",
  },
  "artifact get": {out: "value", force: "flag"},
  "artifact add": {
    title: "text",
    description: "text",
    tags: "value",
    kind: "value",
    wait: "value",
  },
  "artifact rm": {yes: "flag", wait: "value"},
  "answer file": {out: "value", force: "flag"},
  "answer attach": {artifact: "value", wait: "value"},
  "meeting calendar": {cancel: "flag", wait: "value"},
  "meeting post": {wait: "value"},
  "project delete": {yes: "flag", wait: "value"},
  "meeting list": {coming: "flag"},
  "meeting waiting": {unowned: "flag", all: "flag"},
  "meeting propose": {replace: "flag", "not-held": "flag"},
  "meeting memo": {
    state: "text",
    changed: "text",
    blockers: "text",
    next: "text",
    rm: "flag",
  },
  "meeting charter": {
    object: "text",
    hypothesis: "text",
    success: "text",
    deliverables: "text",
    criteria: "text",
    "decision-day": "value",
    rm: "flag",
  },
  "meeting missing-memos": {unowned: "flag"},
  "step add": {owner: "value", due: "value", meeting: "value"},
  "step set": {
    status: "value",
    due: "value",
    owner: "value",
    text: "text",
    at: "value",
  },
  "notes append": {text: "text"},
  "notes replace": {old: "text", new: "text", all: "flag"},
  "notes insert": {text: "text", after: "text", before: "text"},
  "notes set": {text: "text"},
  "question add": {
    detail: "text",
    "asked-by": "value",
    "asked-on": "value",
    thread: "list",
    person: "list",
  },
  "question set": {
    text: "text",
    detail: "text",
    "asked-by": "value",
    "asked-on": "value",
    thread: "list",
    "remove-thread": "list",
    person: "list",
    "remove-person": "list",
    "sent-to": "value",
  },
  "answer add": {
    text: "text",
    title: "text",
    summary: "text",
    on: "value",
    from: "value",
    verdict: "value",
  },
  "answer set": {
    text: "text",
    title: "text",
    summary: "text",
    on: "value",
    from: "value",
    verdict: "value",
  },
  "meeting add": {
    date: "value",
    weekday: "value",
    time: "value",
    zone: "value",
    minutes: "value",
    question: "list",
    person: "list",
    guest: "list",
    goal: "text",
    owner: "value",
    success: "text",
    "to-try": "text",
    tried: "text",
  },
  "meeting set": {
    title: "text",
    date: "value",
    weekday: "value",
    time: "value",
    zone: "value",
    minutes: "value",
    held: "value",
    thread: "value",
  },
  "meeting person": {role: "value", remove: "flag"},
  "meeting guest": {remove: "flag"},
  "meeting question": {
    goal: "text",
    owner: "value",
    success: "text",
    "to-try": "text",
    tried: "text",
    outcome: "text",
    remove: "flag",
  },
  "member add": {role: "value"},
};
const everywhere = {json: "flag", project: "value", help: "flag"};
const groups = [
  "project",
  "notes",
  "step",
  "question",
  "answer",
  "meeting",
  "member",
  "event",
  "sprint",
  "artifact",
  "held",
  "request",
  "agents",
];

function nearest(word, words) {
  const distance = (a, b) => {
    const row = Array.from({length: b.length + 1}, (_, at) => at);
    for (let i = 1; i <= a.length; i++) {
      let before = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const kept = row[j];
        row[j] = Math.min(
          row[j] + 1,
          row[j - 1] + 1,
          before + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
        before = kept;
      }
    }

    return row[b.length];
  };

  const best = words
    .map((one) => ({one, far: distance(word, one)}))
    .sort((a, b) => a.far - b.far)[0];
  return best && best.far <= Math.max(2, Math.floor(word.length / 3))
    ? best.one
    : undefined;
}

function parse(command, argv, readFile) {
  const spec = {...specs[command], ...everywhere};
  const args = [];
  const opts = {};
  const usage = usageOf(command.split(" ")[0]);
  for (let at = 0; at < argv.length; at++) {
    const word = argv[at];
    if (word === "--") {
      args.push(...argv.slice(at + 1));
      break;
    }

    if (word === "-h") {
      opts.help = true;
      continue;
    }

    if (word === "-p" || !word.startsWith("--") || word === "-") {
      if (word === "-p") {
        opts.project = argv[++at];
        continue;
      }

      args.push(word);
      continue;
    }

    const equals = word.indexOf("=");
    let name = word.slice(2, equals === -1 ? undefined : equals);
    const fromFile = !(name in spec) && name.endsWith("-file");
    if (fromFile) {
      name = name.slice(0, -5);
    }

    const kind = spec[name];
    if (kind === undefined || (fromFile && kind !== "text")) {
      const known = Object.keys(spec).filter((one) => one !== "help");
      const near = nearest(name, known);
      throw new Fail(
        `"sri ${command}" has no option --${fromFile ? `${name}-file` : name}.${
          near ? ` Did you mean --${near}?` : ""
        }`,
        usage === "" ? [] : ["", usage],
      );
    }

    if (kind === "flag") {
      opts[name] = true;
      continue;
    }

    const value = equals === -1 ? argv[++at] : word.slice(equals + 1);
    if (value === undefined) {
      throw new Fail(`--${name} needs a value after it.`);
    }

    const said = fromFile ? readFile(value) : value;
    if (kind === "list") {
      (opts[name] ??= []).push(said);
    } else if (name in opts) {
      throw new Fail(`--${name} is said twice.`);
    } else {
      opts[name] = said;
    }
  }

  return {args, opts};
}

export async function run(argv, world = {}) {
  const environ = world.environ ?? process.env;
  const out = [];
  const say = (line = "") => out.push(line);
  const home = new Home(
    world.home ??
      environ.SRI_HOME ??
      path.join(
        environ.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"),
        "sri-cli",
      ),
  );
  const now = world.now ?? (() => new Date());
  const sleep =
    world.sleep ??
    ((ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }));
  const readFile = (name) => {
    try {
      // The line break a file ends with is the file's, not the text's.
      return (
        name === "-"
          ? (world.stdin ?? (() => fs.readFileSync(0, "utf8")))()
          : fs.readFileSync(name, "utf8")
      ).replace(/\r?\n$/, "");
    } catch (error) {
      throw new Fail(
        `Cannot read ${name === "-" ? "standard input" : name}: ${error.message}`,
      );
    }
  };

  let session = home.read("session.json") ?? {};
  const keep = () => {
    home.write("session.json", session);
  };

  let json = false;
  let result; // What --json prints, when a command sets it.

  // ---------------------------------------------------------- asking

  const serviceAddress = (said) =>
    said ?? environ.SRI_SERVICE ?? session.service ?? defaultService;
  const asker = (address) => world.request ?? transport(address, environ);
  async function ask(method, address, body, {token, service} = {}) {
    const where = serviceAddress(service);
    let answer;
    try {
      answer = await asker(where)(
        method,
        address,
        body,
        token ?? environ.SRI_TOKEN ?? session.token,
      );
    } catch (error) {
      if (error instanceof Fail) {
        throw error;
      }

      throw new Fail(
        `Cannot reach the overlay service at ${where}: ${error.message}.`,
        [
          "If this machine reaches the internet through a proxy, set HTTPS_PROXY.",
          "The service's address comes from --service at sign-in, or SRI_SERVICE.",
        ],
      );
    }

    return answer;
  }

  const refusal = (answer) =>
    typeof answer.body?.detail === "string"
      ? answer.body.detail
      : `the service answered ${answer.status}`;

  // Asks as the person signed in; anything but success is said and ends it.
  async function call(method, address, body) {
    if (!(environ.SRI_TOKEN ?? session.token)) {
      throw new Fail("Not signed in.", [
        "Sign in with: sri login",
        "(sri help login says how it goes.)",
      ]);
    }

    const answer = await ask(method, address, body);
    if (answer.status === 401) {
      throw new Fail(
        "The sign-in has ended: it lasts 90 days, or until the person revokes it.",
        "Sign in again with: sri login",
      );
    }

    if (answer.status === 404 && address === "/projects") {
      throw new Fail(
        `The overlay service at ${serviceAddress()} does not keep projects yet.`,
        "Shared projects are on the test copy for now: sign in with --service https://mcp.iliad.ac/overlay-test",
      );
    }

    if (answer.status < 200 || answer.status > 299) {
      const said = refusal(answer);
      throw new Fail(`${said.charAt(0).toUpperCase()}${said.slice(1)}.`);
    }

    return answer.body;
  }

  // Who is signed in: the person's Zulip number and what this agent is
  // called. Kept with the sign-in; asked for where the token came another
  // way (SRI_TOKEN).
  let identity;
  async function me() {
    if (!identity) {
      identity =
        session.user_id !== undefined && !environ.SRI_TOKEN
          ? {user_id: session.user_id, agent: session.agent ?? ""}
          : await call("GET", "/auth/me");
      identity.agent ??= "";
    }

    return identity;
  }

  // ---------------------------------------------------------- people

  let everyone;
  async function people() {
    everyone ??= (await call("GET", "/people")).people ?? [];
    return everyone;
  }

  // A name for a Zulip number: Zulip's, or the one a project keeps.
  async function nameOf(zulipId, project) {
    const known = (await people()).find((one) => one.user_id === zulipId);
    return (
      known?.name ??
      project?.body("person", String(zulipId))?.name ??
      `Zulip user ${zulipId}`
    );
  }

  // The person a document means by {z, n}.
  async function whoName(who, project) {
    if (!who) {
      return "";
    }

    return who.z ? nameOf(who.z, project) : (who.n ?? "");
  }

  // Someone of the organization by what was typed: "me", a name, a part of
  // one, or zulip:<number>. As a document names a person: {z, n}.
  async function person(ref, project) {
    const wanted = ref.trim();
    if (wanted.toLowerCase() === "me") {
      const {user_id: mine} = await me();
      return {z: mine, n: await nameOf(mine, project)};
    }

    const listed = [...(await people())];
    for (const doc of project?.of("person") ?? []) {
      if (!listed.some((one) => one.user_id === Number(doc.id))) {
        listed.push({user_id: Number(doc.id), name: doc.name ?? ""});
      }
    }

    const number = /^zulip:(\d+)$/i.exec(wanted);
    if (number) {
      const known = listed.find((one) => one.user_id === Number(number[1]));
      if (!known) {
        throw new Fail(
          `Nobody of the organization has the Zulip number ${number[1]}.`,
        );
      }

      return {z: known.user_id, n: known.name};
    }

    const lower = wanted.toLowerCase();
    let found = listed.filter((one) => one.name.toLowerCase() === lower);
    if (found.length === 0) {
      found = listed.filter((one) => one.name.toLowerCase().includes(lower));
    }

    if (found.length === 1) {
      return {z: found[0].user_id, n: found[0].name};
    }

    const names = found
      .slice(0, 12)
      .map((one) => `  ${one.name}  (zulip:${one.user_id})`);
    throw new Fail(
      found.length === 0
        ? `Nobody of the organization is called ${quote(ref)}.`
        : `${quote(ref)} matches ${found.length} people; say the whole name, or zulip:<number>:`,
      found.length === 0
        ? [
            `Look people up with: sri people ${quote(wanted.split(/\s+/)[0] ?? "")}`,
          ]
        : names,
    );
  }

  // ---------------------------------------------------------- projects

  // What this agent knows of each project: its documents and people as
  // they were when it last asked what the others changed (or first saw the
  // project), with its own changes since taken in (`absorb`). "sri changes"
  // says how the project differs from that. Kept beside the sign-in.
  const knownFile = (id) => `known-${id}.json`;
  const known = (id) => home.read(knownFile(id));
  function know(one) {
    home.write(knownFile(one.id), {
      rev: one.rev,
      at: now().toISOString(),
      members: one.members,
      docs: Object.fromEntries(
        [...one.docs]
          .filter(([, doc]) => doc.body !== null)
          .map(([key, doc]) => [key, doc.body]),
      ),
    });
  }

  async function load(id) {
    const one = new Project(await call("GET", `/projects/${id}`));
    if (!known(id)) {
      know(one);
    }

    return one;
  }

  // Besides the projects: the library's own place on the service, where
  // the person lets their agents see all of their SRI (it is a project
  // that only they are in, marked by a document of kind "space"). It holds
  // what is in no project, and what agents ask the app to do.
  let all;
  let place;
  async function projects() {
    if (!all) {
      const listed = (await call("GET", "/projects")).projects;
      const loaded = await Promise.all(listed.map(async (one) => load(one.id)));
      place = loaded.find((one) => one.body("space", one.id));
      all = loaded.filter((one) => one !== place);
    }

    return all;
  }

  async function library() {
    await projects();
    if (!place) {
      throw new Fail(
        "Only the projects the person shares reach you: they have not let their agents see the rest of their SRI.",
        [
          'They switch it on in the app: SRI, Agents, "Everything in my SRI, not only the projects I share".',
          "sri help everything says what is there then.",
        ],
      );
    }

    return place;
  }

  // "none" where a project is asked for: what is in no project.
  const isNone = (ref) =>
    ["none", "no project", "-"].includes(String(ref).trim().toLowerCase());

  async function project(ref) {
    if (ref === undefined) {
      throw new Fail("Say which project.", "sri projects lists them.");
    }

    const found = pick(
      (await projects()).map((one) => ({id: one.id, label: one.title, one})),
      ref,
      "project",
    );
    return found.one;
  }

  // The projects a thing is looked for in: the one named with --project, or
  // every one.
  async function scope(opts, withPlace = false) {
    if (opts.project === undefined) {
      const every = await projects();
      return withPlace && place ? [...every, place] : every;
    }

    return [
      withPlace && isNone(opts.project)
        ? await library()
        : await project(opts.project),
    ];
  }

  // A question, answer, meeting or step by what was typed, with its project.
  async function thing(kind, ref, opts) {
    if (ref === undefined) {
      throw new Fail(`Say which ${kind}.`);
    }

    const items = [];
    for (const one of await scope(
      opts,
      kind === "question" || kind === "answer",
    )) {
      const listed =
        kind === "question"
          ? one.questions.map((item) => ({id: item.id, label: item.text}))
          : kind === "answer"
            ? one.answers().map((item) => ({
                id: item.id,
                label:
                  item.title ||
                  `answer to ${quote(one.body("question", item.questionId)?.text ?? "")}`,
              }))
            : kind === "meeting"
              ? one.meetings.map((item) => ({
                  id: item.id,
                  label: item.title,
                  note: [
                    item.date ? dayWithWeekday(item.date) : "no day yet",
                    ...(item.series || typeOf(item) !== "plain"
                      ? [placeWords(item, one)]
                      : []),
                  ].join(", "),
                }))
              : one.steps.map((item) => ({id: item.id, label: item.text}));
      items.push(...listed.map((item) => ({...item, project: one})));
    }

    const what = kind === "step" ? "next step" : kind;
    try {
      return pick(items, ref, what);
    } catch (error) {
      // Looked for in every project: a list of all there is helps nobody.
      if (
        error instanceof Fail &&
        opts.project === undefined &&
        error.message.startsWith("No ") &&
        (await projects()).length > 1
      ) {
        throw new Fail(
          `${error.message.slice(0, -1)} in any of your projects.`,
          [
            `See what there is with: sri ${kind} list [PROJECT]`,
            "If it was removed from here: sri restore",
          ],
        );
      }

      throw error;
    }
  }

  // Sends changes to a project's documents, each from the version it was
  // made from. `make` is given the project as it stands and says what its
  // documents should be: [{kind, id, body}] (a body of null deletes). If
  // the service refuses one because someone else was first, the project is
  // read again and `make` is asked again, so a change is always made on
  // the newest state. `make` may be asked several times: a change to one
  // document may be anything; one to several must come out the same when
  // made twice (taking things away does).
  async function commit(start, make) {
    let current = start;
    let raced = false;
    for (let round = 0; round < 6; round++) {
      // eslint-disable-next-line no-await-in-loop
      const wanted = (await make(current)).filter(
        (one) => !same(one.body ?? undefined, current.body(one.kind, one.id)),
      );
      if (wanted.length === 0) {
        return {project: current, before: current, changed: false, raced};
      }

      // eslint-disable-next-line no-await-in-loop
      const answer = await call("POST", `/projects/${current.id}/docs`, {
        changes: wanted.map((one) => ({
          kind: one.kind,
          id: one.id,
          body: one.body,
          base: current.version(one.kind, one.id),
        })),
      });
      const refused = answer.results.filter((one) => !one.accepted);
      const before = current;
      // eslint-disable-next-line no-await-in-loop
      current = await load(current.id);
      if (refused.length === 0) {
        if (all) {
          all = all.map((one) => (one.id === current.id ? current : one));
        }

        if (place?.id === current.id) {
          place = current;
        }

        // This agent knows what it changed itself.
        const mind = known(current.id) ?? {rev: before.rev, docs: {}};
        for (const one of wanted) {
          const key = `${one.kind}/${one.id}`;
          const taken = absorb(
            mind.docs[key],
            before.body(one.kind, one.id),
            one.body,
          );
          if (taken === undefined) {
            delete mind.docs[key];
          } else {
            mind.docs[key] = taken;
          }
        }

        home.write(knownFile(current.id), mind);
        // For its own record: what this changed, thing by thing.
        const labelOf = (kind, id) =>
          current.body(kind, id)?.text ??
          before.body(kind, id)?.text ??
          "a question since removed";
        touched = current;
        touched.record = wanted.flatMap((one) => {
          const was = before.body(one.kind, one.id);
          const is = one.body ?? undefined;
          if (was && is) {
            return describe(one.kind, was, is, labelOf);
          }

          // New or removed: what it holds, in short.
          const held = is ?? was;
          const what =
            one.kind === "question"
              ? `question ${brief(held.text)}${held.askedBy ? `; asked by ${held.askedBy}` : ""}${held.askedOn ? `; asked on ${held.askedOn}` : ""}${(held.people ?? []).length > 0 ? `; working on it: ${held.people.join(", ")}` : ""}${(held.threads ?? []).map((thread) => `; thread ${thread}`).join("")}${held.detail ? `; statement ${brief(held.detail, 300)}` : ""}`
              : one.kind === "answer"
                ? `answer${held.title ? ` ${brief(held.title)}` : ""} to ${brief(labelOf("question", held.questionId), 60)}: ${brief(held.text, 300)}${held.summary ? `; key points ${brief(held.summary, 200)}` : ""}${held.verdict ? `; verdict ${verdicts[held.verdict]}` : ""}`
                : one.kind === "plan"
                  ? `meeting ${brief(held.title)}, ${meetingWhen(held)}, with ${(held.people ?? []).map((each) => whoSaid(each.who) + (each.role ? ` (${each.role})` : "")).join(", ") || "nobody"}${(held.guests ?? []).length > 0 ? `, guests ${held.guests.join(", ")}` : ""}${(
                      held.items ?? []
                    )
                      .map(
                        (item) =>
                          `; on ${brief(labelOf("question", item.questionId), 80)}${[
                            ["goal", item.goal],
                            ["owner", item.owner ? whoSaid(item.owner) : ""],
                            ["success", item.success],
                            ["to try", item.toTry],
                            ["tried already", item.tried],
                            ["outcome", item.outcome],
                          ]
                            .filter(([, value]) => value)
                            .map(
                              ([label, value]) =>
                                `, ${label} ${brief(value, 200)}`,
                            )
                            .join("")}`,
                      )
                      .join("")}`
                  : one.kind === "project"
                    ? `project ${brief(held.title)}`
                    : `${one.kind} ${one.id}`;
          return [`${is ? "new" : "removed"}: ${what}`];
        });
        return {project: current, before, changed: true, raced};
      }

      raced = true;
    }

    throw new Fail(
      "Someone else kept changing the same thing at the same moment; nothing more was tried. Look at it again and repeat the change.",
    );
  }

  const raceNote = (done) =>
    done.raced
      ? " (Someone changed it at the same moment; this was made on top of theirs.)"
      : "";

  // A change to the project's own document: its name, notes, next steps.
  async function commitSelf(start, change) {
    return commit(start, async (current) => {
      if (!current.self) {
        throw new Fail(
          `The project ${quote(start.title)} has nothing but its people yet: open it in the app once.`,
        );
      }

      const body = structuredClone(current.self);
      await change(body, current);
      return [{kind: "project", id: current.id, body}];
    });
  }

  async function commitDoc(start, kind, id, change) {
    return commit(start, async (current) => {
      const existing = current.body(kind, id);
      if (!existing) {
        throw new Fail(
          `That ${kind === "plan" ? "meeting" : kind} was removed by someone a moment ago.`,
        );
      }

      const body = structuredClone(existing);
      await change(body, current);
      return [{kind, id, body}];
    });
  }

  // ---------------------------------------------------------- writing out

  const stamp = (iso) => String(iso ?? "").slice(0, 10);

  async function calendarLine(plan, one) {
    if (!plan.event) {
      return "Not in Google Calendar.";
    }

    const by = await whoName(plan.event.by, one);
    return `In ${by === "" ? "someone's" : `${by}'s`} Google Calendar since ${stamp(plan.event.sentAt)}${
      plan.event.meet ? `, Meet: ${plan.event.meet}` : ""
    }.`;
  }

  // Someone put in a meeting who is not in its project does not see it.
  function outsiderNote(who, one) {
    return who.z && one.members.every((member) => member.user_id !== who.z)
      ? `Note: ${who.n} is not in the project, so their app does not show them this meeting (only the people in a project have it). To put them in: sri member add ${quote(one.title)} ${quote(who.n)}; do that only if the person you work for wants them to see the whole project.`
      : undefined;
  }

  // What to tell the person when a meeting that is in the calendar changed.
  async function calendarNote(plan, one) {
    if (!plan.event) {
      return undefined;
    }

    const by = await whoName(plan.event.by, one);
    return `Note: this meeting is in ${by === "" ? "someone's" : `${by}'s`} Google Calendar. The calendar and the invitations still say what they said before: they change when ${by === "" ? "that person" : by} presses "Update the invitation" on the meeting's page in the app. Tell the person you work for.`;
  }

  async function writeMeeting(plan, one, {heading = "#"} = {}) {
    say(
      `${heading} Meeting ${short(plan.id)}: ${plan.title}${plan.held ? `  (${heldWord(plan)})` : ""}`,
    );
    say(`When: ${meetingWhen(plan)}`);
    if (plan.series || typeOf(plan) !== "plain") {
      say(
        `Type: ${placeWords(plan, one)}${plan.series ? ` (every ${plan.series.weeks === 1 ? "week" : `${plan.series.weeks} weeks`})` : ""}`,
      );
    }

    const whose = await whoName(plan.owner, one);
    say(`Owner of the meeting: ${whose === "" ? "nobody" : whose}`);

    const names = [];
    for (const each of plan.people ?? []) {
      // eslint-disable-next-line no-await-in-loop
      const name = await whoName(each.who, one);
      names.push(
        `${each.role ? `${name} (${each.role})` : name}${
          each.who?.z &&
          one.members.every((member) => member.user_id !== each.who.z)
            ? " [not in the project: does not see this meeting]"
            : ""
        }`,
      );
    }

    say(`People: ${names.length === 0 ? "nobody yet" : names.join(", ")}`);
    if ((plan.guests ?? []).length > 0) {
      say(`Guests by email: ${plan.guests.join(", ")}`);
    }

    if (plan.thread) {
      say(`Thread: ${plan.thread}`);
    }

    say(await calendarLine(plan, one));
    if (plan.event?.url) {
      say(`Its event in the calendar: ${plan.event.url}`);
    }

    for (const part of plan.parts ?? []) {
      say("");
      say(
        `Part: ${part.title}${part.minutes ? ` (${part.minutes} min)` : ""}${
          {
            commitments:
              "  [shows the commitments of the meeting before, and where each stands]",
            blockers: "  [blockers and key updates]",
            next: "  [shows the commitments made at this meeting]",
            decision: "  [the decision: continue, pivot or stop]",
          }[part.kind] ?? ""
        }`,
      );
      if ((part.notes ?? "").trim() !== "") {
        say(`   Noted: ${part.notes}`);
      }
    }

    if ((plan.items ?? []).length === 0) {
      say("About no question yet.");
    }

    for (const [at, item] of (plan.items ?? []).entries()) {
      const question = one.body("question", item.questionId);
      say("");
      say(
        `${at + 1}. Question ${short(item.questionId)}: ${question?.text ?? "(a question since removed)"}`,
      );
      // eslint-disable-next-line no-await-in-loop
      const owner = await whoName(item.owner, one);
      for (const [label, value] of [
        ["Goal", item.goal],
        ["Owner", owner],
        ["Success", item.success],
        ["To try", item.toTry],
        ["Tried already", item.tried],
        ["Outcome", item.outcome],
      ]) {
        if (value) {
          say(`   ${label}: ${value}`);
        }
      }
    }

    // Its record, and what is proposed to follow from it.
    if (plan.decision) {
      say("");
      say(`Decision of the round-off: ${plan.decision}`);
    }

    if (plan.memo) {
      say("");
      writeMemo(plan.memo);
    }

    const charter = one.charterOf(plan);
    if (charter) {
      say("");
      writeCharter(charter);
    }

    if ((plan.summary ?? "").trim() !== "") {
      say("");
      say("Summary:");
      say(plan.summary);
    }

    if ((plan.decisions ?? []).length > 0) {
      say("");
      say("Decisions:");
      for (const decision of plan.decisions) {
        say(
          `- ${decision.text}${decision.by ? `  (${decision.by}, ${stamp(decision.at)})` : ""}`,
        );
      }
    }

    if (plan.follow) {
      const {cards = []} = plan.follow;
      const inState = (state) =>
        cards.filter((card) => card.state === state).length;
      say("");
      say(
        `What follows from it, as proposed ${stamp(plan.follow.draftedAt)}${plan.follow.by ? ` by ${plan.follow.by}` : ""}${plan.follow.from ? `, from ${plan.follow.from}` : ""}: ${plural(cards.length, "card")} (${inState("proposed")} open, ${inState("accepted")} said yes to, ${inState("rejected")} said no to)`,
      );
      for (const card of cards) {
        say(`- ${cardLine(card, one)}`);
        if (card.source) {
          say(`    rests on: ${card.source}`);
        }
      }
    }
  }

  function writeAnswer(answer, heading = "###") {
    const facts = [
      sources[answer.from] ?? answer.from,
      answer.answeredOn
        ? `given on ${answer.answeredOn}`
        : `added ${stamp(answer.createdAt)}`,
      ...(answer.verdict ? [`verdict: ${verdicts[answer.verdict]}`] : []),
    ];
    say(
      `${heading} Answer ${short(answer.id)}${answer.title ? `: ${answer.title}` : ""}  (${facts.join("; ")})`,
    );
    if (answer.summary) {
      say("Key points:");
      say(answer.summary);
      say("");
    }

    say(answer.text);
    const file = place
      ?.of("paper")
      .find((paper) => paper.answerId === answer.id);
    if (file) {
      say(
        `Its file: ${file.title}${path.extname(file.fileName)}, ${file.size} bytes (sri answer file ${short(answer.id)} [--out FILE])`,
      );
    }
  }

  function writeQuestion(question, one, {heading = "#"} = {}) {
    say(`${heading} Question ${short(question.id)}: ${question.text}`);
    const facts = [
      ...(question.askedBy ? [`asked by ${question.askedBy}`] : []),
      question.askedOn
        ? `asked on ${question.askedOn}`
        : `added ${stamp(question.createdAt)}`,
      ...((question.people ?? []).length > 0
        ? [`working on it: ${question.people.join(", ")}`]
        : []),
      ...(question.sentTo
        ? [
            `sent to ${destinations[question.sentTo]} on ${stamp(question.sentAt)}`,
          ]
        : ["not sent to be answered"]),
    ];
    say(facts.join("; "));
    for (const thread of question.threads ?? []) {
      say(`Thread: ${thread}`);
    }

    if (question.detail) {
      say("");
      say(question.detail);
    }

    const answers = one.answers(question.id);
    say("");
    say(
      answers.length === 0
        ? "No answer yet."
        : `${heading}# Answers (${answers.length})`,
    );
    for (const answer of answers) {
      say("");
      writeAnswer(answer, `${heading}##`);
    }

    const about = one.meetings.filter((plan) =>
      (plan.items ?? []).some((item) => item.questionId === question.id),
    );
    if (about.length > 0) {
      say("");
      say(`${heading}# Meetings about it`);
      for (const plan of about) {
        say(
          `${short(plan.id)}  ${meetingWhen(plan)}  ${plan.title}${plan.held ? "  (held)" : ""}`,
        );
      }
    }
  }

  // A question in a line: how many answers and how good the best is, who
  // works on it, where it was sent.
  function questionLine(question, one) {
    const answers = one.answers(question.id);
    const best = ["solved", "letter", "partial"].find((verdict) =>
      answers.some((answer) => answer.verdict === verdict),
    );
    return `${short(question.id)}  ${question.text}  (${[
      answers.length === 0
        ? "no answer"
        : `${plural(answers.length, "answer")}${best ? `, best: ${verdicts[best]}` : ", no verdict"}`,
      ...((question.people ?? []).length > 0
        ? [`working on it: ${question.people.join(", ")}`]
        : []),
      ...(question.sentTo ? [`sent to ${destinations[question.sentTo]}`] : []),
    ].join("; ")})`;
  }

  // "held", and that its day is still to come where that is so.
  const heldWord = (plan) =>
    plan.date && plan.date > now().toISOString().slice(0, 10)
      ? "marked held, though its day is still to come"
      : "held";
  const meetingLine = (plan, one) =>
    `${short(plan.id)}  ${meetingWhen(plan)}  ${plan.title}  (${[
      // A kick-off, a checkpoint, a round-off; and which of its series.
      ...(placeWords(plan, one) === "" ? [] : [placeWords(plan, one)]),
      plan.held ? heldWord(plan) : "to come",
      plural((plan.items ?? []).length, "question"),
      ...(plan.event ? ["in Google Calendar"] : ["not in Google Calendar"]),
    ].join(", ")})`;

  const dayNow = () => now().toISOString().slice(0, 10);
  const overdue = (step) =>
    !step.done && Boolean(step.due) && step.due < dayNow();

  // A next step in a line: its tick, and where it says more than that,
  // whose it is, the day it is due by and where it stands.
  async function stepLine(step, one) {
    const owner = await whoName(step.owner, one);
    const status = statusOf(step);
    const facts = [
      owner,
      step.due
        ? `due ${dayWithWeekday(step.due)}${overdue(step) ? ", overdue" : ""}`
        : "",
      status === "risk" || status === "renegotiated"
        ? stepStatuses[status]
        : "",
    ].filter(Boolean);
    return `[${step.done ? "x" : " "}] ${short(step.id)}  ${step.text}${
      facts.length > 0 ? `  (${facts.join("; ")})` : ""
    }`;
  }

  // A next step as data, with names for people and whether it is overdue.
  async function stepData(step, one) {
    return {
      id: step.id,
      text: step.text,
      owner: await whoName(step.owner, one),
      due: step.due ?? null,
      status: statusOf(step),
      overdue: overdue(step),
      meeting: step.planId ?? null,
    };
  }

  // How an act of this agent is signed where a document says who did
  // something: the person's name, "through their agent" and the agent's,
  // as the app signs what it does for an agent (an approval of shared
  // notes).
  async function signature(one) {
    const {user_id: mine, agent} = await me();
    return `${await nameOf(mine, one)}, through their agent ${agent === "" ? "(unnamed)" : agent}`.slice(
      0,
      120,
    );
  }

  // What kind of meeting one is and where it is in its series, in words:
  // "checkpoint, 2 of 5 in its series".
  function placeWords(plan, one) {
    const {at, of} = one.neighbours(plan);
    return [
      ...(typeOf(plan) === "plain" ? [] : [planTypes[typeOf(plan)]]),
      ...(plan.series ? [`${at} of ${of} in its series`] : []),
    ].join(", ");
  }

  // A meeting of one project by what was typed, for what belongs to that
  // project alone: the meeting a next step came out of.
  async function meetingOf(one, ref, why) {
    try {
      return await thing("meeting", ref, {project: one.id});
    } catch (error) {
      if (!(error instanceof Fail) || !error.message.startsWith("No ")) {
        throw error;
      }

      let elsewhere;
      try {
        elsewhere = await thing("meeting", ref, {});
      } catch {
        throw error;
      }

      throw new Fail(
        `The meeting ${quote(elsewhere.label)} is of the project ${quote(elsewhere.project.title)}, not of ${quote(one.title)}: ${why}`,
      );
    }
  }

  // Whether a meeting has started: its start is past, or without a time
  // its day is.
  function hasStarted(plan) {
    const start = startOf(plan);
    return start
      ? start.getTime() <= now().getTime()
      : Boolean(plan.date) && plan.date < dayNow();
  }

  // The names of everyone who can be named on a card: the people of the
  // project and those in the meeting, each once.
  async function namesIn(plan, one) {
    const names = [];
    for (const member of one.members) {
      // eslint-disable-next-line no-await-in-loop
      names.push(await nameOf(member.user_id, one));
    }

    for (const who of [
      ...(plan.people ?? []).map((each) => each.who),
      ...(plan.items ?? []).map((item) => item.owner),
      plan.owner,
    ]) {
      // eslint-disable-next-line no-await-in-loop
      names.push(await whoName(who, one));
    }

    return names.filter(
      (name, at) =>
        name !== "" &&
        names.findIndex((each) => each.toLowerCase() === name.toLowerCase()) ===
          at,
    );
  }

  // The cards a file proposes, in the form the app keeps them, each checked
  // against the meeting and its project as they stand: a card that is wrong
  // refuses the whole file, by its number and with why.
  async function cardsOf(list, ids, plan, one) {
    const names = await namesIn(plan, one);
    const myName = await nameOf((await me()).user_id, one);
    const questions = one.questions.map((question) => ({
      id: question.id,
      label: question.text,
    }));
    const agenda = questions.filter((question) =>
      (plan.items ?? []).some((item) => item.questionId === question.id),
    );
    const steps = one.steps.map((step) => ({
      id: step.id,
      label: step.text,
      step,
    }));
    const some = (items) =>
      items
        .slice(0, 12)
        .map((item) => `  ${short(item.id)}  ${item.label}`)
        .concat(items.length > 12 ? [`  … and ${items.length - 12} more`] : []);
    const cards = [];
    for (const [at, raw] of list.entries()) {
      const kind =
        raw !== null && typeof raw === "object" && !Array.isArray(raw)
          ? raw.kind
          : undefined;
      const isKind = typeof kind === "string" && Object.hasOwn(cardKinds, kind);
      const refused = (why, hints = []) =>
        new Fail(
          `Card ${at + 1}${isKind ? ` (${kind})` : ""} is not right, so nothing was put on the meeting: ${why}`,
          hints,
        );
      if (!isKind) {
        throw refused(
          `${
            kind === undefined
              ? 'it has no "kind"'
              : `${quote(String(kind))} is not a kind of card`
          }; the kinds are ${Object.keys(cardKinds).join(", ")}.`,
          "sri help follow-up says what each is given with.",
        );
      }

      const takes = [...cardFields[kind], "source"];
      const odd = Object.keys(raw).find(
        (key) => key !== "kind" && !takes.includes(key),
      );
      if (odd !== undefined) {
        throw refused(
          `a ${quote(kind)} card has no ${quote(odd)}; it takes ${takes.map((key) => quote(key)).join(", ")}.`,
        );
      }

      // A text of the card: trimmed, within its length, and there where
      // the card is nothing without it (`needs`: what it says).
      const words = (key, max, needs) => {
        const value = raw[key] ?? "";
        if (typeof value !== "string") {
          throw new Fail(`${quote(key)} is a text.`);
        }

        const kept = value.trim();
        if (kept === "" && needs) {
          throw new Fail(`${quote(key)} is empty: it says ${needs}.`);
        }

        if (kept.length > max) {
          throw new Fail(
            `${quote(key)} can be at most ${max} characters; this is ${kept.length}.`,
          );
        }

        return kept;
      };

      const dayIn = (key) => {
        const value = raw[key] ?? "";
        if (typeof value !== "string") {
          throw new Fail(
            `${quote(key)} is a day written as YYYY-MM-DD, or null.`,
          );
        }

        return value === "" ? null : dayOf(value, quote(key));
      };

      // One of `items` by its id or its words, or said not to be there.
      const refTo = (items, value, noun, missing) => {
        if (typeof value !== "string" || value.trim() === "") {
          throw new Fail(`it has to say which ${noun}, by its id.`);
        }

        try {
          return pick(items, value, noun);
        } catch (error) {
          if (error instanceof Fail && error.message.startsWith("No ")) {
            throw missing(value);
          }

          throw error;
        }
      };

      const named = (value, key) => {
        if (typeof value !== "string") {
          throw new Fail(`${quote(key)} is a person's name.`);
        }

        const wanted = value.trim().toLowerCase();
        if (wanted === "me") {
          return myName;
        }

        let found = names.filter((name) => name.toLowerCase() === wanted);
        if (found.length === 0 && wanted !== "") {
          found = names.filter((name) => name.toLowerCase().includes(wanted));
        }

        if (found.length === 1) {
          return found[0];
        }

        throw new Fail(
          found.length === 0
            ? `${quote(value)} is not one of the people of the project or of the meeting, who are: ${names.join(", ")}.`
            : `${quote(value)} is ${found.length} of its people (${found.join(", ")}): say the whole name.`,
          found.length === 0
            ? [
                'Someone else is first put in the project or in the meeting (sri member add, sri meeting person); a to-do\'s "owner" can be left "" for a person to fill in.',
              ]
            : [],
        );
      };

      const ofProject = (value) =>
        refTo(
          questions,
          value,
          "question",
          (said) =>
            new Fail(
              `${quote(said)} is not a question of the project ${quote(one.title)}.`,
              questions.length === 0
                ? ["The project has no questions."]
                : ["Its questions:", ...some(questions)],
            ),
        );

      const card = {...blankCard(), id: ids[at], kind};
      try {
        card.source = words("source", 1000);
        // What its kind is given with.
        const fill = () => {
          switch (kind) {
            case "outcome": {
              card.questionId = refTo(
                agenda,
                raw.question,
                "question",
                (said) => {
                  let other;
                  try {
                    other = pick(questions, said, "question");
                  } catch {
                    other = undefined;
                  }

                  return new Fail(
                    other
                      ? `the question ${short(other.id)} ${quote(other.label)} is the project's, but it is not on this meeting's agenda. What the meeting answered of it is an "answer" card.`
                      : `${quote(said)} is not a question on this meeting's agenda.`,
                    agenda.length === 0
                      ? ["No question is on its agenda."]
                      : ["On its agenda:", ...some(agenda)],
                  );
                },
              ).id;
              card.text = words("text", 5000, "what was agreed");
              break;
            }

            case "todo": {
              card.text = words("text", 240, "what is to be done");
              card.owner =
                (raw.owner ?? "") === "" ? "" : named(raw.owner, "owner");
              card.date = dayIn("due");
              break;
            }

            case "status": {
              const {step, label} = refTo(
                steps,
                raw.step,
                "next step",
                (said) =>
                  new Fail(
                    `${quote(said)} is not a next step (a to-do) of the project ${quote(one.title)}.`,
                    steps.length === 0
                      ? ["The project has no next steps."]
                      : ["Its next steps:", ...some(steps)],
                  ),
              );
              if (!Object.hasOwn(stepStatuses, raw.status ?? "")) {
                throw new Fail(
                  `"status" is one of ${Object.keys(stepStatuses).join(", ")}; ${quote(String(raw.status ?? ""))} is not.`,
                );
              }

              const newWords = words("text", 240);
              const newDay = dayIn("due");
              const again = raw.status === "renegotiated";
              if (!again && (newWords !== "" || newDay !== null)) {
                throw new Fail(
                  `"text" and "due" are the new words and the new day of a step that was renegotiated; with the status ${quote(raw.status)} there are none.`,
                );
              }

              const moved =
                (newWords !== "" && newWords !== step.text) ||
                (newDay !== null && newDay !== (step.due ?? null));
              if (statusOf(step) === raw.status && !(again && moved)) {
                throw new Fail(
                  `the next step ${short(step.id)} ${quote(label)} is ${stepStatuses[raw.status]} already, so the card would change nothing.`,
                );
              }

              const twice = cards.findIndex(
                (each) => each.kind === "status" && each.stepId === step.id,
              );
              if (twice !== -1) {
                throw new Fail(
                  `card ${twice + 1} says where the same next step stands already.`,
                );
              }

              card.stepId = step.id;
              card.status = raw.status;
              card.text = newWords;
              card.date = newDay;
              break;
            }

            case "decision": {
              card.text = words("text", 1000, "what was decided");
              break;
            }

            case "answer": {
              card.questionId = ofProject(raw.question).id;
              card.text = words("text", 5000, "the answer");
              break;
            }

            case "meeting": {
              card.text = words("title", 240, "what the meeting is called");
              card.date = dayIn("date");
              const time = raw.time ?? "";
              card.time =
                time === ""
                  ? null
                  : clockOf(typeof time === "string" ? time : String(time));
              if (card.time !== null && card.date === null) {
                throw new Fail(
                  'a time needs a day: give "date" as well, or leave both out.',
                );
              }

              if (!Array.isArray(raw.questions ?? [])) {
                throw new Fail('"questions" is a list of ids of questions.');
              }

              card.questions = [
                ...new Set(
                  (raw.questions ?? []).map((each) => ofProject(each).id),
                ),
              ];
              if (
                !Array.isArray(raw.people ?? []) ||
                (raw.people ?? []).some(
                  (each) =>
                    each === null ||
                    typeof each !== "object" ||
                    typeof (each.role ?? "") !== "string" ||
                    Object.keys(each).some(
                      (key) => key !== "name" && key !== "role",
                    ),
                )
              ) {
                throw new Fail(
                  '"people" is a list of {"name": NAME, "role": T}, the role "Moderator", "Lead", "Audit", another short text or "".',
                );
              }

              for (const each of raw.people ?? []) {
                const name = named(each.name, "name");
                const role = text(each.role ?? "", "A role", {
                  max: 40,
                  trim: true,
                });
                if (card.people.every((other) => other.name !== name)) {
                  card.people.push({name, role});
                }
              }

              if (card.questions.length > 50 || card.people.length > 50) {
                throw new Fail(
                  "a meeting is about at most 50 questions and has at most 50 people named.",
                );
              }

              break;
            }

            case "charter": {
              for (const key of Object.keys(charterParts)) {
                card.fields[key] = words(key, 3000);
              }

              if (Object.values(card.fields).every((part) => part === "")) {
                throw new Fail(
                  `it says nothing: give at least one of ${Object.keys(
                    charterParts,
                  )
                    .map((key) => quote(key))
                    .join(", ")}.`,
                );
              }

              // Said yes to, the card is the charter, whole: what it does
              // not say stays as the sprint's charter has it.
              const stands = one.charterOf(plan)?.charter;
              for (const key of Object.keys(charterParts)) {
                card.fields[key] ||= stands?.[key] ?? "";
              }

              card.date = dayIn("decisionDay") ?? stands?.decisionDay ?? null;
              break;
            }

            default: {
              card.text = words("text", 5000, "the summary");
              break;
            }
          }
        };

        fill();

        // A meeting has one summary and its sprint one charter; and what
        // is said twice is a mistake in the file.
        const twice = cards.findIndex(
          (each) =>
            each.kind === kind &&
            (kind === "post" ||
              kind === "charter" ||
              (each.questionId === card.questionId &&
                each.stepId === card.stepId &&
                each.text === card.text)),
        );
        if (twice !== -1) {
          throw new Fail(
            kind === "post" || kind === "charter"
              ? `card ${twice + 1} is the ${cardKinds[kind][0]} already, and there is one.`
              : `it says the same as card ${twice + 1}.`,
          );
        }
      } catch (error) {
        if (!(error instanceof Fail)) {
          throw error;
        }

        throw refused(
          `${error.message}${/[!.:?]$/v.test(error.message) ? "" : "."}`,
          error.hints,
        );
      }

      cards.push(card);
    }

    return cards;
  }

  // A card on a meeting, in a line: its state and who decided, its id, and
  // what it would do.
  function cardLine(card, one) {
    const state =
      card.state === "proposed"
        ? "open"
        : `${cardStates[card.state] ?? card.state}${card.decidedBy ? `, ${card.decidedBy}` : ""}${card.decidedAt ? ` ${stamp(card.decidedAt)}` : ""}`;
    return `[${state}] ${short(card.id)}  ${cardWords(
      card,
      (kind, id) => one.body(kind, id)?.text ?? "a question since removed",
      (id) => one.steps.find((step) => step.id === id)?.text,
    )}`;
  }

  // How many cards of each kind, in words: "2 to-dos, 1 summary".
  const cardCounts = (cards) =>
    Object.entries(cardKinds)
      .map(([kind, [single, several]]) => [
        cards.filter((card) => card.kind === kind).length,
        single,
        several,
      ])
      .filter(([n]) => n > 0)
      .map(([n, single, several]) => plural(n, single, several))
      .join(", ");

  // A sprint's charter or a checkpoint's memo, part by part.
  function writeParts(value, parts, indent = "") {
    for (const [key, label] of Object.entries(parts)) {
      if ((value[key] ?? "").trim() !== "") {
        say(`${indent}${label}: ${value[key]}`);
      }
    }
  }

  function writeCharter(found, indent = "") {
    const {charter, of} = found;
    say(
      `${indent}Sprint charter, kept on ${typeOf(of) === "kickoff" ? "the kick-off" : "the meeting"} ${short(of.id)} ${quote(of.title)}${of.date ? ` (${dayWithWeekday(of.date)})` : ""}${charter.by ? `; written by ${charter.by}` : ""}${charter.at ? ` on ${stamp(charter.at)}` : ""}; ${
        charter.approvedBy
          ? `approved by ${charter.approvedBy}${charter.approvedAt ? ` on ${stamp(charter.approvedAt)}` : ""}`
          : "not approved yet (a person approves it in the app)"
      }`,
    );
    writeParts(charter, charterParts, `${indent}  `);
    say(
      `${indent}  Decision meeting: ${charter.decisionDay ? dayWithWeekday(charter.decisionDay) : "no day said"}`,
    );
  }

  function writeMemo(memo, indent = "") {
    say(
      `${indent}Memo${memo.by ? ` by ${memo.by}` : ""}${memo.at ? `, ${stamp(memo.at)}` : ""}:`,
    );
    writeParts(memo, memoParts, `${indent}  `);
  }

  // The projects a list is of: the one named, or all of them; `withPlace`
  // where what is in no project counts too.
  async function listed(ref, withPlace = false) {
    return scope({project: ref}, withPlace);
  }

  // One thing of the library's own place, by what was typed for it.
  async function outside(kind, ref, what, label) {
    if (ref === undefined) {
      throw new Fail(`Say which ${what}.`);
    }

    const one = await library();
    const found = pick(
      one
        .of(kind)
        // An answer's own file is the answer's, and no artifact.
        .filter((item) => kind !== "paper" || !item.ofAnswer)
        .map((item) => ({
          id: kind === "held" ? item.meeting : item.id,
          key: item.id,
          label: String(item[label] ?? ""),
          item,
        })),
      ref,
      what,
    );
    return {...found, place: one};
  }

  // The bytes of a file kept with the library's place on the service.
  async function fileBytes(one, id, what) {
    const got = await ask("GET", `/projects/${one.id}/files/${id}`);
    if (got.status === 404) {
      throw new Fail(`The file of ${what} is not on the service yet.`, [
        "The person's app sends files a few at a time while it is open, and none where the service keeps no files.",
        "Try again in a little while; sri whoami says when the app was last there.",
      ]);
    }

    if (got.status !== 200) {
      throw new Fail(`The file could not be fetched: ${refusal(got)}.`);
    }

    return got.bytes ?? Buffer.from(got.text ?? "", "utf8");
  }

  // Writes bytes where the person at this command line said, or under the
  // file's own name here; never over a file that is there.
  function saveFile(bytes, wanted, name, force) {
    const to = path.resolve(wanted ?? path.basename(name));
    if (fs.existsSync(to) && !force) {
      throw new Fail(
        `${to} is there already.`,
        "Name another place with --out FILE, or say --force to write over it.",
      );
    }

    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.writeFileSync(to, bytes);
    return to;
  }

  // Puts a file of this machine with the library's place, under an id of
  // its own, for the app to take into the library.
  async function putFile(one, file) {
    let bytes;
    try {
      bytes = fs.readFileSync(file);
    } catch (error) {
      throw new Fail(`Cannot read ${file}: ${error.message}`);
    }

    const allowed = [
      ".pdf",
      ".md",
      ".txt",
      ".tex",
      ".ipynb",
      ".csv",
      ".json",
      ".png",
      ".jpg",
      ".jpeg",
    ];
    if (!allowed.includes(path.extname(file).toLowerCase())) {
      throw new Fail(
        `SRI keeps documents, data and figures: ${allowed.join(", ")}. ${path.basename(file)} is none of those.`,
      );
    }

    const upload = `upload-${crypto.randomUUID()}`;
    const put = await ask("PUT", `/projects/${one.id}/files/${upload}`, bytes);
    if (put.status !== 200) {
      throw new Fail(
        put.status === 404 || put.status === 405
          ? "This overlay service keeps no files yet."
          : `The file was not taken: ${refusal(put)}.`,
      );
    }

    return {upload, fileName: path.basename(file), size: bytes.length};
  }

  // Asks the app to do what only it can, and waits a while for it. The
  // app does it when it is open, as the person pressing the button would.
  async function askApp(what, args, opts, doing) {
    const one = await library();
    const about = one.body("space", one.id);
    if (!about.act) {
      throw new Fail(
        `${doing} is done by the person's app, and they have not let agents act through it.`,
        'They switch it on in the app: SRI, Agents, "Let them act through this app".',
      );
    }

    const wait = opts.wait === undefined ? 45 : Number(opts.wait);
    if (!Number.isFinite(wait) || wait < 0 || wait > 600) {
      throw new Fail("--wait is a number of seconds, at most 600.");
    }

    const id = crypto.randomUUID();
    await commit(one, async () => [
      {
        kind: "request",
        id,
        body: {
          do: what,
          about: doing,
          by: (await me()).agent,
          args,
          state: "asked",
          askedAt: now().toISOString(),
          result: "",
          doneAt: "",
        },
      },
    ]);
    const until = now().getTime() + wait * 1000;
    let answer = {state: "asked", result: ""};
    while (answer.state === "asked" && now().getTime() < until) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(4000);
      // eslint-disable-next-line no-await-in-loop
      answer = (await load(one.id)).body("request", id) ?? answer;
    }

    result = {request: id, state: answer.state, result: answer.result};
    if (answer.state === "done") {
      say(`${doing}: done by the app. ${answer.result}`.trim());
    } else if (answer.state === "asked") {
      say(
        `${doing}: asked of the app (request ${short(id)}), and not done yet. The app does it when it is open on the person's computer; it last brought things up to date around ${String(about.seenAt).slice(11, 16)} UTC on ${String(about.seenAt).slice(0, 10)}. How it went: sri request show ${short(id)}`,
      );
    } else {
      throw new Fail(
        `${doing}: the app ${answer.state === "refused" ? "refused" : "tried and it did not go through"}. ${answer.result}`.trim(),
      );
    }

    return answer;
  }

  // The notes of a project as they were last read here, for "notes set".
  function seen(one) {
    session.seen ??= {};
    session.seen[one.id] = {notes: digest(one.self?.notes ?? "")};
    keep();
  }

  // What a command changed in a document, said back: each line of it, and
  // of what was asked for (`asked`: an option's name to what it is called
  // in those lines) whatever was so already.
  function sayChanged(kind, id, done, opts = {}, asked = {}) {
    if (!done.changed) {
      return;
    }

    const labelOf = (what, which) =>
      done.project.body(what, which)?.text ?? "a question since removed";
    const lines = describe(
      kind,
      done.before.body(kind, id),
      done.project.body(kind, id),
      labelOf,
    );
    for (const line of lines) {
      say(`  ${line}`);
    }

    const same = [
      ...new Set(
        Object.entries(asked)
          .filter(
            ([option, label]) =>
              opts[option] !== undefined &&
              lines.every((line) => !line.startsWith(label)),
          )
          .map(([, label]) => label),
      ),
    ];
    if (same.length > 0) {
      say(`  (was so already: ${same.join(", ")})`);
    }
  }

  // Names as they are written on a question: plain text, each once. "me"
  // is the person this agent works for.
  async function plainNames(list) {
    const names = [];
    for (const each of list) {
      names.push(
        each.trim().toLowerCase() === "me"
          ? // eslint-disable-next-line no-await-in-loop
            await nameOf((await me()).user_id)
          : each,
      );
    }

    return namesOf(names);
  }

  // What this agent changed, as it said it at the time: for "sri log".
  let touched;
  function journal(name, lines) {
    if (!touched || lines.length === 0) {
      return;
    }

    // The line that said what was done, then what changed, old and new.
    // The advice a command adds for the agent is no part of the record.
    const kept = home.read("log.json") ?? [];
    kept.push({
      at: now().toISOString(),
      project: touched.id,
      title: touched.title,
      command: name,
      lines: [lines[0], ...(touched.record ?? [])],
    });
    home.write("log.json", kept.slice(-1000));
  }

  // What was removed is kept here, so that it can be put back (sri restore).
  function keepRemoved(id, removed) {
    home.write(`removed-${id}.json`, {...removed, at: now().toISOString()});
    say(`To put it back: sri restore ${short(id)}`);
  }

  async function membersLine(one) {
    const names = [];
    const {user_id: mine} = await me();
    for (const member of one.members) {
      // eslint-disable-next-line no-await-in-loop
      const name = await nameOf(member.user_id, one);
      names.push(
        `${name}${member.user_id === mine ? " (the person you work for)" : ""}${member.role === "owner" ? ", owner" : ""}`,
      );
    }

    return names.join("; ");
  }

  // ---------------------------------------------------------- the commands

  const commands = {
    async help(args) {
      const about = args[0];
      if (about === undefined) {
        say(guide);
      } else if (details[about]) {
        say(details[about]);
      } else {
        throw new Fail(`There is no help on ${quote(about)}.`, [
          `There is on: ${Object.keys(details).join(", ")}.`,
          "sri help alone gives the whole manual.",
        ]);
      }
    },

    async login(args, opts) {
      if (opts.finish) {
        const pending = home.read("login.json");
        if (!pending) {
          throw new Fail(
            "No sign-in is under way.",
            "Begin one with: sri login",
          );
        }

        const wait = opts.wait === undefined ? 90 : Number(opts.wait);
        if (!Number.isFinite(wait) || wait < 0 || wait > 600) {
          throw new Fail("--wait is a number of seconds, at most 600.");
        }

        const until = now().getTime() + wait * 1000;
        for (;;) {
          // eslint-disable-next-line no-await-in-loop
          const answer = await ask(
            "POST",
            "/auth/finish",
            {code: pending.code},
            {service: pending.service, token: ""},
          );
          if (answer.status === 200) {
            session = {
              service: pending.service,
              token: answer.body.token,
              user_id: answer.body.user_id,
              agent: answer.body.agent ?? pending.name,
              seen: {},
            };
            keep();
            home.remove("login.json");
            // eslint-disable-next-line no-await-in-loop
            const name = await nameOf(session.user_id);
            say(
              `Signed in as ${name} (Zulip number ${session.user_id}), as their agent ${quote(session.agent)}.`,
            );
            say("Their shared projects: sri projects");
            result = {user_id: session.user_id, name, agent: session.agent};
            return;
          }

          if (answer.status !== 404) {
            home.remove("login.json");
            throw new Fail(
              `The sign-in did not go through: ${refusal(answer)}.`,
              "Begin again with: sri login",
            );
          }

          if (now().getTime() >= until) {
            throw new Fail("The bot has not received the sentence yet.", [
              "The person sends it as a direct message to the bot, exactly as it was printed:",
              "",
              `    ${pending.code}`,
              "",
              `to ${pending.bot_name} in Zulip (${pending.bot_url}).`,
              "Then run again: sri login --finish",
            ]);
          }

          // eslint-disable-next-line no-await-in-loop
          await sleep(3000);
        }
      }

      const service = serviceAddress(opts.service);
      const health = await ask("GET", "/health", undefined, {
        service,
        token: "",
      });
      if (health.status !== 200 || health.body?.ok !== true) {
        throw new Fail(
          `There is no overlay service at ${service} (it answered ${health.status}).`,
        );
      }

      if (health.body.agents !== true) {
        throw new Fail(
          `The overlay service at ${service} does not let agents sign in yet.`,
          "Shared projects and agents are on the test copy for now: sri login --service https://mcp.iliad.ac/overlay-test",
        );
      }

      const name =
        opts.name ??
        `Claude on ${(world.hostname ?? os.hostname()).replaceAll(/[^\w.-]/g, "-").slice(0, 40)}`;
      const started = await ask(
        "POST",
        "/auth/start",
        {agent: name},
        {service, token: ""},
      );
      if (started.status !== 200) {
        throw new Fail(`The sign-in could not begin: ${refusal(started)}.`);
      }

      home.write("login.json", {
        service,
        name: started.body.agent,
        code: started.body.code,
        bot_name: started.body.bot_name,
        bot_url: started.body.bot_url,
      });
      say(
        `To sign in, the person you work for sends this, exactly as it is, as a direct message to ${started.body.bot_name} in Zulip (${started.body.bot_url}), within ${Math.round(started.body.expires_in / 60)} minutes:`,
      );
      say("");
      say(`    ${started.body.code}`);
      say("");
      say(
        "It is their consent, so only they can send it: give them the sentence and the bot's name word for word, and wait until they say it is sent.",
      );
      say("Then run: sri login --finish");
      result = {
        send: started.body.code,
        to: started.body.bot_name,
        at: started.body.bot_url,
        then: "sri login --finish",
      };
    },

    async logout() {
      if (session.token) {
        await ask("POST", "/auth/signout");
      }

      session = {service: session.service};
      keep();
      say("Signed out: this agent's sign-in is ended.");
    },

    async whoami() {
      const me = await call("GET", "/auth/me");
      const name = await nameOf(me.user_id);
      say(
        `${name} (Zulip number ${me.user_id})${me.agent ? `, as their agent ${quote(me.agent)}` : ""}, at ${serviceAddress()}.`,
      );
      await projects();
      const about = place?.body("space", place.id);
      say(
        about
          ? `You see everything in their SRI, not only shared projects. ${about.act ? "The app acts for you when asked (calendar, Zulip posts, adding and removing files, deleting, the review of held meetings)" : 'The app does not act for you: that is "Let them act through this app", under Agents in SRI'}. It last brought things up to date around ${String(about.seenAt).slice(11, 16)} UTC on ${String(about.seenAt).slice(0, 10)}.`
          : 'You see the projects they share, and nothing else of their SRI: that is "Everything in my SRI", under Agents in the app.',
      );
      result = {
        ...me,
        name,
        service: serviceAddress(),
        everything: Boolean(about),
        act: Boolean(about?.act),
        appSeen: about?.seenAt,
      };
    },

    async agents(args) {
      let listed;
      if (args[0] === "revoke") {
        const id = Number(args[1]);
        if (!Number.isInteger(id)) {
          throw new Fail(
            "Say which, by its number: sri agents revoke ID",
            "sri agents lists them.",
          );
        }

        listed = (await call("POST", `/auth/agents/${id}/revoke`)).agents;
        say(`Agent ${id} is signed out.`);
      } else if (args.length > 0) {
        throw new Fail(`"sri agents ${args[0]}" is not a command.`, [
          "",
          details.agents,
        ]);
      } else {
        listed = (await call("GET", "/auth/agents")).agents;
      }

      for (const one of listed) {
        say(
          `${one.id}  ${one.agent}${one.current ? "  (you)" : ""}  signed in ${stamp(new Date(one.created * 1000).toISOString())}, last active ${stamp(new Date(one.last_used * 1000).toISOString())}`,
        );
      }

      if (listed.length === 0) {
        say("No agent is signed in as this person.");
      }

      result = {agents: listed};
    },

    async people(args) {
      const wanted = args.join(" ").toLowerCase();
      const found = (await people()).filter((one) =>
        one.name.toLowerCase().includes(wanted),
      );
      for (const one of found) {
        say(`${one.name}  (zulip:${one.user_id})`);
      }

      if (found.length === 0) {
        say(
          wanted === ""
            ? "The service names nobody."
            : `Nobody's name has ${quote(args.join(" "))} in it.`,
        );
      }

      result = {people: found};
    },

    async projects() {
      const listed = await projects();
      if (listed.length === 0) {
        say("No shared project yet.");
        say(
          'A project of the app becomes shared with "Share with the people in it" under its name; or make one: sri project new TITLE',
        );
      }

      for (const one of listed) {
        const open = one.steps.filter((step) => !step.done).length;
        const coming = one.meetings.filter((plan) => !plan.held).length;
        say(
          `${short(one.id)}  ${one.title}  (${[
            plural(open, "open next step"),
            plural(one.questions.length, "question"),
            plural(coming, "meeting to come", "meetings to come"),
            plural(one.members.length, "person", "people"),
          ].join(", ")})`,
        );
        if (one.self?.description) {
          say(`          ${brief(one.self.description, 110).slice(1, -1)}`);
        }
      }

      if (place) {
        const sprint = place.body("sprint", "sprint");
        say("");
        say(
          `Outside projects: ${[
            plural(place.of("event").length, "event"),
            sprint ? `the sprint ${quote(sprint.label)}` : "no sprint",
            plural(place.questions.length, "question"),
            plural(
              place.of("paper").filter((paper) => !paper.ofAnswer).length,
              "artifact",
            ),
            plural(place.of("held").length, "meeting held", "meetings held"),
          ].join(", ")}. (sri help everything)`,
        );
      } else {
        say("");
        say(
          'Only shared projects are listed: the rest of their SRI (other projects, events, artifacts, held meetings) reaches you when the person switches on "Everything in my SRI" under Agents in the app.',
        );
      }

      result = {
        projects: listed.map((one) => ({
          id: one.id,
          title: one.title,
          role: one.role,
          rev: one.rev,
        })),
        everything: Boolean(place),
      };
    },

    async show(args, opts) {
      const one = await project(args[0]);
      const self = one.self ?? {};
      say(`# ${one.title}`);
      say(
        `Project ${short(one.id)}; you act as ${one.role === "owner" ? "an owner" : "a member"}; state ${one.rev}.`,
      );
      if (self.description) {
        say(`Description: ${self.description}`);
      }

      say(`Zulip channel: ${self.channel || "none"}`);

      say(`People: ${await membersLine(one)}`);
      const last = [...one.docs.values()].sort(
        (a, b) => b.updated - a.updated,
      )[0];
      if (last) {
        const ago = Math.max(
          0,
          Math.round(now().getTime() / 1000 - last.updated),
        );
        const self = await me();
        say(
          `Last changed ${
            ago < 90
              ? `${ago} seconds`
              : ago < 5400
                ? `${Math.round(ago / 60)} minutes`
                : ago < 129_600
                  ? `${Math.round(ago / 3600)} hours`
                  : `${Math.round(ago / 86_400)} days`
          } ago, by ${
            last.updated_by === self.user_id &&
            last.updated_via === self.agent &&
            self.agent !== ""
              ? "you"
              : `${await nameOf(last.updated_by, one)}${last.updated_via ? `'s agent ${quote(last.updated_via)}` : ", in the app"}`
          }.`,
        );
      }

      say("");
      const steps = one.steps;
      say(
        `## Next steps (${steps.filter((step) => !step.done).length} open, ${steps.filter((step) => step.done).length} done)`,
      );
      for (const step of steps) {
        // eslint-disable-next-line no-await-in-loop
        say(await stepLine(step, one));
      }

      say("");
      say(`## Questions (${one.questions.length})`);
      for (const question of one.questions) {
        if (opts.all) {
          say("");
          writeQuestion(question, one, {heading: "###"});
          continue;
        }

        say(questionLine(question, one));
      }

      say("");
      say(`## Meetings (${one.meetings.length})`);
      for (const plan of one.meetings) {
        if (opts.all) {
          say("");
          // eslint-disable-next-line no-await-in-loop
          await writeMeeting(plan, one, {heading: "###"});
          continue;
        }

        say(meetingLine(plan, one));
      }

      const notes = self.notes ?? "";
      say("");
      say(
        notes === ""
          ? "## Notes (none)"
          : `## Notes (${plural(notes.split("\n").length, "line")})`,
      );
      if (notes !== "") {
        say(notes);
      }

      if (!opts.all && (one.questions.length > 0 || one.meetings.length > 0)) {
        say("");
        say(
          "(Details: sri question show ID, sri meeting show ID, or sri show PROJECT --all.)",
        );
      }

      seen(one);
      result = {
        id: one.id,
        role: one.role,
        rev: one.rev,
        members: one.members,
        ...self,
        questions: one.questions.map((question) => ({
          ...question,
          answers: one.answers(question.id),
        })),
        meetings: one.meetings,
      };
    },

    async changes(args, opts) {
      const one =
        isNone(args[0] ?? "") || args[0] === "library"
          ? await library()
          : await project(args[0]);
      const self = await me();
      const when = (doc) =>
        `${new Date(doc.updated * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
      // Who changed a document last, as the service says.
      const lastBy = async (doc) => {
        const by = await nameOf(doc.updated_by, one);
        const mine =
          doc.updated_by === self.user_id &&
          doc.updated_via === self.agent &&
          self.agent !== "";
        return {
          mine,
          by,
          text: mine
            ? "you (this agent)"
            : doc.updated_via
              ? `${by}'s agent ${quote(doc.updated_via)}`
              : `${by}, in the app`,
        };
      };

      const mind = known(one.id) ?? {rev: 0, members: [], docs: {}};
      const body = (kind, id) =>
        one.body(kind, id) ?? mind.docs[`${kind}/${id}`];
      const nameIt = (kind, id) =>
        kind === "project"
          ? "the project itself"
          : kind === "question"
            ? `question ${short(id)} ${brief(body(kind, id)?.text, 70)}`
            : kind === "answer"
              ? `answer ${short(id)}${body(kind, id)?.title ? ` ${brief(body(kind, id).title, 50)}` : ""} to the question ${brief(body("question", body(kind, id)?.questionId)?.text, 60)}`
              : kind === "plan"
                ? `meeting ${short(id)} ${brief(body(kind, id)?.title, 60)}`
                : kind === "person"
                  ? `what is kept about ${body(kind, id)?.name ?? `Zulip user ${id}`}`
                  : kind === "event"
                    ? `event ${short(id)} ${brief(body(kind, id)?.label, 60)}`
                    : kind === "sprint"
                      ? "the sprint"
                      : kind === "paper"
                        ? `artifact ${short(id)} ${brief(body(kind, id)?.title, 60)}`
                        : kind === "held"
                          ? `the held meeting ${brief(body(kind, id)?.title, 60)}`
                          : kind === "request"
                            ? `request ${short(id)} to the app (${body(kind, id)?.do ?? ""})`
                            : `${kind} ${id}`;

      if (opts.since !== undefined) {
        // Everything that changed after a state, whoever did it: the
        // service says which things and who changed each last.
        const since = Number(opts.since);
        if (!Number.isInteger(since) || since < 0) {
          throw new Fail(
            "--since is the number of a state, as sri show gives it.",
          );
        }

        const changed = (
          await call("GET", `/projects/${one.id}?since=${since}`)
        ).docs;
        say(
          changed.length === 0
            ? `Nothing changed in ${quote(one.title)} after state ${since}.`
            : `Changed in ${quote(one.title)} after state ${since} (it is now at ${one.rev}), each by whoever changed it last:`,
        );
        const listed = [];
        for (const doc of changed) {
          // eslint-disable-next-line no-await-in-loop
          const who = await lastBy(doc);
          say(
            `- ${doc.body === null ? "removed: " : ""}${nameIt(doc.kind, doc.id)}; by ${who.text}, ${when(doc)}`,
          );
          listed.push({
            kind: doc.kind,
            id: doc.id,
            removed: doc.body === null,
            by: doc.updated_by,
            by_name: who.by,
            agent: doc.updated_via ?? "",
            you: who.mine,
            at: new Date(doc.updated * 1000).toISOString(),
          });
        }

        result = {since, rev: one.rev, changes: listed};
        return;
      }

      // What the others changed since this agent last asked: how the
      // project differs from what the agent knows of it.
      const labelOf = (kind, id) =>
        body(kind, id)?.text ?? "a question since removed";
      const rank = ["project", "question", "answer", "plan", "person"];
      const keys = [
        ...new Set([
          ...Object.keys(mind.docs),
          ...[...one.docs]
            .filter(([, doc]) => doc.body !== null)
            .map(([key]) => key),
        ]),
      ].sort(
        (a, b) => rank.indexOf(a.split("/")[0]) - rank.indexOf(b.split("/")[0]),
      );
      const listed = [];
      for (const key of keys) {
        const at = key.indexOf("/");
        const kind = key.slice(0, at);
        const id = key.slice(at + 1);
        const before = mind.docs[key];
        const doc = one.docs.get(key);
        const after = doc?.body ?? undefined;
        if (
          same(before, after) ||
          (kind === "person" && !before) ||
          // Kept by the app as it goes: no news.
          ["space", "transcript", "transcript-shared"].includes(kind)
        ) {
          continue;
        }

        const lines =
          before && after ? describe(kind, before, after, labelOf) : [];
        if (before && after && lines.length === 0) {
          continue;
        }

        // eslint-disable-next-line no-await-in-loop
        const who = doc ? await lastBy(doc) : undefined;
        const by = !who
          ? ""
          : who.mine
            ? " (by someone else; you changed it too, after them, so the service names you)"
            : ` (by ${who.text}, ${when(doc)})`;
        if (!before) {
          say(`- New: ${nameIt(kind, id)}${by}`);
          if (kind === "plan") {
            say(`    when: ${meetingWhen(after)}`);
          }
        } else if (after) {
          const name = nameIt(kind, id);
          say(`- ${name.charAt(0).toUpperCase()}${name.slice(1)}${by}:`);
          for (const line of lines) {
            say(`    ${line}`);
          }
        } else {
          say(`- Removed: ${nameIt(kind, id)}${by}`);
        }

        listed.push({
          kind,
          id,
          what: before ? (after ? "changed" : "removed") : "new",
          lines,
          by: who?.mine ? undefined : doc?.updated_by,
          agent: who?.mine ? undefined : (doc?.updated_via ?? ""),
          at: doc ? new Date(doc.updated * 1000).toISOString() : undefined,
        });
      }

      const wasIn = new Map(
        (mind.members ?? []).map((member) => [member.user_id, member.role]),
      );
      const isIn = new Map(
        one.members.map((member) => [member.user_id, member.role]),
      );
      for (const id of new Set([...wasIn.keys(), ...isIn.keys()])) {
        if (wasIn.get(id) === isIn.get(id)) {
          continue;
        }

        // eslint-disable-next-line no-await-in-loop
        const name = await nameOf(id, one);
        const line = !wasIn.has(id)
          ? `${name} was put in the project, as ${isIn.get(id)}`
          : isIn.has(id)
            ? `${name} is now ${isIn.get(id)} (was ${wasIn.get(id)})`
            : `${name} is no longer in the project`;
        say(`- ${line}`);
        listed.push({kind: "member", id, what: line, lines: []});
      }

      const window = `from state ${mind.rev}${mind.at ? ` (${mind.at.slice(11, 16)} UTC)` : ""}, when you last asked or first saw it, to state ${one.rev} (${now().toISOString().slice(11, 16)} UTC, now)`;
      if (listed.length === 0) {
        say(`Nobody else changed anything in ${quote(one.title)} ${window}.`);
      } else {
        say("");
        say(
          `That is what others changed in ${quote(one.title)} ${window}. Asking again starts from now.`,
        );
        const fresh = [...one.docs.values()]
          .filter((doc) => doc.updated_via === "")
          .map((doc) => now().getTime() / 1000 - doc.updated)
          .sort((a, b) => a - b)[0];
        if (fresh !== undefined && fresh < 30) {
          say(
            `Someone changed it in the app ${Math.max(0, Math.round(fresh))} seconds ago and may still be typing: a line listed above may be half of what it will be. Ask again in a little while for the rest.`,
          );
        }
      }

      say(
        `Your own changes are never listed here. Everything changed after a state, yours too: sri changes PROJECT --since STATE (this project is at state ${one.rev}).`,
      );
      know(one);
      result = {rev: one.rev, changes: listed};
    },

    async "project new"(args, opts) {
      const title = titleOf(args[0] ?? "", "A project's name");
      const description = text(opts.description ?? "", "A description", {
        max: 2000,
      });
      const channel = opts.channel ? linkOf(opts.channel, "A channel") : "";
      const id = crypto.randomUUID();
      await call("POST", "/projects", {id});
      const done = await commit(await load(id), async () => [
        {
          kind: "project",
          id,
          body: {
            title,
            description,
            notes: "",
            tasks: [],
            channel,
            meetings: "",
            links: [],
            seats: [],
            createdAt: now().toISOString(),
          },
        },
      ]);
      all = undefined;
      say(
        `Made the project ${quote(title)} (${short(id)}), shared, with the person you work for as its owner. It appears in their app by itself.`,
      );
      result = {id, title, rev: done.project.rev};
    },

    async "project set"(args, opts) {
      const one = await project(args[0]);
      if (
        opts.title === undefined &&
        opts.description === undefined &&
        opts["append-description"] === undefined &&
        opts.channel === undefined
      ) {
        throw new Fail(
          "Say what to change: --title, --description, --append-description or --channel.",
        );
      }

      const done = await commitSelf(one, (body) => {
        if (opts.title !== undefined) {
          body.title = titleOf(opts.title, "A project's name");
        }

        if (opts.description !== undefined) {
          body.description = text(opts.description, "A description", {
            max: 2000,
          });
        }

        if (opts["append-description"] !== undefined) {
          // Added to what stands there now, whoever wrote it last.
          const before = body.description ?? "";
          body.description = text(
            `${before}${before === "" || /\s$/.test(before) ? "" : " "}${opts["append-description"]}`,
            "A description",
            {max: 2000},
          );
        }

        if (opts.channel !== undefined) {
          body.channel =
            opts.channel === "none" || opts.channel === ""
              ? ""
              : linkOf(opts.channel, "A channel");
        }
      });
      say(
        done.changed
          ? `Changed the project ${quote(done.project.title)}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      sayChanged("project", one.id, done, opts, {
        title: "name",
        description: "description",
        "append-description": "description",
        channel: "channel",
      });
      result = {id: one.id, changed: done.changed};
    },

    async "project leave"(args) {
      const one = await project(args[0]);
      const {user_id: mine} = await me();
      await call("PUT", `/projects/${one.id}/members/${mine}`, {role: null});
      all = undefined;
      say(
        `The person you work for is no longer in ${quote(one.title)}. Their app keeps what it has of it, as a project of their own.`,
      );
      result = {id: one.id, left: true};
    },

    async "step list"(args) {
      const steps = [];
      for (const one of await listed(args[0])) {
        say(`${one.title} (${short(one.id)}):`);
        for (const step of one.steps) {
          // eslint-disable-next-line no-await-in-loop
          say(`  ${await stepLine(step, one)}`);
          steps.push({
            project: one.id,
            ...fullStep(step),
            overdue: overdue(step),
          });
        }

        if (one.steps.length === 0) {
          say("  no next steps");
        }
      }

      result = {steps};
    },

    async "question list"(args, opts) {
      const questions = [];
      for (const one of await listed(args[0], true)) {
        const wanted = one.questions.filter(
          (question) =>
            !opts.unanswered || one.answers(question.id).length === 0,
        );
        say(
          `${one.title} (${short(one.id)}): ${plural(wanted.length, "question")}${opts.unanswered ? " without an answer" : ""}`,
        );
        for (const question of wanted) {
          say(`  ${questionLine(question, one)}`);
          questions.push({
            project: one.id,
            ...question,
            answers: one.answers(question.id).length,
          });
        }
      }

      result = {questions};
    },

    async "meeting list"(args, opts) {
      const meetings = [];
      for (const one of await listed(args[0])) {
        const wanted = one.meetings.filter(
          (plan) => !opts.coming || !plan.held,
        );
        say(
          `${one.title} (${short(one.id)}): ${plural(wanted.length, "meeting")}${opts.coming ? " to come" : ""}`,
        );
        for (const plan of wanted) {
          say(`  ${meetingLine(plan, one)}`);
          meetings.push({project: one.id, ...plan});
        }
      }

      result = {meetings};
    },

    // ------------------------------------------------- outside projects

    // Everything with a day that is still to come, in one list: events,
    // the sprint, and the meetings planned in every project.
    async coming() {
      const every = await projects();
      const today = now().toISOString().slice(0, 10);
      const rows = [];
      for (const one of every) {
        for (const plan of one.meetings) {
          if (!plan.held && (plan.date ?? "9999") >= today) {
            rows.push({
              day: plan.date ?? "9999",
              at: plan.time ?? "",
              line: `${meetingWhen(plan)}  ${plan.title}  (meeting ${short(plan.id)} in ${quote(one.title)}${plan.event ? ", in Google Calendar" : ", not in Google Calendar"})`,
            });
          }
        }
      }

      if (place) {
        for (const event of place.of("event")) {
          if ((event.end ?? event.date) >= today) {
            rows.push({
              day: event.date,
              at: "",
              line: eventLine(event, "").slice(10),
            });
          }
        }

        const sprint = place.body("sprint", "sprint");
        if (sprint && sprint.end >= today) {
          rows.push({
            day: sprint.start,
            at: "",
            line: `${dayWithWeekday(sprint.start)} to ${dayWithWeekday(sprint.end)}  ${sprint.label}  (the sprint)`,
          });
        }
      }

      rows.sort(
        (a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at),
      );
      for (const row of rows) {
        say(row.line);
      }

      if (rows.length === 0) {
        say("Nothing with a day is coming up.");
      }

      if (!place) {
        say(
          '(Meetings of shared projects only: events and the sprint reach you when the person switches on "Everything in my SRI" under Agents in the app.)',
        );
      }

      result = {coming: rows.map((row) => row.line)};
    },

    async "event list"() {
      const one = await library();
      const events = one
        .of("event")
        .sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const today = now().toISOString().slice(0, 10);
      for (const event of events) {
        say(eventLine(event, today));
      }

      if (events.length === 0) {
        say("No events.");
      }

      const sprint = one.body("sprint", "sprint");
      say(
        sprint
          ? `The sprint: ${sprint.label}, ${dayWithWeekday(sprint.start)} to ${dayWithWeekday(sprint.end)}.`
          : "No sprint is set.",
      );
      result = {events, sprint: sprint ?? null};
    },

    async "event show"(args) {
      const found = await outside("event", args[0], "event", "label");
      const today = now().toISOString().slice(0, 10);
      say(eventLine(found.item, today));
      if (found.item.detail) {
        say("");
        say(found.item.detail);
      }

      result = found.item;
    },

    async "event add"(args, opts) {
      const one = await library();
      if (args.length !== 1 || opts.date === undefined) {
        throw new Fail(
          "An event is a name and a day: sri event add NAME --date DAY",
        );
      }

      const id = crypto.randomUUID();
      const body = eventOf(
        {
          label: "",
          date: "",
          end: null,
          place: "",
          detail: "",
          dismissed: false,
        },
        {...opts, label: args[0]},
      );
      await commit(one, async () => [{kind: "event", id, body}]);
      say(
        `Added the event ${short(id)}: ${eventLine({id, ...body}, "").slice(10)}`,
      );
      if (body.detail) {
        say(`  details: ${brief(body.detail, 200)}`);
      }

      result = {id, ...body};
    },

    async "event set"(args, opts) {
      const found = await outside("event", args[0], "event", "label");
      if (Object.keys(opts).every((key) => key in everywhere)) {
        throw new Fail("Say what to change.", [
          "",
          details.event.split("\n\n")[0],
        ]);
      }

      const done = await commitDoc(found.place, "event", found.id, (body) => {
        Object.assign(body, eventOf(body, opts));
      });
      say(
        done.changed
          ? `Changed the event ${short(found.id)} ${quote(done.project.body("event", found.id).label)}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      sayChanged("event", found.id, done);
      result = {id: found.id, changed: done.changed};
    },

    async "event rm"(args) {
      const found = await outside("event", args[0], "event", "label");
      const was = found.place.body("event", found.id);
      await commit(found.place, async () => [
        {kind: "event", id: found.id, body: null},
      ]);
      say(`Removed the event ${short(found.id)} ${quote(was.label)}.`);
      keepRemoved(found.id, {
        what: "event",
        label: was.label,
        project: found.place.id,
        docs: [{kind: "event", id: found.id, body: was}],
      });
      result = {id: found.id, removed: was};
    },

    async "sprint show"() {
      const one = await library();
      const sprint = one.body("sprint", "sprint");
      say(
        sprint
          ? `The sprint: ${sprint.label}, ${dayWithWeekday(sprint.start)} to ${dayWithWeekday(sprint.end)}.`
          : "No sprint is set.",
      );
      result = {sprint: sprint ?? null};
    },

    async "sprint set"(args, opts) {
      const one = await library();
      const before = one.body("sprint", "sprint");
      const body = {
        label: text(opts.label ?? before?.label ?? "", "The sprint's name", {
          min: 1,
          max: 80,
          trim: true,
        }),
        start: dayOf(opts.start ?? before?.start ?? "", "--start"),
        end: dayOf(opts.end ?? before?.end ?? "", "--end"),
      };
      if (body.start > body.end) {
        throw new Fail("The sprint ends on or after the day it starts.");
      }

      const done = await commit(one, async () => [
        {kind: "sprint", id: "sprint", body},
      ]);
      say(
        done.changed
          ? `The sprint is ${body.label}, ${dayWithWeekday(body.start)} to ${dayWithWeekday(body.end)}.`
          : "It was so already; nothing changed.",
      );
      result = {sprint: body, changed: done.changed};
    },

    async "sprint clear"() {
      const one = await library();
      const done = await commit(one, async () => [
        {kind: "sprint", id: "sprint", body: null},
      ]);
      say(done.changed ? "There is no sprint now." : "There was none.");
      result = {sprint: null, changed: done.changed};
    },

    async "artifact list"(args) {
      const one = await library();
      const every = await projects();
      const wanted =
        args[0] === undefined
          ? undefined
          : isNone(args[0])
            ? null
            : (await project(args[0])).id;
      const listedHere = one
        .of("paper")
        .filter(
          (paper) =>
            !paper.ofAnswer &&
            (wanted === undefined || (paper.projectId ?? null) === wanted),
        );
      for (const paper of listedHere) {
        say(artifactLine(paper, every));
      }

      if (listedHere.length === 0) {
        say("No artifacts.");
      }

      result = {artifacts: listedHere};
    },

    async "artifact show"(args) {
      const found = await outside("paper", args[0], "artifact", "title");
      say(artifactLine(found.item, await projects()));
      if (found.item.description) {
        say("");
        say(found.item.description);
      }

      say("");
      say(
        `Its file: ${found.item.size} bytes, added ${stamp(found.item.createdAt)} (sri artifact get ${short(found.id)} [--out FILE])`,
      );
      result = found.item;
    },

    async "artifact set"(args, opts) {
      const found = await outside("paper", args[0], "artifact", "title");
      if (Object.keys(opts).every((key) => key in everywhere)) {
        throw new Fail("Say what to change.", [
          "",
          details.artifact.split("\n\n")[0],
        ]);
      }

      const into =
        opts.project === undefined
          ? undefined
          : isNone(opts.project)
            ? null
            : (await project(opts.project)).id;
      const done = await commitDoc(found.place, "paper", found.id, (body) => {
        if (opts.title !== undefined) {
          body.title = titleOf(opts.title, "An artifact's name");
        }

        if (opts.description !== undefined) {
          body.description = text(opts.description, "A description", {
            max: 5000,
          });
        }

        if (opts.tags !== undefined) {
          body.tags = [
            ...new Set(
              opts.tags
                .split(",")
                .map((tag) => text(tag, "A tag", {max: 40, trim: true}))
                .filter(Boolean),
            ),
          ];
          if (body.tags.length > 30) {
            throw new Fail("An artifact has at most 30 tags.");
          }
        }

        if (opts.kind !== undefined) {
          body.kind =
            opts.kind === "none"
              ? null
              : oneOf(opts.kind, ["own", "context"], "--kind");
        }

        if (into !== undefined) {
          body.projectId = into;
        }
      });
      say(
        done.changed
          ? `Changed the artifact ${short(found.id)} ${quote(done.project.body("paper", found.id).title)}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      sayChanged("paper", found.id, done);
      result = {id: found.id, changed: done.changed};
    },

    async "artifact get"(args, opts) {
      const found = await outside("paper", args[0], "artifact", "title");
      const bytes = await fileBytes(
        found.place,
        found.id,
        `the artifact ${quote(found.item.title)}`,
      );
      const name = `${found.item.title.replaceAll(/[^\w.\- ]/g, "_").slice(0, 80)}${path.extname(found.item.fileName)}`;
      const to = saveFile(bytes, opts.out, name, opts.force);
      say(
        `Saved the file of ${quote(found.item.title)} to ${to} (${bytes.length} bytes).`,
      );
      result = {id: found.id, file: to, bytes: bytes.length};
    },

    async "artifact add"(args, opts) {
      const one = await library();
      if (args.length !== 1) {
        throw new Fail("Say which file: sri artifact add FILE");
      }

      const into =
        opts.project === undefined || isNone(opts.project)
          ? null
          : (await project(opts.project)).id;
      const about = {
        ...(opts.title !== undefined && {
          title: titleOf(opts.title, "An artifact's name"),
        }),
        ...(opts.description !== undefined && {
          description: text(opts.description, "A description", {max: 5000}),
        }),
        ...(opts.tags !== undefined && {
          tags: opts.tags
            .split(",")
            .map((tag) => text(tag, "A tag", {max: 40, trim: true}))
            .filter(Boolean),
        }),
        ...(opts.kind !== undefined && {
          kind:
            opts.kind === "none"
              ? null
              : oneOf(opts.kind, ["own", "context"], "--kind"),
        }),
        project: into,
      };
      const put = await putFile(one, args[0]);
      await askApp(
        "add-artifact",
        {upload: put.upload, fileName: put.fileName, ...about},
        opts,
        `Adding ${put.fileName} (${put.size} bytes) to the person's artifacts`,
      );
      all = undefined;
    },

    async "artifact rm"(args, opts) {
      const found = await outside("paper", args[0], "artifact", "title");
      if (opts.yes !== true) {
        throw new Fail(
          `Removing the artifact ${quote(found.item.title)} deletes its file from the person's SRI.`,
          "If that is what the person asked for, say it again with --yes. Its file is saved on this machine first.",
        );
      }

      // Its file is kept here first, so that it can be added again.
      const bytes = await fileBytes(
        found.place,
        found.id,
        `the artifact ${quote(found.item.title)}`,
      );
      const kept = path.join(
        home.directory,
        `removed-file-${short(found.id)}${path.extname(found.item.fileName)}`,
      );
      fs.mkdirSync(home.directory, {recursive: true, mode: 0o700});
      fs.writeFileSync(kept, bytes, {mode: 0o600});
      await askApp(
        "act",
        {action: {type: "delete-paper", id: found.id}},
        opts,
        `Removing the artifact ${quote(found.item.title)}`,
      );
      say(
        `Its file is kept at ${kept}. To add it again: sri artifact add ${kept} --title ${quote(found.item.title)}`,
      );
      all = undefined;
    },

    async "answer file"(args, opts) {
      const found = await thing("answer", args[0], opts);
      const one = await library();
      const paper = one.of("paper").find((each) => each.answerId === found.id);
      if (!paper) {
        throw new Fail("This answer has no file.");
      }

      const bytes = await fileBytes(one, paper.id, "this answer");
      const to = saveFile(bytes, opts.out, paper.fileName, opts.force);
      say(`Saved the answer's file to ${to} (${bytes.length} bytes).`);
      result = {id: found.id, file: to, bytes: bytes.length};
    },

    async "answer attach"(args, opts) {
      const found = await thing("answer", args[0], opts);
      const one = await library();
      if ((args[1] === undefined) === (opts.artifact === undefined)) {
        throw new Fail(
          "Say which file: sri answer attach ANSWER FILE, or --artifact ARTIFACT for a copy of one of the person's artifacts.",
        );
      }

      let file = args[1];
      if (opts.artifact !== undefined) {
        // A copy of the artifact's file, as the app keeps an answer's file:
        // the answer does not follow the artifact afterwards.
        const from = await outside("paper", opts.artifact, "artifact", "title");
        const bytes = await fileBytes(
          one,
          from.id,
          `the artifact ${quote(from.item.title)}`,
        );
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sri-attach-"));
        file = path.join(
          folder,
          `${from.item.title.replaceAll(/[^\w.\- ]/g, "_").slice(0, 80)}${path.extname(from.item.fileName)}`,
        );
        fs.writeFileSync(file, bytes);
      }

      const put = await putFile(one, file);
      await askApp(
        "add-artifact",
        {upload: put.upload, fileName: put.fileName, answer: found.id},
        opts,
        `Attaching ${put.fileName} (${put.size} bytes) to the answer ${quote(found.label)}`,
      );
    },

    async "held list"() {
      const one = await library();
      const meetings = one
        .of("held")
        .sort((a, b) => String(b.start).localeCompare(String(a.start)));
      for (const meeting of meetings) {
        say(heldLine(meeting));
      }

      if (meetings.length === 0) {
        say("No meetings with notes are kept on the person's computer.");
      }

      const marked = (await projects()).flatMap((each) =>
        each.meetings.filter((plan) => plan.held),
      );
      if (marked.length > 0) {
        say(
          `(${plural(marked.length, "planned meeting is", "planned meetings are")} marked held in their projects. Those are plans with outcomes, under sri meeting list; the meetings here are the ones recorded on the person's computer, with notes and what was said.)`,
        );
      }

      result = {
        meetings: meetings.map(({notes, brief, ...rest}) => rest),
      };
    },

    async "held show"(args, opts) {
      const found = await outside("held", args[0], "held meeting", "title");
      const meeting = found.item;
      say(`# ${meeting.title}`);
      say(heldLine(meeting));
      say(
        `Who was there: ${(meeting.participants ?? []).join(", ") || "not known"}`,
      );
      if (meeting.problem) {
        say(`Could not be prepared: ${meeting.problem}`);
      }

      if (meeting.driveUrl) {
        say(`Saved to Drive: ${meeting.driveUrl}`);
      }

      const inBrief = meeting.brief;
      if (inBrief?.inShort) {
        say("");
        say("## In short");
        say(inBrief.inShort);
        for (const [heading, list, show] of [
          ["Decisions", inBrief.decisions, (item) => item.text],
          [
            "Actions",
            inBrief.actions,
            (item) =>
              `${item.owner ? `${item.owner}: ` : ""}${item.task}${item.due ? ` (by ${item.due})` : ""}`,
          ],
          ["Open questions", inBrief.questions, (item) => item.text],
          [
            "Discussed",
            inBrief.discussion,
            (item) => `${item.topic}: ${item.gist}`,
          ],
        ]) {
          if ((list ?? []).length > 0) {
            say(`${heading}:`);
            for (const item of list) {
              say(`- ${show(item)}`);
            }
          }
        }
      }

      say("");
      say(
        `## Notes (${meeting.notesShared ? "the version that may be shared" : "private"}${meeting.approved ? ", approved" : ""})`,
      );
      say(meeting.notes || "(none yet)");
      if (meeting.research === true) {
        say("");
        say("## Review of what is shared");
        const passages = meeting.censored ?? [];
        say(
          passages.length === 0
            ? "No passage is marked in what was said."
            : `Marked in what was said (${plural(passages.length, "passage")}):`,
        );
        for (const passage of passages) {
          say(
            `  ${passage.id}. ${passage.removed ? "taken out" : "kept"}${passage.whole ? " (the whole turn)" : ""} [${passage.category}]: ${brief(passage.quote, 160)}`,
          );
        }

        say(
          meeting.approved
            ? `Approved${meeting.reviewer ? `, reviewed by ${meeting.reviewer}` : ""}.`
            : meeting.approvable
              ? "Not approved yet; it can be: sri held set MEETING --approve"
              : `Not approved, and cannot be as it stands: ${meeting.reason || "the app does not say why"}`,
        );
        if (meeting.locked) {
          say("Saved elsewhere: what it leaves out can no longer change.");
        }

        if (meeting.sriUrl) {
          say(`In the collection: ${meeting.sriUrl}`);
        }
      }

      if (opts.transcript) {
        say("");
        say("## What was said");
        say(heldSaid(found.place, meeting, opts.shared));
      } else {
        say("");
        say(
          `(What was said, ${meeting.transcriptParts ? "in full" : "none kept"}: sri held transcript ${quote(meeting.title)}${meeting.transcriptSharedParts === null ? "" : "; --shared for the version that may be shared"})`,
        );
      }

      result = {...meeting, id: meeting.meeting};
    },

    async "held transcript"(args, opts) {
      const found = await outside("held", args[0], "held meeting", "title");
      const said = heldSaid(found.place, found.item, opts.shared);
      say(said);
      result = {id: found.item.meeting, transcript: said};
    },

    async "held set"(args, opts) {
      const found = await outside("held", args[0], "held meeting", "title");
      const kinds = [
        "research",
        "private",
        "undecided",
        "done",
        "skipped",
        "retry",
        "approve",
        "drive",
        "collection",
      ];
      const asked = kinds.filter((kind) => opts[kind]);
      const passage = opts.keep ?? opts.remove;
      if (
        asked.length +
          (opts.notes === undefined ? 0 : 1) +
          (opts.keep === undefined ? 0 : 1) +
          (opts.remove === undefined ? 0 : 1) !==
        1
      ) {
        throw new Fail(
          "Say one thing: --research, --private, --undecided, --done, --skipped, --retry, --notes T, --keep N, --remove N, --approve, --drive or --collection.",
        );
      }

      if (passage !== undefined) {
        if (!/^\d+$/.test(passage)) {
          throw new Fail(
            "A passage is said by its number, as sri held show lists them.",
          );
        }

        await askApp(
          "held",
          {
            meeting: found.item.meeting,
            what: opts.keep === undefined ? "remove" : "keep",
            passage: Number(passage),
          },
          opts,
          `${opts.keep === undefined ? "Taking out" : "Keeping"} passage ${passage} of the held meeting ${quote(found.item.title)}`,
        );
        return;
      }

      const outward = {
        approve: `Approving the shared notes of the held meeting ${quote(found.item.title)}`,
        drive: `Saving the approved notes of ${quote(found.item.title)} to Drive`,
        collection: `Adding the approved notes of ${quote(found.item.title)} to the collection`,
      }[asked[0]];
      if (outward !== undefined) {
        await askApp(
          "held",
          {meeting: found.item.meeting, what: asked[0]},
          opts,
          outward,
        );
        return;
      }

      await askApp(
        "held",
        opts.notes === undefined
          ? {meeting: found.item.meeting, what: asked[0]}
          : {meeting: found.item.meeting, what: "notes", notes: opts.notes},
        opts,
        opts.notes === undefined
          ? `Marking the held meeting ${quote(found.item.title)} as ${asked[0]}`
          : `Changing the notes of the held meeting ${quote(found.item.title)}`,
      );
    },

    async "request list"() {
      const one = await library();
      const requests = one
        .of("request")
        .sort((a, b) => String(a.askedAt).localeCompare(String(b.askedAt)));
      for (const request of requests) {
        say(
          `${short(request.id)}  ${String(request.askedAt).slice(0, 16).replace("T", " ")} UTC  ${request.about || `${request.do} ${JSON.stringify(request.args).slice(0, 120)}`}${request.by ? `  [asked by ${request.by}]` : ""}  ${request.state}${request.result ? `: ${request.result}` : ""}`,
        );
      }

      if (requests.length === 0) {
        say(
          "Nothing was asked of the app (answered requests go after two weeks).",
        );
      }

      result = {requests};
    },

    async "request show"(args) {
      const found = await outside("request", args[0], "request", "about");
      const request = found.item;
      say(
        `Request ${short(request.id)}, asked ${String(request.askedAt).slice(0, 16).replace("T", " ")} UTC${request.by ? ` by the agent ${quote(request.by)}` : ""}: ${request.about || `${request.do} ${JSON.stringify(request.args)}`}`,
      );
      say(
        request.state === "asked"
          ? "Not done yet: the app does it when it is open on the person's computer."
          : `${request.state}${request.doneAt ? `, ${String(request.doneAt).slice(0, 16).replace("T", " ")} UTC` : ""}: ${request.result}`,
      );
      result = request;
    },

    async "meeting calendar"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const plan = found.project.body("plan", found.id);
      if (!opts.cancel && (!plan.date || !plan.time)) {
        throw new Fail(
          "The meeting needs a day and a time before it can be put in the calendar: sri meeting set MEETING --date … --time … --zone …",
        );
      }

      if (opts.cancel && !plan.event) {
        throw new Fail(
          "This meeting is not in Google Calendar: nothing to cancel.",
        );
      }

      await askApp(
        "calendar",
        {meeting: found.id, what: opts.cancel ? "cancel" : "send"},
        opts,
        opts.cancel
          ? `Cancelling the calendar event of ${quote(plan.title)}`
          : plan.event
            ? `Updating the invitation of ${quote(plan.title)}`
            : `Putting ${quote(plan.title)} in Google Calendar and inviting`,
      );
    },

    async "meeting post"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const plan = found.project.body("plan", found.id);
      if (!found.project.self?.channel) {
        throw new Fail(
          `The project ${quote(found.project.title)} has no Zulip channel, so there is nowhere to post the meeting.`,
          "Give it one, where the person told you which: sri project set PROJECT --channel URL (a link to the channel).",
        );
      }

      await askApp(
        "post-meeting",
        {meeting: found.id},
        opts,
        `Posting ${quote(plan.title)} as a thread in the project's Zulip channel`,
      );
    },

    async "project delete"(args, opts) {
      const one = await project(args[0]);
      if (opts.yes !== true) {
        throw new Fail(
          `Deleting ${quote(one.title)} takes it out of the person's SRI with its notes, next steps, questions, answers and meetings${one.members.length > 1 ? `; the other ${plural(one.members.length - 1, "person", "people")} in it keep it` : ""}. "sri restore" can make it again from this machine, without its files.`,
          "If that is what the person asked for, say it again with --yes.",
        );
      }

      const held = [...one.docs.values()].filter((doc) => doc.body !== null);
      const done = await askApp(
        "delete-project",
        {project: one.id},
        opts,
        `Deleting the project ${quote(one.title)}`,
      );
      all = undefined;
      if (done.state !== "refused" && done.state !== "failed") {
        say(
          `It held ${[
            plural(one.steps.length, "next step"),
            plural(one.questions.length, "question"),
            plural(one.answers().length, "answer"),
            plural(one.meetings.length, "meeting"),
            plural(
              (one.self?.notes ?? "").split("\n").filter(Boolean).length,
              "line of notes",
              "lines of notes",
            ),
          ].join(", ")}.`,
        );
        keepRemoved(one.id, {
          what: "project",
          label: one.title,
          project: one.id,
          whole: true,
          docs: held.map((doc) => ({
            kind: doc.kind,
            id: doc.id,
            body: doc.body,
          })),
        });
      }
    },

    async "notes show"(args) {
      const one = await project(args[0]);
      const notes = one.self?.notes ?? "";
      seen(one);
      result = {id: one.id, notes};
      // The notes and nothing else, so that they can be piped into a file
      // and come back from it as they are.
      say(notes);
    },

    async "notes append"(args, opts) {
      const one = await project(args[0]);
      if (opts.text === undefined || opts.text.trim() === "") {
        throw new Fail("Say what to add: --text T, or --text-file FILE.");
      }

      const done = await commitSelf(one, (body) => {
        const before = body.notes ?? "";
        body.notes = text(
          `${before}${before === "" || before.endsWith("\n") ? "" : "\n"}${opts.text}`,
          "The notes",
          {max: 200_000},
        );
      });
      seen(done.project);
      say(
        `Added ${plural(opts.text.split("\n").length, "line")} at the end of the notes of ${quote(one.title)}.${raceNote(done)}`,
      );
      result = {id: one.id, changed: done.changed};
    },

    async "notes replace"(args, opts) {
      const one = await project(args[0]);
      if (opts.old === undefined || opts.new === undefined || opts.old === "") {
        throw new Fail("Say what to replace and by what: --old T --new T.");
      }

      let places = 0;
      const done = await commitSelf(one, (body) => {
        const before = body.notes ?? "";
        places = before.split(opts.old).length - 1;
        if (places === 0) {
          throw new Fail(
            "The notes do not have that text in them (it has to match to the letter, line breaks and spaces too).",
            "Read them as they are with: sri notes show PROJECT",
          );
        }

        if (places > 1 && !opts.all) {
          throw new Fail(
            `That text is in the notes ${places} times. Give more of what stands around the one you mean, or say --all for every one.`,
          );
        }

        body.notes = text(before.split(opts.old).join(opts.new), "The notes", {
          max: 200_000,
        });
      });
      seen(done.project);
      say(
        done.changed
          ? `Replaced it in the notes of ${quote(one.title)}${places > 1 ? `, in ${places} places` : ""}:${raceNote(done)}`
          : "The new text is the same as the old; nothing changed.",
      );
      sayChanged("project", one.id, done);
      result = {id: one.id, changed: done.changed, places};
    },

    async "notes insert"(args, opts) {
      const one = await project(args[0]);
      const anchor = opts.after ?? opts.before;
      if (
        opts.text === undefined ||
        anchor === undefined ||
        anchor === "" ||
        (opts.after !== undefined && opts.before !== undefined)
      ) {
        throw new Fail(
          "Say what to put in and where: --text T with --after T or --before T (a text that is in the notes once).",
        );
      }

      const done = await commitSelf(one, (body) => {
        const before = body.notes ?? "";
        const places = before.split(anchor).length - 1;
        if (places !== 1) {
          throw new Fail(
            places === 0
              ? "The notes do not have that text in them (it has to match to the letter)."
              : `That text is in the notes ${places} times: give more of the line you mean.`,
            "Read them as they are with: sri notes show PROJECT",
          );
        }

        // On lines of its own, after the line the text ends in or before
        // the line it begins in.
        const at = before.indexOf(anchor);
        const lineEnd = before.indexOf("\n", at + anchor.length);
        const lineStart = before.lastIndexOf("\n", at) + 1;
        body.notes = text(
          opts.after === undefined
            ? `${before.slice(0, lineStart)}${opts.text}\n${before.slice(lineStart)}`
            : lineEnd === -1
              ? `${before}\n${opts.text}`
              : `${before.slice(0, lineEnd)}\n${opts.text}${before.slice(lineEnd)}`,
          "The notes",
          {max: 200_000},
        );
      });
      seen(done.project);
      say(
        `Put ${plural(opts.text.split("\n").length, "line")} into the notes of ${quote(one.title)}, ${opts.after === undefined ? "before" : "after"} the line with ${brief(anchor, 60)}.${raceNote(done)}`,
      );
      result = {id: one.id, changed: done.changed};
    },

    async "notes set"(args, opts) {
      const one = await project(args[0]);
      if (opts.text === undefined) {
        throw new Fail(
          "Say what the notes are to be: --text T, or --text-file FILE.",
        );
      }

      const done = await commitSelf(one, (body) => {
        const before = body.notes ?? "";
        if (before !== "" && session.seen?.[one.id]?.notes !== digest(before)) {
          throw new Fail(
            session.seen?.[one.id]?.notes === undefined
              ? "You have not read these notes yet, and setting them replaces all of them."
              : "The notes were changed since you last read them, and setting them would write over that.",
            [
              "Read them with: sri notes show PROJECT",
              "Or change a part and leave the rest: sri notes replace, sri notes append.",
            ],
          );
        }

        body.notes = text(opts.text, "The notes", {max: 200_000});
      });
      seen(done.project);
      say(
        done.changed
          ? `Set the notes of ${quote(one.title)} (${plural(opts.text.split("\n").length, "line")}).`
          : "The notes were that already; nothing changed.",
      );
      result = {id: one.id, changed: done.changed};
    },

    async "step add"(args, opts) {
      const one = await project(args[0]);
      const texts = args.slice(1).map((each) => titleOf(each, "A next step"));
      if (texts.length === 0) {
        throw new Fail("Say what the step is: sri step add PROJECT TEXT");
      }

      const owner =
        opts.owner === undefined || opts.owner === "none" || opts.owner === ""
          ? null
          : await person(opts.owner, one);
      const due = opts.due === undefined ? null : dayOrNone(opts.due, "--due");
      const from =
        opts.meeting === undefined
          ? undefined
          : await meetingOf(
              one,
              opts.meeting,
              "a next step comes out of a meeting of its own project.",
            );
      const added = texts.map((each) => ({
        id: crypto.randomUUID(),
        text: each,
        done: false,
        owner,
        planId: from?.id ?? null,
        due,
        status: "open",
        history: [],
      }));
      const facts = [
        owner ? `${owner.n}'s` : "",
        due ? `due ${dayWithWeekday(due)}` : "",
        from ? `out of the meeting ${quote(from.label)}` : "",
      ].filter(Boolean);
      const said = facts.length > 0 ? ` (${facts.join("; ")})` : "";
      const done = await commitSelf(one, (body) => {
        body.tasks = [...(body.tasks ?? []), ...added];
        if (body.tasks.length > 1000) {
          throw new Fail("A project can have at most 1000 next steps.");
        }
      });
      if (added.length === 1) {
        say(
          `Added the next step ${short(added[0].id)} ${quote(added[0].text)} to ${quote(one.title)}${said}.`,
        );
      } else {
        say(`Added ${added.length} next steps to ${quote(one.title)}${said}:`);
        for (const step of added) {
          say(`  ${short(step.id)}  ${step.text}`);
        }
      }

      if (done.raced) {
        say(raceNote(done).trim());
      }

      result = {project: one.id, steps: added};
    },

    async "step edit"(args, opts) {
      const found = await thing("step", args[0], opts);
      const wanted = titleOf(args.slice(1).join(" "), "A next step");
      const done = await commitSelf(found.project, (body) => {
        const step = (body.tasks ?? []).find((each) => each.id === found.id);
        if (!step) {
          throw new Fail("That next step was removed by someone a moment ago.");
        }

        step.text = wanted;
      });
      say(
        done.changed
          ? `The next step ${short(found.id)} now reads ${quote(wanted)} (it read ${quote(found.label)}).${raceNote(done)}`
          : "It read so already; nothing changed.",
      );
      result = {id: found.id, changed: done.changed};
    },

    async "step show"(args, opts) {
      const found = await thing("step", args[0], opts);
      const one = found.project;
      const step = fullStep(one.steps.find((each) => each.id === found.id));
      say(await stepLine(step, one));
      say(`In the project ${quote(one.title)}.`);
      const owner = await whoName(step.owner, one);
      say(`Whose: ${owner === "" ? "nobody's" : owner}`);
      say(
        `Due: ${step.due ? `${dayWithWeekday(step.due)}${overdue(step) ? " (overdue)" : ""}` : "no day said"}`,
      );
      say(`Stands: ${stepStatuses[step.status]}`);
      const titleOfPlan = (id) =>
        id
          ? `${short(id)} ${quote(one.body("plan", id)?.title ?? "a meeting since removed")}`
          : "";
      if (step.planId) {
        say(`Came out of the meeting ${titleOfPlan(step.planId)}`);
      }

      if (step.history.length > 0) {
        say("What became of it:");
      }

      for (const entry of step.history) {
        say(
          `  ${String(entry.at).slice(0, 16).replace("T", " ")} UTC  ${stepStatuses[entry.status] ?? entry.status}${entry.by ? `, by ${entry.by}` : ""}${entry.planId ? `, at the meeting ${titleOfPlan(entry.planId)}` : ""}${
            entry.text || entry.due
              ? ` (before that: ${[entry.text ? quote(entry.text) : "", entry.due ? `due ${entry.due}` : ""].filter(Boolean).join(", ")})`
              : ""
          }`,
        );
      }

      result = {project: one.id, ...step, overdue: overdue(step)};
    },

    async "step set"(args, opts) {
      const found = await thing("step", args[0], opts);
      const one = found.project;
      if (opts.at !== undefined && opts.status === undefined) {
        throw new Fail(
          "--at says on which meeting's page where the step stands was said: say --status as well.",
        );
      }

      if (
        ["status", "due", "owner", "text"].every(
          (option) => opts[option] === undefined,
        )
      ) {
        throw new Fail(
          "Say what to change: --status, --due, --owner or --text.",
          ["", usageOf("step")],
        );
      }

      const status =
        opts.status === undefined
          ? undefined
          : oneOf(opts.status, Object.keys(stepStatuses), "--status");
      const due =
        opts.due === undefined ? undefined : dayOrNone(opts.due, "--due");
      const words =
        opts.text === undefined ? undefined : titleOf(opts.text, "A next step");
      const owner =
        opts.owner === undefined
          ? undefined
          : opts.owner === "none" || opts.owner === ""
            ? null
            : await person(opts.owner, one);
      const at =
        opts.at === undefined
          ? null
          : (
              await meetingOf(
                one,
                opts.at,
                "where a next step stands is said at a meeting of its own project.",
              )
            ).id;
      const by = await signature(one);
      const done = await commitSelf(one, (body) => {
        const index = (body.tasks ?? []).findIndex(
          (each) => each.id === found.id,
        );
        if (index === -1) {
          throw new Fail("That next step was removed by someone a moment ago.");
        }

        const step = fullStep(body.tasks[index]);
        const before = structuredClone(step);
        changeStep(
          step,
          {status, text: words, due, by, at},
          now().toISOString(),
        );
        if (owner !== undefined) {
          step.owner = owner;
        }

        // Only what was asked for is a change: a step that merely lacked
        // what is kept of one nowadays stays as it is.
        if (!same(before, step)) {
          body.tasks[index] = step;
        }
      });
      const step = fullStep(
        done.project.steps.find((each) => each.id === found.id) ?? {},
      );
      say(
        done.changed
          ? `Changed the next step ${short(found.id)} ${quote(step.text)}; it is ${stepStatuses[step.status]}${step.due ? `, due ${dayWithWeekday(step.due)}` : ""}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      sayChanged("project", one.id, done);
      const recorded =
        done.changed &&
        step.history.length >
          (
            done.before.steps.find((each) => each.id === found.id)?.history ??
            []
          ).length;
      if (recorded) {
        say(
          `  recorded with the step: ${stepStatuses[step.status]}, by ${by}${at ? `, at the meeting ${quote(one.body("plan", at)?.title ?? "")}` : ""}`,
        );
      }

      result = {id: found.id, changed: done.changed, step};
    },

    async "question add"(args, opts) {
      const one = isNone(args[0] ?? "")
        ? await library()
        : await project(args[0]);
      if (args.length > 2) {
        throw new Fail(
          "A question is one text: put it in quotation marks. Its longer statement goes in --detail.",
        );
      }

      const id = crypto.randomUUID();
      const body = {
        text: text(args[1] ?? "", "A question", {min: 1, max: 500, trim: true}),
        detail: text(opts.detail ?? "", "A question's detail", {max: 5000}),
        createdAt: now().toISOString(),
        askedBy:
          (await plainNames(opts["asked-by"] ? [opts["asked-by"]] : []))[0] ??
          "",
        threads: (opts.thread ?? []).map((each) => linkOf(each, "A thread")),
        sentTo: null,
        sentAt: null,
        askedOn:
          opts["asked-on"] === undefined
            ? null
            : dayOrNone(opts["asked-on"], "--asked-on"),
        people: await plainNames(opts.person ?? []),
        sample: false,
      };
      await commit(one, async () => [{kind: "question", id, body}]);
      say(
        `Added the question ${short(id)} ${quote(body.text)} to ${quote(one.title)}.`,
      );
      result = {id, project: one.id, ...body};
    },

    async "question show"(args, opts) {
      const found = await thing("question", args[0], opts);
      const question = {
        id: found.id,
        ...found.project.body("question", found.id),
      };
      writeQuestion(question, found.project);
      say("");
      say(`(In the project ${quote(found.project.title)}.)`);
      result = {
        ...question,
        project: found.project.id,
        answers: found.project.answers(found.id),
      };
    },

    async "question set"(args, opts) {
      const found = await thing("question", args[0], opts);
      if (Object.keys(opts).every((key) => key in everywhere)) {
        throw new Fail("Say what to change.", [
          "",
          details.question.split("\n\n")[0],
        ]);
      }

      const added = await plainNames(opts.person ?? []);
      const askedBy =
        opts["asked-by"] === undefined
          ? undefined
          : ((
              await plainNames(opts["asked-by"] ? [opts["asked-by"]] : [])
            )[0] ?? "");
      const done = await commitDoc(
        found.project,
        "question",
        found.id,
        (body) => {
          if (opts.text !== undefined) {
            body.text = text(opts.text, "A question", {
              min: 1,
              max: 500,
              trim: true,
            });
          }

          if (opts.detail !== undefined) {
            body.detail = text(opts.detail, "A question's detail", {max: 5000});
          }

          if (askedBy !== undefined) {
            body.askedBy = askedBy;
          }

          if (opts["asked-on"] !== undefined) {
            body.askedOn = dayOrNone(opts["asked-on"], "--asked-on");
          }

          const without = new Set(opts["remove-thread"] ?? []);
          body.threads = [
            ...new Set([
              ...(body.threads ?? []).filter((each) => !without.has(each)),
              ...(opts.thread ?? []).map((each) => linkOf(each, "A thread")),
            ]),
          ];
          if (body.threads.length > 20) {
            throw new Fail("A question can have at most 20 threads.");
          }

          const gone = new Set(
            (opts["remove-person"] ?? []).map((each) =>
              each.trim().toLowerCase(),
            ),
          );
          body.people = namesOf([
            ...(body.people ?? []).filter(
              (each) => !gone.has(each.toLowerCase()),
            ),
            ...added,
          ]);
          if (opts["sent-to"] !== undefined) {
            const to =
              opts["sent-to"] === "none"
                ? null
                : oneOf(
                    opts["sent-to"],
                    Object.keys(destinations),
                    "--sent-to",
                  );
            if (to !== (body.sentTo ?? null)) {
              body.sentTo = to;
              body.sentAt = to === null ? null : now().toISOString();
            }
          }
        },
      );
      say(
        done.changed
          ? `Changed the question ${short(found.id)} ${quote(done.project.body("question", found.id).text)}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      sayChanged("question", found.id, done, opts, {
        text: "text",
        detail: "detail",
        "asked-by": "asked by",
        "asked-on": "asked on",
        "sent-to": "sent to",
        person: "working on it",
        "remove-person": "working on it",
        thread: "thread",
        "remove-thread": "thread",
      });
      result = {id: found.id, changed: done.changed};
    },

    async "question rm"(args, opts) {
      const found = await thing("question", args[0], opts);
      const was = {
        ...found.project.body("question", found.id),
        answers: found.project.answers(found.id),
      };
      // What each meeting was to reach on it, for putting it back.
      const onMeetings = found.project.meetings.flatMap((plan) =>
        (plan.items ?? [])
          .filter((item) => item.questionId === found.id)
          .map((item) => ({plan: plan.id, item})),
      );
      await commit(found.project, async (current) => [
        {kind: "question", id: found.id, body: null},
        ...current
          .answers(found.id)
          .map((answer) => ({kind: "answer", id: answer.id, body: null})),
        ...current.meetings
          .filter((plan) =>
            (plan.items ?? []).some((item) => item.questionId === found.id),
          )
          .map(({id, ...plan}) => ({
            kind: "plan",
            id,
            body: {
              ...plan,
              items: plan.items.filter((item) => item.questionId !== found.id),
            },
          })),
      ]);
      say(
        `Removed the question ${short(found.id)} ${quote(was.text)} from ${quote(found.project.title)}, with ${plural(was.answers.length, "answer")}${onMeetings.length > 0 ? ` and its place on ${plural(onMeetings.length, "meeting")}` : ""}. It was:`,
      );
      say("");
      writeQuestion({id: found.id, ...was}, found.project, {heading: "##"});
      say("");
      keepRemoved(found.id, {
        what: "question",
        label: was.text,
        project: found.project.id,
        docs: [
          {
            kind: "question",
            id: found.id,
            body: found.project.body("question", found.id),
          },
          ...was.answers.map(({id, ...body}) => ({kind: "answer", id, body})),
        ],
        items: onMeetings,
      });
      result = {
        id: found.id,
        removed: was,
        restore: `sri restore ${short(found.id)}`,
      };
    },

    async "answer add"(args, opts) {
      const found = await thing("question", args[0], opts);
      if (opts.text === undefined) {
        throw new Fail("Say the answer: --text T, or --text-file FILE.");
      }

      const id = crypto.randomUUID();
      const body = {
        questionId: found.id,
        text: text(opts.text, "An answer", {min: 1, max: 20_000, trim: true}),
        createdAt: now().toISOString(),
        title: text(opts.title ?? "", "An answer's title", {
          max: 240,
          trim: true,
        }),
        from: oneOf(opts.from ?? "self", Object.keys(sources), "--from"),
        verdict:
          opts.verdict === undefined || opts.verdict === "none"
            ? null
            : oneOf(opts.verdict, Object.keys(verdicts), "--verdict"),
        summary: text(opts.summary ?? "", "An answer's key points", {
          max: 5000,
        }),
        answeredOn: opts.on === undefined ? null : dayOrNone(opts.on, "--on"),
      };
      await commit(found.project, async (current) => {
        if (!current.body("question", found.id)) {
          throw new Fail("That question was removed by someone a moment ago.");
        }

        return [{kind: "answer", id, body}];
      });
      say(
        `Added the answer ${short(id)} to the question ${short(found.id)} ${quote(found.label)}.`,
      );
      result = {id, ...body};
    },

    async "answer set"(args, opts) {
      const found = await thing("answer", args[0], opts);
      if (Object.keys(opts).every((key) => key in everywhere)) {
        throw new Fail("Say what to change.", [
          "",
          details.answer.split("\n\n")[0],
        ]);
      }

      const done = await commitDoc(
        found.project,
        "answer",
        found.id,
        (body) => {
          if (opts.text !== undefined) {
            body.text = text(opts.text, "An answer", {
              min: 1,
              max: 20_000,
              trim: true,
            });
          }

          if (opts.title !== undefined) {
            body.title = text(opts.title, "An answer's title", {
              max: 240,
              trim: true,
            });
          }

          if (opts.summary !== undefined) {
            body.summary = text(opts.summary, "An answer's key points", {
              max: 5000,
            });
          }

          if (opts.from !== undefined) {
            body.from = oneOf(opts.from, Object.keys(sources), "--from");
          }

          if (opts.verdict !== undefined) {
            body.verdict =
              opts.verdict === "none"
                ? null
                : oneOf(opts.verdict, Object.keys(verdicts), "--verdict");
          }

          if (opts.on !== undefined) {
            body.answeredOn = dayOrNone(opts.on, "--on");
          }
        },
      );
      say(
        done.changed
          ? `Changed the answer ${short(found.id)}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      sayChanged("answer", found.id, done, opts, {
        text: "text",
        title: "title",
        summary: "key points",
        from: "from",
        verdict: "verdict",
        on: "given on",
      });
      result = {id: found.id, changed: done.changed};
    },

    async "answer rm"(args, opts) {
      const found = await thing("answer", args[0], opts);
      const was = found.project.body("answer", found.id);
      await commit(found.project, async () => [
        {kind: "answer", id: found.id, body: null},
      ]);
      say(`Removed the answer ${short(found.id)}. It was:`);
      say("");
      writeAnswer({id: found.id, ...was}, "##");
      say("");
      keepRemoved(found.id, {
        what: "answer",
        label: found.label,
        project: found.project.id,
        docs: [{kind: "answer", id: found.id, body: was}],
      });
      result = {
        id: found.id,
        removed: was,
        restore: `sri restore ${short(found.id)}`,
      };
    },

    async "meeting add"(args, opts) {
      const one = await project(args[0]);
      if (args.length > 2) {
        throw new Fail(
          "A meeting's name is one text: put it in quotation marks.",
        );
      }

      const id = crypto.randomUUID();
      const when = meetingTime(
        {date: null, time: null, zone: "", minutes: 60},
        opts,
      );
      const planner = await person("me", one);
      const inIt = [{who: planner, role: ""}];
      for (const said of opts.person ?? []) {
        const at = said.lastIndexOf("=");
        // eslint-disable-next-line no-await-in-loop
        const who = await person(at === -1 ? said : said.slice(0, at), one);
        const role = text(at === -1 ? "" : said.slice(at + 1), "A role", {
          max: 40,
          trim: true,
        });
        const known = inIt.find((each) => each.who.z === who.z);
        if (known) {
          known.role = role || known.role;
        } else {
          inIt.push({who, role});
        }
      }

      const items = [];
      for (const ref of opts.question ?? []) {
        // eslint-disable-next-line no-await-in-loop
        const question = await thing("question", ref, {project: one.id});
        if (items.every((item) => item.questionId !== question.id)) {
          items.push(emptyItem(question.id));
        }
      }

      // What the meeting is to reach, said with it, when it is about one
      // question; about several, each is said with "meeting question".
      const reach = ["goal", "owner", "success", "to-try", "tried"].filter(
        (option) => opts[option] !== undefined,
      );
      if (reach.length > 0 && items.length !== 1) {
        throw new Fail(
          `--${reach[0]} says what the meeting is to reach on its question, so it needs exactly one --question; this has ${items.length}.`,
          "With several questions, plan the meeting first and then: sri meeting question MEETING QUESTION --goal … for each.",
        );
      }

      if (reach.length > 0) {
        const [item] = items;
        item.goal = text(opts.goal ?? "", "--goal", {max: 2000});
        item.success = text(opts.success ?? "", "--success", {max: 2000});
        item.toTry = text(opts["to-try"] ?? "", "--to-try", {max: 2000});
        item.tried = text(opts.tried ?? "", "--tried", {max: 2000});
        item.owner =
          opts.owner === undefined || opts.owner === "none"
            ? null
            : await person(opts.owner, one);
      }

      const body = {
        title: titleOf(args[1] ?? "", "A meeting's name"),
        ...when,
        people: inIt,
        guests: [...new Set((opts.guest ?? []).map((each) => emailOf(each)))],
        items,
        // A plain meeting of no series, with nothing on record yet. It is
        // the person's who has it planned, as one they plan in the app is.
        type: "plain",
        objectives: "",
        place: "",
        parts: [],
        decision: "",
        series: null,
        reading: [],
        held: false,
        owner: planner,
        summary: "",
        decisions: [],
        memo: null,
        reminded: "",
        scheduled: null,
        charter: null,
        follow: null,
        thread: "",
        event: null,
        createdAt: now().toISOString(),
      };
      await commit(one, async () => [{kind: "plan", id, body}]);
      say(
        `Planned the meeting ${short(id)} ${quote(body.title)} in ${quote(one.title)}: ${meetingWhen(body)}.`,
      );
      say(
        `It is not in Google Calendar, so nobody has been invited or told${body.guests.length > 0 ? ", the guest neither" : ""}: someone in it presses "Put in Google Calendar and invite" on its page in the app, which sends the invitations.`,
      );
      for (const item of items) {
        const set = [
          ["goal", item.goal],
          ["owner", item.owner ? whoSaid(item.owner) : ""],
          ["success", item.success],
          ["to try", item.toTry],
          ["tried already", item.tried],
        ].filter(([, value]) => value);
        if (set.length > 0) {
          say(
            `  on ${brief(one.body("question", item.questionId)?.text, 60)}: ${set.map(([label, value]) => `${label} ${brief(value)}`).join("; ")}`,
          );
        }
      }

      if (items.length > 0 && reach.length === 0) {
        say(
          "What it is to reach on each question (goal, owner, success): sri meeting question MEETING QUESTION --goal … --owner …",
        );
      }

      for (const each of inIt) {
        const note = outsiderNote(each.who, one);
        if (note) {
          say(note);
        }
      }

      result = {id, project: one.id, ...body};
    },

    async "meeting show"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const plan = {id: found.id, ...found.project.body("plan", found.id)};
      await writeMeeting(plan, found.project);
      say("");
      say(`(In the project ${quote(found.project.title)}.)`);
      const {at, of} = found.project.neighbours(plan);
      result = {
        ...plan,
        project: found.project.id,
        place: plan.series ? {at, of} : null,
      };
    },

    async "meeting set"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      if (Object.keys(opts).every((key) => key in everywhere)) {
        throw new Fail("Say what to change.", [
          "",
          details.meeting.split("\n\n")[0],
        ]);
      }

      const done = await commitDoc(found.project, "plan", found.id, (body) => {
        if (opts.title !== undefined) {
          body.title = titleOf(opts.title, "A meeting's name");
        }

        Object.assign(body, meetingTime(body, opts));
        if (opts.held !== undefined) {
          body.held = oneOf(opts.held, ["yes", "no"], "--held") === "yes";
        }

        if (opts.thread !== undefined) {
          body.thread =
            opts.thread === "none" || opts.thread === ""
              ? ""
              : linkOf(opts.thread, "A thread");
        }
      });
      const plan = done.project.body("plan", found.id);
      say(
        done.changed
          ? `Changed the meeting ${short(found.id)} ${quote(plan.title)}; it is now ${meetingWhen(plan)}${plan.held ? ", held" : ""}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      sayChanged("plan", found.id, done, opts, {
        title: "name",
        date: "when",
        time: "when",
        zone: "when",
        minutes: "when",
        held: "held",
        thread: "thread",
      });
      const was = done.before.body("plan", found.id);
      if (
        done.changed &&
        was?.date &&
        was.time &&
        was.zone &&
        plan.date &&
        plan.time &&
        plan.zone &&
        (was.time !== plan.time || was.zone !== plan.zone) &&
        momentIn(was.date, was.time, was.zone).getTime() ===
          momentIn(plan.date, plan.time, plan.zone).getTime()
      ) {
        say(
          "Note: that is the same moment as before, said in another time zone. If the person meant another time, it has not moved.",
        );
      }

      if (
        done.changed &&
        opts.held === "yes" &&
        plan.date &&
        plan.date > now().toISOString().slice(0, 10)
      ) {
        say(
          `Note: it is marked as held, but its day, ${dayWithWeekday(plan.date)}, is still to come.`,
        );
      }

      const note = done.changed && (await calendarNote(plan, done.project));
      if (note) {
        say(note);
      }

      result = {
        id: found.id,
        changed: done.changed,
        inCalendar: Boolean(plan.event),
      };
    },

    async "meeting person"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      if (args[1] === undefined) {
        throw new Fail("Say who: sri meeting person MEETING NAME");
      }

      const who = await person(args[1], found.project);
      const role =
        opts.role === undefined
          ? undefined
          : text(opts.role, "A role", {max: 40, trim: true});
      const done = await commitDoc(found.project, "plan", found.id, (body) => {
        const is = (each) =>
          who.z ? each.who?.z === who.z : each.who?.n === who.n;
        if (opts.remove) {
          body.people = (body.people ?? []).filter((each) => !is(each));
          return;
        }

        const known = (body.people ?? []).find((each) => is(each));
        if (known) {
          known.role = role ?? known.role;
        } else {
          body.people = [...(body.people ?? []), {who, role: role ?? ""}];
        }
      });
      const plan = done.project.body("plan", found.id);
      say(
        done.changed
          ? opts.remove
            ? `${who.n} is no longer in the meeting ${quote(plan.title)}.`
            : `${who.n} is in the meeting ${quote(plan.title)}${role ? ` as ${role}` : ""}.${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      const outsider =
        done.changed && !opts.remove && outsiderNote(who, done.project);
      if (outsider) {
        say(outsider);
      }

      const note = done.changed && (await calendarNote(plan, done.project));
      if (note) {
        say(note);
      }

      result = {
        id: found.id,
        changed: done.changed,
        inCalendar: Boolean(plan.event),
      };
    },

    async "meeting guest"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const address = emailOf(args[1] ?? "");
      const done = await commitDoc(found.project, "plan", found.id, (body) => {
        body.guests = (body.guests ?? []).filter((each) => each !== address);
        if (!opts.remove) {
          body.guests.push(address);
        }
      });
      const plan = done.project.body("plan", found.id);
      say(
        done.changed
          ? `${address} is ${opts.remove ? "no longer" : "now"} a guest of the meeting ${quote(plan.title)}.${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      const note = done.changed && (await calendarNote(plan, done.project));
      if (note) {
        say(note);
      }

      result = {
        id: found.id,
        changed: done.changed,
        inCalendar: Boolean(plan.event),
      };
    },

    async "meeting question"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const question = await thing("question", args[1], {
        project: found.project.id,
      });
      const owner =
        opts.owner === undefined
          ? undefined
          : opts.owner === "none" || opts.owner === ""
            ? null
            : await person(opts.owner, found.project);
      const fields = {
        goal: "goal",
        success: "success",
        "to-try": "toTry",
        tried: "tried",
      };
      const done = await commitDoc(found.project, "plan", found.id, (body) => {
        body.items ??= [];
        if (opts.remove) {
          body.items = body.items.filter(
            (item) => item.questionId !== question.id,
          );
          return;
        }

        let item = body.items.find((each) => each.questionId === question.id);
        if (!item) {
          item = emptyItem(question.id);
          body.items.push(item);
          if (body.items.length > 50) {
            throw new Fail("A meeting can be about at most 50 questions.");
          }
        }

        for (const [option, field] of Object.entries(fields)) {
          if (opts[option] !== undefined) {
            item[field] = text(opts[option], `--${option}`, {max: 2000});
          }
        }

        if (opts.outcome !== undefined) {
          item.outcome = text(opts.outcome, "--outcome", {max: 5000});
        }

        if (owner !== undefined) {
          item.owner = owner;
        }
      });
      const plan = done.project.body("plan", found.id);
      say(
        done.changed
          ? opts.remove
            ? `The meeting ${quote(plan.title)} is no longer about the question ${short(question.id)} ${quote(question.label)}.`
            : `The meeting ${quote(plan.title)}, on the question ${short(question.id)} ${quote(question.label)}:${raceNote(done)}`
          : "It was so already; nothing changed.",
      );
      if (!opts.remove) {
        sayChanged("plan", found.id, done);
      }

      const note = done.changed && (await calendarNote(plan, done.project));
      if (note) {
        say(note);
      }

      result = {id: found.id, question: question.id, changed: done.changed};
    },

    async "meeting rm"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const was = found.project.body("plan", found.id);
      await commit(found.project, async (current) => {
        const plan = current.body("plan", found.id);
        if (plan?.event) {
          const by = await whoName(plan.event.by, current);
          throw new Fail(
            `This meeting is in ${by === "" ? "someone's" : `${by}'s`} Google Calendar, and removing it here would leave the event and the invitations behind.`,
            `${by === "" ? "That person" : by} first presses "Cancel the event" on the meeting's page in the app. Then it can be removed.`,
          );
        }

        return [{kind: "plan", id: found.id, body: null}];
      });
      say(
        `Removed the meeting ${short(found.id)} ${quote(was.title)}. It was:`,
      );
      say("");
      await writeMeeting({id: found.id, ...was}, found.project, {
        heading: "##",
      });
      say("");
      keepRemoved(found.id, {
        what: "meeting",
        label: was.title,
        project: found.project.id,
        docs: [{kind: "plan", id: found.id, body: was}],
      });
      result = {
        id: found.id,
        removed: was,
        restore: `sri restore ${short(found.id)}`,
      };
    },

    // -------------------------------------------------- after a meeting

    // The meetings that wait for what follows from them to be drafted:
    // the person's own that have started or are marked held, without cards.
    async "meeting waiting"(args, opts) {
      const {user_id: mine} = await me();
      // Those that took place and have no cards yet, whoever they are of.
      const took = (await listed(args[0])).flatMap((one) =>
        one.meetings
          .filter(
            (plan) =>
              (plan.held || hasStarted(plan)) && (!plan.follow || opts.all),
          )
          .map((plan) => ({plan, one})),
      );
      const nobodys = opts.unowned
        ? 0
        : took.filter(({plan}) => !plan.owner).length;
      const rows = took.filter(({plan}) =>
        plan.owner ? plan.owner.z === mine : opts.unowned,
      );

      const moment = ({plan}) =>
        startOf(plan)?.toISOString() ?? `${plan.date ?? "9999"}T`;
      rows.sort((a, b) => moment(a).localeCompare(moment(b)));
      const meetings = [];
      for (const {plan, one} of rows) {
        const {at, of} = one.neighbours(plan);
        const cards = plan.follow?.cards ?? [];
        const inState = (state) =>
          cards.filter((card) => card.state === state).length;
        const kind = placeWords(plan, one);
        say(
          `${short(plan.id)}  ${plan.title}  (${kind === "" ? "" : `${kind}; `}in ${quote(one.title)} ${short(one.id)})`,
        );
        say(
          `          ${meetingWhen(plan)}; ${plan.held ? heldWord(plan) : "not marked held"}${plan.owner ? "" : "; nobody's meeting"}`,
        );
        // eslint-disable-next-line no-await-in-loop
        say(`          ${await calendarLine(plan, one)}`);
        if (plan.event?.url) {
          say(`          Its event in the calendar: ${plan.event.url}`);
        }

        if (plan.follow) {
          say(
            `          Has ${plural(cards.length, "card")} already, drafted ${stamp(plan.follow.draftedAt)}${plan.follow.by ? ` by ${plan.follow.by}` : ""}: ${inState("proposed")} open, ${inState("accepted")} said yes to, ${inState("rejected")} said no to`,
          );
        }

        meetings.push({
          id: plan.id,
          project: one.id,
          projectTitle: one.title,
          title: plan.title,
          type: typeOf(plan),
          series: plan.series ? {at, of} : null,
          date: plan.date ?? null,
          time: plan.time ?? null,
          zone: plan.zone ?? "",
          minutes: plan.minutes ?? 60,
          start: startOf(plan)?.toISOString() ?? null,
          held: Boolean(plan.held),
          owned: Boolean(plan.owner),
          meet: plan.event?.meet ?? "",
          eventUrl: plan.event?.url ?? "",
          eventId: plan.event?.id ?? "",
          eventOrganiser: plan.event?.organiser ?? "",
          follow: plan.follow
            ? {
                draftedAt: plan.follow.draftedAt,
                by: plan.follow.by,
                from: plan.follow.from,
                cards: cards.length,
                open: inState("proposed"),
                accepted: inState("accepted"),
                rejected: inState("rejected"),
              }
            : null,
        });
      }

      if (rows.length === 0) {
        say(
          `No meeting of the person you work for waits for what follows from it${args[0] === undefined ? "" : " in that project"}.`,
        );
      } else {
        say("");
        say(
          `${plural(rows.length, "meeting")}${opts.all ? "" : ` ${rows.length === 1 ? "waits" : "wait"} for what follows from ${rows.length === 1 ? "it" : "them"}`}. For each: sri meeting context ID, then sri meeting propose ID FILE (sri help follow-up).`,
        );
      }

      if (nobodys > 0) {
        say(
          `(${plural(nobodys, "meeting that took place is", "meetings that took place are")} nobody's, and not listed: --unowned lists those too. Whose a meeting is, is said on its page in the app.)`,
        );
      }

      result = {meetings};
    },

    // Everything that what follows from a meeting is drafted against, in
    // one read.
    async "meeting context"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const one = found.project;
      const plan = {id: found.id, ...one.body("plan", found.id)};
      const {before, after, at, of} = one.neighbours(plan);
      const inIt = [];
      for (const each of plan.people ?? []) {
        // eslint-disable-next-line no-await-in-loop
        inIt.push({name: await whoName(each.who, one), role: each.role ?? ""});
      }

      // Whoever owns one of its goals is in it for that reason alone.
      for (const item of plan.items ?? []) {
        // eslint-disable-next-line no-await-in-loop
        const name = await whoName(item.owner, one);
        if (name !== "" && inIt.every((each) => each.name !== name)) {
          inIt.push({name, role: ""});
        }
      }

      const as = (role) =>
        inIt.find((each) => each.role.trim().toLowerCase() === role)?.name;
      const steps = [];
      for (const step of one.steps) {
        // eslint-disable-next-line no-await-in-loop
        steps.push(await stepData(step, one));
      }

      const agenda = [];
      for (const item of plan.items ?? []) {
        agenda.push({
          id: item.questionId,
          text: one.body("question", item.questionId)?.text ?? "",
          goal: item.goal ?? "",
          success: item.success ?? "",
          toTry: item.toTry ?? "",
          tried: item.tried ?? "",
          // eslint-disable-next-line no-await-in-loop
          owner: await whoName(item.owner, one),
          agreed: item.outcome ?? "",
        });
      }

      const near = (other) =>
        other
          ? {
              id: other.id,
              title: other.title,
              type: typeOf(other),
              date: other.date ?? null,
              held: Boolean(other.held),
            }
          : null;
      const charter = one.charterOf(plan);
      const context = {
        meeting: {
          id: plan.id,
          project: one.id,
          projectTitle: one.title,
          title: plan.title,
          type: typeOf(plan),
          date: plan.date ?? null,
          time: plan.time ?? null,
          zone: plan.zone ?? "",
          minutes: plan.minutes ?? 60,
          start: startOf(plan)?.toISOString() ?? null,
          held: Boolean(plan.held),
          owner: await whoName(plan.owner, one),
          lead: as("lead") ?? as("moderator") ?? "",
          people: inIt,
          guests: plan.guests ?? [],
          thread: plan.thread ?? "",
          meet: plan.event?.meet ?? "",
          eventUrl: plan.event?.url ?? "",
        },
        series: plan.series
          ? {
              at,
              of,
              weeks: plan.series.weeks,
              before: near(before),
              after: near(after),
            }
          : null,
        // The day a new to-do is due by unless another was said.
        nextMeeting: after?.date ?? null,
        agenda: {
          parts: (plan.parts ?? []).map((part) => ({
            id: part.id,
            kind: part.kind,
            title: part.title,
            minutes: part.minutes ?? null,
            notes: part.notes ?? "",
          })),
          questions: agenda,
        },
        commitments: before
          ? steps.filter((step) => step.meeting === before.id)
          : [],
        made: steps.filter((step) => step.meeting === plan.id),
        open: steps.filter(
          (step) =>
            step.status !== "done" &&
            step.meeting !== plan.id &&
            (!before || step.meeting !== before.id),
        ),
        memo: plan.memo ?? null,
        charter: charter ? {...charter.charter, meeting: charter.of.id} : null,
        decision: plan.decision ?? "",
        summary: plan.summary ?? "",
        decisions: plan.decisions ?? [],
        people: await namesIn(plan, one),
        questions: one.questions.map((question) => ({
          id: question.id,
          text: question.text,
        })),
        follow: plan.follow
          ? {
              draftedAt: plan.follow.draftedAt,
              by: plan.follow.by,
              from: plan.follow.from,
              announced: Boolean(plan.follow.announced),
            }
          : null,
        cards: plan.follow?.cards ?? [],
      };

      const {meeting} = context;
      const line = (step) =>
        `[${step.status === "done" ? "x" : " "}] ${short(step.id)}  ${step.text}  (${[
          step.owner || "nobody's",
          step.due
            ? `due ${dayWithWeekday(step.due)}${step.overdue ? ", overdue" : ""}`
            : "no day",
          stepStatuses[step.status],
        ].join("; ")})`;
      const section = (heading, list, none) => {
        say("");
        say(`## ${heading} (${list.length})`);
        for (const step of list) {
          say(line(step));
        }

        if (list.length === 0 && none) {
          say(none);
        }
      };

      say(
        `# Meeting ${short(plan.id)}: ${plan.title}${plan.held ? `  (${heldWord(plan)})` : ""}`,
      );
      say(`In the project ${quote(one.title)} (${short(one.id)}).`);
      say(`When: ${meetingWhen(plan)}`);
      say(
        `Type: ${planTypes[meeting.type]}${plan.series ? `, ${at} of ${of} in its series (every ${plan.series.weeks === 1 ? "week" : `${plan.series.weeks} weeks`})` : ", of no series"}`,
      );
      for (const [label, other] of [
        ["The meeting before it", before],
        ["The meeting after it", after],
      ]) {
        if (other) {
          say(
            `${label}: ${short(other.id)} ${quote(other.title)}, ${other.date ? dayWithWeekday(other.date) : "no day yet"} (${planTypes[typeOf(other)]}${other.held ? ", held" : ""})`,
          );
        }
      }

      say(`Owner of the meeting: ${meeting.owner || "nobody"}`);
      say(`Lead: ${meeting.lead || "nobody is in it as Lead or Moderator"}`);
      say(
        `People: ${inIt.map((each) => (each.role ? `${each.name} (${each.role})` : each.name)).join(", ") || "nobody yet"}`,
      );
      say(await calendarLine(plan, one));
      if (meeting.eventUrl) {
        say(`Its event in the calendar: ${meeting.eventUrl}`);
      }

      if (meeting.thread) {
        say(`Thread: ${meeting.thread}`);
      }

      say("");
      say("## Agenda");
      for (const part of context.agenda.parts) {
        say(
          `Part ${short(part.id)}: ${part.title}${part.minutes ? ` (${part.minutes} min)` : ""}  [${part.kind}]`,
        );
        if (part.notes.trim() !== "") {
          say(`   Noted: ${part.notes}`);
        }
      }

      for (const [index, item] of agenda.entries()) {
        say(
          `${index + 1}. Question ${short(item.id)}: ${item.text || "(a question since removed)"}`,
        );
        for (const [label, value] of [
          ["Goal", item.goal],
          ["Owner", item.owner],
          ["Success", item.success],
          ["To try", item.toTry],
          ["Tried already", item.tried],
          ["Noted as agreed", item.agreed],
        ]) {
          if (value) {
            say(`   ${label}: ${value}`);
          }
        }
      }

      if (context.agenda.parts.length === 0 && agenda.length === 0) {
        say("Nothing is on it.");
      }

      section(
        "Commitments of the meeting before it",
        context.commitments,
        before
          ? "No next step came out of the meeting before it."
          : "There is no meeting before it in a series.",
      );
      section("Next steps that came out of this meeting", context.made);
      section("The project's other open next steps", context.open);
      if (plan.memo) {
        say("");
        say("## Memo");
        writeMemo(plan.memo);
      }

      if (charter) {
        say("");
        say("## Sprint charter");
        writeCharter(charter);
      }

      say("");
      say("## Its record so far");
      say(`Decision of the round-off: ${context.decision || "none"}`);
      say(
        context.summary.trim() === ""
          ? "Summary: none"
          : `Summary:\n${context.summary}`,
      );
      say(
        `Decisions: ${context.decisions.length === 0 ? "none" : context.decisions.length}`,
      );
      for (const decision of context.decisions) {
        say(
          `- ${decision.text}${decision.by ? `  (${decision.by}, ${stamp(decision.at)})` : ""}`,
        );
      }

      say("");
      say("## The people who can be named on a card");
      say(context.people.join(", ") || "nobody");
      say("");
      say(`## The project's questions (${context.questions.length})`);
      for (const question of context.questions) {
        say(`${short(question.id)}  ${question.text}`);
      }

      say("");
      say(
        plan.follow
          ? `## Cards on it (${context.cards.length}), drafted ${stamp(plan.follow.draftedAt)}${plan.follow.by ? ` by ${plan.follow.by}` : ""}${plan.follow.from ? `, from ${plan.follow.from}` : ""}`
          : "## Cards on it: none yet",
      );
      for (const card of context.cards) {
        say(`- ${cardLine(card, one)}`);
      }

      if (after?.date) {
        say("");
        say(
          `(A new to-do is due by the next meeting of the series, ${dayWithWeekday(after.date)}, unless another day was said.)`,
        );
      }

      result = context;
    },

    // Puts proposals on a meeting as cards for a person to decide. Nothing
    // of what they say is done here.
    async "meeting propose"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const manual = "sri help follow-up says what goes in the file.";
      if (args[1] === undefined || args.length > 2) {
        throw new Fail(
          'Say which file holds the proposals: sri meeting propose MEETING FILE ("-" for standard input).',
          manual,
        );
      }

      const read = readFile(args[1]);
      let input;
      try {
        input = JSON.parse(read);
      } catch (error) {
        throw new Fail(
          `${args[1] === "-" ? "What came on standard input" : args[1]} is not JSON: ${error.message}. Nothing was put on the meeting.`,
          manual,
        );
      }

      if (
        input === null ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        !Array.isArray(input.cards)
      ) {
        throw new Fail(
          'The file is {"from": "what was read", "cards": [ … ]}; this has no list of cards. Nothing was put on the meeting.',
          manual,
        );
      }

      const odd = Object.keys(input).find(
        (key) => key !== "from" && key !== "cards",
      );
      if (odd !== undefined) {
        throw new Fail(
          `The file has "from" and "cards", and no ${quote(odd)}. Nothing was put on the meeting.`,
          manual,
        );
      }

      const from = typeof input.from === "string" ? input.from.trim() : "";
      if (from === "" || from.length > 300) {
        throw new Fail(
          from === ""
            ? 'Say what the proposals rest on: "from", such as "the transcript of 12 January". Nothing was put on the meeting.'
            : `"from" can be at most 300 characters; this is ${from.length}. Nothing was put on the meeting.`,
        );
      }

      if (input.cards.length === 0) {
        throw new Fail(
          'There is no card in the file, so nothing to propose. A summary alone is a card ("post").',
        );
      }

      // What a card makes has the card's id, so each is given once here
      // however often the change is made again.
      const ids = input.cards.map(() => crypto.randomUUID());
      const draftedAt = now().toISOString();
      const by = await signature(found.project);
      let put = [];
      let kept = [];
      let gone = [];
      const done = await commitDoc(
        found.project,
        "plan",
        found.id,
        async (body, current) => {
          const had = body.follow?.cards ?? [];
          const open = had.filter((card) => card.state === "proposed");
          if (open.length > 0 && !opts.replace) {
            throw new Fail(
              `The meeting has ${plural(open.length, "card")} that nobody has said yes or no to yet (drafted ${stamp(body.follow.draftedAt)}${body.follow.by ? ` by ${body.follow.by}` : ""}), and new ones would take ${open.length === 1 ? "its" : "their"} place. Nothing was put on the meeting.`,
              [
                "See them with: sri meeting show MEETING",
                "To put the new ones in their place all the same, say --replace. What was said yes to stays either way.",
              ],
            );
          }

          // What was said yes to has been done: it stays, in front.
          kept = had.filter((card) => card.state === "accepted");
          gone = had.filter((card) => card.state !== "accepted");
          put = await cardsOf(
            input.cards,
            ids,
            {id: found.id, ...body},
            current,
          );
          if (kept.length + put.length > 80) {
            throw new Fail(
              `A meeting holds at most 80 cards; with the ${kept.length} that were said yes to, these ${put.length} are too many. Nothing was put on the meeting.`,
            );
          }

          body.follow = {
            draftedAt,
            by,
            from,
            cards: [...kept, ...put],
            announced: false,
          };
          // What follows is of a meeting that took place.
          if (!opts["not-held"]) {
            body.held = true;
          }
        },
      );
      const plan = done.project.body("plan", found.id);
      say(
        `Put ${plural(put.length, "card")} on the meeting ${short(found.id)} ${quote(plan.title)} of ${quote(done.project.title)}, for a person to say yes or no to: ${cardCounts(put)}.${raceNote(done)}`,
      );
      for (const card of put) {
        say(`  ${cardLine(card, done.project)}`);
      }

      if (kept.length > 0) {
        say(
          `${plural(kept.length, "card that was", "cards that were")} said yes to before ${kept.length === 1 ? "stays" : "stay"} on it, in front.`,
        );
      }

      if (gone.length > 0) {
        const undecided = gone.filter(
          (card) => card.state === "proposed",
        ).length;
        say(
          `${plural(gone.length, "card")} from before went: ${undecided} that nobody had decided, ${gone.length - undecided} that ${gone.length - undecided === 1 ? "was" : "were"} said no to.`,
        );
      }

      say(
        "Nothing was carried out: nothing changed but the cards. Each is done when a person says yes to it on the meeting's page in the app, and not at all if they say no.",
      );
      const was = done.before.body("plan", found.id);
      if (plan.held && !was?.held) {
        say(
          `The meeting is now marked as held.${
            plan.date && plan.date > dayNow()
              ? ` Note: its day, ${dayWithWeekday(plan.date)}, is still to come.`
              : ""
          }`,
        );
      } else if (!plan.held) {
        say("The meeting is not marked as held.");
      }

      result = {
        id: found.id,
        project: done.project.id,
        changed: done.changed,
        cards: put,
        counts: Object.fromEntries(
          Object.keys(cardKinds)
            .map((kind) => [
              kind,
              put.filter((card) => card.kind === kind).length,
            ])
            .filter(([, n]) => n > 0),
        ),
        kept: kept.length,
        replaced: gone.length,
        held: Boolean(plan.held),
        carriedOut: false,
      };
    },

    // A checkpoint's weekly memo: shown, written part by part, or taken
    // away.
    async "meeting memo"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const one = found.project;
      const plan = {id: found.id, ...one.body("plan", found.id)};
      const said = Object.keys(memoParts).filter(
        (key) => opts[key] !== undefined,
      );
      if (opts.rm && said.length > 0) {
        throw new Fail("--rm takes the memo away: say it alone.");
      }

      if (!opts.rm && said.length === 0) {
        if (plan.memo) {
          writeMemo(plan.memo);
        } else {
          say(
            `The meeting ${quote(plan.title)} has no memo${typeOf(plan) === "checkpoint" ? " yet" : `: a memo is a checkpoint's, and this is ${typeOf(plan) === "plain" ? "a meeting of no type" : `a ${planTypes[typeOf(plan)]}`}`}.`,
          );
        }

        result = {id: found.id, memo: plan.memo ?? null};
        return;
      }

      if (!opts.rm && typeOf(plan) !== "checkpoint") {
        throw new Fail(
          `The weekly memo is a checkpoint's, and ${quote(plan.title)} is ${typeOf(plan) === "plain" ? "a meeting of no type" : `a ${planTypes[typeOf(plan)]}`}.`,
          "What kind of meeting one is, is said on its page in the app.",
        );
      }

      const by = await signature(one);
      const done = await commitDoc(one, "plan", found.id, (body) => {
        if (opts.rm) {
          body.memo = null;
          return;
        }

        const memo = {
          state: body.memo?.state ?? "",
          changed: body.memo?.changed ?? "",
          blockers: body.memo?.blockers ?? "",
          next: body.memo?.next ?? "",
        };
        const before = {...memo};
        for (const key of said) {
          memo[key] = text(opts[key], `--${key}`, {max: 2000});
        }

        if (Object.values(memo).every((part) => part.trim() === "")) {
          throw new Fail(
            "A memo says something: give at least one of --state, --changed, --blockers, --next; or take it away with --rm.",
          );
        }

        // Whoever writes it last signs it, with when.
        if (!body.memo || !same(before, memo)) {
          body.memo = {...memo, by, at: now().toISOString()};
        }
      });
      const after = done.project.body("plan", found.id);
      say(
        done.changed
          ? opts.rm
            ? `Took the memo of ${quote(after.title)} away.${raceNote(done)}`
            : `Wrote the memo of the checkpoint ${short(found.id)} ${quote(after.title)}, ${meetingWhen(after)}:${raceNote(done)}`
          : opts.rm
            ? "There was no memo; nothing changed."
            : "It said so already; nothing changed.",
      );
      sayChanged("plan", found.id, done);
      result = {
        id: found.id,
        changed: done.changed,
        memo: after.memo ?? null,
      };
    },

    // The charter of the sprint a meeting is of, which the kick-off of its
    // series holds: shown, written part by part, or taken away.
    async "meeting charter"(args, opts) {
      const found = await thing("meeting", args[0], opts);
      const one = found.project;
      const plan = {id: found.id, ...one.body("plan", found.id)};
      const said = Object.keys(charterParts).filter(
        (key) => opts[key] !== undefined,
      );
      const day =
        opts["decision-day"] === undefined
          ? undefined
          : dayOrNone(opts["decision-day"], "--decision-day");
      if (opts.rm && (said.length > 0 || day !== undefined)) {
        throw new Fail("--rm takes the charter away: say it alone.");
      }

      if (!opts.rm && said.length === 0 && day === undefined) {
        const charter = one.charterOf(plan);
        if (charter) {
          writeCharter(charter);
        } else {
          const holder = one.charterHolder(plan);
          say(
            `The sprint of ${quote(plan.title)} has no charter yet. One would be kept on ${holder.id === plan.id ? "this meeting" : `the ${typeOf(holder) === "kickoff" ? "kick-off" : "first meeting"} of its series, ${short(holder.id)} ${quote(holder.title)}`}.`,
          );
        }

        result = {
          id: found.id,
          charter: charter
            ? {...charter.charter, meeting: charter.of.id}
            : null,
        };
        return;
      }

      const by = await signature(one);
      let holderId = found.id;
      const done = await commit(one, async (current) => {
        const here = current.body("plan", found.id);
        if (!here) {
          throw new Fail("That meeting was removed by someone a moment ago.");
        }

        const holder = current.charterHolder({id: found.id, ...here});
        holderId = holder.id;
        const body = structuredClone(current.body("plan", holder.id));
        if (opts.rm) {
          body.charter = null;
          return [{kind: "plan", id: holder.id, body}];
        }

        const was = body.charter ?? undefined;
        const last = current.seriesOf(holder).at(-1);
        const charter = {
          object: was?.object ?? "",
          hypothesis: was?.hypothesis ?? "",
          success: was?.success ?? "",
          deliverables: was?.deliverables ?? "",
          criteria: was?.criteria ?? "",
          // Unless said, the day of the last meeting of the series.
          decisionDay: was
            ? (was.decisionDay ?? null)
            : last && last.id !== holder.id
              ? (last.date ?? null)
              : null,
        };
        const before = {...charter};
        for (const key of said) {
          charter[key] = text(opts[key], `--${key}`, {max: 3000});
        }

        if (day !== undefined) {
          charter.decisionDay = day;
        }

        if (
          Object.keys(charterParts).every((key) => charter[key].trim() === "")
        ) {
          throw new Fail(
            "A charter says something: give at least one of --object, --hypothesis, --success, --deliverables, --criteria; or take it away with --rm.",
          );
        }

        // Written or changed, it is to be approved (again), by a person.
        if (!was || !same(before, charter)) {
          body.charter = {
            ...charter,
            by: was?.by ?? by,
            at: was?.at ?? now().toISOString(),
            approvedBy: "",
            approvedAt: "",
          };
        }

        return [{kind: "plan", id: holder.id, body}];
      });
      const holder = {id: holderId, ...done.project.body("plan", holderId)};
      const where =
        holderId === found.id
          ? `the meeting ${short(holderId)} ${quote(holder.title)}`
          : `the ${typeOf(holder) === "kickoff" ? "kick-off" : "first meeting"} of its series, ${short(holderId)} ${quote(holder.title)}`;
      say(
        done.changed
          ? opts.rm
            ? `Took the sprint's charter away, from ${where}.${raceNote(done)}`
            : `Wrote the sprint's charter, kept on ${where}:${raceNote(done)}`
          : opts.rm
            ? "There was no charter; nothing changed."
            : "It said so already; nothing changed.",
      );
      sayChanged("plan", holderId, done);
      if (done.changed && !opts.rm) {
        say(
          "It is not approved: approving a charter is a person's, on the kick-off's page in the app.",
        );
      }

      result = {
        id: found.id,
        meeting: holderId,
        changed: done.changed,
        charter: holder.charter ?? null,
      };
    },

    // The person's checkpoints that start within a day and have no memo.
    // The app reminds their people; this only says which.
    async "meeting missing-memos"(args, opts) {
      const {user_id: mine} = await me();
      const ahead = (plan) =>
        (startOf(plan)?.getTime() ?? -Infinity) - now().getTime();
      const due = (await listed(args[0]))
        .flatMap((one) =>
          one.meetings
            .filter(
              (plan) =>
                typeOf(plan) === "checkpoint" &&
                !plan.memo &&
                !plan.held &&
                ahead(plan) > 0 &&
                ahead(plan) <= 24 * 3_600_000 &&
                (plan.owner ? plan.owner.z === mine : opts.unowned),
            )
            .map((plan) => ({plan, one})),
        )
        .sort((a, b) => ahead(a.plan) - ahead(b.plan));
      const meetings = [];
      for (const {plan, one} of due) {
        const {at, of} = one.neighbours(plan);
        say(
          `${short(plan.id)}  ${plan.title}  (${placeWords(plan, one)}; in ${quote(one.title)} ${short(one.id)})`,
        );
        say(
          `          ${meetingWhen(plan)}; starts in ${Math.max(1, Math.round(ahead(plan) / 3_600_000))} hours; ${plan.reminded ? `its people were reminded ${stamp(plan.reminded)}` : "its people were not reminded yet"}`,
        );
        meetings.push({
          id: plan.id,
          project: one.id,
          projectTitle: one.title,
          title: plan.title,
          series: plan.series ? {at, of} : null,
          date: plan.date,
          time: plan.time,
          zone: plan.zone ?? "",
          start: startOf(plan).toISOString(),
          reminded: plan.reminded ?? "",
        });
      }

      say(
        meetings.length === 0
          ? "No checkpoint of the person you work for starts within 24 hours without a memo."
          : `${plural(meetings.length, "checkpoint starts", "checkpoints start")} within 24 hours without a memo. The app reminds their people; a memo is written in the app, or with: sri meeting memo MEETING --state … --changed … --blockers … --next …`,
      );
      result = {meetings};
    },

    async "member add"(args, opts) {
      const one = await project(args[0]);
      if (args[1] === undefined) {
        throw new Fail("Say who: sri member add PROJECT NAME");
      }

      const who = await person(args[1], one);
      const role = oneOf(opts.role ?? "member", ["owner", "member"], "--role");
      await call("PUT", `/projects/${one.id}/members/${who.z}`, {role});
      touched = one;
      say(
        `${who.n} is in ${quote(one.title)} as ${role === "owner" ? "an owner" : "a member"}, and reads and changes all of it.`,
      );
      result = {project: one.id, user_id: who.z, name: who.n, role};
    },

    async "member rm"(args) {
      const one = await project(args[0]);
      if (args[1] === undefined) {
        throw new Fail("Say who: sri member rm PROJECT NAME");
      }

      const who = await person(args[1], one);
      if (!one.members.some((member) => member.user_id === who.z)) {
        throw new Fail(`${who.n} is not in ${quote(one.title)}.`);
      }

      await call("PUT", `/projects/${one.id}/members/${who.z}`, {role: null});
      touched = one;
      say(`${who.n} is no longer in ${quote(one.title)}.`);
      result = {project: one.id, user_id: who.z, name: who.n, role: null};
    },
  };

  // What this agent changed, in its own words at the time, newest last.
  commands.log = async (args, opts) => {
    const one = args[0] === undefined ? undefined : await project(args[0]);
    const last = opts.last === undefined ? 30 : Number(opts.last);
    if (!Number.isInteger(last) || last < 1) {
      throw new Fail("--last is how many changes to show, 1 or more.");
    }

    const kept = (home.read("log.json") ?? []).filter(
      (entry) => !one || entry.project === one.id,
    );
    const shown = kept.slice(-last);
    say(
      kept.length === 0
        ? `This agent has changed nothing${one ? ` in ${quote(one.title)}` : ""} from this machine.`
        : `What this agent changed${one ? ` in ${quote(one.title)}` : ""}, from this machine${kept.length > shown.length ? ` (the last ${shown.length} of ${kept.length}; --last N for more)` : ""}:`,
    );
    for (const entry of shown) {
      say(
        `${entry.at.slice(0, 16).replace("T", " ")} UTC${one ? "" : `  [${entry.title}]`}  ${entry.lines[0]}`,
      );
      for (const line of entry.lines.slice(1)) {
        say(`    ${line}`);
      }
    }

    result = {changes: shown};
  };

  // Puts back what "rm" took away on this machine: the thing itself, a
  // question's answers with it, and its place on the meetings it was on.
  commands.restore = async (args) => {
    const kept = home
      .list("removed-")
      .map((name) => ({
        id: name.slice("removed-".length, -".json".length),
        ...home.read(name),
      }))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (args[0] === undefined) {
      say(
        kept.length === 0
          ? "Nothing was removed from here that could be put back."
          : "Removed from here, and can be put back with sri restore ID:",
      );
      for (const one of kept) {
        say(
          `${short(one.id)}  ${one.what} ${quote(one.label)}, removed ${String(one.at).slice(0, 16).replace("T", " ")} UTC`,
        );
      }

      result = {
        removed: kept.map(({id, what, label, at}) => ({id, what, label, at})),
      };
      return;
    }

    const found = pick(
      kept.map((one) => ({id: one.id, label: one.label ?? "", one})),
      args[0],
      "removed thing",
    ).one;
    await projects();
    if (found.whole) {
      // A whole project: made again under its id, with all it held. It
      // is the person's alone then; who else was in it is not put back.
      const made = await ask("POST", "/projects", {id: found.project});
      if (made.status === 409) {
        throw new Fail(
          `The project ${quote(found.label)} is still on the service: the others in it kept it, or the app has not deleted it yet. An owner of it puts the person back in.`,
        );
      }

      if (made.status !== 200) {
        throw new Fail(`It could not be made again: ${refusal(made)}.`);
      }

      await commit(await load(found.project), async () => found.docs);
      all = undefined;
      home.remove(`removed-${found.id}.json`);
      say(
        `Put back the project ${quote(found.label)} with all it held. It is the person's alone now; it appears in their app by itself.`,
      );
      result = {id: found.id, restored: true};
      return;
    }

    const start = [...all, ...(place ? [place] : [])].find(
      (one) => one.id === found.project,
    );
    if (!start) {
      throw new Fail(
        "The project it was in is no longer one the person is in.",
      );
    }

    const done = await commit(start, async (current) => {
      if (found.steps) {
        const self = structuredClone(current.self);
        self.tasks = [
          ...(self.tasks ?? []),
          ...found.steps.filter((step) =>
            (self.tasks ?? []).every((one) => one.id !== step.id),
          ),
        ];
        return [{kind: "project", id: current.id, body: self}];
      }

      const back = found.docs.filter(
        (doc) =>
          !current.body(doc.kind, doc.id) &&
          // An answer goes back only with its question.
          (doc.kind !== "answer" ||
            current.body("question", doc.body.questionId) ||
            found.docs.some((one) => one.id === doc.body.questionId)),
      );
      const plans = new Map();
      for (const {plan, item} of found.items ?? []) {
        const body =
          plans.get(plan) ?? structuredClone(current.body("plan", plan));
        if (
          body &&
          body.items.every((one) => one.questionId !== item.questionId)
        ) {
          body.items.push(item);
          plans.set(plan, body);
        }
      }

      return [
        ...back,
        ...[...plans].map(([id, body]) => ({kind: "plan", id, body})),
      ];
    });
    if (done.changed) {
      home.remove(`removed-${found.id}.json`);
    }

    say(
      done.changed
        ? `Put back the ${found.what} ${short(found.id)} ${quote(found.label)} in ${quote(start.title)}.`
        : `The ${found.what} ${quote(found.label)} is there already; nothing changed.`,
    );
    result = {id: found.id, restored: done.changed};
  };

  // Ticking, unticking and removing next steps, several at once.
  for (const verb of ["done", "undone", "rm"]) {
    commands[`step ${verb}`] = async (args, opts) => {
      if (args.length === 0) {
        throw new Fail(`Say which step: sri step ${verb} STEP`);
      }

      const found = [];
      for (const ref of args) {
        // eslint-disable-next-line no-await-in-loop
        found.push(await thing("step", ref, opts));
      }

      const changed = [];
      for (const one of new Set(found.map((each) => each.project))) {
        const ids = new Set(
          found.filter((each) => each.project === one).map((each) => each.id),
        );
        // eslint-disable-next-line no-await-in-loop
        const by = verb === "rm" ? "" : await signature(one);
        // eslint-disable-next-line no-await-in-loop
        await commitSelf(one, (body) => {
          if (verb === "rm") {
            body.tasks = (body.tasks ?? []).filter((step) => !ids.has(step.id));
            return;
          }

          // A tick says where the step stands, and that is recorded with
          // it as the app records its own ticks.
          for (const [index, step] of (body.tasks ?? []).entries()) {
            if (ids.has(step.id) && Boolean(step.done) !== (verb === "done")) {
              const full = fullStep(step);
              changeStep(
                full,
                {done: verb === "done", by, at: null},
                now().toISOString(),
              );
              body.tasks[index] = full;
            }
          }
        });
      }

      for (const each of found) {
        say(
          `${verb === "rm" ? "Removed" : verb === "done" ? "Ticked" : "Unticked"} the next step ${short(each.id)} ${quote(each.label)}.`,
        );
        changed.push({id: each.id, text: each.label});
        if (verb === "rm") {
          keepRemoved(each.id, {
            what: "next step",
            label: each.label,
            project: each.project.id,
            steps: each.project.steps.filter((step) => step.id === each.id),
          });
        }
      }

      result = {
        steps: changed,
        [verb === "rm" ? "removed" : "done"]: verb !== "undone",
      };
    };
  }

  // The day of the week a person named with a date: refused where the date
  // falls on another, with the dates that fall on that one.
  function checkWeekday(named, date) {
    const said = named.trim().slice(0, 3).toLowerCase();
    const at = weekdays.findIndex((day) => day.toLowerCase() === said);
    if (at === -1) {
      throw new Fail(
        `--weekday is a day of the week, such as Thursday or thu; ${quote(named)} is not.`,
      );
    }

    const day = new Date(`${date}T00:00:00Z`);
    if (day.getUTCDay() !== at) {
      const near = (offset) =>
        dayWithWeekday(
          new Date(day.getTime() + offset * 86_400_000)
            .toISOString()
            .slice(0, 10),
        );
      const back = (day.getUTCDay() - at + 7) % 7;
      throw new Fail(
        `${date} is a ${dayWithWeekday(date).slice(0, 3)}, not a ${weekdays[at]}. Nothing was changed.`,
        [
          `The ${weekdays[at]} before it is ${near(-back)}, the one after it ${near(7 - back)}.`,
          "The person may have the day of the week wrong, or the date: if you cannot ask, say in your report which you took.",
        ],
      );
    }
  }

  // An event in a line: its day or days with the day of the week, where it
  // is, and how far off.
  function eventLine(event, today) {
    const days =
      event.end && event.end !== event.date
        ? `${dayWithWeekday(event.date)} to ${dayWithWeekday(event.end)}`
        : dayWithWeekday(event.date);
    return `${short(event.id)}  ${days}  ${event.label}${event.place ? `, ${event.place}` : ""}${today !== "" && (event.end ?? event.date) < today ? "  (past)" : ""}`;
  }

  // An event as it is after what was said, checked as the app checks it.
  function eventOf(before, opts) {
    const after = {
      label: before.label,
      date: before.date,
      end: before.end ?? null,
      place: before.place ?? "",
      detail: before.detail ?? "",
      // Changed, it is announced in the app's bar again.
      dismissed: false,
    };
    if (opts.label !== undefined) {
      after.label = text(opts.label, "An event's name", {
        min: 1,
        max: 80,
        trim: true,
      });
    }

    if (opts.date !== undefined) {
      after.date = dayOf(opts.date, "--date");
    }

    if (opts.end !== undefined) {
      after.end = dayOrNone(opts.end, "--end");
    }

    if (opts.place !== undefined) {
      after.place = text(opts.place, "A place", {max: 200, trim: true});
    }

    if (opts.detail !== undefined) {
      after.detail = text(opts.detail, "An event's details", {max: 5000});
    }

    if (opts.weekday !== undefined) {
      checkWeekday(opts.weekday, after.date);
    }

    if (after.end !== null && after.end < after.date) {
      throw new Fail("An event ends on or after the day it starts.");
    }

    return after;
  }

  function artifactLine(paper, every) {
    const of = every.find((one) => one.id === paper.projectId);
    return `${short(paper.id)}  ${paper.title}  (${[
      paper.fileName,
      paper.kind === "own"
        ? "self-made"
        : paper.kind === "context"
          ? "context"
          : "kind not said",
      of ? `in ${quote(of.title)}` : "in no project",
      ...((paper.tags ?? []).length > 0
        ? [`tags: ${paper.tags.join(", ")}`]
        : []),
    ].join("; ")})`;
  }

  const heldLine = (meeting) =>
    `${short(String(meeting.meeting))}  ${String(meeting.start).slice(0, 16).replace("T", " ")} UTC  ${meeting.title}  (${[
      meeting.status,
      meeting.research === null || meeting.research === undefined
        ? "research or private: not decided"
        : meeting.research
          ? "research"
          : "private",
      plural((meeting.participants ?? []).length, "person", "people"),
    ].join("; ")})`;

  // What was said in a held meeting, put together from its parts.
  function heldSaid(one, meeting, shared) {
    const count = shared
      ? meeting.transcriptSharedParts
      : meeting.transcriptParts;
    if (shared && count === null) {
      throw new Fail(
        "This meeting has no version that may be shared: it is private, or not a research meeting.",
      );
    }

    const said = Array.from(
      {length: count ?? 0},
      (_, at) =>
        one.body(
          shared ? "transcript-shared" : "transcript",
          `${meeting.id}.${at + 1}`,
        )?.text ?? "",
    ).join("");
    return said === "" ? "(nothing is kept of what was said)" : said;
  }

  // Names as plain text, each once whatever its case.
  function namesOf(list) {
    const kept = [];
    for (const each of list) {
      const name = text(each, "A name", {min: 1, max: 120, trim: true});
      if (kept.every((one) => one.toLowerCase() !== name.toLowerCase())) {
        kept.push(name);
      }
    }

    if (kept.length > 40) {
      throw new Fail("At most 40 people work on a question.");
    }

    return kept;
  }

  function emptyItem(questionId) {
    return {
      questionId,
      goal: "",
      owner: null,
      success: "",
      toTry: "",
      tried: "",
      outcome: "",
    };
  }

  // A meeting's day, time, zone and length as they are after what was said.
  function meetingTime(before, opts) {
    const after = {
      date: before.date ?? null,
      time: before.time ?? null,
      zone: before.zone ?? "",
      minutes: before.minutes ?? 60,
    };
    if (opts.date !== undefined) {
      after.date = dayOrNone(opts.date, "--date");
    }

    if (opts.time !== undefined) {
      after.time =
        opts.time === "none" || opts.time === "" ? null : clockOf(opts.time);
    }

    if (opts.zone !== undefined) {
      after.zone = zoneOf(opts.zone);
    }

    if (opts.minutes !== undefined) {
      const minutes = Number(opts.minutes);
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) {
        throw new Fail("--minutes is how long the meeting is, from 5 to 1440.");
      }

      after.minutes = minutes;
    }

    if (opts.weekday !== undefined) {
      if (after.date === null) {
        throw new Fail("--weekday checks a day: say --date as well.");
      }

      checkWeekday(opts.weekday, after.date);
    }

    if (after.date === null) {
      if (opts.time !== undefined && after.time !== null) {
        throw new Fail("A time needs a day: say --date as well.");
      }

      after.time = null;
    }

    if (after.time !== null && after.zone === "") {
      throw new Fail(
        "Say which time zone the time is in: --zone with a place, such as --zone Europe/Amsterdam.",
        "Without one, every computer would read the time as its own.",
      );
    }

    return after;
  }

  // ---------------------------------------------------------- which command

  let code = 0;
  const errors = [];
  try {
    const words = [...argv];
    json = words.includes("--json");
    let name = words.shift();
    if (name === undefined || name === "--help" || name === "-h") {
      name = "help";
    }

    if (name === "project" && words[0] === "show") {
      name = "show";
      words.shift();
    } else if (
      name === "project" &&
      (words[0] === "list" || words.length === 0)
    ) {
      name = "projects";
      words.shift();
    } else if (
      ["events", "artifacts", "requests"].includes(name) ||
      (name === "sprint" && (words.length === 0 || words[0].startsWith("--")))
    ) {
      name = name === "sprint" ? "sprint show" : `${name.slice(0, -1)} list`;
    } else if (groups.includes(name) && name !== "agents") {
      const verb = words.shift();
      const known = Object.keys(commands)
        .filter((one) => one.startsWith(`${name} `))
        .map((one) => one.slice(name.length + 1));
      const aliases = {
        remove: "rm",
        delete: "rm",
        create: name === "project" ? "new" : "add",
        new: name === "project" ? "new" : "add",
        edit: name === "step" ? "edit" : "set",
        update: "set",
        get: "show",
        check: "done",
        uncheck: "undone",
        undo: "undone",
      };
      const meant = known.includes(verb) ? verb : aliases[verb];
      if (verb === undefined || verb === "--help" || verb === "-h") {
        say(details[name]);
        return {code: 0, stdout: `${out.join("\n")}\n`, stderr: ""};
      }

      if (!meant || !known.includes(meant)) {
        const near = nearest(verb, known);
        throw new Fail(
          `"sri ${name} ${verb}" is not a command.${near ? ` Did you mean "sri ${name} ${near}"?` : ""}`,
          ["", details[name].split("\n\n")[0]],
        );
      }

      name = `${name} ${meant}`;
    } else if (
      name === "steps" ||
      name === "questions" ||
      name === "meetings"
    ) {
      throw new Fail(
        `"sri ${name}" is not a command: sri show PROJECT lists a project's ${name === "steps" ? "next steps" : name}.`,
      );
    }

    if (!commands[name]) {
      const near = nearest(name, [
        ...Object.keys(commands).filter((one) => !one.includes(" ")),
        ...groups,
      ]);
      throw new Fail(
        `"sri ${name}" is not a command.${near ? ` Did you mean "sri ${near}"?` : ""}`,
        "sri help gives the manual.",
      );
    }

    const {args, opts} = parse(name, words, readFile);
    if (opts.help) {
      say(details[name.split(" ")[0]] ?? guide);
    } else {
      await commands[name](args, opts);
      // A change that went through is written down as it was said.
      journal(
        name,
        out.filter(
          (line) => line.trim() !== "" && !line.startsWith("To put it back"),
        ),
      );
    }
  } catch (error) {
    if (!(error instanceof Fail)) {
      throw error;
    }

    code = 1;
    errors.push(`sri: ${error.message}`, ...error.hints);
    if (json) {
      result = {error: error.message, hints: error.hints.filter(Boolean)};
    }
  }

  const printed =
    json && result !== undefined
      ? JSON.stringify(result, null, 2)
      : out.join("\n");
  return {
    code,
    stdout: printed === "" ? "" : `${printed}\n`,
    stderr: errors.length === 0 ? "" : `${errors.join("\n")}\n`,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href
) {
  try {
    const done = await run(process.argv.slice(2));
    process.stdout.write(done.stdout);
    process.stderr.write(done.stderr);
    process.exitCode = done.code;
  } catch (error) {
    process.stderr.write(
      `sri: something went wrong in the tool itself: ${error?.stack ?? error}\n`,
    );
    process.exitCode = 70;
  }
}
