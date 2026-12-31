// The command-line tool for agents (sri-cli), against the stand-in for the
// service and beside a person's own computer that runs the app's code.
// tests/sri-cli-actions.test.mjs holds it to the app's list of actions;
// here is the rest: signing in, reading, saying things by name, what
// happens when a person changes the same thing, what only the app can do,
// and the follow-up of a meeting.
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {promisify} from "node:util";

import {applyDocs, sharedDocs} from "../app/common/sri-share.ts";
import {
  emptyLibrary,
  sriActionSchema,
  sriLibrarySchema,
} from "../app/common/sri.ts";
import {run} from "../sri-cli/src/main.ts";

import {FakeShareService} from "./share-service.mjs";
import {agent, agentName, computer, kept, zulip} from "./sri-cli-world.mjs";

// A project with a topic and a meeting, made by the agent.
async function project(a) {
  const made = await a.act("create-project", {
    title: "Probe the basis",
    description: "What the basis is made of.",
  });
  const id = made.made[0].id;
  const topic = (
    await a.act("ask", {
      text: "Is the basis unique?",
      detail: "",
      projectId: id,
    })
  ).made[0].id;
  const meeting = (
    await a.act("plan-meeting", {
      projectId: id,
      questionId: topic,
      title: "Basis sync",
    })
  ).made.find((one) => one.kind === "meeting").id;
  return {id, topic, meeting};
}

