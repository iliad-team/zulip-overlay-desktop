// The command-line tool for agents (sri-cli/sri.mjs), against the stand-in
// for the service, and held to the app's own forms: whatever the tool
// writes, the app must read (applyDocs leaves out a document it cannot).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {applyDocs, sharedDocs} from "../app/common/sri-share.ts";
import {emptyLibrary, planTimes, sriLibrarySchema} from "../app/common/sri.ts";
import {SriShare} from "../app/main/sri-share.ts";
import {SriStore} from "../app/main/sri-store.ts";
import {run, transport} from "../sri-cli/sri.mjs";

import {FakeShareService} from "./share-service.mjs";

const zulip = [
  {user_id: 11, name: "Ada Park"},
  {user_id: 12, name: "Noor Haddad"},
  {user_id: 13, name: "Sam Okafor"},
  {user_id: 14, name: "Sam Whitlock"},
];
const agentName = "Claude in a test";

// An agent at a command line, signed in as the Zulip account `me`, and the
// service it talks to. `sri(...words)` runs one command.
async function agent(t, {me = 11, service = new FakeShareService()} = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-test-"));
  t.after(async () => fs.rm(home, {recursive: true, force: true}));
  await fs.writeFile(
    path.join(home, "session.json"),
    JSON.stringify({
      service: "https://service.invalid",
      token: "t",
      user_id: me,
      agent: agentName,
    }),
  );
  const world = {
    home,
    environ: {},
    before: undefined, // Called before each request, to act as someone else.
    async request(method, address, body) {
      await world.before?.(method, address, body);
      if (address === "/people") {
        return {status: 200, body: {people: zulip}};
      }

      if (address === "/auth/me") {
        return {status: 200, body: {user_id: me, agent: agentName}};
      }

      return service.request(me, method, address, body, agentName);
    },
  };
  const sri = async (...words) => run(words, world);
  // The same, where it has to work: gives what was printed.
  const ok = async (...words) => {
    const done = await sri(...words);
    assert.equal(done.code, 0, `sri ${words.join(" ")}: ${done.stderr}`);
    return done.stdout;
  };

  const json = async (...words) => JSON.parse(await ok(...words, "--json"));
  return {service, world, sri, ok, json, me, home};
}

// The library an app would have of a project after reading it from the
// service for the first time.
function asTheAppReadsIt(service, user, id) {
  const read = service.request(user, "GET", `/projects/${id}`).body;
  const library = emptyLibrary();
  applyDocs(
    library,
    id,
    new Map(read.docs.map((doc) => [`${doc.kind}/${doc.id}`, doc.body])),
    read.members,
  );
  return {library: sriLibrarySchema.parse(library), read};
}

test("everything the tool writes is something the app reads", async (t) => {
  const {service, ok, json, sri} = await agent(t);
  const made = await json(
    "project",
    "new",
    "  Probe the feature basis ",
    "--description",
    "What the basis is made of.",
    "--channel",
    "https://chat.invalid/#narrow/channel/5-probe",
  );
  assert.equal(made.title, "Probe the feature basis");
  const id = made.id;
  await ok("project", "set", "probe", "--title", "Probe the basis");
  await ok("notes", "append", "probe", "--text", "First line.");
  await ok("notes", "append", "probe", "--text", "Second line.\nThird line.");
  await ok("notes", "replace", "probe", "--old", "Second", "--new", "2nd");
  const steps = await json("step", "add", "probe", "Write it up", "Ask Noor");
  await ok("step", "done", "write it up");
  await ok("step", "edit", steps.steps[1].id.slice(0, 6), "Ask Noor on Monday");
  const question = await json(
    "question",
    "add",
    "probe",
    "Is the basis unique?",
    "--detail",
    "Up to permutation,\nthat is.",
    "--asked-by",
    "Ada Park",
    "--asked-on",
    "2026-12-01",
    "--thread",
    "https://chat.invalid/#narrow/channel/5-probe/topic/basis",
    "--person",
    "Noor Haddad",
    "--person",
    "noor haddad",
  );
  assert.deepEqual(question.people, ["Noor Haddad"]);
  const second = await json("question", "add", "probe", "Does it scale?");
  await ok(
    "question",
    "set",
    "unique",
    "--sent-to",
    "swarm",
    "--person",
    "Sam",
  );
  const answer = await json(
    "answer",
    "add",
    "unique",
    "--text",
    "Yes, up to permutation and sign.",
    "--title",
    "Uniqueness",
    "--verdict",
    "letter",
    "--summary",
    "Covered: the linear case",
    "--on",
    "2026-12-20",
  );
  await ok(
    "answer",
    "set",
    answer.id,
    "--verdict",
    "solved",
    "--from",
    "swarm",
  );
  const meeting = await json(
    "meeting",
    "add",
    "probe",
    "Basis sync",
    "--date",
    "2026-12-24",
    "--time",
    "15:30",
    "--zone",
    "Europe/Amsterdam",
    "--minutes",
    "45",
    "--question",
    "unique",
    "--person",
    "Noor Haddad=Lead",
    "--guest",
    "Guest@Example.org",
  );
  await ok(
    "meeting",
    "question",
    "basis sync",
    "scale",
    "--goal",
    "Decide whether to try it at width 4096",
    "--owner",
    "Sam Okafor",
    "--to-try",
    "A sweep",
  );
  await ok("meeting", "person", "basis sync", "Sam Okafor", "--role", "Audit");
  await ok("meeting", "set", "basis sync", "--time", "16:00", "--held", "yes");
  await ok(
    "meeting",
    "question",
    "basis",
    "unique",
    "--outcome",
    "Agreed: unique.",
  );
  await ok("member", "add", "probe", "Noor", "--role", "member");

  // Read as the app of someone in it does.
  const {library, read} = asTheAppReadsIt(service, 12, id);
  const kinds = read.docs.map((doc) => doc.kind).toSorted();
  assert.deepEqual(kinds, [
    "answer",
    "plan",
    "project",
    "question",
    "question",
  ]);
  assert.ok(read.docs.every((doc) => doc.updated_via === agentName));
  const [project] = library.projects;
  assert.equal(project.title, "Probe the basis");
  assert.equal(project.description, "What the basis is made of.");
  assert.equal(project.notes, "First line.\n2nd line.\nThird line.");
  assert.deepEqual(
    project.tasks.map((step) => [step.text, step.done]),
    [
      ["Write it up", true],
      ["Ask Noor on Monday", false],
    ],
  );
  assert.equal(project.shared, true);
  const name = (personId) =>
    library.people.find((one) => one.id === personId)?.zulipId;
  assert.deepEqual(
    project.members.map((one) => [name(one.personId), one.role]),
    [
      [11, "owner"],
      [12, "member"],
    ],
  );
  assert.equal(library.questions.length, 2);
  const asked = library.questions.find((one) => one.id === question.id);
  assert.equal(asked.detail, "Up to permutation,\nthat is.");
  assert.equal(asked.askedOn, "2026-12-01");
  assert.equal(asked.sentTo, "swarm");
  assert.deepEqual(asked.people, ["Noor Haddad", "Sam"]);
  assert.equal(library.answers.length, 1);
  assert.equal(library.answers[0].verdict, "solved");
  assert.equal(library.answers[0].from, "swarm");
  assert.equal(library.answers[0].answeredOn, "2026-12-20");
  const [plan] = library.plans;
  assert.equal(plan.id, meeting.id);
  assert.equal(plan.held, true);
  assert.deepEqual(
    [plan.date, plan.time, plan.zone, plan.minutes],
    ["2026-12-24", "16:00", "Europe/Amsterdam", 45],
  );
  assert.equal(planTimes(plan).start.toISOString(), "2026-12-24T15:00:00.000Z");
  // Whoever the agent works for is in the meeting it plans.
  assert.deepEqual(
    plan.people.map((one) => [name(one.personId), one.role]),
    [
      [11, ""],
      [12, "Lead"],
      [13, "Audit"],
    ],
  );
  assert.deepEqual(plan.guests, ["guest@example.org"]);
  assert.deepEqual(
    plan.items.map((item) => [item.questionId, item.goal, name(item.ownerId)]),
    [
      [question.id, "", undefined],
      [second.id, "Decide whether to try it at width 4096", 13],
    ],
  );
  assert.equal(plan.items[0].outcome, "Agreed: unique.");

  // And what the app would send back of it is what is there: the tool left
  // nothing in a form the app would rewrite. The app only says what the
  // tool does not know of yet: that a next step is nobody's, came out of
  // no meeting, has no day it is due by, and stands where its tick says
  // (done or open) with nobody having said so; that nothing is to be read
  // before the meeting, and that nothing was drafted to follow it; and
  // that the meeting is a plain one of no series, with no parts on its
  // agenda and nothing decided.
  const back = sharedDocs(library, id);
  const withWhatIsNew = (doc) => {
    if (doc.kind === "project") {
      return {
        ...doc.body,
        tasks: doc.body.tasks.map((step) => ({
          ...step,
          planId: null,
          owner: null,
          due: null,
          status: step.done ? "done" : "open",
          history: [],
        })),
      };
    }

    return doc.kind === "plan"
      ? {
          ...doc.body,
          reading: [],
          follow: null,
          type: "plain",
          parts: [],
          decision: "",
          series: null,
        }
      : doc.body;
  };

  for (const doc of read.docs) {
    assert.deepEqual(
      back.get(`${doc.kind}/${doc.id}`),
      withWhatIsNew(doc),
      doc.kind,
    );
  }

  // Everything can be read back in words, by a part of its name.
  const shown = await ok("show", "probe", "--all");
  for (const words of [
    "# Probe the basis",
    "Ada Park (the person you work for), owner; Noor Haddad",
    "[x] ",
    "Ask Noor on Monday",
    "Is the basis unique?",
    "sent to our swarm",
    "Yes, up to permutation and sign.",
    "verdict: solved according to the spirit",
    "Thu 2026-12-24 16:00 Europe/Amsterdam (15:00 UTC), 45 min",
    "asked by Ada Park; asked on 2026-12-01",
    "Noor Haddad (Lead)",
    "Owner: Sam Okafor",
    "Outcome: Agreed: unique.",
    "2nd line.",
  ]) {
    assert.ok(shown.includes(words), `${words}\n---\n${shown}`);
  }

  // Taking a question away takes its answers and its place on meetings,
  // says what it was in words, and can be undone.
  const removed = await ok("question", "rm", "unique");
  assert.match(removed, /with 1 answer and its place on 1 meeting/v);
  assert.match(removed, /Yes, up to permutation and sign\./v);
  assert.match(removed, /To put it back: sri restore \w{8}/v);
  const after = asTheAppReadsIt(service, 11, id).library;
  assert.equal(after.questions.length, 1);
  assert.equal(after.answers.length, 0);
  assert.deepEqual(
    after.plans[0].items.map((item) => item.questionId),
    [second.id],
  );
  assert.match(await ok("restore"), /question "Is the basis unique\?"/v);
  assert.match(
    await ok("restore", question.id.slice(0, 8)),
    /Put back the question/v,
  );
  const back2 = asTheAppReadsIt(service, 11, id).library;
  assert.equal(back2.questions.length, 2);
  assert.equal(back2.answers[0].verdict, "solved");
  assert.deepEqual(
    back2.plans[0].items.map((item) => [item.questionId, item.outcome]),
    [
      [second.id, ""],
      [question.id, "Agreed: unique."],
    ],
  );
  assert.match(await ok("restore"), /Nothing was removed/v);
  // The same for an answer and a next step.
  await ok("answer", "rm", answer.id);
  await ok("restore", answer.id);
  await ok("step", "rm", "write it up");
  await ok("restore", "write it up");
  assert.equal(asTheAppReadsIt(service, 11, id).library.answers.length, 1);
  assert.deepEqual(
    asTheAppReadsIt(service, 11, id).library.projects[0].tasks.map((step) => [
      step.text,
      step.done,
    ]),
    [
      ["Ask Noor on Monday", false],
      ["Write it up", true],
    ],
  );
  // An agent cannot delete the project by taking its last person out.
  await ok("member", "rm", "probe", "Noor Haddad");
  const leaving = await sri("project", "leave", "probe");
  assert.equal(leaving.code, 1);
  assert.match(leaving.stderr, /an agent cannot do/);
});

