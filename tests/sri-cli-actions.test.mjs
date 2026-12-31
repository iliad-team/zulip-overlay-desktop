// The tool for agents (sri-cli) cannot fall behind the app: every change
// the app can make (`sriActionSchema`) has a description, and is run here
// through the tool, with the person's app closed, against the stand-in for
// the service. An action that is added to the app without a description, or
// without a step below that runs it, fails these tests; so does a built
// `sri-cli/sri.mjs` that is older than its sources.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {sriActionSchema} from "../app/common/sri.ts";
import {actions} from "../sri-cli/src/catalogue.ts";
import {appDoes, notForAgents} from "../sri-cli/src/main.ts";
import {buildSriCli} from "../tools/build-sri-cli.mjs";

import {agent, computer, kept} from "./sri-cli-world.mjs";

const types = sriActionSchema.options.map((option) => option.shape.type.value);

test("every action of the app says what it does", () => {
  const listed = actions();
  assert.deepEqual(
    listed.map((one) => one.type),
    types,
  );
  for (const one of listed) {
    assert.ok(
      one.description.length >= 30,
      `The action "${one.type}" in app/common/sri.ts has no description: add .describe("...") to it, saying what it does, for the agents that work through sri-cli.`,
    );
  }
});

// How an agent makes each change: the fields it says, given what the
// steps before made (`ids`), and where it helps a name for what the step
// makes, with its kind as the tool says it. In this order, since each
// builds on those before.
const day = "2027-01-12";
const steps = [
  ["create-project", () => ({title: "Probe", description: "The basis."})],
  ["save-project", ({project}) => ({id: project, notes: "First line."})],
  ["add-member", ({project}) => ({id: project, name: "Noor Haddad"})],
  [
    "member-as",
    ({project}) => ({id: project, personId: "Noor Haddad", as: "lead"}),
  ],
  [
    "link-google",
    () => ({personId: "Noor Haddad", google: "noor@example.org"}),
  ],
  [
    "project-meetings",
    ({project}) => ({
      id: project,
      thread: "https://chat.invalid/#narrow/channel/5-probe/topic/Meetings",
    }),
  ],
  [
    "project-link",
    ({project}) => ({id: project, url: "https://wiki.invalid/a", title: "A"}),
  ],
  ["project-unlink", ({project, link}) => ({id: project, linkId: link})],
  [
    "ask",
    ({project}) => ({
      text: "Is the basis unique?",
      detail: "",
      projectId: project,
    }),
  ],
  ["save-question", ({topic}) => ({id: topic, text: "Is it unique?"})],
  ["question-people", ({topic}) => ({id: topic, people: ["Noor Haddad"]})],
  ["send-questions", ({topic}) => ({ids: [topic], to: "swarm"})],
  [
    "answer",
    ({topic}) => ({
      questionId: topic,
      text: "Yes.",
      paperId: null,
      title: "Uniqueness",
      from: "self",
      verdict: null,
      summary: "",
    }),
  ],
  ["save-answer", ({answer}) => ({id: answer, text: "Yes, up to sign."})],
  [
    "plan-meeting",
    ({project, topic}) => ({
      projectId: project,
      questionId: topic,
      title: "Sync",
    }),
  ],
  ["save-plan", ({meeting}) => ({id: meeting, date: day, time: "15:00"})],
  [
    "plan-repeat",
    ({meeting}) => ({id: meeting, weeks: 1, count: 3}),
    ["third", "meeting"],
  ],
  [
    "plan-part-add",
    ({meeting}) => ({id: meeting, title: "Round"}),
    ["part", "part"],
  ],
  [
    "plan-part",
    ({meeting, part}) => ({id: meeting, partId: part, notes: "Noted."}),
  ],
  ["plan-part-drop", ({meeting, part}) => ({id: meeting, partId: part})],
  ["plan-decision", ({meeting}) => ({id: meeting, decision: "continue"})],
  ["plan-person", ({meeting}) => ({id: meeting, name: "Noor Haddad"})],
  [
    "plan-role",
    ({meeting}) => ({id: meeting, personId: "Noor Haddad", role: "Lead"}),
  ],
  ["plan-people-copy", ({meeting}) => ({id: meeting, scope: "all"})],
  [
    "plan-guest",
    ({meeting}) => ({id: meeting, email: "guest@example.org", on: true}),
  ],
  [
    "ask",
    ({project}) => ({text: "Does it scale?", detail: "", projectId: project}),
    ["second", "topic"],
  ],
  [
    "plan-question",
    ({meeting, second}) => ({id: meeting, questionId: second, on: true}),
  ],
  [
    "plan-item",
    ({meeting, second}) => ({id: meeting, questionId: second, goal: "Decide."}),
  ],
  ["plan-drop-person", ({meeting}) => ({id: meeting, personId: "Noor Haddad"})],
  ["plan-owner", ({meeting}) => ({id: meeting, ownerId: "Noor Haddad"})],
  ["plan-held", ({meeting}) => ({id: meeting, held: true})],
  [
    "plan-thread",
    ({meeting}) => ({
      id: meeting,
      thread: "https://chat.invalid/#narrow/channel/5-probe/topic/Sync",
    }),
  ],
  ["plan-summary", ({meeting}) => ({id: meeting, summary: "It went well."})],
  ["plan-decided", ({meeting}) => ({id: meeting, text: "Keep the probe."})],
  [
    "plan-undecided",
    ({meeting, decision}) => ({id: meeting, decisionId: decision}),
  ],
  ["plan-memo", ({meeting}) => ({id: meeting, memo: {state: "On track."}})],
  [
    "plan-charter",
    ({meeting}) => ({id: meeting, charter: {object: "A probe."}}),
  ],
  ["plan-charter-approve", ({meeting}) => ({id: meeting})],
  [
    "plan-follow",
    ({meeting, card}) => ({
      id: meeting,
      follow: {
        by: "a test",
        from: "the notes",
        cards: [{id: card, kind: "decision", text: "Do it."}],
      },
    }),
  ],
  [
    "follow-card",
    ({meeting, card}) => ({id: meeting, cardId: card, text: "Do it now."}),
  ],
  ["follow-accept", ({meeting, card}) => ({id: meeting, cardId: card})],
  ["follow-announced", ({meeting}) => ({id: meeting})],
  [
    "plan-link",
    ({project}) => ({
      projectId: project,
      title: "From the calendar",
      mine: true,
      occurrences: [
        {
          id: "event-2",
          date: "2027-02-01",
          time: "10:00",
          zone: "Europe/Amsterdam",
          minutes: 30,
        },
      ],
    }),
    ["linked", "meeting"],
  ],
  [
    "plan-sprint",
    ({project}) => ({
      projectId: project,
      title: "Sprint one",
      zone: "Europe/Amsterdam",
      meetings: [{date: "2027-03-01", time: "10:00", planType: "kickoff"}],
    }),
    ["kickoff", "meeting"],
  ],
  // What is still to be done outside the library is noted, and taken off.
  [
    "owe",
    ({project, kickoff}) => ({
      projectId: project,
      what: "calendar",
      about: kickoff,
      reason: "no calendar here",
    }),
  ],
  ["owed-drop", ({project, owed}) => ({projectId: project, owedId: owed})],
  [
    "plan-attach",
    ({kickoff}) => ({
      id: kickoff,
      mine: true,
      occurrence: {
        id: "event-1",
        date: "2027-03-01",
        time: "10:00",
        zone: "Europe/Amsterdam",
        minutes: 60,
      },
    }),
  ],
  ["add-task", ({project}) => ({projectId: project, text: "Write it up."})],
  [
    "set-task",
    ({project, todo}) => ({projectId: project, id: todo, status: "done"}),
  ],
  ["delete-task", ({project, todo}) => ({projectId: project, id: todo})],
  [
    "plan-reading-url",
    ({meeting, reading}) => ({
      id: meeting,
      readingId: reading,
      url: "https://chat.invalid/user_uploads/1/paper.md",
    }),
  ],
  [
    "plan-drop-reading",
    ({meeting, reading}) => ({id: meeting, readingId: reading}),
  ],
  ["delete-plan", ({third}) => ({id: third})],
  // One that is in Google Calendar is deleted only where it is said that
  // its event stays there (`events`); no action deletes an event.
  ["delete-plan", ({linked}) => ({id: linked, events: "keep"})],
  ["delete-answer", ({answer}) => ({id: answer})],
  ["delete-question", ({second}) => ({id: second})],
  ["drop-member", ({project}) => ({id: project, personId: "Noor Haddad"})],
  // What is in no project, in the library's own place.
  ["save-paper", ({artifact}) => ({id: artifact, title: "The paper, renamed"})],
  ["mark-paper", ({artifact}) => ({id: artifact, kind: "context"})],
  // An artifact in a project is shared with its people. The person's app
  // put this one in the project when a meeting was given it to read; it is
  // taken out of the project, and shared in it again.
  [
    "paper-share",
    ({artifact, project}) => ({id: artifact, projectId: project, on: false}),
  ],
  [
    "paper-share",
    ({artifact, project}) => ({id: artifact, projectId: project, on: true}),
  ],
  [
    "save-sprint",
    () => ({sprint: {label: "Winter", start: "2027-01-04", end: "2027-01-29"}}),
  ],
  [
    "save-event",
    () => ({
      id: null,
      label: "Retreat",
      date: "2027-02-10",
      end: null,
      place: "",
      detail: "",
    }),
  ],
  ["dismiss-event", ({event}) => ({id: event})],
  ["delete-event", ({event}) => ({id: event})],
  // A project has one manager: appointing someone makes the person, who
  // was that, a member. Last of what is changed in the project, since who
  // is in it is the manager's to say.
  ["add-member", ({project}) => ({id: project, name: "Sam Okafor"})],
  [
    "member-role",
    ({project}) => ({id: project, personId: "Sam Okafor", role: "owner"}),
  ],
  // Only the person's app can do these: the tool leaves a request for it.
  ["plan-reading", ({meeting, artifact}) => ({id: meeting, paperId: artifact})],
  ["delete-paper", ({artifact}) => ({id: artifact})],
  ["delete-project", ({project}) => ({id: project})],
];

