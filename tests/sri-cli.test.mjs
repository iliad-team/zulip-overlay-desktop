// The command-line tool for agents (sri-cli), against the stand-in for the
// service and beside a person's own computer that runs the app's code.
// tests/sri-cli-actions.test.mjs holds it to the app's list of actions;
// here is the rest: signing in, reading, saying things by name, what
// happens when a person changes the same thing, what only the app can do,
// and the follow-up of a meeting.
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {promisify} from "node:util";

import {sriActionSchema} from "../app/common/sri.ts";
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
    /the reminder that the checkpoint's memo is due.*due now\n.*Posted in Zulip by the overlay's bot/s,
  );
  assert.deepEqual(a.service.posts[2].user_ids, [12]);
  assert.match(
    await a.ok("log"),
    /The person is told: the bot also wrote them what it sent and to whom/,
  );
  assert.match(
    await a.ok("posts", "probe"),
    /memo-reminder\.[\da-f-]{36} {2}sent .* direct, to Noor Haddad/,
  );
  assert.match(
    a.service.posts[2].content,
    /The weekly memo for \*\*Probe the basis\*\* is due/,
  );
  library = await mine.sync();
  assert.notEqual(
    library.plans.find((plan) => plan.title === "Basis sync").reminded,
    "",
  );
  assert.match(await a.ok("due"), /Nothing is due or owed/);
  assert.equal(a.service.posts.length, 3);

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

test("the bot writes for an agent only to people with a sign-in of their own; for the others the reminder stays owed", async (t) => {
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
  // Sam never signed in to the service: an agent could have put anyone in
  // a project, so the bot does not write to him for one.
  a.service.unsigned.add(13);
  const due = await a.ok("due");
  assert.match(due, /as a direct message to Noor Haddad\./);
  assert.match(
    due,
    /Not written to: Sam Okafor \(has no sign-in of their own on the overlay service.*For them it is noted on the project as owed/s,
  );
  assert.match(
    due,
    /The person is told: the bot also wrote them what it sent and to whom/,
  );
  const mine = await computer(t, a.service);
  let library = await mine.sync();
  // Not noted as reminded, so that the person's own app still reminds.
  assert.equal(library.plans[0].reminded, "");
  assert.equal(library.projects[0].owed[0].what, "memo-reminder");
  assert.match(
    library.projects[0].owed[0].reason,
    /the bot did not write to Sam Okafor/,
  );
  // Asked again, nothing is posted a second time; it stays owed.
  const posts = a.service.posts.length;
  assert.match(await a.ok("due"), /owed since/);
  assert.equal(a.service.posts.length, posts);
  // Nobody of the project with a sign-in: nothing is sent, and it is owed.
  a.service.unsigned.add(12);
  a.service.posts.length = 0;
  const none = await a.ok("due");
  assert.match(
    none,
    /Not posted: the reminder that the checkpoint's memo is due, because none of these people has a sign-in of their own/,
  );
  // The person's app, opened, reminds: then it is owed no more.
  await mine.sync();
  mine.store.act({type: "plan-reminded", id: made.meeting});
  library = await mine.sync();
  assert.deepEqual(library.projects[0].owed, []);
  assert.match(await a.ok("due"), /Nothing is due or owed/);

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