test("a change is made on what someone else wrote a moment before", async (t) => {
  const {service, world, ok, json} = await agent(t);
  const {id} = await json("project", "new", "Race");
  await ok("step", "add", "race", "One");
  // Just before the tool sends its change, the person adds a step and a
  // line in their app.
  let theirs;
  world.before = (method, address) => {
    if (method === "POST" && address.endsWith("/docs") && theirs) {
      const now = service.request(11, "GET", `/projects/${id}`).body.docs[0];
      service.request(11, "POST", `/projects/${id}/docs`, {
        changes: [
          {kind: "project", id, base: now.version, body: theirs(now.body)},
        ],
      });
      theirs = undefined;
    }
  };

  theirs = (body) => ({
    ...body,
    tasks: [
      ...body.tasks,
      {id: "99999999-9999-4999-8999-999999999999", text: "Theirs", done: false},
    ],
  });
  const said = await ok("step", "add", "race", "Two");
  assert.match(said, /Someone changed it at the same moment/);
  theirs = (body) => ({...body, notes: "Typed in the app."});
  await ok("notes", "append", "race", "--text", "Added by the agent.");
  const {library} = asTheAppReadsIt(service, 11, id);
  assert.deepEqual(
    library.projects[0].tasks.map((step) => step.text),
    ["One", "Theirs", "Two"],
  );
  assert.equal(
    library.projects[0].notes,
    "Typed in the app.\nAdded by the agent.",
  );
});

test("the notes are not set over what was not read", async (t) => {
  const {service, sri, ok, json} = await agent(t);
  const {id} = await json("project", "new", "Notes");
  // Empty notes can be set unread.
  await ok("notes", "set", "notes", "--text", "One.\nTwo.");
  await ok("notes", "set", "notes", "--text", "One.\nTwo.\nThree.");
  // The person types meanwhile.
  const now = service.request(11, "GET", `/projects/${id}`).body.docs[0];
  service.request(11, "POST", `/projects/${id}/docs`, {
    changes: [
      {
        kind: "project",
        id,
        base: now.version,
        body: {
          ...now.body,
          notes: "One.\nTwo.\nThree.\nFour, typed in the app.",
        },
      },
    ],
  });
  const refused = await sri("notes", "set", "notes", "--text", "Mine alone.");
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /changed since you last read them/);
  assert.equal(
    await ok("notes", "show", "notes"),
    "One.\nTwo.\nThree.\nFour, typed in the app.\n",
  );
  await ok("notes", "set", "notes", "--text", "Mine, having read theirs.");
  // A part is replaced only where it is the one place meant.
  await ok("notes", "set", "notes", "--text", "a b a");
  const twice = await sri(
    "notes",
    "replace",
    "notes",
    "--old",
    "a",
    "--new",
    "c",
  );
  assert.match(twice.stderr, /2 times/);
  const absent = await sri(
    "notes",
    "replace",
    "notes",
    "--old",
    "zzz",
    "--new",
    "c",
  );
  assert.match(absent.stderr, /do not have that text/);
  await ok("notes", "replace", "notes", "--old", "a", "--new", "c", "--all");
  assert.equal(await ok("notes", "show", "notes"), "c b c\n");
  // A fresh agent, which has read nothing, is refused too.
  const other = await agent(t, {service});
  const unread = await other.sri("notes", "set", "notes", "--text", "x");
  assert.match(unread.stderr, /have not read these notes yet/);
});

