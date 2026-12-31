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
import {
  emptyLibrary,
  planTimes,
  seriesOf,
  sriFollowCardSchema,
  sriLibrarySchema,
} from "../app/common/sri.ts";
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

  // The meeting the agent planned is the person's, a plain one of no
  // series; and the step it ticked is done, with who said so.
  assert.equal(name(plan.ownerId), 11);
  assert.deepEqual(
    [plan.type, plan.series, plan.follow],
    ["plain", null, null],
  );
  assert.deepEqual(
    project.tasks.map((step) => [
      step.status,
      step.history.map((entry) => [entry.status, entry.by]),
    ]),
    [
      ["done", [["done", `Ada Park, through their agent ${agentName}`]]],
      ["open", []],
    ],
  );

  // And what the app would send back of it is what is there, to the
  // letter: the tool left nothing out that the app keeps of a next step or
  // of a meeting, and nothing in a form the app would rewrite.
  const back = sharedDocs(library, id);
  for (const doc of read.docs) {
    assert.deepEqual(back.get(`${doc.kind}/${doc.id}`), doc.body, doc.kind);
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

// The person's computer beside the agent: a library that keeps one project
// on the service, as the window keeps it up to date (`sync` is one round of
// that; see tests/sri-share.test.mjs).
async function personsApp(t, service, title) {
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
  store.act({type: "create-project", title, description: ""});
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

  const person = (zulipId) =>
    store.read().people.find((one) => one.zulipId === zulipId);
  // A meeting as the app plans one, with its day and time.
  const plan = (name, date, time, more = {}) => {
    store.act({
      type: "plan-meeting",
      projectId: id,
      questionId: null,
      title: name,
      ...more,
    });
    const made = store.read().plans.at(-1);
    store.act({
      type: "save-plan",
      id: made.id,
      title: name,
      date,
      time,
      minutes: 60,
      zone: "Europe/Amsterdam",
    });
    return made.id;
  };

  return {store, id, sync, person, plan};
}

// Makes a meeting of the app the first of a sprint's series, a week apart:
// a kick-off, checkpoints and a round-off. A meeting that repeats is the
// same meeting again each time, so each is then given its type as on its
// own page in the app.
function sprintOf(store, first, count) {
  store.act({type: "plan-repeat", id: first, weeks: 1, count});
  const library = store.read();
  const all = seriesOf(
    library,
    library.plans.find((one) => one.id === first),
  );
  for (const [at, one] of all.entries()) {
    store.act({
      type: "save-plan",
      id: one.id,
      title: one.title,
      date: one.date,
      time: one.time,
      minutes: one.minutes,
      planType:
        at === 0
          ? "kickoff"
          : at === all.length - 1
            ? "roundoff"
            : "checkpoint",
    });
  }
}

// A document of a project as the service has it.
const onService = (service, id, kind, doc) =>
  service
    .request(11, "GET", `/projects/${id}`)
    .body.docs.find((one) => one.kind === kind && one.id === doc).body;

const signed = `Ada Park, through their agent ${agentName}`;

test("next steps are commitments: whose, by when, where they stand, and who said so", async (t) => {
  const {service, world, sri, ok, json} = await agent(t);
  world.now = () => new Date("2027-01-12T16:00:00Z");
  const {store, id, sync, person, plan} = await personsApp(
    t,
    service,
    "Sprint",
  );
  const kickoff = plan("Sprint sync", "2027-01-05", "15:00");
  sprintOf(store, kickoff, 3);
  const [, checkpoint] = store.read().plans.map((one) => one.id);
  sync();
  const elsewhere = await json("project", "new", "Other");
  const stray = await json("meeting", "add", "other", "Elsewhere");

  // Steps are added as someone's, with a day, out of a meeting.
  const added = await json(
    "step",
    "add",
    "sprint",
    "Run the sweep",
    "Write the probe",
    "--owner",
    "noor",
    "--due",
    "2027-01-11",
    "--meeting",
    kickoff,
  );
  const [sweep, probe] = added.steps;
  assert.deepEqual(
    [sweep.owner, sweep.planId, sweep.due, sweep.status, sweep.history],
    [{z: 12, n: "Noor Haddad"}, kickoff, "2027-01-11", "open", []],
  );
  const plain = await json("step", "add", "sprint", "Tidy up");
  // A meeting of another project is not one a step comes out of.
  const wrong = await sri("step", "add", "sprint", "X", "--meeting", stray.id);
  assert.equal(wrong.code, 1);
  assert.match(
    wrong.stderr,
    /The meeting "Elsewhere" is of the project "Other", not of "Sprint"/v,
  );
  assert.ok(elsewhere.id);

  // Where a step stands is set with who said so, and at which meeting.
  const risk = await ok(
    "step",
    "set",
    "run the sweep",
    "--status",
    "risk",
    "--at",
    checkpoint,
  );
  assert.match(
    risk,
    /Changed the next step \w{8} "Run the sweep"; it is at risk, due Mon 2027-01-11:\n {2}next step now at risk \(was open\): Run the sweep\n {2}recorded with the step: at risk, by Ada Park, through their agent Claude in a test, at the meeting "Sprint sync"/v,
  );
  assert.match(
    await ok(
      "step",
      "set",
      probe.id,
      "--status",
      "renegotiated",
      "--text",
      "Write the probe for layer 6",
      "--due",
      "2027-01-19",
      "--at",
      checkpoint,
    ),
    /next step reworded: "Write the probe" → "Write the probe for layer 6"\n {2}next step now renegotiated \(was open\)[^\n]*\n {2}next step due Tue 2027-01-19 \(was Mon 2027-01-11\)/v,
  );
  // Without a status, an owner, a day or other words are changed and no
  // record is kept; and a tick keeps the record in step.
  await ok("step", "set", "tidy up", "--owner", "me", "--due", "2027-01-15");
  await ok("step", "done", "tidy up");
  await ok("step", "undone", "tidy up");
  await ok("step", "done", "tidy up");
  assert.match(
    await ok("step", "set", "tidy up", "--status", "done"),
    /It was so already/v,
  );
  for (const [words, why] of [
    [
      ["--status", "late"],
      /--status is one of: open, done, risk, renegotiated/v,
    ],
    [["--due", "Friday"], /--due is a day written as YYYY-MM-DD/v],
    [["--owner", "Nobody Atall"], /Nobody of the organization is called/v],
    [["--at", checkpoint], /say --status as well/v],
    [["--status", "risk", "--at", stray.id], /is of the project "Other"/v],
    [[], /Say what to change: --status, --due, --owner or --text\./v],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const refused = await sri("step", "set", "tidy up", ...words);
    assert.equal(refused.code, 1, words.join(" "));
    assert.match(refused.stderr, why);
  }

  // The app reads all of it: whose, the day, the meeting, where each stands
  // and the record of who said so, as its own `changeStep` writes it.
  sync();
  const read = Object.fromEntries(
    store.read().projects[0].tasks.map((step) => [step.id, step]),
  );
  assert.deepEqual(
    {
      ...read[sweep.id],
      history: read[sweep.id].history.map(({at: _, ...entry}) => entry),
    },
    {
      id: sweep.id,
      text: "Run the sweep",
      done: false,
      ownerId: person(12).id,
      planId: kickoff,
      due: "2027-01-11",
      status: "risk",
      history: [
        {by: signed, status: "risk", planId: checkpoint, text: "", due: null},
      ],
    },
  );
  assert.deepEqual(
    [
      read[probe.id].text,
      read[probe.id].due,
      read[probe.id].status,
      read[probe.id].done,
      read[probe.id].history.map(({at: _, ...entry}) => entry),
    ],
    [
      "Write the probe for layer 6",
      "2027-01-19",
      "renegotiated",
      false,
      [
        {
          by: signed,
          status: "renegotiated",
          planId: checkpoint,
          // What it said and when it was due before.
          text: "Write the probe",
          due: "2027-01-11",
        },
      ],
    ],
  );
  assert.deepEqual(
    [
      read[plain.steps[0].id].ownerId,
      read[plain.steps[0].id].due,
      read[plain.steps[0].id].status,
      read[plain.steps[0].id].done,
      read[plain.steps[0].id].history.map((entry) => [
        entry.status,
        entry.by,
        entry.planId,
      ]),
    ],
    [
      person(11).id,
      "2027-01-15",
      "done",
      true,
      [
        ["done", signed, null],
        ["open", signed, null],
        ["done", signed, null],
      ],
    ],
  );
  // What the tool wrote is what the app would write: nothing is rewritten.
  assert.deepEqual(
    sharedDocs(store.read(), id).get(`project/${id}`),
    onService(service, id, "project", id),
  );

  // The person sets one in the app; the agent's lists say all of it.
  store.act({
    type: "set-task",
    projectId: id,
    id: sweep.id,
    status: "done",
    by: "Ada Park",
    at: checkpoint,
  });
  sync();
  const listed = await ok("step", "list", "sprint");
  for (const words of [
    /\[x\] \w{8} {2}Run the sweep {2}\(Noor Haddad; due Mon 2027-01-11\)/v,
    /\[ \] \w{8} {2}Write the probe for layer 6 {2}\(Noor Haddad; due Tue 2027-01-19; renegotiated\)/v,
    /\[x\] \w{8} {2}Tidy up {2}\(Ada Park; due Fri 2027-01-15\)/v,
  ]) {
    assert.match(listed, words);
  }

  await ok("step", "set", probe.id, "--due", "2027-01-08");
  assert.match(
    await ok("show", "sprint"),
    /\[ \] \w{8} {2}Write the probe for layer 6 {2}\(Noor Haddad; due Fri 2027-01-08, overdue; renegotiated\)/v,
  );
  const shown = await ok("step", "show", "run the sweep");
  for (const words of [
    "Whose: Noor Haddad",
    "Due: Mon 2027-01-11",
    "Stands: done",
    "Came out of the meeting ",
    "What became of it:",
    `at risk, by ${signed}, at the meeting `,
    "done, by Ada Park, at the meeting ",
  ]) {
    assert.ok(shown.includes(words), `${words}\n---\n${shown}`);
  }

  assert.match(
    await ok("step", "show", probe.id),
    /renegotiated, by Ada Park, through their agent Claude in a test, at the meeting \w{8} "Sprint sync" \(before that: "Write the probe", due 2027-01-11\)/v,
  );
  const data = await json("step", "list", "sprint");
  assert.deepEqual(
    data.steps.map((step) => [step.text, step.status, step.overdue]),
    [
      ["Run the sweep", "done", false],
      ["Write the probe for layer 6", "renegotiated", true],
      ["Tidy up", "done", false],
    ],
  );
  assert.match(
    await ok("help", "step"),
    /--status\s+renegotiated, --text and --due are its new words and day/v,
  );
});

test("what follows from a meeting is proposed by the agent and decided in the app", async (t) => {
  const {service, world, sri, ok, json, home} = await agent(t);
  world.now = () => new Date("2027-01-12T16:00:00Z");
  const {store, id, sync, person, plan} = await personsApp(
    t,
    service,
    "Sprint",
  );
  const library = () => store.read();
  const planOf = (planId) => library().plans.find((one) => one.id === planId);
  store.act({
    type: "ask",
    text: "Does the probe transfer?",
    detail: "",
    projectId: id,
  });
  store.act({type: "ask", text: "Which width?", detail: "", projectId: id});
  const [transfer, width] = library().questions;
  // A sprint of four weekly meetings, led by Noor; and besides it a meeting
  // that is nobody's and one that is Noor's.
  const kickoff = plan("Sprint sync", "2027-01-05", "15:00");
  store.act({
    type: "plan-role",
    id: kickoff,
    personId: person(12).id,
    role: "Lead",
  });
  sprintOf(store, kickoff, 4);
  const [, checkpoint, third] = library().plans.map((one) => one.id);
  const hallway = plan("Hallway chat", "2027-01-08", null);
  store.act({type: "plan-owner", id: hallway, ownerId: null});
  const noors = plan("Noor's review", "2027-01-07", "10:00");
  store.act({type: "plan-owner", id: noors, ownerId: person(12).id});
  store.change((draft) => {
    draft.plans.find((one) => one.id === checkpoint).event = {
      id: "e2",
      url: "https://calendar.invalid/event?eid=e2",
      meet: "https://meet.invalid/abc-defg-hij",
      invited: ["noor@iliad.ac"],
      sentAt: "2027-01-02T10:00:00.000Z",
      by: person(11).id,
      master: "series1",
      organiser: "ada@iliad.ac",
      foreign: false,
    };
  });
  sync();

  // The person's meetings that have started and have no cards wait.
  const waiting = await json("meeting", "waiting");
  assert.deepEqual(
    waiting.meetings.map((one) => [
      one.id,
      one.type,
      one.series,
      one.start,
      one.held,
      one.meet,
      one.eventUrl,
    ]),
    [
      [
        kickoff,
        "kickoff",
        {at: 1, of: 4},
        "2027-01-05T14:00:00.000Z",
        false,
        "",
        "",
      ],
      [
        checkpoint,
        "checkpoint",
        {at: 2, of: 4},
        "2027-01-12T14:00:00.000Z",
        false,
        "https://meet.invalid/abc-defg-hij",
        "https://calendar.invalid/event?eid=e2",
      ],
    ],
  );
  const inWords = await ok("meeting", "waiting");
  for (const words of [
    /^\w{8} {2}Sprint sync {2}\(kick-off, 1 of 4 in its series; in "Sprint" \w{8}\)\n {10}Tue 2027-01-05 15:00 Europe\/Amsterdam \(14:00 UTC\), 60 min; not marked held\n {10}Not in Google Calendar\./v,
    /Sprint sync {2}\(checkpoint, 2 of 4 in its series; in "Sprint" \w{8}\)\n[^\n]*\n {10}In Ada Park's Google Calendar since 2027-01-02, Meet: https:\/\/meet\.invalid\/abc-defg-hij\.\n {10}Its event in the calendar: https:\/\/calendar\.invalid\/event\?eid=e2/v,
    /2 meetings wait for what follows from them\. For each: sri meeting context ID, then sri meeting propose ID FILE/v,
    /\(1 meeting that took place is nobody's, and not listed: --unowned lists those too\./v,
  ]) {
    assert.match(inWords, words);
  }

  assert.deepEqual(
    (await json("meeting", "waiting", "--unowned")).meetings.map((one) => [
      one.id,
      one.owned,
    ]),
    [
      [kickoff, true],
      [hallway, false],
      [checkpoint, true],
    ],
  );
  // The meetings of a series have one name: they are told apart by day.
  const which = await sri("meeting", "context", "sprint sync");
  assert.match(
    which.stderr,
    /"sprint sync" matches 4 meetings; say it by its id:\n {2}\w{8} {2}Sprint sync {2}\(Tue 2027-01-05, kick-off, 1 of 4 in its series\)\n {2}\w{8} {2}Sprint sync {2}\(Tue 2027-01-12, checkpoint, 2 of 4 in its series\)/v,
  );

  // What the checkpoint is held against: the commitments of the kick-off.
  const steps = await json(
    "step",
    "add",
    "sprint",
    "Run the sweep",
    "Write the probe",
    "--owner",
    "Noor Haddad",
    "--due",
    "2027-01-11",
    "--meeting",
    kickoff,
  );
  const [sweep, probe] = steps.steps;
  await ok("step", "add", "sprint", "Order the GPUs");
  await ok("meeting", "question", checkpoint, "transfer", "--goal", "Decide");
  const context = await json("meeting", "context", checkpoint);
  assert.deepEqual(context.meeting, {
    id: checkpoint,
    project: id,
    projectTitle: "Sprint",
    title: "Sprint sync",
    type: "checkpoint",
    date: "2027-01-12",
    time: "15:00",
    zone: "Europe/Amsterdam",
    minutes: 60,
    start: "2027-01-12T14:00:00.000Z",
    held: false,
    owner: "Ada Park",
    lead: "Noor Haddad",
    people: [
      {name: "Ada Park", role: ""},
      {name: "Noor Haddad", role: "Lead"},
    ],
    guests: [],
    thread: "",
    meet: "https://meet.invalid/abc-defg-hij",
    eventUrl: "https://calendar.invalid/event?eid=e2",
  });
  assert.deepEqual(
    [
      context.series.at,
      context.series.of,
      context.series.before.id,
      context.series.after.id,
      context.nextMeeting,
    ],
    [2, 4, kickoff, third, "2027-01-19"],
  );
  assert.deepEqual(
    context.agenda.parts.map((part) => [part.kind, part.title, part.minutes]),
    [
      ["commitments", "To-do check", 10],
      ["blockers", "Blockers and key updates", 20],
      ["next", "Next week's to-dos", 10],
    ],
  );
  assert.deepEqual(context.agenda.questions, [
    {
      id: transfer.id,
      text: "Does the probe transfer?",
      goal: "Decide",
      success: "",
      toTry: "",
      tried: "",
      owner: "",
      agreed: "",
    },
  ]);
  assert.deepEqual(context.commitments, [
    {
      id: sweep.id,
      text: "Run the sweep",
      owner: "Noor Haddad",
      due: "2027-01-11",
      status: "open",
      overdue: true,
      meeting: kickoff,
    },
    {
      id: probe.id,
      text: "Write the probe",
      owner: "Noor Haddad",
      due: "2027-01-11",
      status: "open",
      overdue: true,
      meeting: kickoff,
    },
  ]);
  assert.deepEqual(
    [
      context.made,
      context.open.map((step) => step.text),
      context.memo,
      context.charter,
      context.decision,
      context.summary,
      context.decisions,
      context.people,
      context.questions.map((one) => one.text),
      context.follow,
      context.cards,
    ],
    [
      [],
      ["Order the GPUs"],
      null,
      null,
      "",
      "",
      [],
      ["Ada Park", "Noor Haddad"],
      ["Does the probe transfer?", "Which width?"],
      null,
      [],
    ],
  );
  const read = await ok("meeting", "context", checkpoint);
  for (const words of [
    "Type: checkpoint, 2 of 4 in its series (every week)",
    "The meeting before it: ",
    "Owner of the meeting: Ada Park",
    "Lead: Noor Haddad",
    "People: Ada Park, Noor Haddad (Lead)",
    "To-do check (10 min)  [commitments]",
    "   Goal: Decide",
    "## Commitments of the meeting before it (2)",
    "Run the sweep  (Noor Haddad; due Mon 2027-01-11, overdue; open)",
    "## The project's other open next steps (1)",
    "Order the GPUs  (nobody's; no day; open)",
    "## The people who can be named on a card\nAda Park, Noor Haddad",
    "## Cards on it: none yet",
    "(A new to-do is due by the next meeting of the series, Tue 2027-01-19, unless another day was said.)",
  ]) {
    assert.ok(read.includes(words), `${words}\n---\n${read}`);
  }

  // The agent proposes; ids and names as the tool takes them everywhere.
  const before = {
    project: onService(service, id, "project", id),
    plan: onService(service, id, "plan", checkpoint),
  };
  const file = path.join(home, "cards.json");
  await fs.writeFile(
    file,
    JSON.stringify({
      from: "the transcript of 12 January",
      cards: [
        {
          kind: "outcome",
          question: transfer.id.slice(0, 8),
          text: " It transfers to layer 6. ",
          source: "Noor reported the layer 6 result.",
        },
        {
          kind: "todo",
          text: "Repeat it at width 4096",
          owner: "noor",
          due: "2027-01-19",
        },
        {kind: "status", step: sweep.id.slice(0, 8), status: "done"},
        {
          kind: "status",
          step: "write the probe",
          status: "renegotiated",
          text: "Write the probe for layers 6 and 8",
          due: "2027-01-26",
        },
        {kind: "decision", text: "Keep the linear probe."},
        {kind: "answer", question: "which width", text: "4096 is enough."},
        {
          kind: "meeting",
          title: "Width review",
          date: "2027-01-21",
          time: "10:00",
          questions: ["which width"],
          people: [{name: "Noor Haddad", role: "Lead"}, {name: "me"}],
        },
        {
          kind: "charter",
          object: "The probe basis",
          hypothesis: "It transfers across layers",
          deliverables: "A write-up",
          decisionDay: "2027-01-26",
        },
        {kind: "post", text: "The probe transfers.\nNext: width 4096."},
      ],
    }),
  );
  const said = await ok("meeting", "propose", checkpoint, file);
  for (const words of [
    /^Put 9 cards on the meeting \w{8} "Sprint sync" of "Sprint", for a person to say yes or no to: 1 agreed on a question, 1 to-do, 2 statuses of to-dos, 1 decision, 1 answer, 1 follow-up meeting, 1 sprint charter, 1 summary\./v,
    /\[open\] \w{8} {2}agreed on "Does the probe transfer\?": "It transfers to layer 6\."/v,
    /\[open\] \w{8} {2}to-do "Repeat it at width 4096" \(Noor Haddad; due Tue 2027-01-19\)/v,
    /\[open\] \w{8} {2}the to-do "Run the sweep" is done/v,
    /the to-do "Write the probe" is renegotiated; it now reads "Write the probe for layers 6 and 8"; it is now due Tue 2027-01-26/v,
    /follow-up meeting "Width review", Thu 2027-01-21 10:00, with Noor Haddad \(Lead\), Ada Park, about "Which width\?"/v,
    /sprint charter \(object of study, hypothesis for the month, 4-week deliverables; decision meeting Tue 2027-01-26\)/v,
    /Nothing was carried out: nothing changed but the cards\. Each is done when a person says yes to it on the meeting's page in the app/v,
    /The meeting is now marked as held\./v,
  ]) {
    assert.match(said, words);
  }

  // Nothing but the cards changed, and that the meeting was held.
  const after = onService(service, id, "plan", checkpoint);
  assert.deepEqual(onService(service, id, "project", id), before.project);
  assert.deepEqual(
    {...after, follow: null, held: false},
    {...before.plan, follow: null, held: false},
  );
  assert.equal(after.held, true);
  assert.deepEqual(
    [after.follow.by, after.follow.from, after.follow.announced],
    [signed, "the transcript of 12 January", false],
  );
  assert.equal(after.follow.draftedAt, "2027-01-12T16:00:00.000Z");
  // Every card is in the app's own form, with nothing left for it to fill
  // in: the app leaves out a card it cannot read.
  assert.equal(after.follow.cards.length, 9);
  for (const card of after.follow.cards) {
    assert.deepEqual(sriFollowCardSchema.parse(card), card);
    assert.equal(card.state, "proposed");
  }

  assert.deepEqual(
    after.follow.cards.map((card) => [
      card.kind,
      card.text,
      card.questionId,
      card.stepId,
      card.status,
      card.owner,
      card.date,
      card.time,
    ]),
    [
      [
        "outcome",
        "It transfers to layer 6.",
        transfer.id,
        null,
        null,
        "",
        null,
        null,
      ],
      [
        "todo",
        "Repeat it at width 4096",
        null,
        null,
        null,
        "Noor Haddad",
        "2027-01-19",
        null,
      ],
      ["status", "", null, sweep.id, "done", "", null, null],
      [
        "status",
        "Write the probe for layers 6 and 8",
        null,
        probe.id,
        "renegotiated",
        "",
        "2027-01-26",
        null,
      ],
      ["decision", "Keep the linear probe.", null, null, null, "", null, null],
      ["answer", "4096 is enough.", width.id, null, null, "", null, null],
      ["meeting", "Width review", null, null, null, "", "2027-01-21", "10:00"],
      ["charter", "", null, null, null, "", "2027-01-26", null],
      [
        "post",
        "The probe transfers.\nNext: width 4096.",
        null,
        null,
        null,
        "",
        null,
        null,
      ],
    ],
  );
  assert.equal(
    after.follow.cards[0].source,
    "Noor reported the layer 6 result.",
  );
  assert.deepEqual(after.follow.cards[6].questions, [width.id]);
  assert.deepEqual(after.follow.cards[6].people, [
    {name: "Noor Haddad", role: "Lead"},
    {name: "Ada Park", role: ""},
  ]);
  assert.deepEqual(after.follow.cards[7].fields, {
    object: "The probe basis",
    hypothesis: "It transfers across layers",
    success: "",
    deliverables: "A write-up",
    criteria: "",
  });
  const proposed = await json("meeting", "show", checkpoint);
  assert.deepEqual(proposed.follow.cards, after.follow.cards);
  assert.match(
    await ok("log"),
    /proposal put on it: decision "Keep the linear probe\."/v,
  );

  // The app has all nine, and it no longer waits.
  sync();
  assert.deepEqual(
    planOf(checkpoint).follow.cards.map((card) => card.id),
    after.follow.cards.map((card) => card.id),
  );
  assert.equal(planOf(checkpoint).held, true);
  assert.deepEqual(
    (await json("meeting", "waiting")).meetings.map((one) => one.id),
    [kickoff],
  );

  // Cards nobody has decided are not written over unasked.
  await fs.writeFile(
    file,
    JSON.stringify({
      from: "a second reading",
      cards: [{kind: "decision", text: "Drop the MLP probe."}],
    }),
  );
  const inTheWay = await sri("meeting", "propose", checkpoint, file);
  assert.equal(inTheWay.code, 1);
  assert.match(
    inTheWay.stderr,
    /The meeting has 9 cards that nobody has said yes or no to yet \(drafted 2027-01-12 by Ada Park, through their agent Claude in a test\), and new ones would take their place\. Nothing was put on the meeting\.[\s\S]*--replace/v,
  );
  assert.deepEqual(onService(service, id, "plan", checkpoint), after);

  // Saying yes in the app does what each card says, as the person.
  const card = (kind, at = 0) =>
    planOf(checkpoint).follow.cards.filter((one) => one.kind === kind)[at];
  const yes = (one) => {
    store.act({
      type: "follow-accept",
      id: checkpoint,
      cardId: one.id,
      by: "Ada Park",
    });
  };

  const tasks = () => library().projects[0].tasks;
  yes(card("status", 0));
  const swept = tasks().find((step) => step.id === sweep.id);
  assert.deepEqual(
    [swept.status, swept.done, swept.history.map(({at: _, ...entry}) => entry)],
    [
      "done",
      true,
      [
        {
          by: "Ada Park",
          status: "done",
          planId: checkpoint,
          text: "",
          due: null,
        },
      ],
    ],
  );
  yes(card("status", 1));
  const probed = tasks().find((step) => step.id === probe.id);
  assert.deepEqual(
    [
      probed.status,
      probed.done,
      probed.text,
      probed.due,
      probed.history.map(({at: _, ...entry}) => entry),
    ],
    [
      "renegotiated",
      false,
      "Write the probe for layers 6 and 8",
      "2027-01-26",
      [
        {
          by: "Ada Park",
          status: "renegotiated",
          planId: checkpoint,
          text: "Write the probe",
          due: "2027-01-11",
        },
      ],
    ],
  );
  const todo = card("todo");
  yes(todo);
  assert.deepEqual(tasks().at(-1), {
    id: todo.id,
    text: "Repeat it at width 4096",
    done: false,
    ownerId: person(12).id,
    planId: checkpoint,
    due: "2027-01-19",
    status: "open",
    history: [],
  });
  const decision = card("decision");
  yes(decision);
  assert.deepEqual(
    planOf(checkpoint).decisions.map(({at: _, ...one}) => one),
    [{id: decision.id, text: "Keep the linear probe.", by: "Ada Park"}],
  );
  yes(card("charter"));
  // The charter is the sprint's: it is kept on the kick-off.
  assert.equal(planOf(checkpoint).charter, null);
  const {at: _, approvedAt: __, ...charter} = planOf(kickoff).charter;
  assert.deepEqual(charter, {
    object: "The probe basis",
    hypothesis: "It transfers across layers",
    success: "",
    deliverables: "A write-up",
    criteria: "",
    decisionDay: "2027-01-26",
    by: "Ada Park, through their agent Claude in a test",
    approvedBy: "Ada Park",
  });
  yes(card("post"));
  assert.equal(
    planOf(checkpoint).summary,
    "The probe transfers.\nNext: width 4096.",
  );
  yes(card("outcome"));
  assert.equal(planOf(checkpoint).items[0].outcome, "It transfers to layer 6.");
  const answer = card("answer");
  yes(answer);
  assert.deepEqual(
    library().answers.map((one) => [one.id, one.questionId, one.text]),
    [[answer.id, width.id, "4096 is enough."]],
  );
  const follow = card("meeting");
  yes(follow);
  const next = planOf(follow.id);
  assert.deepEqual(
    [
      next.title,
      next.date,
      next.time,
      next.zone,
      next.people,
      next.items.map((item) => item.questionId),
    ],
    [
      "Width review",
      "2027-01-21",
      "10:00",
      "Europe/Amsterdam",
      [
        {personId: person(12).id, role: "Lead"},
        {personId: person(11).id, role: ""},
      ],
      [width.id],
    ],
  );
  assert.ok(
    planOf(checkpoint).follow.cards.every(
      (one) => one.state === "accepted" && one.decidedBy === "Ada Park",
    ),
  );
  sync();

  // The agent reads what became of it.
  const record = await ok("meeting", "show", checkpoint);
  for (const words of [
    "(held)",
    "Type: checkpoint, 2 of 4 in its series (every week)",
    "Owner of the meeting: Ada Park",
    "Part: To-do check (10 min)  [shows the commitments of the meeting before, and where each stands]",
    "   Outcome: It transfers to layer 6.",
    "Sprint charter, kept on the kick-off ",
    `; written by ${signed} on `,
    "; approved by Ada Park on ",
    "  Object of study: The probe basis",
    "  Decision meeting: Tue 2027-01-26",
    "Summary:\nThe probe transfers.\nNext: width 4096.",
    "Decisions:\n- Keep the linear probe.  (Ada Park, ",
    `What follows from it, as proposed 2027-01-12 by ${signed}, from the transcript of 12 January: 9 cards (0 open, 9 said yes to, 0 said no to)`,
    '  the to-do "Run the sweep" is done',
    "    rests on: Noor reported the layer 6 result.",
  ]) {
    assert.ok(record.includes(words), `${words}\n---\n${record}`);
  }

  assert.match(
    record,
    /- \[yes, Ada Park \d{4}-\d\d-\d\d\] \w{8} {2}decision "Keep the linear probe\."/v,
  );
  const changes = await ok("changes", "sprint");
  for (const words of [
    /proposal said yes to by Ada Park: decision "Keep the linear probe\."/v,
    /decision recorded: "Keep the linear probe\."/v,
    /summary \+ The probe transfers\./v,
    /sprint charter written by Ada Park, through their agent Claude in a test/v,
    /next step ticked: Run the sweep/v,
    /next step now renegotiated \(was open\): Write the probe for layers 6 and 8/v,
    /next step added: Repeat it at width 4096 \(Noor Haddad's; due Tue 2027-01-19\)/v,
  ]) {
    assert.match(changes, words);
  }

  const now = await json("meeting", "context", checkpoint);
  assert.deepEqual(
    [
      now.made.map((step) => [step.text, step.owner, step.due]),
      now.commitments.map((step) => [step.text, step.status, step.due]),
      now.summary,
      now.decisions.map((one) => one.text),
      now.charter.meeting,
      now.charter.approvedBy,
      now.cards.map((one) => one.state),
    ],
    [
      [["Repeat it at width 4096", "Noor Haddad", "2027-01-19"]],
      [
        ["Run the sweep", "done", "2027-01-11"],
        ["Write the probe for layers 6 and 8", "renegotiated", "2027-01-26"],
      ],
      "The probe transfers.\nNext: width 4096.",
      ["Keep the linear probe."],
      kickoff,
      "Ada Park",
      Array.from({length: 9}, () => "accepted"),
    ],
  );

  // A later draft: what was said yes to stays in front; what was said no
  // to goes; what is still open goes only when that is asked for.
  world.stdin = () =>
    JSON.stringify({
      from: "a second reading",
      cards: [
        {kind: "decision", text: "Drop the MLP probe."},
        {kind: "todo", text: "Tell Sam", owner: "", due: null},
        {kind: "charter", success: "Two layers"},
      ],
    });
  const second = await json("meeting", "propose", checkpoint, "-");
  assert.deepEqual(
    [second.counts, second.kept, second.replaced, second.carriedOut],
    [{todo: 1, decision: 1, charter: 1}, 9, 0, false],
  );
  sync();
  const [drop, tell, amended] = planOf(checkpoint).follow.cards.slice(9);
  assert.equal(planOf(checkpoint).follow.cards.length, 12);
  // Said yes to, a charter card is the charter, whole: what it does not
  // say is as the sprint's charter has it.
  assert.deepEqual(
    [amended.fields, amended.date],
    [
      {
        object: "The probe basis",
        hypothesis: "It transfers across layers",
        success: "Two layers",
        deliverables: "A write-up",
        criteria: "",
      },
      "2027-01-26",
    ],
  );
  store.act({
    type: "follow-card",
    id: checkpoint,
    cardId: drop.id,
    state: "rejected",
    by: "Ada Park",
  });
  sync();
  const open = await sri("meeting", "propose", checkpoint, "-");
  assert.match(
    open.stderr,
    /has 2 cards that nobody has said yes or no to yet/v,
  );
  world.stdin = () =>
    JSON.stringify({
      from: "a third reading",
      cards: [{kind: "post", text: "A better summary."}],
    });
  assert.match(
    await ok("meeting", "propose", checkpoint, "-", "--replace"),
    /^Put 1 card on the meeting[^\n]*: 1 summary\.\n[^\n]*\n9 cards that were said yes to before stay on it, in front\.\n3 cards from before went: 2 that nobody had decided, 1 that was said no to\./v,
  );
  sync();
  assert.deepEqual(
    planOf(checkpoint).follow.cards.map((one) => one.state),
    [...Array.from({length: 9}, () => "accepted"), "proposed"],
  );
  assert.equal(planOf(checkpoint).follow.from, "a third reading");
  assert.ok(tell.id);
  assert.deepEqual(
    (await json("meeting", "waiting", "--all")).meetings.map((one) => [
      one.id,
      one.follow?.cards ?? 0,
      one.follow?.open ?? 0,
    ]),
    [
      [kickoff, 0, 0],
      [checkpoint, 10, 1],
    ],
  );
  assert.match(await ok("help", "follow-up"), /"kind": "status", "step": ID/v);
  assert.match(await ok("help"), /AFTER A MEETING \(sri help follow-up\)/v);
});

test("a file of proposals with a card that is wrong puts nothing on the meeting", async (t) => {
  const {service, world, sri, ok, json} = await agent(t);
  world.now = () => new Date("2027-01-12T16:00:00Z");
  const {store, id, sync, person, plan} = await personsApp(
    t,
    service,
    "Sprint",
  );
  store.act({type: "ask", text: "On the agenda?", detail: "", projectId: id});
  store.act({type: "ask", text: "Of the project?", detail: "", projectId: id});
  const [agenda] = store.read().questions;
  const meeting = plan("Review", "2027-01-20", "15:00");
  store.act({
    type: "plan-question",
    id: meeting,
    questionId: agenda.id,
    on: true,
  });
  store.act({
    type: "plan-role",
    id: meeting,
    personId: person(12).id,
    role: "Lead",
  });
  sync();
  await ok("step", "add", "sprint", "Done already");
  await ok("step", "done", "done already");
  await ok("step", "add", "sprint", "Still open");
  const good = {kind: "decision", text: "Go on."};
  const propose = async (cards, ...more) => {
    world.stdin = () =>
      typeof cards === "string"
        ? cards
        : JSON.stringify(
            Array.isArray(cards) ? {from: "the notes", cards} : cards,
          );
    return sri("meeting", "propose", "review", "-", ...more);
  };

  for (const [cards, why] of [
    [
      [good, {kind: "task", text: "x"}],
      /Card 2 is not right, so nothing was put on the meeting: "task" is not a kind of card; the kinds are outcome, todo, status, decision, answer, meeting, charter, post\./v,
    ],
    [[{text: "x"}], /Card 1 is not right[^\n]*it has no "kind"/v],
    [["a decision"], /Card 1 is not right[^\n]*it has no "kind"/v],
    [
      [good, good],
      /Card 2 \(decision\) is not right[^\n]*it says the same as card 1\./v,
    ],
    [
      [{kind: "outcome", question: "of the project", text: "Agreed."}],
      /Card 1 \(outcome\) is not right, so nothing was put on the meeting: the question \w{8} "Of the project\?" is the project's, but it is not on this meeting's agenda\. What the meeting answered of it is an "answer" card\.\nOn its agenda:\n {2}\w{8} {2}On the agenda\?/v,
    ],
    [
      [{kind: "outcome", question: "nowhere", text: "Agreed."}],
      /"nowhere" is not a question on this meeting's agenda\./v,
    ],
    [
      [{kind: "answer", question: "nowhere", text: "42."}],
      /Card 1 \(answer\) is not right[^\n]*"nowhere" is not a question of the project "Sprint"\.\nIts questions:\n {2}\w{8} {2}On the agenda\?\n {2}\w{8} {2}Of the project\?/v,
    ],
    [
      [{kind: "answer", text: "42."}],
      /it has to say which question, by its id\./v,
    ],
    [
      [{kind: "status", step: "nowhere", status: "done"}],
      /Card 1 \(status\) is not right[^\n]*"nowhere" is not a next step \(a to-do\) of the project "Sprint"\.\nIts next steps:\n {2}\w{8} {2}Done already\n {2}\w{8} {2}Still open/v,
    ],
    [
      [{kind: "status", step: "still open", status: "late"}],
      /"status" is one of open, done, risk, renegotiated; "late" is not\./v,
    ],
    [
      [{kind: "status", step: "done already", status: "done"}],
      /the next step \w{8} "Done already" is done already, so the card would change nothing\./v,
    ],
    [
      [
        {
          kind: "status",
          step: "still open",
          status: "risk",
          text: "Other words",
        },
      ],
      /"text" and "due" are the new words and the new day of a step that was renegotiated; with the status "risk" there are none\./v,
    ],
    [
      [
        {kind: "status", step: "still open", status: "risk"},
        {kind: "status", step: "still open", status: "done"},
      ],
      /Card 2 \(status\) is not right[^\n]*card 1 says where the same next step stands already\./v,
    ],
    [
      [{kind: "todo", text: "Ask", owner: "Sam Okafor"}],
      /Card 1 \(todo\) is not right, so nothing was put on the meeting: "Sam Okafor" is not one of the people of the project or of the meeting, who are: Ada Park, Noor Haddad\./v,
    ],
    [
      [
        {
          kind: "meeting",
          title: "Next",
          people: [{name: "Noor"}, {name: "Sam Whitlock", role: "Audit"}],
        },
      ],
      /Card 1 \(meeting\) is not right[^\n]*"Sam Whitlock" is not one of the people of the project or of the meeting, who are: Ada Park, Noor Haddad\./v,
    ],
    [
      [{kind: "todo", text: "Ask", due: "next week"}],
      /"due" is a day written as YYYY-MM-DD, such as 2026-12-24; "next week" is not\./v,
    ],
    [
      [{kind: "todo", text: "Ask", due: "2027-02-30"}],
      /"due" is a day written as YYYY-MM-DD/v,
    ],
    [
      [{kind: "meeting", title: "Next", date: "2027-01-21", time: "25:00"}],
      /Card 1 \(meeting\) is not right[^\n]*A time is written as HH:MM on a 24-hour clock, such as 15:30; "25:00" is not\./v,
    ],
    [[{kind: "meeting", title: "Next", time: "10:00"}], /a time needs a day/v],
    [
      [{kind: "meeting", title: "Next", questions: ["nowhere"]}],
      /"nowhere" is not a question of the project "Sprint"\./v,
    ],
    [
      [{kind: "charter", decisionDay: "2027-02-01"}],
      /Card 1 \(charter\) is not right[^\n]*it says nothing: give at least one of "object", "hypothesis", "success", "deliverables", "criteria"\./v,
    ],
    [
      [{kind: "decision", text: "  "}],
      /Card 1 \(decision\) is not right[^\n]*"text" is empty: it says what was decided\./v,
    ],
    [[{kind: "post"}], /"text" is empty: it says the summary\./v],
    [
      [
        {kind: "post", text: "One."},
        {kind: "post", text: "Two."},
      ],
      /Card 2 \(post\) is not right[^\n]*card 1 is the summary already, and there is one\./v,
    ],
    [
      [{kind: "todo", text: "x".repeat(241)}],
      /"text" can be at most 240 characters; this is 241\./v,
    ],
    [
      [{...good, source: "x".repeat(1001)}],
      /"source" can be at most 1000 characters; this is 1001\./v,
    ],
    [
      [{kind: "todo", text: "Ask", date: "2027-01-21"}],
      /a "todo" card has no "date"; it takes "text", "owner", "due", "source"\./v,
    ],
    ["{not json", /What came on standard input is not JSON: /v],
    [{cards: [good]}, /Say what the proposals rest on: "from"/v],
    [{from: "the notes"}, /this has no list of cards/v],
    [{from: "the notes", cards: [good], by: "me"}, /and no "by"/v],
    [[], /There is no card in the file, so nothing to propose\./v],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const refused = await propose(cards);
    assert.equal(refused.code, 1, JSON.stringify(cards));
    assert.match(refused.stderr, why);
  }

  // As data too; and nothing was put on the meeting, nor is it held.
  const asData = await propose([{kind: "task"}], "--json");
  assert.match(JSON.parse(asData.stdout).error, /Card 1 is not right/v);
  const missing = await sri("meeting", "propose", "review");
  assert.match(missing.stderr, /Say which file holds the proposals/v);
  const untouched = onService(service, id, "plan", meeting);
  assert.deepEqual([untouched.follow, untouched.held], [null, false]);

  // A good one goes on; the meeting is to come, which it can be left as.
  const done = await propose([good], "--not-held");
  assert.equal(done.code, 0, done.stderr);
  assert.match(done.stdout, /The meeting is not marked as held\./v);
  assert.equal(onService(service, id, "plan", meeting).held, false);
  const held = await propose([good], "--replace");
  assert.match(
    held.stdout,
    /The meeting is now marked as held\. Note: its day, Wed 2027-01-20, is still to come\./v,
  );
  sync();
  const [kept] = store.read().plans;
  assert.deepEqual(
    [kept.held, kept.follow.cards.map((card) => [card.kind, card.text])],
    [true, [["decision", "Go on."]]],
  );
  assert.ok((await json("meeting", "show", "review")).follow);
});

test("a checkpoint's memo and the sprint's charter are written for the person", async (t) => {
  const {service, world, sri, ok, json} = await agent(t);
  world.now = () => new Date("2027-01-11T20:00:00Z");
  const {store, id, sync, plan} = await personsApp(t, service, "Sprint");
  const planOf = (planId) =>
    store.read().plans.find((one) => one.id === planId);
  const kickoff = plan("Sprint sync", "2027-01-05", "15:00");
  sprintOf(store, kickoff, 3);
  const [, checkpoint, roundoff] = store.read().plans.map((one) => one.id);
  const lone = plan("Lone checkpoint", "2027-01-12", "09:00", {
    planType: "checkpoint",
  });
  store.act({type: "plan-owner", id: lone, ownerId: null});
  sync();

  // The checkpoint starts in 18 hours and has no memo.
  const missing = await ok("meeting", "missing-memos");
  assert.match(
    missing,
    /^\w{8} {2}Sprint sync {2}\(checkpoint, 2 of 3 in its series; in "Sprint" \w{8}\)\n {10}Tue 2027-01-12 15:00 Europe\/Amsterdam \(14:00 UTC\), 60 min; starts in 18 hours; its people were not reminded yet\n1 checkpoint starts within 24 hours without a memo\./v,
  );
  assert.deepEqual(
    (await json("meeting", "missing-memos", "--unowned")).meetings.map(
      (one) => one.id,
    ),
    [lone, checkpoint],
  );
  assert.match(
    await ok("meeting", "memo", checkpoint),
    /The meeting "Sprint sync" has no memo yet\./v,
  );
  const wrote = await ok(
    "meeting",
    "memo",
    checkpoint,
    "--state",
    "On track.",
    "--next",
    "The width sweep.",
  );
  assert.match(
    wrote,
    /^Wrote the memo of the checkpoint \w{8} "Sprint sync", Tue 2027-01-12[^\n]*:\n {2}memo written by Ada Park, through their agent Claude in a test\n {2}memo, current state: "" → "On track\."\n {2}memo, next week's commitment: "" → "The width sweep\."/v,
  );
  await ok("meeting", "memo", checkpoint, "--blockers", "No GPUs.");
  assert.match(
    await ok("meeting", "memo", checkpoint, "--blockers", "No GPUs."),
    /It said so already; nothing changed\./v,
  );
  sync();
  // What the app reads is a memo as its own `plan-memo` writes one.
  assert.deepEqual(planOf(checkpoint).memo, {
    state: "On track.",
    changed: "",
    blockers: "No GPUs.",
    next: "The width sweep.",
    by: signed,
    at: "2027-01-11T20:00:00.000Z",
  });
  assert.deepEqual(
    sharedDocs(store.read(), id).get(`plan/${checkpoint}`),
    onService(service, id, "plan", checkpoint),
  );
  assert.match(
    await ok("meeting", "missing-memos"),
    /^No checkpoint of the person you work for starts within 24 hours without a memo\./v,
  );
  assert.match(
    await ok("meeting", "memo", checkpoint),
    /^Memo by Ada Park, through their agent Claude in a test, 2027-01-11:\n {2}Current state: On track\.\n {2}Blockers: No GPUs\.\n {2}Next week's commitment: The width sweep\./v,
  );
  assert.match(
    await ok("meeting", "show", checkpoint),
    /\nMemo by Ada Park, through their agent Claude in a test, 2027-01-11:\n {2}Current state: On track\./v,
  );
  for (const [words, why] of [
    [
      [kickoff, "--state", "x"],
      /The weekly memo is a checkpoint's, and "Sprint sync" is a kick-off\./v,
    ],
    [
      [checkpoint, "--state", "x", "--rm"],
      /--rm takes the memo away: say it alone\./v,
    ],
    [
      [checkpoint, "--state", "x".repeat(2001)],
      /--state can be at most 2000 characters/v,
    ],
    [[lone, "--state", " "], /A memo says something/v],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const refused = await sri("meeting", "memo", ...words);
    assert.equal(refused.code, 1, words.join(" "));
    assert.match(refused.stderr, why);
  }

  assert.match(
    await ok("meeting", "memo", checkpoint, "--rm"),
    /Took the memo of "Sprint sync" away\.\n {2}memo taken away/v,
  );
  sync();
  assert.equal(planOf(checkpoint).memo, null);

  // The charter is the sprint's: named by any of its meetings, it is kept
  // on the kick-off, unapproved, with the round-off's day for the decision.
  assert.match(
    await ok("meeting", "charter", checkpoint),
    /The sprint of "Sprint sync" has no charter yet\. One would be kept on the kick-off of its series, \w{8} "Sprint sync"\./v,
  );
  const chartered = await ok(
    "meeting",
    "charter",
    checkpoint,
    "--object",
    "The probe basis",
    "--hypothesis",
    "It transfers across layers",
  );
  assert.match(
    chartered,
    /^Wrote the sprint's charter, kept on the kick-off of its series, \w{8} "Sprint sync":\n {2}sprint charter written by Ada Park, through their agent Claude in a test\n {2}sprint charter, object of study: "" → "The probe basis"\n[\s\S]*It is not approved: approving a charter is a person's/v,
  );
  sync();
  assert.equal(planOf(checkpoint).charter, null);
  assert.deepEqual(planOf(kickoff).charter, {
    object: "The probe basis",
    hypothesis: "It transfers across layers",
    success: "",
    deliverables: "",
    criteria: "",
    decisionDay: planOf(roundoff).date,
    by: signed,
    at: "2027-01-11T20:00:00.000Z",
    approvedBy: "",
    approvedAt: "",
  });
  assert.equal(planOf(roundoff).date, "2027-01-19");
  // A person approves it in the app; changed by the agent, it is to be
  // approved again, and stays whose it was.
  store.act({type: "plan-charter-approve", id: kickoff, by: "Ada Park"});
  sync();
  assert.match(
    await ok("meeting", "charter", roundoff),
    /^Sprint charter, kept on the kick-off \w{8} "Sprint sync" \(Tue 2027-01-05\); written by Ada Park, through their agent Claude in a test on 2027-01-11; approved by Ada Park on \d{4}-\d\d-\d\d\n {2}Object of study: The probe basis\n {2}Hypothesis for the month: It transfers across layers\n {2}Decision meeting: Tue 2027-01-19/v,
  );
  assert.match(
    await ok("meeting", "charter", roundoff, "--object", "The probe basis"),
    /It said so already; nothing changed\./v,
  );
  assert.equal(
    onService(service, id, "plan", kickoff).charter.approvedBy,
    "Ada Park",
  );
  world.now = () => new Date("2027-01-12T08:00:00Z");
  assert.match(
    await ok(
      "meeting",
      "charter",
      roundoff,
      "--success",
      "Two layers",
      "--decision-day",
      "2027-01-20",
    ),
    /sprint charter, success criteria: "" → "Two layers"\n {2}sprint charter, decision meeting: 2027-01-19 → 2027-01-20\n {2}sprint charter is to be approved again/v,
  );
  sync();
  assert.deepEqual(
    [
      planOf(kickoff).charter.success,
      planOf(kickoff).charter.decisionDay,
      planOf(kickoff).charter.by,
      planOf(kickoff).charter.at,
      planOf(kickoff).charter.approvedBy,
      planOf(kickoff).charter.approvedAt,
    ],
    ["Two layers", "2027-01-20", signed, "2027-01-11T20:00:00.000Z", "", ""],
  );
  assert.deepEqual(
    sharedDocs(store.read(), id).get(`plan/${kickoff}`),
    onService(service, id, "plan", kickoff),
  );
  assert.equal(
    (await json("meeting", "charter", checkpoint)).charter.meeting,
    kickoff,
  );
  for (const [words, why] of [
    [
      ["--decision-day", "soon"],
      /--decision-day is a day written as YYYY-MM-DD/v,
    ],
    [["--object", "x", "--rm"], /--rm takes the charter away: say it alone\./v],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const refused = await sri("meeting", "charter", checkpoint, ...words);
    assert.equal(refused.code, 1, words.join(" "));
    assert.match(refused.stderr, why);
  }

  assert.match(
    await ok("meeting", "charter", checkpoint, "--rm"),
    /Took the sprint's charter away, from the kick-off of its series/v,
  );
  sync();
  assert.equal(planOf(kickoff).charter, null);
  assert.match(
    await ok("help", "meeting"),
    /"meeting charter" writes the charter of the sprint/v,
  );
});

test("the artifacts the app shares in a project stay as they are through what the tool changes there", async (t) => {
  const {service, ok, json} = await agent(t);
  const {store, id, sync, plan} = await personsApp(t, service, "Probe study");
  // The person's app: an artifact in the project, which a meeting of it is
  // to read. The tool writes no artifact's document in a project.
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-file-"));
  t.after(async () => fs.rm(folder, {recursive: true, force: true}));
  const file = path.join(folder, "Sweep_report.md");
  await fs.writeFile(file, "# The sweep\n");
  await store.importFiles([file], id);
  const [paper] = store.read().papers;
  const meeting = plan("Basis sync", "2027-01-05", "15:00");
  store.act({type: "plan-reading", id: meeting, paperId: paper.id});
  const [reading] = store.read().plans[0].reading;
  sync();
  const asWritten = onService(service, id, "paper", paper.id);
  assert.deepEqual(asWritten, {
    title: "Sweep report",
    fileName: `${paper.id}.md`,
    size: 12,
    tags: [],
    kind: null,
    description: "",
    by: "Ada Park",
    sha256: paper.sha256,
    createdAt: paper.createdAt,
  });
  assert.match(paper.sha256, /^[\da-f]{64}$/v);
  const version = () =>
    service.projects.get(id).docs.get(`paper/${paper.id}`).version;
  assert.equal(version(), 1);

  // The agent reads the project and changes the project, the meeting that
  // is to read the artifact, a to-do and a topic.
  assert.match(await ok("show", "probe", "--all"), /# Probe study/v);
  await ok("notes", "append", "probe", "--text", "From the agent.");
  await ok("step", "add", "probe", "Read the sweep report");
  await ok("question", "add", "probe", "Does it scale?");
  await ok("meeting", "set", "basis sync", "--time", "16:00");
  await ok("meeting", "person", "basis sync", "Noor Haddad", "--role", "Lead");
  const mine = await json("meeting", "add", "probe", "Follow-up");
  await ok("member", "add", "probe", "Noor", "--role", "member");
  await ok("changes", "probe");

  // The artifact's document is as the app wrote it, untouched, and what
  // the meeting is to read still says which artifact it is.
  assert.deepEqual(onService(service, id, "paper", paper.id), asWritten);
  assert.equal(version(), 1);
  assert.deepEqual(onService(service, id, "plan", meeting).reading, [
    {id: reading.id, title: "Sweep report", url: "", paper: paper.id},
  ]);
  assert.deepEqual(onService(service, id, "plan", mine.id).reading, []);

  // The person's app takes what the agent changed, and its artifact is
  // what it was: its own, its file here, on the meeting to be read.
  sync();
  const library = store.read();
  assert.deepEqual(library.papers, [paper]);
  assert.deepEqual(
    [paper.projectId, paper.shares, paper.here, paper.origin],
    [id, [], true, "own"],
  );
  const changed = library.plans.find((one) => one.id === meeting);
  assert.deepEqual(
    [changed.time, changed.reading],
    ["16:00", [{...reading, paperId: paper.id}]],
  );
  assert.equal(library.projects[0].notes, "From the agent.");
  // Nothing is left for it to send, and the artifact's document is the
  // same one still.
  sync();
  assert.equal(version(), 1);

  // Someone else's app reads the project for the first time: the artifact
  // is listed there as one that came from the project, and what the app
  // would send back of everything is what is there, to the letter.
  const {library: hers, read} = asTheAppReadsIt(service, 12, id);
  assert.deepEqual(hers.papers, [{...paper, here: false, origin: "shared"}]);
  assert.deepEqual(hers.plans.find((one) => one.id === meeting).reading, [
    {...reading, paperId: paper.id},
  ]);
  assert.deepEqual(read.docs.map((doc) => doc.kind).toSorted(), [
    "paper",
    "person",
    "person",
    "plan",
    "plan",
    "project",
    "question",
  ]);
  const back = sharedDocs(hers, id);
  for (const doc of read.docs) {
    assert.deepEqual(back.get(`${doc.kind}/${doc.id}`), doc.body, doc.kind);
  }
});