test("every action of the app is run by the tool, with the app closed", async (t) => {
  const ran = new Set(steps.map(([type]) => type));
  for (const type of types) {
    assert.ok(
      ran.has(type) || type in notForAgents,
      `Central Command has the action "${type}", and the tool for agents is not shown to reach it: add a step that runs it to tests/sri-cli-actions.test.mjs (or, if it is not an agent's to run, say why in notForAgents in sri-cli/src/main.ts), then build the tool again with node --run build-sri-cli.`,
    );
  }

  for (const type of [
    ...ran,
    ...Object.keys(notForAgents),
    ...Object.keys(appDoes),
  ]) {
    assert.ok(types.includes(type), `There is no action "${type}" any more.`);
  }

  const {service, act, sri, ok} = await agent(t);
  const mine = await computer(t, service);
  // The person lets agents see everything and have the app act, and has
  // an artifact; then the app is closed.
  mine.store.act({type: "agents", see: true, act: true, approve: true});
  const paper = path.join(
    os.tmpdir(),
    `sri-cli-paper-${crypto.randomUUID()}.md`,
  );
  await fs.writeFile(paper, "# A paper\n");
  t.after(async () => fs.rm(paper, {force: true}));
  await mine.store.importFiles([paper], null, false);
  await mine.sync();
  const place = mine.store.read().agents.space;
  const ids = {
    artifact: mine.store.read().papers[0].id,
    card: crypto.randomUUID(),
  };
  const requests = () =>
    [...service.projects.get(place).docs.values()]
      .filter((doc) => doc.kind === "request")
      .map((doc) => doc.body);

  for (const [type, fields, name] of steps) {
    if (type === "link-google") {
      // Whose Google account is whose is first said by an app.
      // eslint-disable-next-line no-await-in-loop
      await mine.sync();
    }

    if (type === "plan-reading-url") {
      // Something to read is put on a meeting in the app, where the file is.
      // eslint-disable-next-line no-await-in-loop
      await mine.sync();
      mine.store.act({
        type: "plan-reading",
        id: ids.meeting,
        paperId: ids.artifact,
      });
      // eslint-disable-next-line no-await-in-loop
      const library = await mine.sync();
      ids.reading = library.plans.find(
        (plan) => plan.id === ids.meeting,
      ).reading[0].id;
    }

    const before = kept(service);
    const asked = requests().length;
    // eslint-disable-next-line no-await-in-loop
    const done = await act(type, fields(ids));
    if (type in appDoes) {
      assert.equal(done.state, "asked", type);
      assert.equal(requests().length, asked + 1, type);
      assert.equal(requests().at(-1).do, appDoes[type]({id: "x"}).do, type);
      continue;
    }

    assert.equal(done.done, true, `${type}: ${JSON.stringify(done)}`);
    assert.notEqual(
      kept(service),
      before,
      `"sri act ${type}" changed nothing on the service: with the person's app closed it would be lost.`,
    );
    assert.equal(requests().length, asked, `${type} was left to the app`);
    // What a step made is named for the steps after it: by its kind the
    // first time one of that kind is made, or by the name given here.
    for (const made of done.made) {
      ids[made.kind.replace("to-do", "todo")] ??= made.id;
    }

    if (name) {
      ids[name[0]] = done.made.findLast((made) => made.kind === name[1]).id;
    }
  }

  // The person's app, opened again, reads all of it.
  const library = await mine.sync();
  assert.equal(library.projects.length, 1);
  assert.equal(library.projects[0].title, "Probe");
  assert.equal(library.projects[0].notes, "First line.");
  assert.equal(library.papers[0].title, "The paper, renamed");
  assert.equal(library.schedule.sprint.label, "Winter");
  assert.ok(library.plans.some((plan) => plan.title === "Sprint one"));

  // And what is not an agent's to run is refused, with why.
  for (const [type, why] of Object.entries(notForAgents)) {
    // eslint-disable-next-line no-await-in-loop
    const refused = await sri("act", type, "--json", "{}");
    assert.equal(refused.code, 1, type);
    assert.ok(refused.stderr.includes(why), `${type}: ${refused.stderr}`);
  }

  // The list an agent asks for is the app's list.
  const listed = JSON.parse(await ok("actions", "--json")).actions;
  assert.deepEqual(
    listed.map((one) => one.type),
    types,
  );
  assert.ok(
    listed.every((one) => one.description !== "" && one.fields.properties),
  );
});

test("the built tool is what its sources give", async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-build-"));
  t.after(async () => fs.rm(folder, {recursive: true, force: true}));
  const built = await fs.readFile(await buildSriCli(folder), "utf8");
  const committed = await fs.readFile(
    new URL("../sri-cli/sri.mjs", import.meta.url),
    "utf8",
  );
  assert.ok(
    built === committed,
    "sri-cli/sri.mjs is not what sri-cli/src and the app's code give now: run node --run build-sri-cli and commit the file.",
  );
});