test("what is typed wrong is said so that it can be typed right", async (t) => {
  const {sri, ok, json} = await agent(t);
  await json("project", "new", "Alpha one");
  await json("project", "new", "Alpha two");
  const fails = async (words, pattern) => {
    const done = await sri(...words);
    assert.equal(done.code, 1, words.join(" "));
    assert.match(done.stderr, pattern, words.join(" "));
    return done;
  };

  await fails(["show", "alpha"], /matches 2 projects; say it by its id/);
  await fails(["show", "beta"], /No project matches "beta"[\s\S]*Alpha one/);
  await fails(["show"], /Say which project/);
  await ok("question", "add", "alpha one", "First?");
  await fails(
    ["question", "add", "alpha one", "x".repeat(501)],
    /at most 500 characters; this is 501/,
  );
  await fails(["question", "add", "alpha one", "  "], /cannot be empty/);
  await fails(["question", "add", "alpha one", "Two", "words"], /one text/);
  await fails(
    ["question", "set", "first", "--sent-to", "nobody"],
    /one of: anthropic, swarm/,
  );
  await fails(
    ["question", "set", "first", "--asked-on", "2026-02-30"],
    /YYYY-MM-DD/,
  );
  await fails(
    ["question", "set", "first", "--thread", "http://x.invalid/a"],
    /begins https/,
  );
  await fails(["question", "set", "first"], /Say what to change/);
  await fails(["question", "sett", "first"], /Did you mean "sri question set"/);
  await fails(
    ["question", "set", "first", "--detial", "x"],
    /Did you mean --detail\?/,
  );
  await fails(["queston", "add"], /Did you mean "sri question"/);
  await fails(["answer", "add", "first"], /Say the answer/);
  await fails(
    ["answer", "add", "first", "--text", "x", "--verdict", "great"],
    /solved, letter, partial/,
  );
  await fails(
    [
      "meeting",
      "add",
      "alpha one",
      "M",
      "--date",
      "2026-12-24",
      "--time",
      "15:00",
    ],
    /Say which time zone/,
  );
  await fails(
    [
      "meeting",
      "add",
      "alpha one",
      "M",
      "--time",
      "15:00",
      "--zone",
      "Europe/Paris",
    ],
    /A time needs a day/,
  );
  await fails(
    [
      "meeting",
      "add",
      "alpha one",
      "M",
      "--date",
      "2026-12-24",
      "--time",
      "3pm",
      "--zone",
      "UTC",
    ],
    /HH:MM/,
  );
  await fails(
    [
      "meeting",
      "add",
      "alpha one",
      "M",
      "--date",
      "2026-12-24",
      "--time",
      "15:00",
      "--zone",
      "Mars/Olympus",
    ],
    /is not a time zone/,
  );
  await fails(
    ["meeting", "add", "alpha one", "M", "--person", "Sam"],
    /matches 2 people[\s\S]*zulip:13/,
  );
  await fails(
    ["meeting", "add", "alpha one", "M", "--person", "Zed"],
    /Nobody of the organization is called "Zed"/,
  );
  await fails(
    ["meeting", "add", "alpha one", "M", "--guest", "not-an-address"],
    /not an email address/,
  );
  await ok("meeting", "add", "alpha one", "M", "--person", "zulip:14=Lead");
  // A question of another project is not one a meeting can be about.
  await ok("question", "add", "alpha two", "Elsewhere?");
  await fails(
    ["meeting", "question", "M", "elsewhere"],
    /No question matches "elsewhere"/,
  );
  // Help for one command, and with --help.
  assert.match(await ok("help", "meeting"), /Google Calendar/);
  assert.match(
    await ok("meeting", "add", "--help"),
    /sri meeting add PROJECT TITLE/,
  );
  assert.match(await ok("notes"), /sri notes replace/);
  // A text from a file, and from standard input.
  const file = path.join(os.tmpdir(), `sri-cli-test-${process.pid}.txt`);
  await fs.writeFile(file, 'With "quotes"\nand lines.\n');
  t.after(async () => fs.rm(file, {force: true}));
  await ok("question", "set", "first", "--detail-file", file);
  const shown = await json("question", "show", "first");
  assert.equal(shown.detail, 'With "quotes"\nand lines.');
  await fails(
    ["question", "set", "first", "--detail-file", "/nonexistent/x"],
    /Cannot read/,
  );
  await fails(
    ["question", "set", "first", "--asked-on-file", file],
    /no option --asked-on-file/,
  );
});