test("an agent signs in with the person's consent, and its library is that person's alone", async (t) => {
  const service = new FakeShareService();
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-login-"));
  t.after(async () => fs.rm(home, {recursive: true, force: true}));
  let sentence = false;
  let user = 11;
  const world = {
    home,
    environ: {},
    hostname: "a box",
    async sleep() {
      sentence = true; // The person sends it while the tool waits.
    },
    async request(method, address, body, token) {
      if (address === "/health") {
        return {status: 200, body: {ok: true, projects: true, agents: true}};
      }

      if (address === "/auth/start") {
        return {
          status: 200,
          body: {
            agent: body.agent,
            code: "I let Claude on a-box act for me in SRI: 1234",
            bot_name: "Overlay",
            bot_url: "https://chat.invalid/#narrow/dm/9-Overlay",
            expires_in: 600,
          },
        };
      }

      if (address === "/auth/finish") {
        return sentence
          ? {
              status: 200,
              body: {
                token: `token-${user}`,
                user_id: user,
                agent: "Claude on a-box",
              },
            }
          : {status: 404, body: {detail: "not received"}};
      }

      if (token !== `token-${user}`) {
        return {status: 401, body: {detail: "not signed in"}};
      }

      if (address === "/people") {
        return {status: 200, body: {people: zulip}};
      }

      if (address === "/auth/me") {
        return {status: 200, body: {user_id: user}};
      }

      if (address === "/auth/signout") {
        return {status: 200, body: {}};
      }

      return service.request(user, method, address, body, "Claude on a-box");
    },
  };
  const sri = async (...words) => run(words, world);
  const unsigned = await sri("projects");
  assert.equal(unsigned.code, 1);
  assert.match(unsigned.stderr, /Not signed in/);
  const begun = await sri("login");
  assert.match(begun.stdout, /I let Claude on a-box act for me in SRI: 1234/);
  assert.match(begun.stdout, /direct message to Overlay/);
  const done = await sri("login", "--finish");
  assert.equal(done.code, 0, done.stderr);
  assert.match(
    done.stdout,
    /Signed in as Ada Park, as their agent "Claude on a-box"/,
  );
  const session = JSON.parse(
    await fs.readFile(path.join(home, "session.json"), "utf8"),
  );
  assert.equal(session.token, "token-11");
  assert.equal(
    (await fs.stat(path.join(home, "session.json"))).mode & 0o777,
    0o600,
  );
  await sri(
    "act",
    "create-project",
    "--title",
    "Ada's own",
    "--description",
    "",
  );
  assert.match((await sri("projects")).stdout, /Ada's own/);

  // Signed out and in again as someone else, nothing of Ada's is left.
  assert.equal((await sri("logout")).code, 0);
  user = 12;
  sentence = false;
  await sri("login");
  assert.equal((await sri("login", "--finish")).code, 0);
  const other = await sri("projects");
  assert.doesNotMatch(other.stdout, /Ada's own/);
  assert.match(other.stdout, /No project yet/);
});

test("what an agent reads is the library as the app keeps it, and things are said by name", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  // Fields said singly; a thing by a part of its name, the person as "me".
  const out = await a.ok(
    "act",
    "save-plan",
    "--id",
    "basis sync",
    "--date",
    "2027-01-12",
    "--time",
    "15:30",
    "--zone",
    "Europe/Amsterdam",
  );
  assert.match(out, /Done: save-plan of meeting "Basis sync"/);
  assert.match(out, /date: nothing -> "2027-01-12"/);
  await a.ok(
    "act",
    "add-task",
    "--projectId",
    "probe",
    "--text",
    "Write it up",
    "--ownerId",
    "me",
    "--due",
    "2027-01-10",
  );
  await a.ok(
    "act",
    "add-task",
    "--project-id",
    made.id.slice(0, 8),
    "--text",
    "Ask Noor",
    "--ownerId",
    "Noor Haddad",
  );
  await a.ok(
    "act",
    "set-task",
    "--projectId",
    "probe",
    "--id",
    "write it up",
    "--status",
    "risk",
  );
  await a.ok("notes", "append", "probe", "First line.");
  await a.ok("notes", "append", "probe", "Second line.");
  await a.ok("notes", "replace", "probe", "--old", "Second", "--new", "2nd");

  assert.match(
    await a.ok("projects"),
    /Probe the basis {2}\(2 open to-dos, 1 topic, 1 meeting, 1 person\)/,
  );
  const shown = await a.ok("show", "probe");
  assert.match(shown, /^Project "Probe the basis"/);
  assert.match(shown, /First line\.\n {2}2nd line\./);
  assert.match(
    shown,
    /To-dos \(2\):\n.*Write it up {2}\[Ada Park, 2027-01-10, risk\]/,
  );
  assert.match(shown, /Topics \(1\):\n.*Is the basis unique\?/);
  assert.match(
    shown,
    /Meetings \(1\):\n.*Basis sync {2}\[Ada Park, 2027-01-12, 15:30/,
  );
  const meeting = await a.ok("show", "basis sync");
  assert.match(meeting, /^Meeting "Basis sync"/);
  assert.match(meeting, /in project "Probe the basis"/);
  assert.match(
    meeting,
    /questionId: [\da-f]{8} \(topic "Is the basis unique\?"\)/,
  );
  assert.match(meeting, /ownerId: [\da-f]{8} \(person "Ada Park"\)/);
  // As JSON a thing is as the app keeps it, whole.
  const whole = await a.json("show", made.meeting);
  assert.equal(whole.id, made.meeting);
  assert.equal(whole.minutes, 60);
  const history = (await a.json("show", "write it up")).history;
  assert.equal(history.at(-1).by, `Ada Park, through their agent ${agentName}`);
  assert.equal(
    (await a.json("notes", "probe")).notes,
    "First line.\n2nd line.",
  );
  assert.match(await a.ok("list", "todos", "--project", "probe"), /Ask Noor/);
  assert.match(await a.ok("coming"), /2027-01-10 +to-do .*Write it up/);
  assert.match(await a.ok("coming"), /2027-01-12 15:30 +meeting .*Basis sync/);
  const library = await a.json("library");
  assert.equal(library.plans[0].id, made.meeting);

  // A to-do's project is the one it is in; what may be empty in something
  // new need not be said; a listing can be of one project.
  await a.ok("act", "set-task", "--id", "ask noor", "--due", "2027-01-11");
  const answered = await a.json(
    "act",
    "answer",
    "--questionId",
    "unique",
    "--text",
    "Yes.",
    "--from",
    "self",
  );
  assert.equal(answered.made[0].kind, "answer");
  assert.match(
    await a.ok("show", "probe"),
    /Is the basis unique\? {2}\(1 answer\)/,
  );
  assert.match(
    await a.ok("show", "probe"),
    /Ask Noor {2}\[Noor Haddad, 2027-01-11, open\]/,
  );
  await a.ok("act", "add-member", "--id", "probe", "--name", "Noor Haddad");
  const people = await a.ok("list", "people", "--project", "probe");
  assert.match(people, /Ada Park/);
  assert.match(people, /Noor Haddad/);
  assert.doesNotMatch(people, /Sam/);
  assert.doesNotMatch(await a.ok("people"), /Sam/);
  assert.match(await a.ok("people", "sam"), /Sam Okafor/);
  assert.match(await a.ok("coming", "--project", "probe"), /Ask Noor/);
  const flag = await a.sri("projects", "--open");
  assert.match(flag.stderr, /There is no option --open here/);

  // What is wrong is said so that it can be put right.
  const cases = [
    [["act", "save-plam", "--id", "x"], /There is no action "save-plam"/],
    [
      ["act", "save-plan", "--id", "basis", "--colour", "red"],
      /save-plan has no field "colour"/,
    ],
    [
      ["act", "save-plan", "--id", "basis", "--minutes", "2"],
      /minutes: it takes whole number \(from 5 to 1440\)/,
    ],
    [
      ["act", "save-plan", "--id", "basis", "--date", "next Tuesday"],
      /date: it takes day \(YYYY-MM-DD\) \| null/,
    ],
    [
      ["act", "save-plan", "--id", "nothing like it"],
      /There is no thing "nothing like it"/,
    ],
    [["show", "i"], /is more than one thing/],
    [
      ["notes", "replace", "probe", "--old", "absent", "--new", "x"],
      /do not have that text/,
    ],
    [
      ["act", "delete-task", "--projectId", "probe", "--id", made.topic],
      /not found/i,
    ],
    [["plan-meeting"], /plan-meeting is an action: sri act plan-meeting/],
  ];
  for (const [words, said] of cases) {
    // eslint-disable-next-line no-await-in-loop
    const failed = await a.sri(...words);
    assert.equal(failed.code, 1, words.join(" "));
    assert.match(failed.stderr, said, words.join(" "));
  }

  // Nothing was changed by any of those.
  assert.equal((await a.json("show", made.meeting)).minutes, 60);
});

test("an agent and a person change the same project, and both changes stand", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  const mine = await computer(t, a.service);
  await a.ok("notes", "set", "probe", "One.\nTwo.\nThree.");
  let library = await mine.sync();
  assert.equal(library.projects[0].notes, "One.\nTwo.\nThree.");
  assert.equal(library.plans[0].title, "Basis sync");
  // What an agent wrote is marked as written through it.
  const docs = a.service.request(11, "GET", `/projects/${made.id}`).body.docs;
  assert.ok(
    docs.every((doc) => doc.kind === "person" || doc.updated_via === agentName),
  );

  // The person changes the first line and adds a to-do while the agent,
  // which has not read that yet, changes the last line and adds another.
  const before = mine.store.read().projects[0];
  mine.store.act({
    type: "save-project",
    id: made.id,
    title: before.title,
    description: before.description,
    notes: "One, by the person.\nTwo.\nThree.",
    tasks: before.tasks,
  });
  mine.store.act({
    type: "add-task",
    projectId: made.id,
    text: "The person's",
    ownerId: null,
    planId: null,
    due: null,
  });
  // The person's app sends it just as the agent's change is under way.
  let raced = false;
  a.world.before = async (method, address) => {
    if (!raced && method === "POST" && address.endsWith("/docs")) {
      raced = true;
      await mine.sync();
    }
  };

  await a.ok(
    "notes",
    "replace",
    "probe",
    "--old",
    "Three.",
    "--new",
    "Three, by the agent.",
  );
  a.world.before = undefined;
  await a.ok(
    "act",
    "add-task",
    "--projectId",
    "probe",
    "--text",
    "The agent's",
  );
  library = await mine.sync();
  assert.equal(
    library.projects[0].notes,
    "One, by the person.\nTwo.\nThree, by the agent.",
  );
  assert.deepEqual(
    library.projects[0].tasks.map((task) => task.text).toSorted(),
    ["The agent's", "The person's"],
  );
  assert.equal(
    (await a.json("notes", "probe")).notes,
    library.projects[0].notes,
  );

  // What others changed since the agent last asked, and not its own.
  assert.match(await a.ok("changes"), /Noted how things stand/);
  await a.ok(
    "act",
    "add-task",
    "--projectId",
    "probe",
    "--text",
    "Another of the agent's",
  );
  mine.store.act({
    type: "plan-summary",
    id: made.meeting,
    summary: "The person's summary.",
  });
  await mine.sync();
  const changes = await a.ok("changes");
  assert.match(changes, /changed "Basis sync"/);
  assert.match(changes, /summary: nothing -> "The person's summary\."/);
  assert.doesNotMatch(changes, /Another of the agent's/);
  assert.match(await a.ok("changes"), /Nothing changed since you last asked/);

  // What the agent removed it can put back.
  const removed = await a.ok("act", "delete-question", "--id", "unique");
  const entry = /sri restore (\d+)/.exec(removed)[1];
  assert.equal((await mine.sync()).questions.length, 0);
  assert.match(await a.ok("log"), new RegExp(`${entry}  .*delete-question`));
  assert.equal((await mine.sync()).plans[0].items.length, 0);
  mine.store.act({type: "plan-decision", id: made.meeting, decision: "stop"});
  await mine.sync();
  await a.ok("restore", entry);
  assert.match(
    await a.ok("log"),
    /restore \d+\n.*questions:\n.*added "Is the basis unique\?"/s,
  );
  assert.match(await a.ok("log"), /delete-question {2}\(put back since\)/);
  assert.doesNotMatch(await a.ok("changes"), /Is the basis unique/);
  // With its place on the meeting's agenda, and around what the person
  // changed on that meeting since.
  library = await mine.sync();
  assert.equal(library.questions[0].text, "Is the basis unique?");
  assert.equal(library.plans[0].items[0].questionId, made.topic);
  assert.equal(library.plans[0].decision, "stop");
  assert.equal(library.plans[0].summary, "The person's summary.");

  // Who is in a project is the service's to say, as in the app.
  await a.ok("act", "add-member", "--id", "probe", "--name", "Noor Haddad");
  assert.deepEqual(
    a.service.request(11, "GET", `/projects/${made.id}`).body.members,
    [
      {user_id: 11, role: "owner"},
      {user_id: 12, role: "member"},
    ],
  );
  const noors = await computer(t, a.service, 12);
  assert.equal((await noors.sync()).projects[0].title, "Probe the basis");
  const nobody = await a.sri(
    "act",
    "add-member",
    "--id",
    "probe",
    "--name",
    "Nobody Known",
  );
  assert.match(nobody.stderr, /Only someone with a Zulip account/);
});

test("what is in no project, and what only the person's app can do", async (t) => {
  const a = await agent(t);
  const mine = await computer(t, a.service);
  // Until the person says so, an agent sees projects only.
  assert.match(await a.ok("whoami"), /What is in no project you do not see/);
  const early = await a.sri(
    "act",
    "save-sprint",
    "--sprint",
    '{"label":"W","start":"2027-01-04","end":"2027-01-29"}',
  );
  assert.equal(early.code, 1);
  assert.match(
    early.stderr,
    /in no project, or that is kept only on the person's computer/,
  );
  assert.equal(mine.store.read().schedule, null);

  mine.store.act({type: "agents", see: true, act: false});
  mine.store.act({
    type: "save-event",
    id: null,
    label: "Retreat",
    date: "2027-02-10",
    end: null,
    place: "",
    detail: "",
  });
  const file = path.join(a.home, "Findings.md");
  await fs.writeFile(file, "# Findings\n");
  await mine.store.importFiles([file], null, false);
  mine.share.held = () => [
    {
      id: "meeting 1",
      title: "Standup",
      start: "2026-12-29T10:00:00.000Z",
      status: "done",
      participants: ["Ada Park"],
      research: false,
      problem: "",
      notes: "We agreed on the probe.",
      notesShared: false,
      approved: false,
      brief: null,
      driveUrl: null,
      censored: [],
      approvable: false,
      reason: "",
      reviewer: "",
      locked: false,
      sriUrl: null,
      transcript: "Ada: let us keep the probe.",
      transcriptShared: null,
    },
  ];
  await mine.sync();
  const place = mine.store.read().agents.space;
  const paper = mine.store.read().papers[0];
  a.service.request(
    11,
    "PUT",
    `/projects/${place}/files/${paper.id}`,
    Buffer.from("# Findings\n"),
  );

  assert.match(
    await a.ok("whoami"),
    /You also see what is in no project.*does not act for you/s,
  );
  assert.match(await a.ok("list", "events"), /Retreat/);
  await a.ok(
    "act",
    "save-event",
    "--id",
    "retreat",
    "--label",
    "Winter retreat",
  );
  await a.ok(
    "act",
    "ask",
    "--text",
    "A topic of no project",
    "--detail",
    "",
    "--projectId",
    "null",
  );
  assert.match(await a.ok("held"), /meeting 1 {2}2026-12-29T10:00 {2}Standup/);
  assert.match(
    await a.ok("held", "standup"),
    /notes: We agreed on the probe\./,
  );
  assert.match(
    await a.ok("held", "standup", "--transcript"),
    /Ada: let us keep the probe\./,
  );
  assert.match(await a.ok("file", "list"), /Findings\.md {2}11 bytes/);
  const out = path.join(a.home, "fetched.md");
  await a.ok("file", "get", paper.id.slice(0, 8), "--out", out);
  assert.equal(await fs.readFile(out, "utf8"), "# Findings\n");

  // The app, opened again, has the agent's changes, and what is the
  // app's alone on the service is as the app left it.
  let library = await mine.sync();
  assert.equal(library.events[0].label, "Winter retreat");
  assert.equal(library.questions[0].text, "A topic of no project");
  assert.equal(library.papers.length, 1);
  const kinds = () =>
    [...a.service.projects.get(place).docs.values()]
      .filter((doc) => doc.body !== null)
      .map((doc) => doc.kind)
      .toSorted();
  assert.deepEqual(kinds(), [
    "event",
    "held",
    "paper",
    "question",
    "space",
    "transcript",
  ]);
  assert.ok(
    [...a.service.projects.get(place).docs.values()]
      .filter((doc) =>
        ["space", "held", "transcript", "paper"].includes(doc.kind),
      )
      .every((doc) => doc.updated_via === ""),
    "the agent wrote over what is the app's",
  );

  // What only the app can do is refused until the person lets it act.
  const refused = await a.sri(
    "app",
    "calendar",
    "--meeting",
    "x",
    "--what",
    "send",
  );
  assert.equal(refused.code, 1);
  const unasked = await a.sri("act", "delete-paper", "--id", "findings");
  assert.match(unasked.stderr, /does not act for agents/);
  mine.store.act({type: "agents", see: true, act: true});
  await mine.sync();
  const asked = await a.json("act", "delete-paper", "--id", paper.title);
  assert.equal(asked.state, "asked");
  assert.match(
    await a.ok("app", "list"),
    /asked {4}act {2}delete-paper of artifact/,
  );
  // The app, open, does it and says how it went.
  await mine.sync();
  const [request] = mine.share.requests();
  assert.equal(request.via, agentName);
  assert.deepEqual(sriActionSchema.parse(request.request.args.action), {
    type: "delete-paper",
    id: paper.id,
  });
  mine.store.act(request.request.args.action);
  mine.share.answer(request.id, {
    ...request.request,
    state: "done",
    result: "Artifact removed.",
    doneAt: new Date().toISOString(),
  });
  await mine.sync();
  assert.match(
    await a.ok("app", "show", asked.asked.slice(0, 8)),
    /state: done\n.*\nresult: Artifact removed\./,
  );
  assert.match(await a.ok("file", "list"), /no artifacts/);

  // Switched off again, the agent's library has nothing of it any more.
  mine.store.act({type: "agents", see: false, act: false});
  a.service.projects.delete(place); // As the window takes the place away.
  assert.match(await a.ok("whoami"), /What is in no project you do not see/);
  assert.match(await a.ok("list", "events"), /None|Nothing/);
  library = await mine.sync();
  assert.equal(library.events[0].label, "Winter retreat");
});

test("after a meeting: which wait, what to hold the notes against, and proposals in the app's own form", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  await a.ok(
    "act",
    "save-plan",
    "--id",
    made.meeting,
    "--date",
    "2026-12-28",
    "--time",
    "10:00",
    "--zone",
    "Europe/Amsterdam",
    "--planType",
    "checkpoint",
  );
  await a.ok(
    "act",
    "add-task",
    "--projectId",
    "probe",
    "--text",
    "Repeat the sweep",
    "--ownerId",
    "me",
  );
  await a.ok("act", "add-member", "--id", "probe", "--name", "Noor Haddad");
  const now = () => new Date("2026-12-30T12:00:00Z");
  a.world.now = now;
  const waiting = await a.json("meeting", "waiting");
  assert.equal(waiting.meetings.length, 1);
  assert.equal(waiting.meetings[0].id, made.meeting);
  assert.equal(waiting.meetings[0].start, "2026-12-28T09:00:00.000Z");
  const context = await a.json("meeting", "context", made.meeting);
  assert.equal(context.meeting.title, "Basis sync");
  assert.deepEqual(context.people.toSorted(), ["Ada Park", "Noor Haddad"]);
  assert.equal(context.questions[0].id, made.topic);
  assert.equal(context.open[0].text, "Repeat the sweep");
  assert.equal(context.type, "checkpoint");

  const todo = context.open[0].id;
  const cards = await a.file({
    from: "the Meet transcript of 28 December",
    cards: [
      {
        kind: "todo",
        text: "Write the probe",
        owner: "Noor Haddad",
        due: "2027-01-05",
      },
      {kind: "status", step: todo.slice(0, 8), status: "done"},
      {kind: "outcome", question: "unique", text: "It is unique."},
      {kind: "decision", text: "Keep the linear probe."},
      {kind: "post", text: "A short summary."},
    ],
  });
  // One card wrong, and nothing is put on the meeting.
  const wrong = await a.file({
    from: "x",
    cards: [
      {kind: "todo", text: "Fine"},
      {kind: "status", step: todo, status: "finished"},
      {kind: "outcome", question: "no such topic", text: "x"},
    ],
  });
  const refused = await a.sri("meeting", "propose", made.meeting, wrong);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Nothing was put on the meeting/);
  assert.match(refused.stderr, /card 2 \(status\): status/);
  assert.match(
    refused.stderr,
    /card 3 \(outcome\): There is no topic "no such topic"/,
  );
  assert.equal((await a.json("show", made.meeting)).follow, null);

  // What the app's form would let pass as nothing is said instead.
  const loose = await a.file({
    from: "x",
    cards: [
      {kind: "todo", text: "A", due: "8 January"},
      {kind: "todo", text: "B", due: "2027-02-30", owner: "Nobody Atall"},
      {kind: "todo", text: "C", colour: "red"},
    ],
  });
  const strict = await a.sri("meeting", "propose", made.meeting, loose);
  assert.equal(strict.code, 1);
  assert.match(
    strict.stderr,
    /card 1 \(todo\): due: "8 January" is not something it takes/,
  );
  assert.match(
    strict.stderr,
    /card 2 \(todo\): due: there is no day 2027-02-30/,
  );
  assert.match(
    strict.stderr,
    /card 2 \(todo\): "Nobody Atall" is not one of the people who can be named: /,
  );
  assert.match(strict.stderr, /card 3 \(todo\): it has no "colour"/);
  const nameless = await a.sri(
    "meeting",
    "propose",
    made.meeting,
    await a.file({cards: [{kind: "decision", text: "D"}]}),
  );
  assert.match(nameless.stderr, /with "from" saying what you read/);
  // A dry run puts nothing on the meeting.
  assert.match(
    await a.ok("meeting", "propose", made.meeting, cards, "--check"),
    /The file is in order: 5 cards/,
  );
  assert.equal((await a.json("show", made.meeting)).follow, null);

  const put = await a.json("meeting", "propose", "basis sync", cards);
  assert.equal(put.cards.length, 5);
  // A person's app reads the cards and says yes to one, with its own code.
  const mine = await computer(t, a.service);
  let library = await mine.sync();
  const plan = library.plans[0];
  assert.equal(plan.held, true);
  assert.equal(plan.follow.by, agentName);
  assert.deepEqual(
    plan.follow.cards.map((card) => [card.kind, card.state]),
    [
      ["todo", "proposed"],
      ["status", "proposed"],
      ["outcome", "proposed"],
      ["decision", "proposed"],
      ["post", "proposed"],
    ],
  );
  assert.equal(plan.follow.cards[1].stepId, todo);
  assert.equal(plan.follow.cards[2].questionId, made.topic);
  mine.store.act({
    type: "follow-accept",
    id: plan.id,
    cardId: plan.follow.cards[0].id,
    by: "Ada Park",
  });
  library = await mine.sync();
  assert.ok(
    library.projects[0].tasks.some((task) => task.text === "Write the probe"),
  );

  // Cards nobody decided yet are in the way; with cards, it waits no more.
  const again = await a.sri("meeting", "propose", made.meeting, cards);
  assert.match(
    again.stderr,
    /nobody has decided yet, put there by Claude in a test on /,
  );
  assert.equal((await a.json("meeting", "waiting")).meetings.length, 0);
  assert.equal(
    (await a.json("meeting", "waiting", "--all")).meetings.length,
    1,
  );
  assert.match(await a.ok("meeting", "propose", "--form"), /"renegotiated"/);

  // A checkpoint a day ahead with no memo.
  await a.ok(
    "act",
    "plan-meeting",
    "--projectId",
    "probe",
    "--questionId",
    "null",
    "--title",
    "Checkpoint two",
    "--planType",
    "checkpoint",
  );
  await a.ok(
    "act",
    "save-plan",
    "--id",
    "checkpoint two",
    "--date",
    "2026-12-31",
    "--time",
    "09:00",
    "--zone",
    "Europe/Amsterdam",
  );
  const missing = await a.json("meeting", "missing-memos");
  assert.deepEqual(
    missing.meetings.map((one) => one.title),
    ["Checkpoint two"],
  );
  await a.ok(
    "act",
    "plan-memo",
    "--id",
    "checkpoint two",
    "--memo",
    '{"state": "On track."}',
  );
  assert.equal((await a.json("meeting", "missing-memos")).meetings.length, 0);

  // Proposals that wait on a meeting nobody owns: nobody is told of them,
  // so what is due lists them apart for the agent to tell its person.
  assert.doesNotMatch(await a.ok("due"), /Nobody owns/);
  await a.ok("act", "plan-owner", "--id", made.meeting, "--ownerId", "null");
  const due = await a.ok("due");
  assert.match(
    due,
    /Nothing is due or owed\.\n\nNobody owns these meetings, so nobody is told that proposals wait on them:\n {2}[\da-f]{8} {2}Basis sync {2}\(Probe the basis\): 4 proposals nobody has decided\n {2}Tell the person\./,
  );
  assert.deepEqual(
    (await a.json("due")).unowned.map((one) => [one.title, one.proposals]),
    [["Basis sync", 4]],
  );
  await a.ok("act", "plan-owner", "--id", made.meeting, "--ownerId", "me");
  assert.doesNotMatch(await a.ok("due"), /Nobody owns/);
});

