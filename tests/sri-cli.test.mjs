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
  // nothing in a form the app would rewrite.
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
    "2026-12-24 16:00 Europe/Amsterdam, 45 min",
    "Noor Haddad (Lead)",
    "Owner: Sam Okafor",
    "Outcome: Agreed: unique.",
    "2nd line.",
  ]) {
    assert.ok(shown.includes(words), `${words}\n---\n${shown}`);
  }

  // Taking a question away takes its answers and its place on meetings.
  const removed = await ok("question", "rm", "unique");
  assert.match(removed, /with 1 answer/);
  assert.match(removed, /"Yes, up to permutation and sign\."/);
  const after = asTheAppReadsIt(service, 11, id).library;
  assert.equal(after.questions.length, 1);
  assert.equal(after.answers.length, 0);
  assert.deepEqual(
    after.plans[0].items.map((item) => item.questionId),
    [second.id],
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
  assert.equal(shown.detail, 'With "quotes"\nand lines.\n');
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

test("what changed since the agent last looked, and by whom", async (t) => {
  const {service, ok, json} = await agent(t);
  const {id} = await json("project", "new", "Watched");
  await ok("question", "add", "watched", "Mine?");
  await ok("show", "watched");
  assert.match(await ok("changes", "watched"), /Nothing changed/);
  service.request(11, "POST", `/projects/${id}/docs`, {
    changes: [
      {kind: "question", id: "q-by-hand", base: 0, body: {text: "Theirs?"}},
    ],
  });
  service.request(
    11,
    "POST",
    `/projects/${id}/docs`,
    {
      changes: [
        {kind: "question", id: "q-other", base: 0, body: {text: "Other?"}},
      ],
    },
    "Another agent",
  );
  await ok("step", "add", "watched", "A step");
  const changed = await ok("changes", "watched");
  assert.match(
    changed,
    /question q-by-han "Theirs\?"; by Ada Park, in the app/,
  );
  assert.match(changed, /"Other\?"; by Ada Park's agent "Another agent"/);
  assert.match(
    changed,
    /the project itself \(name, description, notes, next steps\); by you/,
  );
  assert.match(await ok("changes", "watched"), /Nothing changed/);
  assert.equal(
    (await json("changes", "watched", "--since", "0")).changes.length,
    4,
  );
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