test("a meeting that is in the calendar says so, and is not removed", async (t) => {
  const {service, sri, ok, json} = await agent(t);
  const {id} = await json("project", "new", "Calendar");
  const meeting = await json(
    "meeting",
    "add",
    "calendar",
    "Weekly",
    "--date",
    "2026-12-24",
    "--time",
    "15:00",
    "--zone",
    "UTC",
  );
  // Noor's app puts it in her calendar.
  const doc = service
    .request(11, "GET", `/projects/${id}`)
    .body.docs.find((one) => one.kind === "plan");
  service.request(11, "POST", `/projects/${id}/docs`, {
    changes: [
      {
        kind: "plan",
        id: meeting.id,
        base: doc.version,
        body: {
          ...doc.body,
          event: {
            id: "e1",
            url: "https://calendar.invalid/e1",
            meet: "https://meet.invalid/abc",
            invited: ["ada@iliad.ac"],
            sentAt: "2026-12-20T10:00:00.000Z",
            by: {z: 12, n: "Noor Haddad"},
          },
        },
      },
    ],
  });
  const moved = await ok("meeting", "set", "weekly", "--time", "16:00");
  assert.match(moved, /in Noor Haddad's Google Calendar/);
  assert.match(moved, /Noor Haddad presses "Update the invitation"/);
  assert.match(
    await ok("meeting", "show", "weekly"),
    /In Noor Haddad's Google Calendar since 2026-12-20, Meet: https:\/\/meet\.invalid\/abc/,
  );
  const removal = await sri("meeting", "rm", "weekly");
  assert.equal(removal.code, 1);
  assert.match(removal.stderr, /"Cancel the event"/);
  // The event itself is never the tool's to change.
  const {library} = asTheAppReadsIt(service, 11, id);
  assert.equal(library.plans[0].event.id, "e1");
  assert.equal(library.plans[0].time, "16:00");
});

test("what the others changed since the agent last asked, thing by thing", async (t) => {
  const {service, ok, json} = await agent(t);
  const {id} = await json("project", "new", "Watched");
  await ok("notes", "append", "watched", "--text", "Start.\nMiddle.");
  await ok("step", "add", "watched", "Mine", "Also mine");
  const mine = await json("question", "add", "watched", "Mine?");
  const meeting = await json(
    "meeting",
    "add",
    "watched",
    "Sync",
    "--date",
    "2026-12-29",
    "--time",
    "17:00",
    "--zone",
    "Europe/Amsterdam",
    "--question",
    "mine",
  );
  // Nothing of its own work is news to it.
  assert.match(await ok("changes", "watched"), /Nobody else changed anything/v);

  // The person works in the app: on the project's own document...
  const theirs = (kind, doc, change, via = "") => {
    const now = service
      .request(11, "GET", `/projects/${id}`)
      .body.docs.find((one) => one.kind === kind && one.id === doc);
    service.request(
      11,
      "POST",
      `/projects/${id}/docs`,
      {
        changes: [
          {
            kind,
            id: doc,
            base: now?.version ?? 0,
            body: change(structuredClone(now?.body)),
          },
        ],
      },
      via,
    );
  };

  theirs("project", id, (body) => ({
    ...body,
    notes: "Start.\nMiddle, reworded.\nTyped in the app.",
    tasks: [
      {...body.tasks[0], done: true},
      {...body.tasks[1], text: "Also mine, reworded"},
      {id: "99999999-9999-4999-8999-999999999999", text: "Theirs", done: false},
    ],
  }));
  // ...and the agent on the same document, after them.
  await ok("step", "add", "watched", "Mine again");
  await ok("notes", "append", "watched", "--text", "The agent's line.");
  theirs("question", "11111111-1111-4111-8111-111111111111", () => ({
    text: "Theirs?",
    detail: "",
    createdAt: new Date().toISOString(),
  }));
  theirs(
    "question",
    mine.id,
    (body) => ({...body, sentTo: "anthropic"}),
    "Another agent",
  );
  theirs("plan", meeting.id, (body) => ({
    ...body,
    time: "18:30",
    held: true,
    items: [
      {...body.items[0], goal: "Decide", owner: {z: 12, n: "Noor Haddad"}},
    ],
  }));
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});

  const changed = await ok("changes", "watched");
  for (const words of [
    // Their part of a document the agent changed after them.
    "- The project itself (by someone else; you changed it too, after them, so the service names you):",
    "    next step ticked: Mine",
    '    next step reworded: "Also mine" → "Also mine, reworded"',
    "    next step added: Theirs",
    "    notes - Middle.",
    "    notes + Middle, reworded.",
    "    notes + Typed in the app.",
    '- New: question 11111111 "Theirs?" (by Ada Park, in the app, ',
    `- Question ${mine.id.slice(0, 8)} "Mine?" (by Ada Park's agent "Another agent", `,
    "    sent to: nobody → Anthropic",
    `- Meeting ${meeting.id.slice(0, 8)} "Sync" (by Ada Park, in the app, `,
    "    when: Tue 2026-12-29 17:00 Europe/Amsterdam (16:00 UTC), 60 min → Tue 2026-12-29 18:30 Europe/Amsterdam (17:30 UTC), 60 min",
    "    held: no → yes",
    '    on "Mine?", goal: "" → "Decide"',
    '    on "Mine?", owner: nobody → Noor Haddad',
    "- Noor Haddad was put in the project, as member",
    "Your own changes are never listed here.",
    "when you last asked or first saw it, to state",
    "seconds ago and may still be typing",
  ]) {
    assert.ok(changed.includes(words), `${words}\n---\n${changed}`);
  }

  // Its own step and its own line are not among them.
  assert.doesNotMatch(changed, /Mine again|The agent's line/v);
  // Asked again, there is nothing new; and a removal is news.
  assert.match(await ok("changes", "watched"), /Nobody else changed anything/v);
  theirs("question", "11111111-1111-4111-8111-111111111111", () => null);
  assert.match(
    await ok("changes", "watched"),
    /- Removed: question 11111111 "Theirs\?" \(by Ada Park, in the app/v,
  );
  // Everything after a state, its own too, by who was last.
  const all = await ok("changes", "watched", "--since", "0");
  assert.match(all, /the project itself; by you \(this agent\)/v);
  assert.match(all, /"Mine\?"; by Ada Park's agent "Another agent"/v);
  assert.match(all, /removed: question 11111111/v);
  // Looking at the project does not use up the news.
  theirs("project", id, (body) => ({...body, title: "Watched, renamed"}));
  await ok("show", "watched");
  assert.match(
    await ok("changes", "watched"),
    /name: "Watched" → "Watched, renamed"/v,
  );
});

test("a change says what it changed, and a meeting's day says which day of the week", async (t) => {
  const {ok, json, sri, world} = await agent(t);
  await json("project", "new", "Said back", "--description", "One line.");
  const set = await ok(
    "project",
    "set",
    "said back",
    "--description",
    "One line. And more.",
  );
  assert.match(set, /description: "One line\." → "One line\. And more\."/v);
  await ok(
    "question",
    "add",
    "said back",
    "First?",
    "--person",
    "me",
    "--asked-by",
    "me",
  );
  const question = await json("question", "show", "first");
  assert.deepEqual(
    [question.people, question.askedBy],
    [["Ada Park"], "Ada Park"],
  );
  const changed = await ok(
    "question",
    "set",
    "first",
    "--sent-to",
    "anthropic",
    "--person",
    "me",
    "--person",
    "Dan",
  );
  assert.match(changed, /working on it, added: Dan/v);
  assert.match(changed, /sent to: nobody → Anthropic/v);
  assert.doesNotMatch(changed, /added: Ada Park/v);
  // "Tuesday the 30th" is a Wednesday: the answer shows it.
  const planned = await ok(
    "meeting",
    "add",
    "said back",
    "Session",
    "--date",
    "2026-12-30",
    "--time",
    "16:00",
    "--zone",
    "Europe/Amsterdam",
    "--question",
    "first",
    "--guest",
    "mira@example.org",
  );
  assert.match(
    planned,
    /Wed 2026-12-30 16:00 Europe\/Amsterdam \(15:00 UTC\), 60 min/v,
  );
  assert.match(planned, /nobody has been invited or told, the guest neither/v);
  const moved = await ok(
    "meeting",
    "set",
    "session",
    "--date",
    "2026-12-31",
    "--time",
    "22:00",
    "--zone",
    "America/Los_Angeles",
  );
  assert.match(
    moved,
    /when: Wed 2026-12-30 16:00 Europe\/Amsterdam \(15:00 UTC\), 60 min → Thu 2026-12-31 22:00 America\/Los_Angeles \(Fri 2027-01-01 06:00 UTC\), 60 min/v,
  );
  world.now = () => new Date("2026-12-22T12:00:00Z");
  assert.match(
    await ok("meeting", "set", "session", "--held", "yes"),
    /marked as held, but its day, Thu 2026-12-31, is still to come/v,
  );
  world.now = undefined;
  assert.match(
    await ok(
      "meeting",
      "question",
      "session",
      "first",
      "--goal",
      "Decide",
      "--owner",
      "me",
    ),
    /on "First\?", goal: "" → "Decide"\n {2}on "First\?", owner: nobody → Ada Park/v,
  );
  // The projects are listed with what they are about, and a project says
  // when it was last changed and by whom.
  assert.match(
    await ok("projects"),
    /Said back {2}\(.*\)\n {10}One line\. And more\./v,
  );
  assert.match(
    await ok("show", "said back"),
    /Last changed \d+ seconds ago, by you\./v,
  );

  // Notes: a line is put where it belongs, and a file's last line break
  // is not part of the text.
  await ok(
    "notes",
    "append",
    "said back",
    "--text",
    "Reading\n- First paper\n- Third paper\n\nDecisions\n- One",
  );
  const file = path.join(os.tmpdir(), `sri-cli-insert-${process.pid}.txt`);
  await fs.writeFile(file, "- Second paper\n");
  t.after(async () => fs.rm(file, {force: true}));
  await ok(
    "notes",
    "insert",
    "said back",
    "--after",
    "First paper",
    "--text-file",
    file,
  );
  await ok(
    "notes",
    "insert",
    "said back",
    "--before",
    "Decisions",
    "--text",
    "Open\n- Nothing\n",
  );
  await ok(
    "notes",
    "insert",
    "said back",
    "--after",
    "- One",
    "--text",
    "- Two",
  );
  assert.equal(
    await ok("notes", "show", "said back"),
    "Reading\n- First paper\n- Second paper\n- Third paper\n\nOpen\n- Nothing\n\nDecisions\n- One\n- Two\n",
  );
  const twice = await sri(
    "notes",
    "insert",
    "said back",
    "--after",
    "paper",
    "--text",
    "x",
  );
  assert.match(twice.stderr, /in the notes 3 times/v);
  const replaced = await ok(
    "notes",
    "replace",
    "said back",
    "--old",
    "- Nothing\n",
    "--new",
    "",
  );
  assert.match(replaced, /notes - - Nothing/v);
  // What "notes show" prints goes back in as it was.
  const shown = await ok("notes", "show", "said back");
  await fs.writeFile(file, shown);
  await ok("notes", "set", "said back", "--text-file", file);
  assert.equal(await ok("notes", "show", "said back"), shown);
});

test("lists, a check of the day of the week, and the agent's own record", async (t) => {
  const {sri, ok, json} = await agent(t);
  await json("project", "new", "Listed", "--description", "About lists.");
  await ok("step", "add", "listed", "One", "Two");
  await ok("step", "done", "one");
  await ok("question", "add", "listed", "Answered?", "--person", "me");
  await ok("question", "add", "listed", "Open?");
  await ok(
    "answer",
    "add",
    "answered",
    "--text",
    "Yes.",
    "--summary",
    "Covered: all of it",
    "--verdict",
    "letter",
  );
  // Each kind alone, in one project or in all.
  assert.match(
    await ok("step", "list", "listed"),
    /Listed \(\w{8}\):\n {2}\[x\] \w{8} {2}One\n {2}\[ \] \w{8} {2}Two/v,
  );
  const questions = await ok("question", "list");
  assert.match(
    questions,
    /Answered\? {2}\(1 answer, best: solved according to the letter, spirit unclear; working on it: Ada Park\)/v,
  );
  assert.match(questions, /Open\? {2}\(no answer\)/v);
  const open = await ok("question", "list", "listed", "--unanswered");
  assert.match(open, /1 question without an answer/v);
  assert.doesNotMatch(open, /Answered\?/v);
  // An answer's key points stand apart from its text.
  assert.match(
    await ok("question", "show", "answered"),
    /Key points:\nCovered: all of it\n\nYes\./v,
  );

  // "Thursday the 8th" when the 8th is a Friday: refused, with the days
  // that are Thursdays, and nothing is planned.
  const wrong = await sri(
    "meeting",
    "add",
    "listed",
    "Session",
    "--date",
    "2027-01-08",
    "--weekday",
    "Thursday",
    "--time",
    "17:00",
    "--zone",
    "Europe/Berlin",
  );
  assert.equal(wrong.code, 1);
  assert.match(
    wrong.stderr,
    /2027-01-08 is a Fri, not a Thu\. Nothing was changed\.\nThe Thu before it is Thu 2027-01-07, the one after it Thu 2027-01-14\./v,
  );
  assert.match(await ok("meeting", "list", "listed"), /0 meetings/v);
  const planned = await ok(
    "meeting",
    "add",
    "listed",
    "Session",
    "--date",
    "2027-01-07",
    "--weekday",
    "thu",
    "--time",
    "17:00",
    "--zone",
    "Europe/Berlin",
    "--person",
    "Noor Haddad=Lead",
    "--question",
    "open",
  );
  // Someone in the meeting who is not in the project is pointed out.
  assert.match(planned, /Note: Noor Haddad is not in the project/v);
  assert.doesNotMatch(planned, /Note: Ada Park/v);
  // The same moment said in another zone is said to be the same moment.
  const same = await ok(
    "meeting",
    "set",
    "session",
    "--time",
    "16:00",
    "--zone",
    "Europe/London",
    "--weekday",
    "thu",
  );
  assert.match(same, /the same moment as before, said in another time zone/v);
  assert.match(
    await ok("meeting", "list", "--coming"),
    /Thu 2027-01-07 16:00 Europe\/London \(16:00 UTC\), 60 min {2}Session {2}\(to come, 1 question, not in Google Calendar\)/v,
  );
  // A question newly on a meeting says what it was given there.
  assert.match(
    await ok(
      "meeting",
      "question",
      "session",
      "answered",
      "--goal",
      "Close it",
      "--owner",
      "me",
    ),
    /now about the question "Answered\?"; goal: "Close it"; owner: "Ada Park"/v,
  );

  // What was asked for and was so already is said, and a description is
  // added to as it stands.
  const again = await ok(
    "question",
    "set",
    "open",
    "--asked-by",
    "Noor Haddad",
    "--sent-to",
    "swarm",
  );
  assert.doesNotMatch(again, /was so already/v);
  assert.match(
    await ok(
      "question",
      "set",
      "open",
      "--asked-by",
      "Noor Haddad",
      "--sent-to",
      "anthropic",
    ),
    /sent to: our swarm → Anthropic\n {2}\(was so already: asked by\)/v,
  );
  assert.match(
    await ok(
      "project",
      "set",
      "listed",
      "--append-description",
      "Meets Thursdays.",
    ),
    /description: "About lists\." → "About lists\. Meets Thursdays\."/v,
  );

  // A meeting about one question takes what it is to reach on it at once;
  // about two, that is said for each afterwards.
  const direct = await ok(
    "meeting",
    "add",
    "listed",
    "Direct",
    "--question",
    "open",
    "--goal",
    "Agree the outline",
    "--owner",
    "Noor Haddad",
    "--tried",
    "Reading it twice",
  );
  assert.match(
    direct,
    /on "Open\?": goal "Agree the outline"; owner "Noor Haddad"; tried already "Reading it twice"/v,
  );
  assert.doesNotMatch(direct, /sri meeting question MEETING QUESTION/v);
  const shown = await ok("meeting", "show", "direct");
  assert.match(shown, /Goal: Agree the outline\n {3}Owner: Noor Haddad/v);
  const two = await sri(
    "meeting",
    "add",
    "listed",
    "Two",
    "--question",
    "open",
    "--question",
    "answered",
    "--goal",
    "x",
  );
  assert.match(two.stderr, /needs exactly one --question; this has 2/v);
  // Who in a meeting does not see it, and a meeting held before its day.
  assert.match(
    await ok("meeting", "show", "session"),
    /Noor Haddad \(Lead\) \[not in the project: does not see this meeting\]/v,
  );
  await ok("meeting", "set", "session", "--held", "yes");
  assert.match(
    await ok("meeting", "list", "listed"),
    /Session {2}\(marked held, though its day is still to come, 2 questions/v,
  );
  assert.match(
    await ok("step", "edit", "two", "Two, reworded"),
    /now reads "Two, reworded" \(it read "Two"\)/v,
  );
  // Something that is nowhere is not answered with a list of everything.
  await json("project", "new", "Another");
  const nowhere = await sri("step", "done", "no such step");
  assert.match(
    nowhere.stderr,
    /No next step matches "no such step" in any of your projects\.\nSee what there is with: sri step list/v,
  );

  // The agent's own record: what it changed, as it was told at the time,
  // and nothing of what it only read.
  const log = await ok("log", "listed");
  assert.match(log, /What this agent changed in "Listed", from this machine:/v);
  assert.match(log, /UTC {2}Made the project "Listed"/v);
  assert.match(
    log,
    /UTC {2}Ticked the next step \w{8} "One"\.\n {4}next step ticked: One/v,
  );
  assert.match(
    log,
    /UTC {2}Added 2 next steps to "Listed":\n {4}next step added: One\n {4}next step added: Two/v,
  );
  assert.match(log, /new: question "Answered\?"; working on it: Ada Park/v);
  assert.match(
    log,
    /UTC {2}Changed the question \w{8} "Open\?":\n {4}sent to: our swarm → Anthropic\n/v,
  );
  // New things are written down with what they say, and none of the
  // advice a command gives the agent is.
  assert.match(
    log,
    /new: answer to "Answered\?": "Yes\."; key points "Covered: all of it"; verdict solved according to the letter/v,
  );
  assert.match(
    log,
    /new: meeting "Session", Thu 2027-01-07 17:00 Europe\/Berlin \(16:00 UTC\), 60 min, with Ada Park, Noor Haddad \(Lead\); on "Open\?"/v,
  );
  assert.doesNotMatch(log, /Note:|Google Calendar|sri member add/v);
  assert.doesNotMatch(log, /without an answer|Key points/v);
  assert.equal((await json("log", "--last", "2")).changes.length, 2);
  // Every command that takes something away has a page that says what
  // comes back.
  assert.match(await ok("help", "restore"), /What does not: a file/v);
  assert.match(await ok("help", "log"), /for the report to the\nperson/v);
});

test("signing in goes through the person, in two steps", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-test-"));
  t.after(async () => fs.rm(home, {recursive: true, force: true}));
  let sent = false;
  const asked = [];
  const world = {
    home,
    environ: {},
    hostname: "a box!",
    sleep: async () => {
      sent = true;
    },
    async request(method, address, body, token) {
      asked.push([method, address, body, token]);
      switch (address) {
        case "/health": {
          return {status: 200, body: {ok: true, projects: true, agents: true}};
        }

        case "/auth/start": {
          return {
            status: 200,
            body: {
              code: `I am letting "${body.agent}" in. Code: abc`,
              agent: body.agent,
              bot_name: "Overlay Bot",
              bot_url: "https://chat.invalid/#narrow/dm/900-bot",
              expires_in: 600,
            },
          };
        }

        case "/auth/finish": {
          return sent
            ? {
                status: 200,
                body: {token: "secret", user_id: 12, agent: "Claude on a-box-"},
              }
            : {
                status: 404,
                body: {detail: "the bot has not received the sign-in code yet"},
              };
        }

        case "/people": {
          return {status: 200, body: {people: zulip}};
        }

        default: {
          return {status: token === "secret" ? 200 : 401, body: {projects: []}};
        }
      }
    },
  };
  const before = await run(["projects"], world);
  assert.match(before.stderr, /Not signed in[\s\S]*sri login/);
  const early = await run(["login", "--finish"], world);
  assert.match(early.stderr, /No sign-in is under way/);
  const begun = await run(
    ["login", "--service", "https://overlay.invalid/x"],
    world,
  );
  assert.equal(begun.code, 0, begun.stderr);
  assert.match(
    begun.stdout,
    /direct message to Overlay Bot in Zulip \(https:\/\/chat\.invalid\/#narrow\/dm\/900-bot\), within 10 minutes/,
  );
  assert.match(
    begun.stdout,
    /\n {4}I am letting "Claude on a-box-" in\. Code: abc\n/,
  );
  // Not sent yet: it says what to do again, and can be finished later.
  const waiting = await run(["login", "--finish", "--wait", "0"], world);
  assert.equal(waiting.code, 1);
  assert.match(
    waiting.stderr,
    /has not received the sentence yet[\s\S]*Code: abc/,
  );
  const finished = await run(["login", "--finish"], world);
  assert.equal(finished.code, 0, finished.stderr);
  assert.match(
    finished.stdout,
    /Signed in as Noor Haddad \(Zulip number 12\), as their agent "Claude on a-box-"/,
  );
  // The token is kept for the owner of the folder alone, and is sent from then on.
  const file = path.join(home, "session.json");
  assert.equal((await fs.stat(file)).mode & 0o077, 0);
  assert.equal(
    JSON.parse(await fs.readFile(file, "utf8")).service,
    "https://overlay.invalid/x",
  );
  assert.match(
    (await run(["projects"], world)).stdout,
    /No shared project yet/,
  );
  assert.equal(asked.at(-1)[3], "secret");
  await run(["logout"], world);
  assert.match((await run(["projects"], world)).stderr, /Not signed in/);
});

test("the service is reached at an address or at a socket", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-sock-"));
  t.after(async () => fs.rm(directory, {recursive: true, force: true}));
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (part) => {
      body += part;
    });
    request.on("end", () => {
      seen.push([
        request.method,
        request.url,
        request.headers.authorization,
        body,
      ]);
      response.writeHead(request.url === "/base/missing" ? 404 : 200, {
        "Content-Type": "application/json",
      });
      response.end(JSON.stringify({detail: "said", url: request.url}));
    });
  });
  const socket = path.join(directory, "s.sock");
  await new Promise((resolve) => {
    server.listen(socket, resolve);
  });
  t.after(() => server.close());
  const viaSocket = await transport(`unix:${socket}`, {})(
    "POST",
    "/projects?x=1",
    {a: "ü"},
    "tok",
  );
  assert.deepEqual(viaSocket.body, {detail: "said", url: "/projects?x=1"});
  assert.deepEqual(seen[0], [
    "POST",
    "/projects?x=1",
    "Bearer tok",
    '{"a":"ü"}',
  ]);
  const web = http.createServer((request, response) => {
    seen.push([request.method, request.url]);
    response.writeHead(request.url === "/base/missing" ? 404 : 200);
    response.end(request.url === "/base/text" ? "not json" : "{}");
  });
  await new Promise((resolve) => {
    web.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => web.close());
  const ask = transport(`http://127.0.0.1:${web.address().port}/base/`, {
    HTTPS_PROXY: "http://proxy.invalid:1",
  });
  assert.equal((await ask("GET", "/missing")).status, 404);
  assert.deepEqual(seen.at(-1), ["GET", "/base/missing"]);
  const plain = await ask("GET", "/text");
  assert.equal(plain.body, undefined);
  assert.equal(plain.text, "not json");
});