test("the built file runs on its own and lists the app's actions", async () => {
  const file = new URL("../sri-cli/sri.mjs", import.meta.url).pathname;
  const node = promisify(execFile);
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-built-"));
  try {
    const env = {...process.env, SRI_HOME: home, NODE_OPTIONS: ""};
    const help = await node(process.execPath, [file, "help"], {env});
    assert.match(help.stdout, /sri actions/);
    const listed = JSON.parse(
      (await node(process.execPath, [file, "actions", "--json"], {env})).stdout,
    );
    assert.equal(listed.actions.length, sriActionSchema.options.length);
    const one = await node(process.execPath, [file, "actions", "plan-sprint"], {
      env,
    });
    assert.match(one.stdout, /--meetings: list/);
    await assert.rejects(
      node(process.execPath, [file, "projects"], {env}),
      /Not signed in/,
    );
  } finally {
    await fs.rm(home, {recursive: true, force: true});
  }
});

test("reading writes nothing, and a tool older than the app loses nothing of what it does not know", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  await a.ok(
    "act",
    "add-task",
    "--projectId",
    "probe",
    "--text",
    "Write it up",
  );
  // A newer app wrote things this tool's forms do not have: a field of the
  // meeting, a field of a to-do, a kind of document.
  const docs = a.service.projects.get(made.id).docs;
  const plan = docs.get(`plan/${made.meeting}`);
  plan.body.venue = {room: "B2", floor: 3};
  const about = docs.get(`project/${made.id}`);
  about.body.tasks[0].colour = "red";
  about.body.budget = 12;
  const {summary: _, ...older} = plan.body;
  // And an older app wrote a document without a field this tool has.
  plan.body = older;
  for (const doc of [plan, about]) {
    doc.version += 1;
    doc.rev = a.service.projects.get(made.id).rev += 1;
    doc.updated_via = "";
  }

  a.service.request(11, "POST", `/projects/${made.id}/docs`, {
    changes: [{kind: "budget", id: "2027", body: {euros: 5}, base: 0}],
  });
  const stands = kept(a.service);
  await a.ok("projects");
  await a.ok("show", "probe");
  await a.ok("show", "basis sync");
  await a.ok("changes");
  await a.ok("meeting", "waiting");
  assert.equal(kept(a.service), stands, "reading wrote to the service");

  // A change sends the document it changed, and no other.
  await a.ok(
    "act",
    "plan-decision",
    "--id",
    "basis sync",
    "--decision",
    "pivot",
  );
  assert.equal(plan.version, docs.get(`plan/${made.meeting}`).version - 1);
  assert.equal(docs.get(`project/${made.id}`).version, about.version);
  await a.ok(
    "act",
    "set-task",
    "--projectId",
    "probe",
    "--id",
    "write it up",
    "--status",
    "done",
  );
  await a.ok("act", "add-task", "--projectId", "probe", "--text", "Another");
  const now = {
    plan: docs.get(`plan/${made.meeting}`).body,
    project: docs.get(`project/${made.id}`).body,
  };
  assert.equal(now.plan.decision, "pivot");
  assert.deepEqual(now.plan.venue, {room: "B2", floor: 3});
  assert.equal(now.project.budget, 12);
  assert.equal(now.project.tasks.length, 2);
  assert.equal(now.project.tasks[0].status, "done");
  assert.equal(now.project.tasks[0].colour, "red");
  assert.deepEqual(docs.get("budget/2027").body, {euros: 5});
});

test("what a change brings with it outside the library is posted by the bot, or left owed and done later", async (t) => {
  const a = await agent(t);
  const channel = "https://chat.invalid/#narrow/channel/5-probe";
  const made = await a.act("create-project", {
    title: "Probe the basis",
    description: "",
    channel,
  });
  const id = made.made[0].id;
  // The project's first meeting, planned with no app open: the thread its
  // meetings are posted in is opened by the bot, for the person, and the
  // project names it.
  const planned = await a.json(
    "act",
    "plan-meeting",
    "--projectId",
    "probe",
    "--questionId",
    "null",
    "--title",
    "Basis sync",
  );
  assert.deepEqual(planned.effects, [
    {what: "meetings-thread", about: id, done: true, owed: false, reason: ""},
  ]);
  assert.equal(a.service.posts.length, 1);
  // The agent is told what was posted and where, and its log has it.
  assert.match(
    await a.ok("log"),
    /plan-meeting\n(?:.*\n)*.*Posted in Zulip by the overlay's bot.*the thread for the project's meetings, at https:\/\/chat\.invalid\/#narrow\/channel\/5-probe\/topic\/Meetings\/near\/9000\.\n.*The person is told: the post's first line mentions them, so Zulip notifies them\.\n.*In the topic "Meetings", under the bot's own first line \("For Ada Park, via their Claude \(Claude in a test\)\."\), it says:\n.*\*\*The meetings of Probe the basis\*\*/,
  );
  assert.match(
    await a.ok("actions", "plan-meeting"),
    /After it, as in the app: the thread for the project's meetings is opened in Zulip/,
  );
  const [post] = a.service.posts;
  assert.equal(post.for, 11);
  assert.equal(post.via, agentName);
  assert.equal(post.stream_id, 5);
  assert.equal(post.topic, "Meetings");
  assert.match(
    post.content,
    /\*\*The meetings of Probe the basis\*\* are posted in this thread/,
  );
  const mine = await computer(t, a.service);
  let library = await mine.sync();
  assert.equal(
    library.projects[0].meetings,
    `${channel}/topic/Meetings/near/${post.answer.message_id}`,
  );
  assert.deepEqual(library.projects[0].owed, []);
  // A second meeting opens no second thread.
  await a.ok(
    "act",
    "plan-meeting",
    "--projectId",
    "probe",
    "--questionId",
    "null",
    "--title",
    "Another",
  );
  assert.equal(a.service.posts.length, 1);

  // A topic's thread, where the bot cannot post: said, and left owed.
  a.service.refusePosts =
    "the bot is not in that channel: someone in a private channel has to add Overlay to it";
  const asked = await a.sri(
    "act",
    "ask",
    "--projectId",
    "probe",
    "--text",
    "Is the basis unique?",
    "--json",
  );
  assert.equal(asked.code, 0, asked.stderr);
  const topic = JSON.parse(asked.stdout);
  assert.equal(topic.effects[0].done, false);
  assert.equal(topic.effects[0].owed, true);
  assert.match(topic.effects[0].reason, /the bot is not in that channel/);
  const said = await a.ok(
    "act",
    "ask",
    "--projectId",
    "probe",
    "--text",
    "Does it scale?",
  );
  assert.match(
    said,
    /Not posted: the topic's own thread, because the bot is not in that channel.*noted on the project as owed/s,
  );
  library = await mine.sync();
  assert.equal(library.questions[0].threads.length, 0);
  assert.equal(library.projects[0].owed.length, 2);
  const [owed] = library.projects[0].owed;
  assert.equal(owed.what, "topic-thread");
  assert.equal(owed.about, library.questions[0].id);
  assert.equal(owed.for, 11);
  assert.equal(owed.via, agentName);
  assert.match(owed.reason, /the bot is not in that channel/);
  assert.match(
    await a.ok("show", "probe"),
    /owed:\n {2}- .*\n {4}what: topic-thread/,
  );
  const listed = await a.json("due", "--list");
  assert.deepEqual(
    listed.due.map((one) => one.what),
    ["topic-thread", "topic-thread"],
  );

  // The bot let in, sri due does the one; the person's own app, opened,
  // would do the other: what is owed for them is theirs to do.
  a.service.refusePosts = undefined;
  mine.store.act({
    type: "save-question",
    id: library.questions[1].id,
    text: library.questions[1].text,
    detail: "",
    projectId: id,
    askedBy: "",
    threads: [`${channel}/topic/Does.20it.20scale.3F/near/77`],
  });
  library = await mine.sync();
  assert.equal(
    library.projects[0].owed.length,
    1,
    "done by the app, it is owed no more",
  );
  const done = await a.ok("due");
  assert.match(
    done,
    /the topic's own thread, of topic "Is the basis unique\?".*owed since/,
  );
  assert.match(done, /Posted in Zulip by the overlay's bot/);
  assert.equal(a.service.posts.length, 2);
  assert.equal(a.service.posts[1].topic, "Is the basis unique?");
  library = await mine.sync();
  assert.deepEqual(library.projects[0].owed, []);
  assert.equal(library.questions[0].threads.length, 1);
  assert.match(await a.ok("due"), /Nothing is due or owed/);

  // By the clock: a checkpoint a day ahead with no memo, the person's own.
  // Reminding the project's people of it is the person's app's alone: it
  // goes only where the project's Zulip channel is private, which only the
  // app can tell, and it waits in Zulip from the person's own account. The
  // tool says how it stands, and sends, schedules and notes nothing.
  await a.ok("act", "add-member", "--id", "probe", "--name", "Noor Haddad");
  await a.ok(
    "act",
    "save-plan",
    "--id",
    "basis sync",
    "--date",
    "2026-12-31",
    "--time",
    "09:00",
    "--zone",
    "Europe/Amsterdam",
    "--planType",
    "checkpoint",
  );
  a.world.now = () => new Date("2026-12-30T12:00:00Z");
  assert.match(
    await a.ok("due"),
    /^Nothing is due or owed\.\n\nThe memo of these checkpoints of the person's is due and not written\. Reminding the project's people of it is their app's alone, not yours and not the bot's:\n.*Basis sync {2}\(Probe the basis\), 2026-12-31 09:00: no reminder waits in Zulip\. The person's app sends it when it is next open before the meeting, and only where the project's Zulip channel is private\.\n.*Nothing is posted for these and nothing is noted as owed\./,
  );
  assert.equal(a.service.posts.length, 2, "the bot was asked for nothing");
  library = await mine.sync();
  const checkpoint = library.plans.find((plan) => plan.title === "Basis sync");
  assert.equal(checkpoint.reminded, "");
  assert.equal(checkpoint.scheduled, null);
  assert.deepEqual(library.projects[0].owed, []);
  // Nor is it noted by hand: not as owed, and not as sent or as waiting,
  // which are the app's own notes.
  const owing = await a.sri(
    "act",
    "owe",
    "--projectId",
    "probe",
    "--what",
    "memo-reminder",
    "--about",
    "basis sync",
  );
  assert.equal(owing.code, 1);
  assert.match(
    owing.stderr,
    /what: it takes "meetings-thread" \| "topic-thread" \| "proposals-ready" \| "calendar"/,
  );
  for (const type of ["plan-reminded", "plan-scheduled"]) {
    // eslint-disable-next-line no-await-in-loop
    const refused = await a.sri("act", type, "--id", "basis sync");
    assert.equal(refused.code, 1, type);
    assert.match(refused.stderr, /is not an agent's to run\. It is the app's/);
  }

  assert.match(
    await a.ok("actions", "owe"),
    /The reminder that a checkpoint's memo is due is not among them/,
  );
  assert.match(
    await a.ok("help", "due"),
    /The reminder that a checkpoint's memo is due is not yours, and not the\nbot's: it is the app's alone, of the person whose meeting it is\./,
  );
  // The person's app has put the reminder in Zulip ahead of time, from
  // their own account: the tool says that it waits there, and a change
  // the agent makes to the meeting leaves the app's note of it as it is.
  const scheduled = {
    by: 11,
    at: "2026-12-30T08:00:00.000Z",
    ids: [{to: 12, id: 501}],
  };
  mine.store.act({type: "plan-scheduled", id: checkpoint.id, scheduled});
  await mine.sync();
  const waits = await a.json("due");
  assert.deepEqual(waits.due, []);
  assert.deepEqual(
    waits.reminders.map((one) => [one.title, one.scheduled, one.scheduledFor]),
    [["Basis sync", 1, scheduled.at]],
  );
  assert.match(
    await a.ok("due"),
    /Basis sync.*: 1 reminder was put in Zulip ahead of time, from the person's own account, for 2026-12-30 08:00 UTC: Zulip sends it whether or not an app is open\./,
  );
  await a.ok("act", "plan-part-add", "--id", "basis sync", "--title", "Round");
  library = await mine.sync();
  assert.deepEqual(
    library.plans.find((plan) => plan.id === checkpoint.id).scheduled,
    scheduled,
  );
  assert.equal(a.service.posts.length, 2);
  // Once the app notes that the people were reminded, nothing is said of
  // it any more.
  mine.store.act({type: "plan-scheduled", id: checkpoint.id, scheduled: null});
  mine.store.act({type: "plan-reminded", id: checkpoint.id});
  await mine.sync();
  assert.equal(await a.ok("due"), "Nothing is due or owed.\n");

  // A mention of many in what is posted: the bot makes it silent, and the
  // tool says so.
  const loud = await a.ok(
    "act",
    "ask",
    "--projectId",
    "probe",
    "--text",
    "Shall we tell @**all**?",
    "--detail",
    "Asking @**all** and the @*core team*, and @**Noor Haddad**.",
  );
  assert.match(
    loud,
    /The bot notifies nobody in bulk for an agent: @\*\*all\*\*, @\*core team\* were made silent/,
  );
  assert.match(
    loud,
    /it says:\n {4}\*\*Shall we tell @_\*\*all\*\*\?\*\*\n {4}Asking @_\*\*all\*\* and the @_\*core team\*, and @\*\*Noor Haddad\*\*\./,
  );
  assert.equal(
    a.service.posts.at(-1).content,
    "**Shall we tell @_**all**?**\nAsking @_**all** and the @_*core team*, and @**Noor Haddad**.",
  );

  // The calendar: the event to make is handed over and owed until linked.
  const event = await a.json("meeting", "event", "basis sync");
  assert.equal(event.start, "2026-12-31T08:00:00.000Z");
  assert.match(event.summary, /Basis sync/);
  assert.match(event.then, /sri act plan-attach --id /);
  library = await mine.sync();
  assert.deepEqual(
    library.projects[0].owed.map((one) => one.what),
    ["calendar"],
  );
  assert.match(
    await a.ok("due"),
    /the meeting's event in Google Calendar.*owed since.*Make it in the person's own Google Calendar.*as things stand nobody else makes it/s,
  );
  await a.ok(
    "act",
    "plan-attach",
    "--id",
    "basis sync",
    "--mine",
    "true",
    "--occurrence",
    JSON.stringify({
      id: "event-9",
      date: "2026-12-31",
      time: "09:00",
      zone: "Europe/Amsterdam",
      minutes: 60,
      url: "https://calendar.invalid/e/9",
      meet: "https://meet.invalid/abc",
    }),
  );
  library = await mine.sync();
  assert.deepEqual(library.projects[0].owed, []);
  assert.match(await a.ok("due"), /Nothing is due or owed/);
});

test("what an agent does is marked as done through it, and it casts the person's one vote", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  await a.ok(
    "act",
    "add-task",
    "--projectId",
    "probe",
    "--text",
    "Write it up",
  );
  await a.ok("act", "set-task", "--id", "write it up", "--status", "done");
  const todo = await a.json("show", "write it up");
  assert.equal(
    todo.history.at(-1).by,
    `Ada Park, through their agent ${agentName}`,
  );
  const lied = await a.sri(
    "act",
    "set-task",
    "--id",
    "write it up",
    "--status",
    "open",
    "--by",
    "Ada Park",
  );
  assert.equal(lied.code, 1);
  assert.match(lied.stderr, /"by" is not yours to say/);
  // Saying yes is the person's own: an agent proposes, and its yes to a
  // proposal or to a charter is refused, with what the person can do.
  const cards = await a.file({
    from: "the notes",
    cards: [{kind: "decision", text: "Keep the probe."}],
  });
  const put = await a.json("meeting", "propose", made.meeting, cards);
  const yes = [
    "act",
    "follow-accept",
    "--id",
    made.meeting,
    "--cardId",
    put.cards[0].id,
  ];
  await a.ok(
    "act",
    "plan-charter",
    "--id",
    made.meeting,
    "--charter",
    '{"object": "A probe."}',
  );
  for (const words of [
    yes,
    ["act", "plan-charter-approve", "--id", made.meeting],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const refused = await a.sri(...words);
    assert.equal(refused.code, 1, words.join(" "));
    assert.match(
      refused.stderr,
      /is the person's own yes, and they have not said that an agent may give it/,
    );
    assert.match(refused.stderr, /"Let them say yes for me"/);
  }

  // Where there is nothing to say yes to, that is what is said.
  const none = await a.sri(
    "act",
    "plan-charter-approve",
    "--id",
    made.meeting,
    "--json",
    "{}",
  );
  assert.match(none.stderr, /is the person's own yes/);
  const other = (
    await a.json(
      "act",
      "plan-meeting",
      "--projectId",
      "probe",
      "--questionId",
      "null",
      "--title",
      "No charter here",
    )
  ).made.find((one) => one.kind === "meeting").id;
  const nothing = await a.sri("act", "plan-charter-approve", "--id", other);
  assert.equal(nothing.code, 1);
  assert.doesNotMatch(nothing.stderr, /this waits for their yes/);
  assert.match(nothing.stderr, /charter|nothing there to say yes to/i);
  assert.match(
    await a.ok("actions", "follow-accept"),
    /This is the person's own yes: sri act refuses it to an agent unless/,
  );
  let stands = await a.json("show", made.meeting);
  assert.equal(stands.follow.cards[0].state, "proposed");
  assert.equal(stands.charter.approvedBy ?? "", "");
  assert.match(await a.ok("whoami"), /Saying yes is theirs alone/);
  // Nor is a proposal put there as said yes to already.
  const forged = await a.sri(
    "act",
    "plan-follow",
    "--id",
    made.meeting,
    "--follow",
    JSON.stringify({
      by: "x",
      from: "y",
      cards: [
        {
          id: put.cards[0].id,
          kind: "decision",
          text: "Done.",
          state: "accepted",
          decidedBy: "Ada Park",
        },
      ],
    }),
  );
  assert.equal(forged.code, 1);
  assert.match(forged.stderr, /A proposal is put on a meeting as proposed/);
  // The person says that their agents may: then it does, and the record
  // says that it was the agent.
  const mine = await computer(t, a.service);
  mine.store.act({type: "agents", see: true, act: false, approve: true});
  await mine.sync();
  assert.match(await a.ok("whoami"), /You may say yes for them/);
  await a.ok(...yes);
  const meeting = await a.json("show", made.meeting);
  assert.equal(meeting.follow.by, agentName);
  assert.equal(
    meeting.follow.cards[0].decidedBy,
    `Ada Park, through their agent ${agentName}`,
  );
  assert.equal(
    meeting.decisions[0].by,
    `Ada Park, through their agent ${agentName}`,
  );

  // Votes: the person's own, never a second.
  assert.match(
    await a.ok(
      "vote",
      "topic",
      "https://chat.invalid/#narrow/channel/5-probe/topic/basis/near/4242",
      "up",
    ),
    /The person's vote is up, cast through you\. The topic's score is now 1\./,
  );
  a.service.request(12, "PUT", "/votes/topic/4242", {value: 1});
  await a.ok("vote", "topic", "4242", "down");
  assert.deepEqual(
    [...a.service.votes.get("topic/4242")],
    [
      [11, {value: -1, via: agentName}],
      [12, {value: 1, via: ""}],
    ],
  );
  assert.match(
    await a.ok("scores", "--topics", "4242"),
    /topic 4242: score 0, the person's vote down \(cast through Claude in a test\)/,
  );
  assert.match(await a.ok("top"), /topic|Nothing has a score/);
  assert.match(await a.ok("vote", "topic", "4242", "none"), /withdrawn/);
  assert.equal(a.service.votes.get("topic/4242").size, 1);
  const bad = await a.sri("vote", "topic", "the basis", "up");
  assert.match(bad.stderr, /Say which message/);
});

test("nothing an agent asks deletes a calendar event the app did not make", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  const mine = await computer(t, a.service);
  mine.store.act({type: "agents", see: true, act: true});
  await mine.sync();
  await a.ok(
    "act",
    "save-plan",
    "--id",
    made.meeting,
    "--date",
    "2027-01-12",
    "--time",
    "15:00",
    "--zone",
    "Europe/Amsterdam",
  );
  // An event the agent linked to is marked as linked to, whoever's it is.
  await a.ok(
    "act",
    "plan-attach",
    "--id",
    made.meeting,
    "--mine",
    "true",
    "--occurrence",
    JSON.stringify({
      id: "event-1",
      date: "2027-01-12",
      time: "15:00",
      zone: "Europe/Amsterdam",
      minutes: 60,
      url: "https://calendar.invalid/e/1",
      meet: "",
    }),
  );
  const linked = (await a.json("show", made.meeting)).event;
  assert.equal(linked.organiser, "Ada Park");
  assert.equal(linked.foreign, false);
  // With the app closed there is no way to it at all: no action cancels an
  // event, and a meeting or a project that has one is not deleted.
  const types = sriActionSchema.options.map(
    (option) => option.shape.type.value,
  );
  assert.deepEqual(
    types.filter(
      (type) =>
        /cancel|event$/.test(type) &&
        type !== "save-event" &&
        type !== "delete-event" &&
        type !== "dismiss-event",
    ),
    [],
  );
  for (const words of [
    ["act", "delete-plan", "--id", made.meeting],
    ["app", "delete-project", "--project", made.id],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const gone = await a.sri(...words);
    if (words[0] === "act") {
      assert.equal(gone.code, 1);
      assert.match(gone.stderr, /Cancel the meeting's calendar event first/);
    }
  }

  // Through the app, cancelling deletes the event in the calendar: the
  // tool does not ask for that of an event the app did not make.
  const requests = () =>
    [
      ...a.service.projects.get(mine.store.read().agents.space).docs.values(),
    ].filter((doc) => doc.kind === "request" && doc.body.do === "calendar");
  const refused = await a.sri(
    "app",
    "calendar",
    "--meeting",
    "basis sync",
    "--what",
    "cancel",
  );
  assert.equal(refused.code, 1);
  assert.match(
    refused.stderr,
    /is linked to an event that the app did not make.*would delete that event and tell everyone invited/s,
  );
  assert.equal(requests().length, 0);
  // Of one the app itself made, it asks: that is what cancelling it means.
  const own = (
    await a.json(
      "act",
      "plan-meeting",
      "--projectId",
      "probe",
      "--questionId",
      "null",
      "--title",
      "Made by the app",
    )
  ).made.find((one) => one.kind === "meeting").id;
  await mine.sync();
  mine.store.setPlanEvent(own, {
    id: "event-2",
    url: "https://calendar.invalid/e/2",
    meet: "",
    invited: [],
    sentAt: "2026-12-30T10:00:00.000Z",
    by: mine.store.read().me,
    master: "",
    organiser: "",
    foreign: false,
  });
  await mine.sync();
  assert.equal(
    (
      await a.json(
        "app",
        "calendar",
        "--meeting",
        "made by the app",
        "--what",
        "cancel",
      )
    ).state,
    "asked",
  );
  assert.equal(requests().length, 1);
});

test("the reminder of a memo is the app's alone: the tool asks the bot for none and notes none as owed, and a held meeting's notes are the person's to approve", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  await a.ok("act", "add-member", "--id", "probe", "--name", "Noor Haddad");
  await a.ok("act", "add-member", "--id", "probe", "--name", "Sam Okafor");
  await a.ok(
    "act",
    "save-plan",
    "--id",
    made.meeting,
    "--date",
    "2026-12-31",
    "--time",
    "09:00",
    "--zone",
    "Europe/Amsterdam",
    "--planType",
    "checkpoint",
  );
  a.world.now = () => new Date("2026-12-30T12:00:00Z");
  // The memo is due and there is none. Whoever of the project has a
  // sign-in on the service or has none, the bot is not asked to write to
  // anyone: the reminder goes from the person's own account, by their app.
  a.service.unsigned.add(13);
  const posts = () =>
    a.service.asked.filter(
      ([, method, address]) => method === "POST" && address.endsWith("/posts"),
    ).length;
  const due = await a.ok("due");
  assert.match(
    due,
    /Reminding the project's people of it is their app's alone, not yours and not the bot's/,
  );
  assert.doesNotMatch(due, /Posted in Zulip|direct message|Not written to/);
  assert.equal(posts(), 0);
  assert.equal(a.service.posts.length, 0);
  const mine = await computer(t, a.service);
  let library = await mine.sync();
  // Not noted as reminded, and not as owed: the person's app reminds.
  assert.equal(library.plans[0].reminded, "");
  assert.deepEqual(library.projects[0].owed, []);
  assert.match(
    await a.ok("meeting", "missing-memos"),
    /Basis sync.*\n\n.*\nReminding a project's people of one is the app's alone, of whoever the meeting is/,
  );
  // A record of one, as a tool that still noted them left it, counts for
  // nothing: it is not listed as owed, nothing is posted for it, and the
  // app takes it off at its next change.
  mine.store.change((draft) => {
    draft.projects[0].owed.push({
      id: crypto.randomUUID(),
      what: "memo-reminder",
      about: made.meeting,
      for: 11,
      since: "2026-12-30T09:00:00.000Z",
      reason: "the bot did not write to Sam Okafor",
      via: agentName,
    });
  });
  await mine.sync();
  const listed = await a.json("due");
  assert.deepEqual(listed.due, []);
  assert.equal(listed.reminders.length, 1);
  assert.equal(posts(), 0);
  mine.store.act({type: "visit-project", id: made.id});
  assert.deepEqual(mine.store.read().projects[0].owed, []);
  // The person's app, opened, reminds: then nothing is said of it.
  mine.store.act({type: "plan-reminded", id: made.meeting});
  library = await mine.sync();
  assert.deepEqual(library.projects[0].owed, []);
  assert.equal(await a.ok("due"), "Nothing is due or owed.\n");

  // Approving a held meeting's shared notes is the person's own yes too.
  mine.store.act({type: "agents", see: true, act: true, approve: false});
  await mine.sync();
  const refused = await a.sri(
    "app",
    "held",
    "--meeting",
    "m1",
    "--what",
    "approve",
  );
  assert.equal(refused.code, 1);
  assert.match(
    refused.stderr,
    /Approving a research meeting's shared notes and publishing them are the person's own yes/,
  );
  assert.equal(
    (await a.json("app", "held", "--meeting", "m1", "--what", "done")).state,
    "asked",
  );
  mine.store.act({type: "agents", see: true, act: true, approve: true});
  await mine.sync();
  assert.equal(
    (await a.json("app", "held", "--meeting", "m1", "--what", "approve")).state,
    "asked",
  );

  // The votes an agent cast are listed.
  await a.ok("vote", "message", "4242", "up");
  assert.match(
    await a.ok("votes"),
    /message 4242 {2}up {2}through Claude in a test/,
  );
});

// A document of a project as the service has it.
const onService = (service, id, kind, doc) =>
  service
    .request(11, "GET", `/projects/${id}`)
    .body.docs.find((one) => one.kind === kind && one.id === doc)?.body;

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

// A person's app with a project that has an artifact in it: the file is
// on their computer, and what is said about it is on the service.
async function withArtifact(t, service, title) {
  const mine = await computer(t, service);
  const {store} = mine;
  store.act({type: "create-project", title, description: ""});
  const id = store.read().projects.at(-1).id;
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-file-"));
  t.after(async () => fs.rm(folder, {recursive: true, force: true}));
  const file = path.join(folder, "Sweep_report.md");
  await fs.writeFile(file, "# The sweep\n");
  await store.importFiles([file], id);
  const [paper] = store.read().papers;
  await mine.sync();
  return {...mine, id, paper};
}

test("the artifacts the app shares in a project stay as they are through what the tool changes there", async (t) => {
  const a = await agent(t);
  const {service} = a;
  // The person's app: an artifact in the project, which a meeting of it is
  // to read. What the tool changes in the project leaves the artifact's
  // document alone.
  const {store, sync, id, paper} = await withArtifact(
    t,
    service,
    "Probe study",
  );
  store.act({
    type: "plan-meeting",
    projectId: id,
    questionId: null,
    title: "Basis sync",
  });
  const meeting = store.read().plans.at(-1).id;
  store.act({
    type: "save-plan",
    id: meeting,
    title: "Basis sync",
    date: "2027-01-05",
    time: "15:00",
    minutes: 60,
    zone: "Europe/Amsterdam",
  });
  store.act({type: "plan-reading", id: meeting, paperId: paper.id});
  const [reading] = store.read().plans[0].reading;
  await sync();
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
  assert.match(await a.ok("show", "probe"), /Probe study/v);
  await a.ok("notes", "append", "probe", "From the agent.");
  await a.act("add-task", {projectId: id, text: "Read the sweep report"});
  await a.act("ask", {text: "Does it scale?", detail: "", projectId: id});
  await a.ok("act", "save-plan", "--id", "basis sync", "--time", "16:00");
  await a.act("plan-role", {
    id: meeting,
    personId: "Noor Haddad",
    role: "Lead",
  });
  const added = (
    await a.act("plan-meeting", {
      projectId: id,
      questionId: null,
      title: "Follow-up",
    })
  ).made.find((one) => one.kind === "meeting");
  await a.ok("act", "add-member", "--id", "probe", "--name", "Noor Haddad");
  await a.ok("changes");

  // The artifact's document is as the app wrote it, untouched, and what
  // the meeting is to read still says which artifact it is.
  assert.deepEqual(onService(service, id, "paper", paper.id), asWritten);
  assert.equal(version(), 1);
  assert.deepEqual(onService(service, id, "plan", meeting).reading, [
    {id: reading.id, title: "Sweep report", url: "", paper: paper.id},
  ]);
  assert.deepEqual(onService(service, id, "plan", added.id).reading, []);
  // The agent sees it listed with its project, without being let into
  // what is in no project.
  assert.match(
    await a.ok("file", "list"),
    /Sweep report\.md {2}12 bytes {2}shared in "Probe study"\n\nThese are the artifacts shared in the person's projects/,
  );

  // The person's app takes what the agent changed, and its artifact is
  // what it was: its own, its file here, on the meeting to be read.
  const library = await sync();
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
  await sync();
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

test("an artifact is shared in another project and taken out of one through the tool, and its file is fetched from a project", async (t) => {
  const a = await agent(t);
  const {service} = a;
  const {store, sync, id, paper} = await withArtifact(
    t,
    service,
    "Probe study",
  );
  store.act({type: "create-project", title: "Second study", description: ""});
  const second = store.read().projects.at(-1).id;
  await sync();
  const body = onService(service, id, "paper", paper.id);

  // Shared in a second project: its people see it listed, as the app
  // writes it, and the tool says who sends the file.
  assert.match(
    await a.ok("actions", "paper-share"),
    /Shares an artifact \(paper\) in one more project, or takes it out of one\./,
  );
  const shared = await a.ok(
    "act",
    "paper-share",
    "--id",
    "sweep report",
    "--projectId",
    "second study",
    "--on",
    "true",
  );
  assert.match(
    shared,
    /Its file is kept on the service for them once an app that has the file has run/,
  );
  assert.deepEqual(onService(service, second, "paper", paper.id), body);
  assert.deepEqual(onService(service, id, "paper", paper.id), body);
  // It is listed with both projects, the one it is filed under and the
  // one it is shared in besides.
  for (const title of ["probe study", "second study"]) {
    // eslint-disable-next-line no-await-in-loop
    assert.match(await a.ok("show", title), /Artifacts \(1\):\n.*Sweep report/);
    assert.match(
      // eslint-disable-next-line no-await-in-loop
      await a.ok("list", "artifacts", "--project", title),
      /Sweep report/,
    );
  }
  let library = await sync();
  assert.deepEqual(
    [library.papers[0].projectId, library.papers[0].shares],
    [id, [second]],
  );
  assert.deepEqual(
    [library.papers[0].here, library.papers[0].origin],
    [true, "own"],
  );

  // Its file, once the person's app has sent it, is fetched from a
  // project it is shared in.
  const none = await a.sri("file", "get", "sweep report");
  assert.equal(none.code, 1);
  assert.match(none.stderr, /Its file is not on the service \(yet\)/);
  service.request(
    11,
    "PUT",
    `/projects/${second}/files/${paper.id}`,
    Buffer.from("# The sweep\n"),
  );
  const out = path.join(a.home, "fetched.md");
  await a.ok("file", "get", "sweep report", "--out", out);
  assert.equal(await fs.readFile(out, "utf8"), "# The sweep\n");

  // Taken out of the project it is filed under, it is filed under the
  // other; out of that too, it is in no project. The person's own artifact
  // stays on their computer; the agent, who saw it through its projects,
  // sees it no more.
  await a.ok(
    "act",
    "paper-share",
    "--id",
    "sweep report",
    "--projectId",
    "probe study",
    "--on",
    "false",
  );
  assert.equal(onService(service, id, "paper", paper.id), null);
  library = await sync();
  assert.deepEqual(
    [library.papers[0].projectId, library.papers[0].shares],
    [second, []],
  );
  await a.ok(
    "act",
    "paper-share",
    "--id",
    "sweep report",
    "--projectId",
    "second study",
    "--on",
    "false",
  );
  library = await sync();
  assert.deepEqual(
    library.papers.map((one) => [one.id, one.projectId, one.shares, one.here]),
    [[paper.id, null, [], true]],
  );
  const hidden = await a.sri("file", "list");
  assert.equal(hidden.code, 1);
  assert.match(
    hidden.stderr,
    /the person has not let agents see what is in none/,
  );
});

test("the artifacts of the person's projects stay the agent's to see when what is in no project is taken back", async (t) => {
  const a = await agent(t);
  const {service} = a;
  const {store, sync, id, paper} = await withArtifact(
    t,
    service,
    "Probe study",
  );
  // The person lets agents see everything, and has a second artifact that
  // is in no project.
  store.act({type: "agents", see: true, act: false, approve: false});
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-loose-"));
  t.after(async () => fs.rm(folder, {recursive: true, force: true}));
  const file = path.join(folder, "Loose_note.md");
  await fs.writeFile(file, "# Loose\n");
  await store.importFiles([file], null);
  await sync();
  const place = store.read().agents.space;
  assert.match(
    await a.ok("file", "list"),
    /Sweep report\.md {2}12 bytes {2}shared in "Probe study"\n.*Loose note\.md {2}8 bytes\n$/,
  );
  // Taken back: the artifact in no project is the agent's to see no more,
  // the one shared in a project still is, as one that came from it.
  store.act({type: "agents", see: false, act: false, approve: false});
  service.projects.delete(place); // As the window takes the place away.
  assert.match(
    await a.ok("file", "list"),
    /^\S+ {2}Sweep report\.md {2}12 bytes {2}shared in "Probe study"\n\nThese are the artifacts shared in the person's projects/,
  );
  const seen = JSON.parse(await a.ok("library", "--json")).papers;
  assert.deepEqual(
    seen.map((one) => [one.id, one.projectId, one.here, one.origin]),
    [[paper.id, id, false, "shared"]],
  );
  // What the agent then changes in the project leaves the artifact's
  // document as the app wrote it, and the person's own as it was.
  await a.act("add-task", {projectId: id, text: "Read the sweep report"});
  assert.equal(
    service.projects.get(id).docs.get(`paper/${paper.id}`).version,
    1,
  );
  const library = await sync();
  assert.deepEqual(
    library.papers.map((one) => [one.title, one.projectId, one.here]),
    [
      ["Sweep report", id, true],
      ["Loose note", null, true],
    ],
  );
});

test("a meeting that is in Google Calendar is deleted only where the agent says that its event stays", async (t) => {
  const a = await agent(t);
  const made = await project(a);
  const mine = await computer(t, a.service);
  await mine.sync();
  mine.store.setPlanEvent(made.meeting, {
    id: "event-1",
    url: "https://calendar.invalid/e/1",
    meet: "",
    invited: ["noor@example.org"],
    sentAt: "2026-12-30T10:00:00.000Z",
    by: mine.store.read().me,
    master: "",
    organiser: "",
    foreign: false,
  });
  await mine.sync();
  // As it stands it is refused, and the agent is told what the person is
  // asked in the app: whether the event goes too.
  const refused = await a.sri("act", "delete-plan", "--id", "basis sync");
  assert.equal(refused.code, 1);
  assert.match(
    refused.stderr,
    /Cancel the meeting's calendar event first\.\n.*whether the event in Google Calendar goes too.*\n {2}--events keep deletes the meeting here and leaves the event in Google Calendar as it is: it stays for those invited, and nobody is told\.\n.*sri app calendar --meeting MEETING --what cancel/,
  );
  assert.equal((await mine.sync()).plans.length, 1);
  // Said to stay, the event is not touched: nothing is asked of the app.
  const done = await a.ok(
    "act",
    "delete-plan",
    "--id",
    "basis sync",
    "--events",
    "keep",
  );
  assert.match(
    done,
    /Google Calendar was not touched: the event stays there as it is/,
  );
  assert.deepEqual((await mine.sync()).plans, []);
  assert.ok(
    [...a.service.projects.values()].every((one) =>
      [...one.docs.values()].every((doc) => doc.kind !== "request"),
    ),
  );
});

test("an observer's agent reads a project and changes nothing in it; one manager; a project the service no longer lists leaves the tool", async (t) => {
  const a = await agent(t);
  const {service} = a;
  // Noor's project, with the person (Ada) in it as an observer.
  const noor = await computer(t, service, 12);
  noor.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  });
  const id = noor.store.read().projects[0].id;
  await noor.sync();
  service.request(12, "PUT", `/projects/${id}/members/11`, {role: "member"});
  await noor.sync();
  const ada = noor.store.read().people.find((one) => one.zulipId === 11).id;
  noor.store.act({type: "member-as", id, personId: ada, as: "observer"});
  await noor.sync();

  assert.match(await a.ok("show", "probe"), /Probe study/);
  const before = kept(service);
  const refused = await a.sri(
    "act",
    "add-task",
    "--projectId",
    "probe",
    "--text",
    "Not mine to add",
  );
  assert.equal(refused.code, 1);
  assert.match(
    refused.stderr,
    /You are an observer of Probe study: an observer reads a project and changes nothing in it\.\nThat is said of the person you work for: what they may not change, you may not change for them\./,
  );
  assert.equal(kept(service), before);
  assert.deepEqual((await noor.sync()).projects[0].tasks, []);

  // A project has one manager: Noor's agent cannot make her a member, and
  // appointing Sam makes her one.
  const hers = await agent(t, {me: 12, service});
  const one = await hers.sri(
    "act",
    "member-role",
    "--id",
    "probe",
    "--personId",
    "me",
    "--role",
    "member",
  );
  assert.equal(one.code, 1);
  assert.match(one.stderr, /A project always has one manager\./);
  await hers.ok("act", "add-member", "--id", "probe", "--name", "Sam Okafor");
  await hers.ok(
    "act",
    "member-role",
    "--id",
    "probe",
    "--personId",
    "Sam Okafor",
    "--role",
    "owner",
  );
  assert.deepEqual(
    [...service.projects.get(id).members].toSorted(([x], [y]) => x - y),
    [
      [11, "member"],
      [12, "member"],
      [13, "owner"],
    ],
  );

  // Taken out of the project on the service, it leaves the tool's library
  // as it leaves the person's app, and the agent is told so.
  service.request(13, "PUT", `/projects/${id}/members/11`, {role: null});
  const after = await a.sri("projects");
  assert.equal(after.code, 0);
  assert.match(after.stdout, /No project yet/);
  assert.equal(
    after.stderr,
    'sri: note: "Probe study" is no longer the person\'s on the service (they were taken out of it, or it was deleted), so it is gone from here too.\n',
  );
  assert.equal((await a.sri("projects")).stderr, "");
  // No copy of it is written on the agent's machine, as an app writes one
  // on the person's own (`removed`): the library there is the service's.
  await assert.rejects(fs.access(path.join(a.home, "library", "removed")));
  assert.deepEqual(JSON.parse(await a.ok("library", "--json")).plans, []);
});