test("an HTTPS service is reached through the proxy the environment names", async (t) => {
  // A proxy that lets the tunnel be made and then looks at what comes
  // through it: the beginning of a TLS conversation, and nothing asked of
  // the name service for a host that does not exist.
  const seen = [];
  const proxy = http.createServer();
  proxy.on("connect", (request, socket) => {
    seen.push([request.url, request.headers["proxy-authorization"]]);
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    socket.once("data", (first) => {
      seen.push(first[0]);
      socket.destroy();
    });
  });
  await new Promise((resolve) => {
    proxy.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => proxy.close());
  const environ = {
    HTTPS_PROXY: `http://agent:s%3Acret@127.0.0.1:${proxy.address().port}`,
    NO_PROXY: "localhost,.internal.invalid",
  };
  await assert.rejects(
    transport("https://service.invalid/overlay", environ)("GET", "/health"),
    (error) => !/ENOTFOUND|EAI_AGAIN/v.test(String(error.message)),
  );
  assert.deepEqual(seen, [
    [
      "service.invalid:443",
      `Basic ${Buffer.from("agent:s:cret").toString("base64")}`,
    ],
    0x16, // A TLS handshake record.
  ]);
  // A host the environment says to reach directly is not sent to the proxy.
  await assert.rejects(
    transport("https://box.internal.invalid", environ)("GET", "/health"),
    /ENOTFOUND|EAI_AGAIN/v,
  );
  assert.equal(seen.length, 2);
  // A proxy that refuses says so in words.
  const refusing = http.createServer();
  refusing.on("connect", (request, socket) => {
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise((resolve) => {
    refusing.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => refusing.close());
  await assert.rejects(
    transport("https://service.invalid", {
      https_proxy: `http://127.0.0.1:${refusing.address().port}`,
    })("GET", "/health"),
    /the proxy \(127\.0\.0\.1:\d+\) refused the way to service\.invalid: 403/v,
  );
});

test("the app and the agent work in one project at the same time", async (t) => {
  // The person's computer: a library that shares a project, as the window
  // keeps it up to date (see tests/sri-share.test.mjs).
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-app-"));
  t.after(async () => fs.rm(directory, {recursive: true, force: true}));
  const store = new SriStore(directory);
  store.act({
    type: "sync-people",
    me: 11,
    people: zulip.map((one) => ({
      zulipId: one.user_id,
      name: one.name,
      email: `user${one.user_id}@zulip.invalid`,
    })),
  });
  const share = new SriShare(store);
  const {service, ok, json} = await agent(t);
  store.act({type: "create-project", title: "Together", description: ""});
  const [{id}] = store.read().projects;
  service.request(11, "POST", "/projects", {id});
  share.begin(id);
  const sync = () => {
    const pulled = service.request(
      11,
      "GET",
      `/projects/${id}?since=${share.revs()[id] ?? 0}`,
    );
    let step = share.pulled(id, pulled.body);
    for (let round = 0; round < 4 && step.changes.length > 0; round++) {
      const sent = step.changes;
      const pushed = service.request(11, "POST", `/projects/${id}/docs`, {
        changes: sent,
      });
      step = share.pushed(id, sent, pushed.body);
    }
  };

  const project = () => store.read().projects[0];
  const save = (changes) => {
    const {title, description, notes, tasks} = project();
    store.act({
      type: "save-project",
      id,
      title,
      description,
      notes,
      tasks,
      ...changes,
    });
  };

  save({notes: "The person's first line."});
  store.act({type: "ask", text: "Theirs?", detail: "", projectId: id});
  sync();

  // The agent works on what the app shared...
  await ok("step", "add", "together", "From the agent");
  await ok("notes", "append", "together", "--text", "The agent's line.");
  const question = await json("question", "add", "together", "The agent's?");
  await ok("answer", "add", "theirs", "--text", "An answer from the agent.");
  const meeting = await json(
    "meeting",
    "add",
    "together",
    "Sync",
    "--question",
    "theirs",
  );
  // ...while the person, who has not seen any of it yet, adds a step, ticks
  // nothing, and asks another question.
  save({
    tasks: [
      ...project().tasks,
      {
        id: "99999999-9999-4999-8999-999999999999",
        text: "From the person",
        done: false,
      },
    ],
  });
  store.act({type: "ask", text: "Also theirs?", detail: "", projectId: id});
  sync();

  const library = store.read();
  assert.deepEqual(
    library.projects[0].tasks.map((step) => step.text).toSorted(),
    ["From the agent", "From the person"],
  );
  assert.equal(
    library.projects[0].notes,
    "The person's first line.\nThe agent's line.",
  );
  assert.deepEqual(library.questions.map((one) => one.text).toSorted(), [
    "Also theirs?",
    "The agent's?",
    "Theirs?",
  ]);
  assert.equal(library.answers[0].text, "An answer from the agent.");
  assert.equal(library.plans[0].id, meeting.id);
  // The person is in the meeting their agent planned, as themselves.
  assert.deepEqual(
    library.plans[0].people.map((one) => one.personId),
    [library.me],
  );
  // And the agent sees what the person did, at its next command.
  const shown = await ok("show", "together");
  assert.match(shown, /From the person/);
  assert.match(shown, /Also theirs\?/);
  // The person ticks the agent's step; the agent renames theirs: both hold.
  save({
    tasks: project().tasks.map((step) =>
      step.text === "From the agent" ? {...step, done: true} : step,
    ),
  });
  await ok("step", "edit", "from the person", "From the person, renamed");
  sync();
  assert.deepEqual(
    store
      .read()
      .projects[0].tasks.map((step) => [step.text, step.done])
      .toSorted(),
    [
      ["From the agent", true],
      ["From the person, renamed", false],
    ],
  );
  assert.match(await ok("show", "together"), /\[x\] \w{8} {2}From the agent/);
  assert.ok(question.id);
});

test("everything else in the person's SRI, and the app acting for the agent", async (t) => {
  // The person's computer, with the library, and its app bringing things
  // up to date as the window does.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-all-"));
  t.after(async () => fs.rm(directory, {recursive: true, force: true}));
  const store = new SriStore(directory);
  store.act({
    type: "sync-people",
    me: 11,
    people: zulip.map((one) => ({
      zulipId: one.user_id,
      name: one.name,
      email: `user${one.user_id}@zulip.invalid`,
    })),
  });
  const share = new SriShare(store);
  const {service, world, sri, ok, json} = await agent(t);
  const library = () => store.read();
  store.act({type: "create-project", title: "Mine alone", description: ""});
  const [project] = library().projects;
  store.act({type: "ask", text: "In no project?", detail: "", projectId: null});
  store.act({
    type: "save-event",
    id: null,
    label: "Retreat",
    date: "2027-02-01",
    end: "2027-02-05",
    place: "Lisbon",
    detail: "Bring slides.",
  });
  store.change((draft) => {
    draft.papers.push({
      id: "88888888-8888-4888-8888-888888888888",
      title: "Toy models",
      fileName: "toy.pdf",
      size: 1000,
      tags: ["sae"],
      projectId: null,
      createdAt: new Date().toISOString(),
      openedAt: null,
      kind: null,
      description: "",
      ofAnswer: false,
    });
  });
  share.held = () => [
    {
      id: "2026-12-20 weekly",
      title: "Weekly sync",
      start: "2026-12-20T15:00:00Z",
      status: "prepared",
      participants: ["Ada Park", "Noor Haddad"],
      research: null,
      problem: "",
      notes: "- Ship the sweep.",
      notesShared: false,
      approved: false,
      censored: [
        {
          id: 1,
          quote: "my salary is low",
          category: "personal",
          whole: false,
          removed: true,
        },
        {
          id: 2,
          quote: "the reviewer was rude",
          category: "third party",
          whole: true,
          removed: false,
        },
      ],
      approvable: true,
      reason: "",
      reviewer: "",
      locked: false,
      sriUrl: null,
      brief: {
        inShort: "The sweep ships.",
        decisions: [{text: "Ship the sweep", from: 1}],
        actions: [{owner: "Noor", task: "Run it", due: "Friday", from: 0}],
        questions: [],
        discussion: [],
      },
      driveUrl: null,
      transcript: "Ada: shall we ship?\nNoor: yes.",
      transcriptShared: null,
    },
  ];
  const sync = (id) => {
    const pulled = service.request(
      11,
      "GET",
      `/projects/${id}?since=${share.revs()[id] ?? 0}`,
    );
    if (pulled.status !== 200) {
      return; // Deleted, or not the person's any more.
    }

    let step = share.pulled(id, pulled.body);
    for (let round = 0; round < 4 && step.changes.length > 0; round++) {
      const sent = step.changes;
      const pushed = service.request(11, "POST", `/projects/${id}/docs`, {
        changes: sent,
      });
      step = share.pushed(id, sent, pushed.body);
    }
  };

  // Until the person says so, the agent has shared projects and no more.
  assert.match(await ok("whoami"), /nothing else of their SRI/v);
  assert.match(await ok("projects"), /Only shared projects are listed/v);
  const unseen = await sri("event", "list");
  assert.match(
    unseen.stderr,
    /have not let their agents see the rest[\s\S]*Everything in my SRI/v,
  );

  // The person switches it on: the app keeps the library's place and the
  // project that is theirs alone on the service.
  store.act({type: "agents", see: true, act: false});
  const {space} = library().agents;
  service.request(11, "POST", "/projects", {id: space});
  share.begin(space);
  service.request(11, "POST", "/projects", {id: project.id});
  share.begin(project.id);
  const app = () => {
    sync(space);
    sync(project.id);
  };

  app();
  const fresh = await agent(t, {service});
  assert.match(
    await fresh.ok("whoami"),
    /You see everything in their SRI[\s\S]*does not act for you/v,
  );
  const listed = await fresh.ok("projects");
  assert.match(listed, /Mine alone/v);
  assert.doesNotMatch(listed, /no project {2}\(/v);
  assert.match(
    listed,
    /Outside projects: 1 event, no sprint, 1 question, 1 artifact, 1 meeting held/v,
  );

  // Events and the sprint.
  assert.match(
    await fresh.ok("events"),
    /Mon 2027-02-01 to Fri 2027-02-05 {2}Retreat, Lisbon\nNo sprint is set\./v,
  );
  await fresh.ok(
    "event",
    "add",
    "Deadline",
    "--date",
    "2027-03-01",
    "--detail",
    "Abstracts.",
  );
  assert.match(
    await fresh.ok(
      "event",
      "set",
      "retreat",
      "--place",
      "Porto",
      "--end",
      "2027-02-06",
    ),
    /last day: Fri 2027-02-05 → Sat 2027-02-06\n {2}place: "Lisbon" → "Porto"/v,
  );
  const wrongDay = await fresh.sri(
    "event",
    "add",
    "Report",
    "--date",
    "2027-01-31",
    "--weekday",
    "friday",
  );
  assert.match(wrongDay.stderr, /2027-01-31 is a Sun, not a Fri/v);
  const badEvent = await fresh.sri(
    "event",
    "set",
    "retreat",
    "--end",
    "2027-01-01",
  );
  assert.match(badEvent.stderr, /ends on or after the day it starts/v);
  await fresh.ok(
    "sprint",
    "set",
    "--label",
    "Sprint 4",
    "--start",
    "2027-01-04",
    "--end",
    "2027-01-29",
  );
  assert.match(
    await fresh.ok("sprint"),
    /Sprint 4, Mon 2027-01-04 to Fri 2027-01-29/v,
  );
  // A question in no project, and an answer to the one that was there.
  await fresh.ok("question", "add", "none", "The agent's, outside?");
  await fresh.ok(
    "answer",
    "add",
    "in no project",
    "--text",
    "Answered outside.",
  );
  assert.match(
    await fresh.ok("question", "list", "none"),
    /no project \(\w{8}\): 2 questions\n {2}\w{8} {2}In no project\? {2}\(1 answer, no verdict\)/v,
  );
  // What is said about an artifact.
  assert.match(
    await fresh.ok("artifacts"),
    /Toy models {2}\(toy\.pdf; kind not said; in no project; tags: sae\)/v,
  );
  assert.match(
    await fresh.ok(
      "artifact",
      "set",
      "toy",
      "--kind",
      "context",
      "--project",
      "mine alone",
      "--description",
      "The superposition paper.",
      "--tags",
      "sae, toy",
    ),
    /tag added: toy\n {2}kind: not said → context/v,
  );
  assert.match(
    await fresh.ok("artifact", "show", "toy"),
    /Its file: 1000 bytes, added \d{4}-\d\d-\d\d \(sri artifact get 88888888/v,
  );
  // Its file: not there until the app has sent it; then saved here, and
  // not over a file that is there.
  const early = await fresh.sri("artifact", "get", "toy");
  assert.match(early.stderr, /is not on the service yet/v);
  const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2, 250, 251, 252]);
  service.request(
    11,
    "PUT",
    `/projects/${space}/files/88888888-8888-4888-8888-888888888888`,
    pdf,
  );
  const out = path.join(directory, "fetched", "toy.pdf");
  assert.match(
    await fresh.ok("artifact", "get", "toy", "--out", out),
    /Saved the file of "Toy models" to .*toy\.pdf \(10 bytes\)/v,
  );
  assert.deepEqual(await fs.readFile(out), pdf);
  const again = await fresh.sri("artifact", "get", "toy", "--out", out);
  assert.match(again.stderr, /is there already/v);
  await fresh.ok("artifact", "get", "toy", "--out", out, "--force");
  // A meeting that was held: its brief, notes and what was said.
  assert.match(
    await fresh.ok("held", "list"),
    /2026-12-20 15:00 UTC {2}Weekly sync {2}\(prepared; research or private: not decided; 2 people\)/v,
  );
  const shown = await fresh.ok("held", "show", "weekly");
  for (const words of [
    "## In short\nThe sweep ships.",
    "- Ship the sweep",
    "- Noor: Run it (by Friday)",
    "## Notes (private)\n- Ship the sweep.",
  ]) {
    assert.ok(shown.includes(words), `${words}\n---\n${shown}`);
  }

  assert.equal(
    await fresh.ok("held", "transcript", "weekly"),
    "Ada: shall we ship?\nNoor: yes.\n",
  );
  const noShared = await fresh.sri("held", "transcript", "weekly", "--shared");
  assert.match(noShared.stderr, /no version that may be shared/v);

  // The app is opened again: what the agent changed is in the library.
  app();
  assert.deepEqual(
    library()
      .events.map((one) => [one.label, one.place, one.end])
      .toSorted(),
    [
      ["Deadline", "", null],
      ["Retreat", "Porto", "2027-02-06"],
    ],
  );
  assert.equal(library().schedule.sprint.label, "Sprint 4");
  assert.deepEqual(
    library()
      .questions.filter((one) => one.projectId === null)
      .map((one) => one.text)
      .toSorted(),
    ["In no project?", "The agent's, outside?"],
  );
  assert.equal(library().answers[0].text, "Answered outside.");
  assert.deepEqual(
    [
      library().papers[0].kind,
      library().papers[0].projectId,
      library().papers[0].tags,
      library().papers[0].description,
    ],
    ["context", project.id, ["sae", "toy"], "The superposition paper."],
  );
  // And what the person changes meanwhile is news to the agent.
  store.act({
    type: "ask",
    text: "Theirs, outside?",
    detail: "",
    projectId: null,
  });
  app();
  const news = await fresh.ok("changes", "library");
  assert.match(
    news,
    /New: question \w{8} "Theirs, outside\?" \(by Ada Park, in the app/v,
  );
  assert.doesNotMatch(news, /Deadline|space|transcript/v);

  // What only the app can do. Not allowed yet: said before anything is asked.
  await fresh.ok(
    "meeting",
    "add",
    "mine alone",
    "Sync",
    "--date",
    "2027-01-07",
    "--time",
    "16:00",
    "--zone",
    "Europe/London",
  );
  const notAllowed = await fresh.sri("meeting", "calendar", "sync");
  assert.match(
    notAllowed.stderr,
    /they have not let agents act through it[\s\S]*Let them act through this app/v,
  );
  store.act({type: "agents", see: true, act: true});
  app();
  // The app is closed: the request waits, and the agent is told so.
  const later = await agent(t, {service});
  later.world.sleep = async () => {};
  const waiting = await later.ok("meeting", "calendar", "sync", "--wait", "0");
  assert.match(
    waiting,
    /asked of the app \(request \w{8}\), and not done yet/v,
  );
  assert.match(
    await later.ok("requests"),
    /Putting "Sync" in Google Calendar and inviting {2}\[asked by Claude in a test\] {2}asked/v,
  );
  // The app opens and does it; asked again, the agent learns how it went.
  const carryOut = () => {
    app();
    for (const {id, request} of share.requests()) {
      if (request.do === "add-artifact") {
        // As the app does: the file is taken into the library under an id
        // of its own, sent back under that id, and the upload removed.
        const {upload, fileName, title, kind, answer} = request.args;
        const bytes = service.request(
          11,
          "GET",
          `/projects/${space}/files/${upload}`,
        ).bytes;
        const id = crypto.randomUUID();
        store.change((draft) => {
          draft.papers.push({
            id,
            title: title ?? fileName,
            fileName: `${id}${path.extname(fileName)}`,
            size: bytes.length,
            tags: [],
            projectId: null,
            createdAt: new Date().toISOString(),
            openedAt: null,
            kind: kind ?? null,
            description: "",
            ofAnswer: answer !== undefined,
          });
          if (answer !== undefined) {
            draft.answers.find((one) => one.id === answer).paperId = id;
          }
        });
        service.request(11, "PUT", `/projects/${space}/files/${id}`, bytes);
        service.request(11, "DELETE", `/projects/${space}/files/${upload}`);
      }

      if (request.do === "act") {
        store.act(request.args.action);
      }

      if (request.do === "delete-project") {
        // As the app's Delete does for a project that is the person's alone.
        service.request(
          11,
          "PUT",
          `/projects/${request.args.project}/members/11`,
          {role: null},
        );
      }

      share.answer(id, {
        ...request,
        state: request.do === "post-meeting" ? "refused" : "done",
        result:
          request.do === "calendar"
            ? "In Google Calendar. Google tells those invited."
            : request.do === "delete-project"
              ? "Project deleted."
              : request.do === "add-artifact"
                ? "Added as an artifact."
                : request.do === "held"
                  ? `The app did: ${request.args.what}${request.args.passage === undefined ? "" : ` ${request.args.passage}`}, asked by ${request.by}.`
                  : request.do === "act"
                    ? "Artifact removed."
                    : "Not this.",
        doneAt: new Date().toISOString(),
      });
    }

    app();
  };

  carryOut();
  assert.match(
    await later.ok("request", "show", "calendar"),
    /done, .* UTC: In Google Calendar\. Google tells those invited\./v,
  );
  // With the app open, the answer comes while the tool waits.
  const open = await agent(t, {service});
  open.world.sleep = async () => carryOut();
  assert.match(
    await open.ok("meeting", "calendar", "sync"),
    /Putting "Sync" in Google Calendar and inviting: done by the app\. In Google Calendar\./v,
  );
  const nowhere = await open.sri("meeting", "post", "sync");
  assert.match(
    nowhere.stderr,
    /has no Zulip channel, so there is nowhere to post/v,
  );
  await open.ok(
    "project",
    "set",
    "mine alone",
    "--channel",
    "https://chat.invalid/#narrow/channel/5-mine",
  );
  const refused = await open.sri("meeting", "post", "sync");
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /the app refused\. Not this\./v);
  // What is coming up, in one list across projects and outside them.
  const coming = await open.ok("coming");
  assert.match(
    coming,
    /Thu 2027-01-07 16:00 Europe\/London \(16:00 UTC\), 60 min {2}Sync {2}\(meeting \w{8} in "Mine alone", not in Google Calendar\)/v,
  );
  assert.match(
    coming,
    /Mon 2027-01-04 to Fri 2027-01-29 {2}Sprint 4 {2}\(the sprint\)/v,
  );
  assert.match(coming, /Mon 2027-03-01 {2}Deadline/v);
  // A request says which agent asked, and a meeting is not posted where
  // its project has no channel.
  assert.match(await open.ok("requests"), /\[asked by Claude in a test\]/v);
  // A file of this machine becomes an artifact of the person's, and comes
  // back as it went.
  const notes = path.join(directory, "Sweep notes.md");
  await fs.writeFile(notes, "# Sweep\n\nWidth 65k is dead by 11%.\n");
  assert.match(
    await open.ok(
      "artifact",
      "add",
      notes,
      "--title",
      "Sweep notes",
      "--kind",
      "own",
    ),
    /Adding Sweep notes\.md \(35 bytes\) to the person's artifacts: done by the app\. Added as an artifact\./v,
  );
  assert.match(
    await open.ok("artifacts"),
    /Sweep notes {2}\(.*\.md; self-made; in no project\)/v,
  );
  const back = path.join(directory, "back.md");
  await open.ok("artifact", "get", "sweep notes", "--out", back);
  assert.equal(
    await fs.readFile(back, "utf8"),
    "# Sweep\n\nWidth 65k is dead by 11%.\n",
  );
  const exe = path.join(directory, "tool.exe");
  await fs.writeFile(exe, "x");
  const refusedKind = await open.sri("artifact", "add", exe);
  assert.match(refusedKind.stderr, /SRI keeps documents, data and figures/v);
  // Removed only when said twice, and its file is kept here first.
  const unsureFile = await open.sri("artifact", "rm", "sweep notes");
  assert.match(unsureFile.stderr, /say it again with --yes/v);
  const gone = await open.ok("artifact", "rm", "sweep notes", "--yes");
  const keptAt = /Its file is kept at (?<file>\S+)\./v.exec(gone).groups.file;
  assert.equal(
    await fs.readFile(keptAt, "utf8"),
    "# Sweep\n\nWidth 65k is dead by 11%.\n",
  );
  assert.doesNotMatch(await open.ok("artifacts"), /Sweep notes/v);
  // An answer's own file: attached, and fetched.
  await open.ok("answer", "attach", "in no project", notes);
  const answerFile = path.join(directory, "answer.md");
  assert.match(
    await open.ok("answer", "file", "in no project", "--out", answerFile),
    /Saved the answer's file/v,
  );
  assert.equal((await fs.readFile(answerFile, "utf8")).length, 35);
  // An answer says that it has a file; and a copy of an artifact can be one.
  assert.match(
    await open.ok("question", "show", "in no project"),
    /Its file: .*, 35 bytes \(sri answer file \w{8}/v,
  );
  await open.ok("artifact", "add", notes, "--title", "Kept notes");
  assert.match(
    await open.ok(
      "answer",
      "attach",
      "in no project",
      "--artifact",
      "kept notes",
    ),
    /Attaching Kept notes\.md \(35 bytes\) to the answer/v,
  );
  const neither = await open.sri("answer", "attach", "in no project");
  assert.match(neither.stderr, /Say which file/v);

  // The review of a research meeting's shared notes: what is marked, and
  // each step of it asked of the app in the agent's name.
  const review = await open.ok("held", "show", "weekly");
  assert.doesNotMatch(review, /Review of what is shared/v);
  share.held = (
    (before) => () =>
      before().map((one) => ({...one, research: true}))
  )(share.held);
  app();
  const underReview = await (
    await agent(t, {service})
  ).ok("held", "show", "weekly");
  for (const words of [
    "## Review of what is shared",
    '  1. taken out [personal]: "my salary is low"',
    '  2. kept (the whole turn) [third party]: "the reviewer was rude"',
    "Not approved yet; it can be: sri held set MEETING --approve",
  ]) {
    assert.ok(underReview.includes(words), `${words}\n---\n${underReview}`);
  }

  assert.match(
    await open.ok("held", "set", "weekly", "--remove", "2"),
    /Taking out passage 2 of the held meeting "Weekly sync": done by the app\. The app did: remove 2, asked by Claude in a test\./v,
  );
  assert.match(
    await open.ok("held", "set", "weekly", "--approve"),
    /Approving the shared notes of the held meeting "Weekly sync": done by the app\. The app did: approve/v,
  );
  assert.match(
    await open.ok("held", "set", "weekly", "--collection"),
    /Adding the approved notes of "Weekly sync" to the collection: done by the app/v,
  );
  const two = await open.sri("held", "set", "weekly", "--approve", "--drive");
  assert.match(two.stderr, /Say one thing/v);
  // Deleting a project is asked for twice over.
  const unsure = await open.sri("project", "delete", "mine alone");
  assert.match(unsure.stderr, /say it again with --yes/v);
  // Deleted by the app, it is said what it held, and it can be made again.
  const deleted = await open.ok("project", "delete", "mine alone", "--yes");
  assert.match(
    deleted,
    /Deleting the project "Mine alone": done by the app\. Project deleted\.\nIt held 0 next steps, 0 questions, 0 answers, 1 meeting, 0 lines of notes\.\nTo put it back: sri restore \w{8}/v,
  );
  assert.ok(!service.projects.has(project.id));
  assert.doesNotMatch(await open.ok("projects"), /Mine alone/v);
  assert.match(
    await open.ok("restore", "mine alone"),
    /Put back the project "Mine alone" with all it held/v,
  );
  assert.deepEqual(
    [...service.projects.get(project.id).members],
    [[11, "owner"]],
  );
  assert.match(
    await open.ok("show", "mine alone"),
    /## Meetings \(1\)\n\w{8} {2}Thu 2027-01-07/v,
  );
  assert.match(
    await open.ok("log"),
    /Putting "Sync" in Google Calendar and inviting: done by the app/v,
  );
  assert.match(
    await ok("help", "everything"),
    /Let them act through this app/v,
  );
});
