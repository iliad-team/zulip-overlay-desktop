import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  followAnswerSchema,
  followCards,
  followNotesLimit,
  followPost,
  followProposalSchema,
  followRequest,
  followRequestSchema,
} from "../app/common/sri-follow.ts";
import {owedFor} from "../app/common/sri-due.ts";
import {
  answeredDay,
  artifactsOf,
  askedDay,
  eventText,
  eventWhen,
  knownPeople,
  linksIn,
  memberSeat,
  memoDue,
  paperProjects,
  sprintCharter,
  parseThreads,
  clockIn,
  isZone,
  personNamed,
  planAgenda,
  planInvited,
  planLead,
  planMarkdown,
  planName,
  planSteps,
  planTemplate,
  planTopic,
  seriesNeighbours,
  seriesOf,
  seriesScope,
  sriDecisions,
  sriMemberRoles,
  sriMemberSeats,
  sriOneManager,
  sriMemoParts,
  sriPlanTypes,
  sriStepStatuses,
  workspaceName,
  zonePlace,
  zonedMoment,
  zulipChannelLink,
  planPeople,
  planTimes,
  questionPlans,
  splitAtLinks,
  sprintStatus,
  threadLabel,
  toDay,
  upcomingEvents,
  zulipChannel,
  zulipTopic,
  zulipTopicLink,
  sriFollowKinds,
} from "../app/common/sri.ts";
import {sharedDocs} from "../app/common/sri-share.ts";
import {SriAccounts} from "../app/main/sri-accounts.ts";
import {SriShare} from "../app/main/sri-share.ts";
import {SriStore} from "../app/main/sri-store.ts";

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-store-test-"));
  t.after(async () => fs.rm(directory, {recursive: true, force: true}));
  const library = path.join(directory, "library");
  const paper = path.join(directory, "A_research-paper.md");
  await fs.writeFile(paper, "# A paper\nLocal research notes.");
  return {directory, library, paper, store: new SriStore(library)};
}

test("imports copies, links papers, and persists notes and tasks across restarts", async (t) => {
  const {store, library, paper} = await fixture(t);
  const project = store.act({
    type: "create-project",
    title: "Research",
    description: "A question",
  }).projects[0];
  const imported = (await store.importFiles([paper], project.id)).papers[0];
  t.assert.strictEqual(imported.title, "A research paper");
  t.assert.strictEqual(imported.projectId, project.id);
  t.assert.notStrictEqual(store.paperPath(imported.id), paper);
  await fs.unlink(paper);
  t.assert.match(
    await fs.readFile(store.paperPath(imported.id), "utf8"),
    /Local research/v,
  );
  store.act({
    type: "save-paper",
    id: imported.id,
    title: "Renamed",
    tags: ["alignment"],
    projectId: project.id,
  });
  const tasks = [
    {id: crypto.randomUUID(), text: "Read the appendix", done: true},
  ];
  store.act({
    type: "save-project",
    id: project.id,
    title: project.title,
    description: "Updated",
    notes: "Keep this thought",
    tasks,
  });
  store.markOpened(imported.id);
  store.act({type: "visit-project", id: project.id});
  const restored = new SriStore(library).read();
  t.assert.strictEqual(restored.projects[0].notes, "Keep this thought");
  // A next step written before steps had an owner, a meeting, a day and a
  // status is nobody's, came out of no meeting and has no day; ticked as
  // it was, it stands as done, and nobody is said to have set that.
  t.assert.deepStrictEqual(
    restored.projects[0].tasks,
    tasks.map((task) => ({
      ...task,
      ownerId: null,
      planId: null,
      due: null,
      status: "done",
      history: [],
    })),
  );
  t.assert.strictEqual(restored.papers[0].title, "Renamed");
  t.assert.deepStrictEqual(restored.papers[0].tags, ["alignment"]);
  t.assert.ok(restored.papers[0].openedAt);
  t.assert.ok(restored.projects[0].openedAt);
});

test("rejects unsupported files and invalid projects without partial imports", async (t) => {
  const {store, directory, paper} = await fixture(t);
  const executable = path.join(directory, "untrusted.command");
  await fs.writeFile(executable, "do not execute");
  await t.assert.rejects(
    store.importFiles([paper, executable], null),
    /Choose documents/v,
  );
  t.assert.strictEqual(store.read().papers.length, 0);
  await t.assert.rejects(
    store.importFiles([paper], crypto.randomUUID()),
    /project no longer exists/v,
  );
  t.assert.throws(
    () => store.act({type: "create-project", title: " ", description: ""}),
    Error,
  );
  t.assert.strictEqual(store.read().projects.length, 0);
});

test("concurrent imports retain both papers and existing projects", async (t) => {
  const {store, paper} = await fixture(t);
  store.act({type: "create-project", title: "Keep me", description: ""});
  await Promise.all([
    store.importFiles([paper], null),
    store.importFiles([paper], null),
  ]);
  t.assert.strictEqual(store.read().papers.length, 2);
  t.assert.strictEqual(store.read().projects[0].title, "Keep me");
});

test("corrupt metadata is reported, never reset or overwritten", async (t) => {
  const {store, library} = await fixture(t);
  await fs.mkdir(library);
  await fs.writeFile(path.join(library, "library.json"), "not valid JSON");
  t.assert.throws(() => store.read(), SyntaxError);
  t.assert.throws(
    () => store.act({type: "create-project", title: "New", description: ""}),
    SyntaxError,
  );
  t.assert.throws(() => store.seedSchedule(), SyntaxError);
  t.assert.strictEqual(
    await fs.readFile(path.join(library, "library.json"), "utf8"),
    "not valid JSON",
  );
});

test("paper opening cannot escape the managed library", async (t) => {
  const {store, library, paper} = await fixture(t);
  const data = await store.importFiles([paper], null);
  const {id} = data.papers[0];
  data.papers[0].fileName = "../../outside.pdf";
  await fs.writeFile(path.join(library, "library.json"), JSON.stringify(data));
  t.assert.throws(() => store.paperPath(id), /Paper not found/v);
  t.assert.throws(() => store.act({type: "delete-paper", id}), /not found/v);
  t.assert.throws(
    () => store.paperPath(crypto.randomUUID()),
    /Paper not found/v,
  );
});

test("a library written before questions existed still loads", async (t) => {
  const {store, library} = await fixture(t);
  await fs.mkdir(library);
  await fs.writeFile(
    path.join(library, "library.json"),
    JSON.stringify({version: 1, papers: [], projects: []}),
  );
  t.assert.deepStrictEqual(store.read().questions, []);
  t.assert.deepStrictEqual(store.read().answers, []);
  t.assert.strictEqual(store.read().schedule, null);
  store.act({type: "ask", text: "Still works?", detail: "", projectId: null});
  t.assert.strictEqual(store.read().questions.length, 1);
});

test("questions collect answers, which can cite a paper", async (t) => {
  const {store, paper} = await fixture(t);
  const source = (await store.importFiles([paper], null)).papers[0];
  const question = store.act({
    type: "ask",
    text: "  Does it generalize?  ",
    detail: "",
    projectId: null,
  }).questions[0];
  t.assert.strictEqual(question.text, "Does it generalize?");
  store.act({
    type: "answer",
    questionId: question.id,
    text: "Only in distribution.",
    paperId: source.id,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  const second = store.act({
    type: "answer",
    questionId: question.id,
    text: "A second view.",
    paperId: null,
    title: "",
    from: "swarm",
    verdict: "partial",
    summary: "",
  }).answers[1];
  store.act({
    type: "save-answer",
    id: second.id,
    text: "A revised second view.",
    paperId: source.id,
    title: "Second view",
    from: "anthropic",
    verdict: "solved",
    summary: "",
  });
  t.assert.deepStrictEqual([second.from, second.verdict], ["swarm", "partial"]);
  const revised = store.read().answers[1];
  t.assert.deepStrictEqual(
    [revised.title, revised.from, revised.verdict, revised.summary],
    ["Second view", "anthropic", "solved", ""],
  );
  t.assert.deepStrictEqual(
    store.read().answers.map((answer) => [answer.text, answer.paperId]),
    [
      ["Only in distribution.", source.id],
      ["A revised second view.", source.id],
    ],
  );
  t.assert.throws(
    () =>
      store.act({
        type: "answer",
        questionId: crypto.randomUUID(),
        text: "To nothing",
        paperId: null,
        title: "",
        from: "self",
        verdict: null,
        summary: "",
      }),
    /Question not found/v,
  );
  t.assert.throws(
    () =>
      store.act({
        type: "answer",
        questionId: question.id,
        text: "From nowhere",
        paperId: crypto.randomUUID(),
        title: "",
        from: "self",
        verdict: null,
        summary: "",
      }),
    /Paper not found/v,
  );
  store.act({type: "delete-answer", id: second.id});
  t.assert.strictEqual(store.read().answers.length, 1);
  store.act({type: "delete-question", id: question.id});
  t.assert.strictEqual(store.read().questions.length, 0);
  t.assert.strictEqual(store.read().answers.length, 0);
});

test("removing a paper or a project keeps what pointed at it", async (t) => {
  const {store, paper} = await fixture(t);
  const project = store.act({
    type: "create-project",
    title: "Research",
    description: "",
  }).projects[0];
  const kept = (await store.importFiles([paper], project.id)).papers[0];
  const removed = (await store.importFiles([paper], project.id)).papers[1];
  const question = store.act({
    type: "ask",
    text: "Why?",
    detail: "",
    projectId: project.id,
  }).questions[0];
  store.act({
    type: "answer",
    questionId: question.id,
    text: "Because.",
    paperId: removed.id,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  const copy = store.paperPath(removed.id);
  await fs.access(copy);
  store.act({type: "delete-paper", id: removed.id});
  await t.assert.rejects(fs.access(copy), /ENOENT/v);
  t.assert.deepStrictEqual(
    store.read().papers.map((item) => item.id),
    [kept.id],
  );
  t.assert.strictEqual(store.read().answers[0].paperId, null);
  await fs.access(store.paperPath(kept.id));

  store.act({type: "delete-project", id: project.id});
  const after = store.read();
  t.assert.strictEqual(after.projects.length, 0);
  t.assert.strictEqual(after.papers[0].projectId, null);
  t.assert.strictEqual(after.questions[0].projectId, null);
  await fs.access(store.paperPath(kept.id));
});

test("an artifact is self-made or context, once the person says which", async (t) => {
  const {store, library, paper} = await fixture(t);
  const imported = (await store.importFiles([paper], null)).papers[0];
  // Nobody has said yet, and a save that does not say leaves it so.
  t.assert.strictEqual(imported.kind, null);
  store.act({
    type: "save-paper",
    id: imported.id,
    title: "A paper",
    tags: [],
    projectId: null,
  });
  t.assert.strictEqual(store.read().papers[0].kind, null);
  // It is said from the list, or with the other details.
  t.assert.strictEqual(
    store.act({type: "mark-paper", id: imported.id, kind: "context"}).papers[0]
      .kind,
    "context",
  );
  t.assert.strictEqual(
    store.act({
      type: "save-paper",
      id: imported.id,
      title: "A paper",
      tags: ["mine"],
      projectId: null,
      kind: "own",
    }).papers[0].kind,
    "own",
  );
  store.act({
    type: "save-paper",
    id: imported.id,
    title: "Renamed",
    tags: [],
    projectId: null,
  });
  t.assert.strictEqual(store.read().papers[0].kind, "own");
  t.assert.strictEqual(
    store.act({type: "mark-paper", id: imported.id, kind: null}).papers[0].kind,
    null,
  );
  t.assert.throws(
    () => store.act({type: "mark-paper", id: imported.id, kind: "borrowed"}),
    /Invalid/v,
  );
  t.assert.throws(
    () => store.act({type: "mark-paper", id: crypto.randomUUID(), kind: "own"}),
    /Paper not found/v,
  );
  // A document the app wrote itself, such as a meeting's notes, is
  // self-made from the start.
  const written = store.addDocument("Notes of a call", "# Notes\n", "meeting");
  t.assert.strictEqual(
    store.read().papers.find((one) => one.id === written).kind,
    "own",
  );
  // A library from before artifacts had a kind still loads, with none.
  const file = path.join(library, "library.json");
  const saved = JSON.parse(await fs.readFile(file, "utf8"));
  for (const one of saved.papers) {
    delete one.kind;
  }

  await fs.writeFile(file, JSON.stringify(saved));
  t.assert.deepStrictEqual(
    new SriStore(library).read().papers.map((one) => one.kind),
    [null, null],
  );
});

test("an artifact keeps a description, which other changes leave alone", async (t) => {
  const {store, paper} = await fixture(t);
  await store.importFiles([paper], null);
  const [{id, title, tags, projectId}] = store.read().papers;
  t.assert.strictEqual(store.read().papers[0].description, "");
  store.act({
    type: "save-paper",
    id,
    title,
    tags,
    projectId,
    description: "What it shows.\nWhy it is kept.",
  });
  // A change that does not name the description leaves it as it is.
  store.act({type: "save-paper", id, title: "Renamed", tags, projectId});
  store.act({type: "mark-paper", id, kind: "context"});
  t.assert.deepStrictEqual(
    [store.read().papers[0].title, store.read().papers[0].description],
    ["Renamed", "What it shows.\nWhy it is kept."],
  );
  t.assert.throws(
    () =>
      store.act({
        type: "save-paper",
        id,
        title,
        tags,
        projectId,
        description: "x".repeat(5001),
      }),
    /5000/v,
  );
});

test("an answer's file is the answer's own: no artifact, and gone with its answer", async (t) => {
  const {store, paper} = await fixture(t);
  await store.importFiles([paper], null);
  // Attached for an answer that is still being written.
  await store.importFiles([paper], null, true);
  const [artifact, file] = store.read().papers;
  const artifacts = () => artifactsOf(store.read()).map((one) => one.id);
  t.assert.deepStrictEqual(artifacts(), [artifact.id]);
  t.assert.strictEqual(file.ofAnswer, true);
  // Whatever else is done meanwhile leaves it where it is.
  store.act({type: "ask", text: "Why?", detail: "", projectId: null});
  t.assert.strictEqual(store.read().papers.length, 2);
  const question = store.read().questions[0].id;
  const written = {
    text: "Because.",
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  };
  store.act({
    type: "answer",
    questionId: question,
    paperId: file.id,
    ...written,
  });
  const answer = store.read().answers[0].id;
  t.assert.deepStrictEqual(artifacts(), [artifact.id]);

  // Taken off its answer, the file is gone, and so is its copy.
  const copy = store.paperPath(file.id);
  store.act({type: "save-answer", id: answer, paperId: null, ...written});
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => one.id),
    [artifact.id],
  );
  await t.assert.rejects(fs.access(copy), /ENOENT/v);

  // An answer made to name an artifact, as answers once did, makes it its
  // own; and a question that is deleted takes answer and file with it.
  store.act({
    type: "save-answer",
    id: answer,
    paperId: artifact.id,
    ...written,
  });
  t.assert.strictEqual(store.read().papers[0].ofAnswer, true);
  t.assert.deepStrictEqual(artifacts(), []);
  const kept = store.paperPath(artifact.id);
  store.act({type: "delete-question", id: question});
  t.assert.deepStrictEqual(store.read().papers, []);
  t.assert.deepStrictEqual(store.read().answers, []);
  await t.assert.rejects(fs.access(kept), /ENOENT/v);
});

test("the files answers named in an older library are taken out of its artifacts, once", async (t) => {
  const {store, library, paper} = await fixture(t);
  await store.importFiles([paper, paper], null);
  store.act({type: "ask", text: "Why?", detail: "", projectId: null});
  const [named, other] = store.read().papers;
  store.act({
    type: "answer",
    questionId: store.read().questions[0].id,
    text: "Because.",
    paperId: named.id,
    title: "",
    from: "anthropic",
    verdict: "solved",
    summary: "",
  });
  // As an older library has it: the file is one of the artifacts.
  const file = path.join(library, "library.json");
  const older = JSON.parse(await fs.readFile(file, "utf8"));
  for (const one of older.papers) {
    delete one.ofAnswer;
  }

  await fs.writeFile(file, JSON.stringify(older));
  t.assert.strictEqual(artifactsOf(store.read()).length, 2);
  const adopted = store.adoptAnswerFiles();
  t.assert.deepStrictEqual(
    artifactsOf(adopted).map((one) => one.id),
    [other.id],
  );
  t.assert.strictEqual(adopted.answers[0].paperId, named.id);
  t.assert.deepStrictEqual(store.adoptAnswerFiles(), adopted);
});

test("a question made from a Zulip message keeps who asked and where", async (t) => {
  const {store} = await fixture(t);
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/30/topic/plans/near/100";
  const [question] = store.act({
    type: "ask",
    text: "Why does the probe fail on seed 3?",
    detail: "Known: only seed 3.",
    projectId: null,
    askedBy: "Bob, phrased by Muse",
    threads: [thread],
  }).questions;
  t.assert.strictEqual(question.askedBy, "Bob, phrased by Muse");
  t.assert.deepStrictEqual(question.threads, [thread]);
  // Asked in the app itself, it has neither.
  const plain = store.act({
    type: "ask",
    text: "And on seed 4?",
    detail: "",
    projectId: null,
  }).questions[1];
  t.assert.strictEqual(plain.askedBy, "");
  t.assert.deepStrictEqual(plain.threads, []);
  t.assert.throws(
    () =>
      store.act({
        type: "ask",
        text: "From elsewhere?",
        detail: "",
        projectId: null,
        threads: [["javascript", "alert(1)"].join(":")],
      }),
    /Invalid/v,
  );
});

test("a new library makes up no sprint or event; events are added, changed, dismissed and deleted", async (t) => {
  const {store} = await fixture(t);
  // No sprint and no event is made up in the library; the bar counts down
  // to the end of the month, there being a sprint a month.
  const empty = store.seedSchedule();
  t.assert.deepStrictEqual(empty.schedule, {
    event: null,
    sprint: null,
    dismissed: false,
  });
  t.assert.deepStrictEqual(empty.events, []);
  t.assert.strictEqual(
    sprintStatus(empty.schedule, "2026-12-07").text,
    "24 days (3 weeks and 3 days) left until the end of the December sprint",
  );
  t.assert.deepStrictEqual(store.seedSchedule(), empty);

  // The person's own sprint and event.
  store.act({
    type: "save-sprint",
    sprint: {label: "the sprint", start: "2026-12-02", end: "2026-12-30"},
  });
  store.act({
    type: "save-event",
    id: null,
    label: "Group retreat",
    date: "2026-12-17",
    end: "2026-12-19",
    place: "",
    detail: "",
  });
  const seeded = store.read();
  const [retreat] = seeded.events;
  t.assert.deepStrictEqual(seeded.events, [
    {
      id: retreat.id,
      label: "Group retreat",
      date: "2026-12-17",
      end: "2026-12-19",
      place: "",
      detail: "",
      dismissed: false,
    },
  ]);
  t.assert.strictEqual(
    eventText(retreat, "2026-12-07"),
    "Group retreat in 10 days",
  );
  t.assert.strictEqual(
    sprintStatus(seeded.schedule, "2026-12-07").text,
    "23 days (3 weeks and 2 days) left until the end of the sprint",
  );

  // A later start of the app leaves everything where it is.
  t.assert.deepStrictEqual(store.seedSchedule(), seeded);
  store.act({type: "dismiss-event", id: retreat.id});
  t.assert.strictEqual(store.read().events[0].dismissed, true);

  // A changed event is announced again; what is known about it is kept.
  const changed = {
    label: "Group retreat",
    date: "2026-12-18",
    end: null,
    place: "The lake house",
    detail:
      "Bring boots.\nhttps://example.zulipchat.com/#narrow/channel/3-retreat",
  };
  store.act({type: "save-event", id: retreat.id, ...changed});
  t.assert.deepStrictEqual(store.read().events, [
    {id: retreat.id, ...changed, dismissed: false},
  ]);
  store.act({
    type: "save-event",
    id: null,
    label: "Demo day",
    date: "2027-01-15",
    end: null,
    place: "",
    detail: "",
  });
  const names = (day) =>
    upcomingEvents(store.read().events, day).map((event) => event.label);
  t.assert.deepStrictEqual(names("2026-12-07"), ["Group retreat", "Demo day"]);
  t.assert.deepStrictEqual(names("2026-12-19"), ["Demo day"]);
  t.assert.deepStrictEqual(names("2027-01-16"), []);
  t.assert.throws(
    () =>
      store.act({
        type: "save-event",
        id: null,
        label: "Backwards",
        date: "2027-02-10",
        end: "2027-02-01",
        place: "",
        detail: "",
      }),
    /end on or after/v,
  );
  t.assert.throws(
    () =>
      store.act({
        type: "save-sprint",
        sprint: {label: "Sprint 3", start: "2027-02-10", end: "2027-02-01"},
      }),
    /end on or after/v,
  );
  store.act({type: "delete-event", id: retreat.id});
  t.assert.deepStrictEqual(names("2026-12-07"), ["Demo day"]);
  t.assert.throws(
    () => store.act({type: "delete-event", id: retreat.id}),
    /Event not found/v,
  );

  // A sprint that was cleared stays cleared, and no event comes back.
  store.act({type: "save-sprint", sprint: null});
  const cleared = store.seedSchedule();
  t.assert.deepStrictEqual(cleared.schedule, {
    event: null,
    sprint: null,
    dismissed: false,
  });
  t.assert.strictEqual(cleared.events.length, 1);
});

test("the one event of an older library becomes an event, dismissed if its notice was", async (t) => {
  const {store, library} = await fixture(t);
  await fs.mkdir(library);
  await fs.writeFile(
    path.join(library, "library.json"),
    JSON.stringify({
      version: 1,
      papers: [],
      projects: [],
      schedule: {
        event: {label: "Group retreat", date: "2026-12-11"},
        sprint: {label: "the sprint", start: "2026-12-02", end: "2027-01-01"},
        dismissed: true,
      },
    }),
  );
  const moved = store.seedSchedule();
  t.assert.deepStrictEqual(moved.schedule, {
    event: null,
    sprint: {label: "the sprint", start: "2026-12-02", end: "2027-01-01"},
    dismissed: false,
  });
  t.assert.deepStrictEqual(
    moved.events.map((event) => ({...event, id: ""})),
    [
      {
        id: "",
        label: "Group retreat",
        date: "2026-12-11",
        end: null,
        place: "",
        detail: "",
        dismissed: true,
      },
    ],
  );
  // Once moved it is not moved again.
  t.assert.deepStrictEqual(store.seedSchedule(new Date(2026, 11, 10)), moved);
});

test("countdowns are worded by how near the day is", (t) => {
  const retreat = {label: "Group retreat", date: "2026-12-17", end: null};
  const schedule = {
    event: null,
    sprint: {label: "Sprint 14", start: "2026-12-02", end: "2026-12-30"},
    dismissed: false,
  };
  t.assert.strictEqual(
    eventText(retreat, "2026-12-16"),
    "Group retreat is tomorrow",
  );
  t.assert.strictEqual(
    eventText(retreat, "2026-12-17"),
    "Group retreat is today",
  );
  t.assert.strictEqual(eventText(retreat, "2026-12-18"), undefined);
  t.assert.strictEqual(eventText(undefined, "2026-12-18"), undefined);
  // One that runs over several days is under way until its last day.
  const long = {...retreat, end: "2026-12-19"};
  t.assert.strictEqual(eventWhen(long, "2026-12-07"), "in 10 days");
  t.assert.strictEqual(
    eventText(long, "2026-12-18"),
    "Group retreat is under way",
  );
  t.assert.strictEqual(eventWhen(long, "2026-12-19"), "under way");
  t.assert.strictEqual(eventWhen(long, "2026-12-20"), undefined);
  t.assert.deepStrictEqual(sprintStatus(schedule, "2026-12-01"), {
    text: "Sprint 14 starts in 1 day",
    done: 0,
    left: 29,
  });
  t.assert.deepStrictEqual(sprintStatus(schedule, "2026-12-16"), {
    text: "14 days (2 weeks) left until the end of Sprint 14",
    done: 0.5,
    left: 14,
  });
  t.assert.strictEqual(
    sprintStatus(schedule, "2026-12-29").text,
    "1 day left until the end of Sprint 14",
  );
  t.assert.strictEqual(
    sprintStatus(schedule, "2026-12-30").text,
    "Last day of Sprint 14",
  );
  // Once it is over, and where none was set, the month is the sprint.
  t.assert.deepStrictEqual(sprintStatus(schedule, "2027-01-02"), {
    text: "29 days (4 weeks and 1 day) left until the end of the January sprint",
    done: 1 / 30,
    left: 29,
  });
  t.assert.deepStrictEqual(sprintStatus(null, "2026-12-16"), {
    text: "15 days (2 weeks and 1 day) left until the end of the December sprint",
    done: 0.5,
    left: 15,
  });
  t.assert.strictEqual(
    sprintStatus(null, "2027-02-28").text,
    "Last day of the February sprint",
  );
  t.assert.strictEqual(
    sprintStatus(null, "2027-02-25").text,
    "3 days left until the end of the February sprint",
  );
});

test("links are found in writing and cut out of it", (t) => {
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/639233-Data-Attribution/topic/SGD.20susceptibility/with/637474298";
  const notes = `With others.\n\n${thread}\nSee also (https://example.org/a).`;
  t.assert.deepStrictEqual(linksIn(notes), [thread, "https://example.org/a"]);
  t.assert.deepStrictEqual(splitAtLinks(notes), [
    "With others.\n\n",
    thread,
    "\nSee also (",
    "https://example.org/a",
    ").",
  ]);
  t.assert.deepStrictEqual(splitAtLinks("no links"), ["no links"]);
  t.assert.strictEqual(
    threadLabel(thread),
    "Data Attribution › SGD susceptibility",
  );
});

test("questions carry their Zulip threads and are sent off in bundles", (t) => {
  const store = new SriStore(
    path.join(os.tmpdir(), `sri-store-test-${crypto.randomUUID()}`),
  );
  t.after(async () => fs.rm(store.directory, {recursive: true, force: true}));
  for (const text of ["First?", "Second?", "Third?"]) {
    store.act({type: "ask", text, detail: "", projectId: null});
  }

  const [first, second, third] = store.read().questions;
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/637443-Bits-of-Selection/topic/The.20Golden.20Path.20is.20a.20Straight.20Line/near/633744768";
  store.act({
    type: "save-question",
    id: first.id,
    text: "First, restated?",
    detail: "Posed so an answer can be checked.",
    projectId: null,
    askedBy: "Ada",
    threads: [thread],
  });
  t.assert.strictEqual(
    threadLabel(store.read().questions[0].threads[0]),
    "Bits of Selection › The Golden Path is a Straight Line",
  );
  t.assert.strictEqual(threadLabel("https://example.org/x"), "example.org");
  t.assert.deepStrictEqual(parseThreads(`${thread}\n  javascript:alert(1) `), [
    thread,
  ]);
  t.assert.throws(
    () =>
      store.act({
        type: "save-question",
        id: first.id,
        text: "First?",
        detail: "",
        projectId: null,
        askedBy: "",
        // eslint-disable-next-line unicorn/prefer-https
        threads: ["http://insecure.example/#narrow"],
      }),
    Error,
  );

  store.act({type: "send-questions", ids: [first.id, third.id], to: "swarm"});
  t.assert.deepStrictEqual(
    store.read().questions.map((question) => question.sentTo),
    ["swarm", null, "swarm"],
  );
  t.assert.ok(store.read().questions[0].sentAt);
  store.act({type: "send-questions", ids: [third.id], to: null});
  t.assert.deepStrictEqual(
    store
      .read()
      .questions.map((question) => [question.sentTo, question.sentAt]),
    [
      ["swarm", store.read().questions[0].sentAt],
      [null, null],
      [null, null],
    ],
  );
  t.assert.strictEqual(second.sentTo, null);
});

test("sample questions and their answers are added once", async (t) => {
  const {store} = await fixture(t);
  const seeded = store.seedSamples();
  t.assert.strictEqual(seeded.questions.length, 3);
  t.assert.strictEqual(seeded.answers.length, 3);
  // Each sample was sent to Anthropic and has its answer from there.
  t.assert.deepStrictEqual(
    seeded.answers.map((answer) => [answer.questionId, answer.from]),
    seeded.questions.map((question) => [question.id, question.sentTo]),
  );
  t.assert.strictEqual(seeded.answers[0].from, "anthropic");

  t.assert.strictEqual(
    threadLabel(seeded.questions[0].threads[0]),
    "Saddle to saddle TTN",
  );
  t.assert.match(seeded.answers[2].summary, /^Covered: .+\nMethod: /v);
  t.assert.strictEqual(seeded.sampleRound, 3);
  // They are examples: nobody knows when they were asked or answered, so
  // they name no day.
  t.assert.deepStrictEqual(
    seeded.questions.map((question) => [question.sample, askedDay(question)]),
    [
      [true, undefined],
      [true, undefined],
      [true, undefined],
    ],
  );
  t.assert.strictEqual(
    answeredDay(seeded.answers[0], seeded.questions[0]),
    undefined,
  );

  // A library seeded before answers had key points is given them, once,
  // and only where none have been written since.
  const older = store.read();
  older.sampleRound = 0;
  older.answers[0].summary = "";
  older.answers[1].summary = "Mine: kept.";
  await fs.writeFile(
    path.join(store.directory, "library.json"),
    JSON.stringify(older),
  );
  // One seeded when the examples were stamped with the day of seeding, as
  // if asked and answered then, has them marked as examples; a question of
  // the person's own is left as it is.
  for (const question of older.questions) {
    question.sample = false;
  }

  older.questions.push({
    ...older.questions[0],
    id: crypto.randomUUID(),
    text: "A question of my own",
  });
  await fs.writeFile(
    path.join(store.directory, "library.json"),
    JSON.stringify(older),
  );
  const upgraded = store.seedSamples();
  t.assert.match(upgraded.answers[0].summary, /^Covered: /v);
  t.assert.strictEqual(upgraded.answers[1].summary, "Mine: kept.");
  t.assert.strictEqual(upgraded.questions.length, 4);
  t.assert.deepStrictEqual(
    upgraded.questions.map((question) => question.sample),
    [true, true, true, false],
  );
  t.assert.strictEqual(
    askedDay(upgraded.questions[3]),
    toDay(new Date(upgraded.questions[3].createdAt)),
  );

  // Deleted samples do not come back.
  store.act({type: "delete-question", id: seeded.questions[0].id});
  t.assert.strictEqual(store.seedSamples().questions.length, 3);
});

test("a question names the day it was asked and who is working on it", async (t) => {
  const {store} = await fixture(t);
  // Asked some days before it is written down here, as one made from a
  // Zulip message is.
  const [question] = store.act({
    type: "ask",
    text: "Does the bound hold?",
    detail: "",
    projectId: null,
    askedOn: "2026-11-02",
  }).questions;
  t.assert.strictEqual(askedDay(question), "2026-11-02");
  t.assert.deepStrictEqual(question.people, []);

  // A change that says nothing of the day leaves it; one that names a day
  // or none changes it.
  const saved = {
    type: "save-question",
    id: question.id,
    text: question.text,
    detail: "For every n.",
    projectId: null,
    askedBy: "Ada",
    threads: [],
  };
  t.assert.strictEqual(store.act(saved).questions[0].askedOn, "2026-11-02");
  const today = toDay(new Date());
  t.assert.strictEqual(
    askedDay(store.act({...saved, askedOn: null}).questions[0]),
    today,
  );
  t.assert.throws(() => store.act({...saved, askedOn: "last week"}), Error);

  // An answer too may have been given before it is posted here.
  const answer = {
    type: "answer",
    questionId: question.id,
    text: "It does.",
    paperId: null,
    title: "",
    from: "anthropic",
    verdict: null,
    summary: "",
  };
  store.act(answer);
  const [posted, earlier] = store.act({
    ...answer,
    answeredOn: "2026-11-20",
  }).answers;
  t.assert.strictEqual(answeredDay(posted, question), today);
  t.assert.strictEqual(answeredDay(earlier, question), "2026-11-20");

  // People are names, each once whatever its case, in the order given.
  const tagged = store.act({
    type: "question-people",
    id: question.id,
    people: ["Noor", "Ada Park", "noor"],
  });
  t.assert.deepStrictEqual(tagged.questions[0].people, ["Noor", "Ada Park"]);
  t.assert.deepStrictEqual(knownPeople(tagged), ["Ada", "Ada Park", "Noor"]);
  // Editing the question leaves them alone.
  t.assert.deepStrictEqual(store.act(saved).questions[0].people, [
    "Noor",
    "Ada Park",
  ]);
  t.assert.throws(
    () => store.act({type: "question-people", id: question.id, people: [""]}),
    Error,
  );
  t.assert.deepStrictEqual(
    store.act({type: "question-people", id: question.id, people: []})
      .questions[0].people,
    [],
  );

  // A library written before any of this still loads.
  const older = store.read();
  for (const item of older.questions) {
    delete item.askedOn;
    delete item.people;
    delete item.sample;
  }

  for (const item of older.answers) {
    delete item.answeredOn;
  }

  await fs.writeFile(
    path.join(store.directory, "library.json"),
    JSON.stringify(older),
  );
  const [read] = store.read().questions;
  t.assert.deepStrictEqual(
    [read.askedOn, read.people, read.sample],
    [null, [], false],
  );
  t.assert.strictEqual(store.read().answers[0].answeredOn, null);
});

test("people are Zulip accounts or names, linked to Google accounts and put in projects", async (t) => {
  const {store} = await fixture(t);
  const zulip = {
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "Ada@iliad.ac"},
      {zulipId: 12, name: "Noor Haddad", email: "user12@zulip.invalid"},
    ],
  };
  // Before Zulip has said who is who, a project has nobody in it, and
  // someone added by name is its first owner.
  const before = store.act({
    type: "create-project",
    title: "Early",
    description: "",
  });
  t.assert.deepStrictEqual(before.projects[0].members, []);
  const [early] = before.projects;
  const byHand = store.act({
    type: "add-member",
    id: early.id,
    name: "Noor Haddad",
  });
  t.assert.deepStrictEqual(
    byHand.people.map((one) => [one.name, one.zulipId]),
    [["Noor Haddad", null]],
  );
  t.assert.strictEqual(byHand.projects[0].members[0].role, "owner");

  // Zulip's accounts are known by their number. Someone added by hand
  // under the same name turns out to be that account. An address in the
  // organization's Google domain is taken to be the Google account.
  const synced = store.act(zulip);
  t.assert.deepStrictEqual(
    synced.people.map((one) => [one.name, one.zulipId, one.google]),
    [
      ["Noor Haddad", 12, ""],
      ["Ada Park", 11, "ada@iliad.ac"],
    ],
  );
  const [noor, ada] = synced.people;
  t.assert.strictEqual(synced.me, ada.id);
  t.assert.strictEqual(synced.projects[0].members[0].personId, noor.id);
  t.assert.strictEqual(personNamed(synced, " ADA park ").id, ada.id);

  // A link is the person's to change, and Zulip's next word leaves it; a
  // new name follows Zulip's.
  store.act({type: "link-google", personId: ada.id, google: ""});
  store.act({type: "link-google", personId: noor.id, google: "Noor@iliad.ac"});
  t.assert.throws(
    () => store.act({type: "link-google", personId: noor.id, google: "noor"}),
    Error,
  );
  const again = store.act({
    ...zulip,
    people: [{zulipId: 11, name: "Ada Park-Lee", email: "ada@iliad.ac"}],
  });
  t.assert.deepStrictEqual(
    again.people.map((one) => [one.name, one.google]),
    [
      ["Noor Haddad", "noor@iliad.ac"],
      ["Ada Park-Lee", ""],
    ],
  );

  // From then on whoever makes a project owns it.
  const made = store.act({
    type: "create-project",
    title: "Later",
    description: "",
    channel: "https://alignment-theory.zulipchat.com/#narrow/channel/77-later",
  }).projects[1];
  t.assert.deepStrictEqual(made.members, [
    {personId: ada.id, role: "owner", as: ""},
  ]);
  t.assert.throws(
    () =>
      store.act({
        type: "create-project",
        title: "No link",
        description: "",
        channel: "later",
      }),
    Error,
  );
  store.act({type: "add-member", id: made.id, name: "noor haddad"});
  store.act({type: "add-member", id: made.id, name: "Noor Haddad"});
  store.act({
    type: "member-role",
    id: made.id,
    personId: noor.id,
    role: "owner",
  });
  // A project has one manager: Noor is it now, and Ada, who was, a member.
  t.assert.deepStrictEqual(store.read().projects[1].members, [
    {personId: ada.id, role: "member", as: ""},
    {personId: noor.id, role: "owner", as: ""},
  ]);
  t.assert.throws(
    () =>
      store.act({
        type: "member-role",
        id: early.id,
        personId: ada.id,
        role: "owner",
      }),
    /Member not found/v,
  );
  store.act({type: "drop-member", id: made.id, personId: ada.id});
  t.assert.deepStrictEqual(store.read().projects[1].members, [
    {personId: noor.id, role: "owner", as: ""},
  ]);
  // Saving a project leaves its people and, unless it is named, its channel.
  const saved = store.act({
    type: "save-project",
    id: made.id,
    title: "Later still",
    description: "",
    notes: "",
    tasks: [],
  }).projects[1];
  t.assert.strictEqual(saved.members.length, 1);
  t.assert.match(saved.channel, /77-later$/v);
  t.assert.deepStrictEqual(knownPeople(store.read()), [
    "Ada Park-Lee",
    "Noor Haddad",
  ]);

  // A library written before there were people still loads.
  const older = store.read();
  delete older.people;
  delete older.me;
  for (const project of older.projects) {
    delete project.members;
    delete project.channel;
  }

  await fs.writeFile(
    path.join(store.directory, "library.json"),
    JSON.stringify(older),
  );
  t.assert.deepStrictEqual(
    [store.read().people, store.read().me, store.read().projects[0].members],
    [[], null, []],
  );
});

test("a meeting is planned in a project, about its questions, with a goal and an owner for each", async (t) => {
  const {store} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  store.act({type: "create-project", title: "Elsewhere", description: ""});
  const [project, elsewhere] = store.read().projects;
  const ask = (text, projectId) =>
    store.act({type: "ask", text, detail: "", projectId}).questions.at(-1);
  const first = ask("Does the probe fail at every width?", project.id);
  const second = ask("Is seed 3 special?", project.id);
  const other = ask("A question of another project", elsewhere.id);
  const loose = ask("A question of no project", null);
  store.act({type: "add-member", id: project.id, name: "Ada Park"});
  store.act({type: "add-member", id: project.id, name: "Noor Haddad"});
  const [ada, noor] = store.read().people;

  // Planned about a question, a meeting is named after it and has it on
  // its list; it has no day yet.
  const plan = store
    .act({type: "plan-meeting", projectId: project.id, questionId: first.id})
    .plans.at(-1);
  t.assert.strictEqual(
    plan.title,
    "Meeting on Does the probe fail at every width?",
  );
  t.assert.deepStrictEqual(
    [plan.projectId, plan.date, plan.time, plan.minutes, plan.held],
    [project.id, null, null, 60, false],
  );
  t.assert.deepStrictEqual(
    plan.items.map((item) => item.questionId),
    [first.id],
  );
  const now = () => store.read().plans.find((one) => one.id === plan.id);

  // It is about topics of its own project and no others.
  for (const stranger of [other, loose]) {
    t.assert.throws(
      () =>
        store.act({
          type: "plan-question",
          id: plan.id,
          questionId: stranger.id,
          on: true,
        }),
      /topics of its own project/v,
    );
    t.assert.throws(
      () =>
        store.act({
          type: "plan-meeting",
          projectId: project.id,
          questionId: stranger.id,
        }),
      /topics of its own project/v,
    );
  }

  const add = {type: "plan-question", id: plan.id, questionId: second.id};
  store.act({...add, on: true});
  store.act({...add, on: true});
  t.assert.strictEqual(now().items.length, 2);

  // What it is to reach on a question is said a piece at a time; what is
  // not named stays.
  const item = {type: "plan-item", id: plan.id, questionId: first.id};
  store.act({...item, goal: "Agree on the widths to rerun."});
  store.act({...item, ownerId: noor.id, success: "A list of three widths."});
  store.act({...item, toTry: "Width 64.", tried: "Width 16."});
  t.assert.deepStrictEqual(now().items[0], {
    questionId: first.id,
    goal: "Agree on the widths to rerun.",
    ownerId: noor.id,
    success: "A list of three widths.",
    toTry: "Width 64.",
    tried: "Width 16.",
    outcome: "",
  });
  t.assert.throws(
    () => store.act({...item, questionId: other.id, goal: "No."}),
    /not on this meeting/v,
  );
  t.assert.throws(
    () => store.act({...item, ownerId: crypto.randomUUID()}),
    /Person not found/v,
  );

  // Whoever owns a goal is in the meeting; others are put in by name and
  // may have a role, as may an owner.
  const who = () =>
    planPeople(store.read(), now()).map((one) => [
      one.person.name,
      one.role,
      one.owns,
      one.added,
    ]);
  t.assert.deepStrictEqual(who(), [["Noor Haddad", "", true, false]]);
  store.act({type: "plan-person", id: plan.id, name: "ada park"});
  store.act({type: "plan-person", id: plan.id, name: "Sam Visitor"});
  store.act({
    type: "plan-role",
    id: plan.id,
    personId: ada.id,
    role: " Moderator ",
  });
  store.act({type: "plan-role", id: plan.id, personId: noor.id, role: "Lead"});
  t.assert.deepStrictEqual(who(), [
    ["Ada Park", "Moderator", false, true],
    ["Sam Visitor", "", false, true],
    ["Noor Haddad", "Lead", true, true],
  ]);
  const sam = store.read().people.at(-1);
  store.act({type: "plan-drop-person", id: plan.id, personId: sam.id});
  store.act({type: "plan-drop-person", id: plan.id, personId: noor.id});
  t.assert.deepStrictEqual(who(), [
    ["Ada Park", "Moderator", false, true],
    ["Noor Haddad", "", true, false],
  ]);

  // Its day and time, and what a question says of its meetings: the next
  // one to be held, and once it is held the last one.
  store.act({
    type: "save-plan",
    id: plan.id,
    title: "Widths",
    date: "2027-01-12",
    time: "15:30",
    minutes: 45,
  });
  t.assert.throws(
    () =>
      store.act({
        type: "save-plan",
        id: plan.id,
        title: "Widths",
        date: "2027-01-12",
        time: "25:00",
        minutes: 45,
      }),
    Error,
  );
  const times = planTimes(now());
  t.assert.strictEqual(
    times.start.getHours() * 60 + times.start.getMinutes(),
    930,
  );
  t.assert.strictEqual(times.end - times.start, 45 * 60_000);
  const later = store
    .act({type: "plan-meeting", projectId: project.id, questionId: first.id})
    .plans.at(-1);
  t.assert.deepStrictEqual(
    [
      questionPlans(store.read(), first.id).next.id,
      questionPlans(store.read(), first.id).last,
      questionPlans(store.read(), second.id).all.length,
      questionPlans(store.read(), other.id).next,
    ],
    [plan.id, undefined, 1, undefined],
  );
  store.act({type: "plan-held", id: plan.id, held: true});
  store.act({...item, outcome: "Rerun 32, 64 and 128. Noor by Friday."});
  t.assert.deepStrictEqual(
    [
      questionPlans(store.read(), first.id).next.id,
      questionPlans(store.read(), first.id).last.id,
    ],
    [later.id, plan.id],
  );

  // As text for its thread in Zulip.
  t.assert.strictEqual(
    planMarkdown(store.read(), now()),
    [
      "**Held:** 2027-01-12 15:30, 45 minutes",
      "**People:** Ada Park (Moderator), Noor Haddad",
      "",
      "**1. Does the probe fail at every width?**",
      "- **Objectives:** Agree on the widths to rerun.",
      "- **Owner:** Noor Haddad",
      "- **Success:** A list of three widths.",
      "- **To try:** Width 64.",
      "- **Tried already:** Width 16.",
      "- **Agreed:** Rerun 32, 64 and 128. Noor by Friday.",
      "",
      "**2. Is seed 3 special?**",
    ].join("\n"),
  );
  store.act({
    type: "plan-thread",
    id: plan.id,
    thread:
      "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/2027-01-12.20Widths/near/5",
  });
  t.assert.strictEqual(zulipTopic(now().thread), "2027-01-12 Widths");

  // A question filed elsewhere or deleted is off the meeting; a project
  // that is deleted takes its meetings with it.
  store.act({
    type: "save-question",
    id: second.id,
    text: second.text,
    detail: "",
    projectId: elsewhere.id,
    askedBy: "",
    threads: [],
  });
  t.assert.deepStrictEqual(
    now().items.map((one) => one.questionId),
    [first.id],
  );
  store.act({type: "delete-question", id: first.id});
  t.assert.deepStrictEqual(now().items, []);
  store.act({type: "delete-plan", id: later.id});
  t.assert.strictEqual(store.read().plans.length, 1);
  store.act({type: "delete-project", id: project.id});
  t.assert.deepStrictEqual(store.read().plans, []);
});

test("a next step is someone's or nobody's, and may have come out of a meeting", async (t) => {
  const {store} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  store.act({type: "create-project", title: "Elsewhere", description: ""});
  const [project, elsewhere] = store.read().projects;
  store.act({type: "add-member", id: project.id, name: "Ada Park"});
  store.act({type: "add-member", id: project.id, name: "Noor Haddad"});
  const [ada, noor] = store.read().people;
  const plan = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  const theirs = store
    .act({type: "plan-meeting", projectId: elsewhere.id, questionId: null})
    .plans.at(-1);
  const steps = () => store.read().projects[0].tasks;
  const add = {type: "add-task", projectId: project.id};

  // Added with nothing else said, it is nobody's, of no meeting, due on no
  // day, and open, which nobody had to set.
  store.act({...add, text: "  Rerun the sweep "});
  const [first] = steps();
  t.assert.deepStrictEqual(first, {
    id: first.id,
    text: "Rerun the sweep",
    done: false,
    ownerId: null,
    planId: null,
    due: null,
    status: "open",
    history: [],
  });
  // Added with whose it is and the meeting it came out of, after the first.
  store.act({...add, text: "Write it up", ownerId: noor.id, planId: plan.id});
  t.assert.deepStrictEqual(
    steps().map((step) => [step.text, step.done, step.ownerId, step.planId]),
    [
      ["Rerun the sweep", false, null, null],
      ["Write it up", false, noor.id, plan.id],
    ],
  );
  const [, second] = steps();
  t.assert.notStrictEqual(second.id, first.id);
  t.assert.deepStrictEqual(
    planSteps(store.read(), plan.id).map((step) => step.id),
    [second.id],
  );
  t.assert.deepStrictEqual(planSteps(store.read(), theirs.id), []);

  // A meeting's next steps are its own project's; an owner is someone the
  // library knows; a step has words. Refused, nothing is added.
  t.assert.throws(
    () => store.act({...add, text: "Not here", planId: theirs.id}),
    /A meeting's to-dos are its own project's\./v,
  );
  t.assert.throws(
    () => store.act({...add, text: "Not here", planId: crypto.randomUUID()}),
    /Meeting not found/v,
  );
  t.assert.throws(
    () => store.act({...add, text: "Not here", ownerId: crypto.randomUUID()}),
    /Person not found/v,
  );
  t.assert.throws(() => store.act({...add, text: "  "}), Error);
  t.assert.throws(
    () => store.act({...add, projectId: crypto.randomUUID(), text: "Lost"}),
    /Project not found/v,
  );
  t.assert.strictEqual(steps().length, 2);

  // Ticked, it stands as done and the rest of it stays; given to someone
  // or to nobody, it stays ticked. What is not named is left alone. That
  // it was ticked, and unticked again, is kept as when each was.
  const set = {type: "set-task", projectId: project.id};
  const stood = (status, at) => ({
    at,
    by: "",
    status,
    planId: null,
    text: "",
    due: null,
  });
  store.act({...set, id: second.id, done: true});
  const [ticked] = steps()[1].history;
  t.assert.ok(Math.abs(Date.now() - Date.parse(ticked.at)) < 60_000);
  t.assert.deepStrictEqual(steps()[1], {
    ...second,
    done: true,
    status: "done",
    history: [stood("done", ticked.at)],
  });
  store.act({...set, id: second.id, ownerId: ada.id});
  t.assert.deepStrictEqual(steps()[1], {
    ...second,
    done: true,
    status: "done",
    ownerId: ada.id,
    history: [stood("done", ticked.at)],
  });
  store.act({...set, id: second.id, ownerId: null, done: false});
  const unticked = steps()[1].history[1];
  t.assert.deepStrictEqual(steps()[1], {
    ...second,
    ownerId: null,
    history: [stood("done", ticked.at), stood("open", unticked.at)],
  });
  const written = {...steps()[1]};
  store.act({...set, id: first.id, ownerId: noor.id});
  t.assert.deepStrictEqual(steps()[0], {...first, ownerId: noor.id});
  t.assert.throws(
    () => store.act({...set, id: first.id, ownerId: crypto.randomUUID()}),
    /Person not found/v,
  );
  t.assert.strictEqual(steps()[0].ownerId, noor.id);
  // A step is its own project's: asked for in another, it is not found.
  t.assert.throws(
    () =>
      store.act({...set, projectId: elsewhere.id, id: first.id, done: true}),
    /To-do not found/v,
  );
  t.assert.throws(
    () =>
      store.act({
        type: "delete-task",
        projectId: elsewhere.id,
        id: first.id,
      }),
    /To-do not found/v,
  );

  // Removed, the others stay as they are; all of it holds after a restart.
  store.act({type: "delete-task", projectId: project.id, id: first.id});
  t.assert.deepStrictEqual(steps(), [written]);
  t.assert.throws(
    () => store.act({type: "delete-task", projectId: project.id, id: first.id}),
    /To-do not found/v,
  );
  t.assert.deepStrictEqual(store.read().projects[1].tasks, []);

  // As text for the meeting's thread: what is to be done comes last, a
  // ticked one marked, each with whose it is where it is anyone's.
  store.act({...add, text: "Ask Sam", planId: plan.id, ownerId: ada.id});
  store.act({...add, text: "Not of the meeting", ownerId: ada.id});
  store.act({...set, id: second.id, done: true});
  const now = () => store.read().plans.find((one) => one.id === plan.id);
  t.assert.strictEqual(
    planMarkdown(store.read(), now()),
    [
      "**Planned:** No day yet",
      "",
      "**To do**",
      "- ✔ Write it up",
      "- Ask Sam (Ada Park)",
    ].join("\n"),
  );
  t.assert.strictEqual(
    planMarkdown(store.read(), theirs),
    "**Planned:** No day yet",
  );
});

test("a meeting names what is to be read before it: artifacts, each once", async (t) => {
  const {store, paper, directory} = await fixture(t);
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const plan = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  // A meeting planned has nothing to read yet.
  t.assert.deepStrictEqual(plan.reading, []);
  const report = path.join(directory, "Sweep_report.md");
  await fs.writeFile(report, "# The sweep\n");
  await store.importFiles([paper], project.id);
  await store.importFiles([report], null);
  await store.importFiles([paper], null, true);
  const [notes, sweep, ofAnswer] = store.read().papers;
  t.assert.deepStrictEqual(
    [notes.ofAnswer, sweep.ofAnswer, ofAnswer.ofAnswer],
    [false, false, true],
  );
  const now = () => store.read().plans[0];
  const read = {type: "plan-reading", id: plan.id};

  // An artifact is put on it under its name, of whichever project it is;
  // put on it again, it is there once.
  store.act({...read, paperId: notes.id});
  store.act({...read, paperId: sweep.id});
  store.act({...read, paperId: notes.id});
  const [first, second] = now().reading;
  t.assert.deepStrictEqual(now().reading, [
    {id: first.id, title: "A research paper", paperId: notes.id, url: ""},
    {id: second.id, title: "Sweep report", paperId: sweep.id, url: ""},
  ]);
  t.assert.notStrictEqual(first.id, second.id);
  // An answer's file is no artifact, and what is not there is not found.
  t.assert.throws(
    () => store.act({...read, paperId: ofAnswer.id}),
    /An answer's file is no artifact\./v,
  );
  t.assert.throws(
    () => store.act({...read, paperId: crypto.randomUUID()}),
    /Artifact not found/v,
  );
  t.assert.throws(
    () => store.act({...read, id: crypto.randomUUID(), paperId: notes.id}),
    /Meeting not found/v,
  );
  t.assert.strictEqual(now().reading.length, 2);

  // Where its file is in Zulip is noted once it was put there: a link over
  // https, or nothing again.
  const where = "https://chat.invalid/user_uploads/2/ab/A_research-paper.md";
  const url = {type: "plan-reading-url", id: plan.id, readingId: first.id};
  store.act({...url, url: where});
  t.assert.deepStrictEqual(
    now().reading.map((one) => one.url),
    [where, ""],
  );
  for (const bad of ["http://chat.invalid/file.md", "not a link"]) {
    t.assert.throws(() => store.act({...url, url: bad}), Error);
  }

  t.assert.strictEqual(now().reading[0].url, where);
  // One that is not on the meeting changes nothing.
  store.act({...url, readingId: crypto.randomUUID(), url: where});
  t.assert.deepStrictEqual(
    now().reading.map((one) => one.url),
    [where, ""],
  );

  // As text for its thread: a link where the file is in Zulip, the name
  // alone where it is not.
  t.assert.strictEqual(
    planMarkdown(store.read(), now()),
    [
      "**Planned:** No day yet",
      "",
      "**To read beforehand**",
      `- [A research paper](${where})`,
      "- Sweep report",
    ].join("\n"),
  );
  // With next steps that came out of it, those come after.
  store.act({
    type: "add-task",
    projectId: project.id,
    text: "Read both",
    planId: plan.id,
  });
  t.assert.match(
    planMarkdown(store.read(), now()),
    /\n\n\*\*To read beforehand\*\*\n- \[A research paper\]\(.*\)\n- Sweep report\n\n\*\*To do\*\*\n- Read both$/v,
  );
  store.act({...url, url: ""});
  t.assert.strictEqual(now().reading[0].url, "");

  // Taken off the meeting, the artifact stays, and can be put on again.
  store.act({type: "plan-drop-reading", id: plan.id, readingId: first.id});
  t.assert.deepStrictEqual(
    now().reading.map((one) => one.title),
    ["Sweep report"],
  );
  store.act({type: "plan-drop-reading", id: plan.id, readingId: first.id});
  t.assert.strictEqual(now().reading.length, 1);
  t.assert.strictEqual(store.read().papers.length, 3);
  store.act({...read, paperId: notes.id});
  t.assert.deepStrictEqual(
    now().reading.map((one) => [one.title, one.paperId]),
    [
      ["Sweep report", sweep.id],
      ["A research paper", notes.id],
    ],
  );
});

// What a card of a draft is before anything was said about it.
const blankCard = {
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
};

// A project with two people and three questions, a question of another
// project, and a meeting that was held about the first two questions.
function heldMeeting(store) {
  store.act({type: "create-project", title: "Probe study", description: ""});
  store.act({type: "create-project", title: "Elsewhere", description: ""});
  const [project, elsewhere] = store.read().projects;
  const ask = (text, projectId) =>
    store.act({type: "ask", text, detail: "", projectId}).questions.at(-1);
  const first = ask("Does the probe fail at every width?", project.id);
  const second = ask("Is seed 3 special?", project.id);
  const third = ask("Which seeds were run?", project.id);
  const other = ask("A question of another project", elsewhere.id);
  store.act({type: "add-member", id: project.id, name: "Ada Park"});
  store.act({type: "add-member", id: project.id, name: "Noor Haddad"});
  const [ada, noor] = store.read().people;
  const {id} = store
    .act({type: "plan-meeting", projectId: project.id, questionId: first.id})
    .plans.at(-1);
  store.act({type: "plan-question", id, questionId: second.id, on: true});
  store.act({
    type: "save-plan",
    id,
    title: "Widths",
    date: "2027-01-12",
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
  });
  store.act({type: "plan-held", id, held: true});
  return {project, elsewhere, first, second, third, other, ada, noor, id};
}

test("what follows from a held meeting is a draft of cards, changed or said no to before anything is done", async (t) => {
  const {store, library} = await fixture(t);
  const {first, id} = heldMeeting(store);
  const now = () => store.read().plans.find((one) => one.id === id);
  const cardNow = (card) =>
    now().follow.cards.find((one) => one.id === card.id);
  const card = (kind, text, more = {}) => ({
    id: crypto.randomUUID(),
    kind,
    text,
    ...more,
  });
  // The kinds of card there are, each with the word the page says for it.
  t.assert.deepStrictEqual(sriFollowKinds, {
    outcome: "Agreed",
    todo: "To-do",
    status: "Status of a to-do",
    decision: "Decision",
    answer: "Answer",
    meeting: "Follow-up meeting",
    charter: "Sprint charter",
    post: "Summary",
  });

  // A meeting has no draft until one is put on it.
  t.assert.strictEqual(now().follow, null);
  const agreed = card("outcome", "Rerun 32, 64 and 128.", {
    questionId: first.id,
    source: "we agreed to rerun three widths",
  });
  const todo = card("todo", "Book a room", {owner: "  Someone Else "});
  const next = card("meeting", "Widths, the rerun", {
    date: "2027-01-19",
    time: "10:00",
  });
  const follow = {by: "Ada Park", from: "notes typed in by hand"};
  const before = Date.now();
  store.act({
    type: "plan-follow",
    id,
    follow: {...follow, cards: [agreed, todo, next]},
  });
  t.assert.deepStrictEqual(
    [now().follow.by, now().follow.from],
    ["Ada Park", "notes typed in by hand"],
  );
  t.assert.ok(Date.parse(now().follow.draftedAt) >= before - 1000);
  // Each card is open, with nothing made and nobody having decided; a name
  // is kept without the spaces around it.
  t.assert.deepStrictEqual(now().follow.cards, [
    {
      ...blankCard,
      id: agreed.id,
      kind: "outcome",
      text: "Rerun 32, 64 and 128.",
      questionId: first.id,
      source: "we agreed to rerun three widths",
    },
    {
      ...blankCard,
      id: todo.id,
      kind: "todo",
      text: "Book a room",
      owner: "Someone Else",
    },
    {
      ...blankCard,
      id: next.id,
      kind: "meeting",
      text: "Widths, the rerun",
      date: "2027-01-19",
      time: "10:00",
    },
  ]);
  // Nothing else is changed by a draft: no next step, no answer, no other
  // meeting, nothing noted as agreed.
  const untouched = () => {
    const all = store.read();
    return [
      all.projects.map((one) => one.tasks),
      all.answers,
      all.plans.length,
      now().items.map((item) => item.outcome),
    ];
  };

  t.assert.deepStrictEqual(untouched(), [[[], []], [], 1, ["", ""]]);
  // A draft is put on a meeting there is, with cards that read as cards.
  t.assert.throws(
    () =>
      store.act({
        type: "plan-follow",
        id: crypto.randomUUID(),
        follow: {...follow, cards: []},
      }),
    /Meeting not found/v,
  );
  t.assert.throws(
    () =>
      store.act({
        type: "plan-follow",
        id,
        follow: {...follow, cards: [{...agreed, kind: "poem"}]},
      }),
    Error,
  );
  t.assert.strictEqual(now().follow.cards.length, 3);

  // Before it is decided a card's words are changed, a to-do's owner, a
  // meeting's day and time; what is not named stays as it is.
  const change = {type: "follow-card", id};
  store.act({...change, cardId: todo.id, text: "Book the big room"});
  t.assert.deepStrictEqual(cardNow(todo), {
    ...blankCard,
    id: todo.id,
    kind: "todo",
    text: "Book the big room",
    owner: "Someone Else",
  });
  store.act({...change, cardId: todo.id, owner: " Noor Haddad "});
  t.assert.deepStrictEqual(
    [cardNow(todo).text, cardNow(todo).owner],
    ["Book the big room", "Noor Haddad"],
  );
  store.act({...change, cardId: todo.id, owner: ""});
  t.assert.strictEqual(cardNow(todo).owner, "");
  store.act({...change, cardId: next.id, date: "2027-01-20", time: "11:15"});
  t.assert.deepStrictEqual(
    [cardNow(next).text, cardNow(next).date, cardNow(next).time],
    ["Widths, the rerun", "2027-01-20", "11:15"],
  );
  store.act({...change, cardId: next.id, date: null, time: null});
  t.assert.deepStrictEqual(
    [cardNow(next).date, cardNow(next).time],
    [null, null],
  );
  // Changing a card decides nothing.
  t.assert.deepStrictEqual(
    now().follow.cards.map((one) => [one.state, one.decidedBy, one.decidedAt]),
    [
      ["proposed", "", ""],
      ["proposed", "", ""],
      ["proposed", "", ""],
    ],
  );

  // No is said by someone, at some time; put back, the card is open again
  // and nobody has decided it.
  store.act({...change, cardId: agreed.id, state: "rejected", by: "Ada Park"});
  t.assert.deepStrictEqual(
    [cardNow(agreed).state, cardNow(agreed).decidedBy],
    ["rejected", "Ada Park"],
  );
  t.assert.ok(Date.parse(cardNow(agreed).decidedAt) >= before - 1000);
  t.assert.strictEqual(cardNow(agreed).text, "Rerun 32, 64 and 128.");
  // It can still be changed, and stays said no to.
  store.act({...change, cardId: agreed.id, text: "Rerun 32 and 64."});
  t.assert.deepStrictEqual(
    [cardNow(agreed).state, cardNow(agreed).text, cardNow(agreed).decidedBy],
    ["rejected", "Rerun 32 and 64.", "Ada Park"],
  );
  store.act({...change, cardId: agreed.id, state: "proposed", by: "Ada Park"});
  t.assert.deepStrictEqual(cardNow(agreed), {
    ...blankCard,
    id: agreed.id,
    kind: "outcome",
    text: "Rerun 32 and 64.",
    questionId: first.id,
    source: "we agreed to rerun three widths",
  });
  // The others were left alone, and still nothing was done.
  t.assert.deepStrictEqual(untouched(), [[[], []], [], 1, ["", ""]]);

  // A card is one of this meeting's draft; yes is not said this way.
  t.assert.throws(
    () => store.act({...change, cardId: crypto.randomUUID(), text: "Lost"}),
    /That proposal not found/v,
  );
  t.assert.throws(
    () =>
      store.act({
        ...change,
        id: crypto.randomUUID(),
        cardId: todo.id,
        text: "",
      }),
    /Meeting not found/v,
  );
  t.assert.throws(
    () => store.act({...change, cardId: todo.id, state: "accepted"}),
    Error,
  );
  t.assert.strictEqual(cardNow(todo).state, "proposed");

  // All of it holds after a restart.
  t.assert.deepStrictEqual(
    new SriStore(library).read().plans.find((one) => one.id === id).follow,
    now().follow,
  );

  // Taken off, the meeting has no draft, and no card to change or accept.
  store.act({type: "plan-follow", id, follow: null});
  t.assert.strictEqual(now().follow, null);
  t.assert.throws(
    () => store.act({...change, cardId: todo.id, text: "Lost"}),
    /That proposal not found/v,
  );
  t.assert.throws(
    () =>
      store.act({type: "follow-accept", id, cardId: todo.id, by: "Ada Park"}),
    /That proposal not found/v,
  );
  t.assert.deepStrictEqual(untouched(), [[[], []], [], 1, ["", ""]]);
});

test("saying yes to a card does what it says: an agreement, a to-do, an answer, a meeting, a summary", async (t) => {
  const {store, library} = await fixture(t);
  const {project, first, second, third, other, ada, noor, id} =
    heldMeeting(store);
  const now = () => store.read().plans.find((one) => one.id === id);
  const cardNow = (card) =>
    now().follow.cards.find((one) => one.id === card.id);
  const card = (kind, text, more = {}) => ({
    id: crypto.randomUUID(),
    kind,
    text,
    ...more,
  });
  const yes = (one, by = "Ada Park", more = {}) =>
    store.act({type: "follow-accept", id, cardId: one.id, by, ...more});
  const steps = () => store.read().projects[0].tasks;
  const began = Date.now();
  // What a card is once it was said yes to, apart from what it made.
  const decided = (one) => {
    const {state, decidedBy, decidedAt} = cardNow(one);
    return [state, decidedBy, Date.parse(decidedAt) >= began - 1000];
  };

  const open = (one) => {
    const {state, decidedBy, decidedAt, made} = cardNow(one);
    t.assert.deepStrictEqual(
      [state, decidedBy, decidedAt, made],
      ["proposed", "", "", ""],
    );
  };

  const agreed = card("outcome", "  Rerun 32, 64 and 128. ", {
    questionId: first.id,
  });
  const agreedToo = card("outcome", "Noor reruns them.", {
    questionId: first.id,
  });
  const agreedAgain = card("outcome", "64 and 128", {questionId: first.id});
  const onSecond = card("outcome", "Check it at width 64.", {
    questionId: second.id,
  });
  const offAgenda = card("outcome", "Not talked about", {
    questionId: third.id,
  });
  const todo = card("todo", "Rerun the sweep", {owner: "noor haddad"});
  const stranger = card("todo", "Book a room", {owner: "Someone Else"});
  const nobodys = card("todo", "Write it all up. ".repeat(20));
  const answer = card("answer", "Yes: at every width that was tried.", {
    questionId: second.id,
  });
  const answerElsewhere = card("answer", "Not ours to answer", {
    questionId: other.id,
  });
  const next = card("meeting", "Widths, the rerun", {
    date: "2027-01-19",
    time: "10:00",
    questions: [first.id, other.id, first.id, third.id],
    people: [
      {name: "Noor Haddad", role: "Lead"},
      {name: "A Stranger", role: "Audit"},
      {name: "noor haddad", role: "Lead"},
      {name: "Ada Park", role: ""},
    ],
  });
  const someTime = card("meeting", "Some time", {time: "09:00"});
  const post = card("post", "**After the meeting**\n- Rerun three widths.");
  const postQuiet = card("post", "  Three widths are rerun. \n");
  const postNowhere = card("post", "Three widths are rerun, by Noor.");
  const empty = card("todo", " \n ");
  const cards = [
    agreed,
    agreedToo,
    agreedAgain,
    onSecond,
    offAgenda,
    todo,
    stranger,
    nobodys,
    answer,
    answerElsewhere,
    next,
    someTime,
    post,
    postQuiet,
    postNowhere,
    empty,
  ];
  store.act({
    type: "plan-follow",
    id,
    follow: {by: "Ada Park", from: "notes typed in by hand", cards},
  });
  const people = store.read().people.length;

  // What was agreed is noted on the question of the agenda it is about;
  // the card says who said yes, when, and what it made.
  yes(agreed);
  t.assert.deepStrictEqual(
    now().items.map((item) => item.outcome),
    ["Rerun 32, 64 and 128.", ""],
  );
  t.assert.deepStrictEqual(decided(agreed), ["accepted", "Ada Park", true]);
  t.assert.strictEqual(cardNow(agreed).made, first.id);
  // More of it goes on a line of its own, and what is there already is not
  // said twice.
  yes(agreedToo, "Noor Haddad");
  t.assert.strictEqual(
    now().items[0].outcome,
    "Rerun 32, 64 and 128.\nNoor reruns them.",
  );
  t.assert.deepStrictEqual(decided(agreedToo), [
    "accepted",
    "Noor Haddad",
    true,
  ]);
  yes(agreedAgain);
  t.assert.strictEqual(
    now().items[0].outcome,
    "Rerun 32, 64 and 128.\nNoor reruns them.",
  );
  t.assert.strictEqual(cardNow(agreedAgain).state, "accepted");
  // It goes after what someone had typed there by hand.
  store.act({
    type: "plan-item",
    id,
    questionId: second.id,
    outcome: "Seed 3 looks odd.\n",
  });
  yes(onSecond);
  t.assert.strictEqual(
    now().items[1].outcome,
    "Seed 3 looks odd.\nCheck it at width 64.",
  );
  // A question that is not on the agenda has nowhere to note it.
  t.assert.throws(
    () => yes(offAgenda),
    /That topic is not on this meeting's agenda\./v,
  );
  open(offAgenda);

  // A to-do is a next step of the project that came out of this meeting,
  // whose it is being whoever the library knows under that name.
  t.assert.deepStrictEqual(steps(), []);
  yes(todo);
  t.assert.deepStrictEqual(steps(), [
    {
      id: cardNow(todo).made,
      text: "Rerun the sweep",
      done: false,
      ownerId: noor.id,
      planId: id,
      due: null,
      status: "open",
      history: [],
    },
  ]);
  t.assert.deepStrictEqual(decided(todo), ["accepted", "Ada Park", true]);
  // Under a name nobody is known by, or under none, it is nobody's; nobody
  // is made up for it. Its words are no longer than a next step's.
  yes(stranger);
  yes(nobodys);
  t.assert.deepStrictEqual(
    steps().map((step) => [step.id, step.ownerId, step.planId, step.done]),
    [
      [cardNow(todo).made, noor.id, id, false],
      [cardNow(stranger).made, null, id, false],
      [cardNow(nobodys).made, null, id, false],
    ],
  );
  t.assert.strictEqual(steps()[1].text, "Book a room");
  t.assert.strictEqual(
    steps()[2].text,
    "Write it all up. ".repeat(20).slice(0, 240).trim(),
  );
  t.assert.ok(steps()[2].text.length <= 240);
  t.assert.strictEqual(store.read().people.length, people);
  t.assert.deepStrictEqual(
    planSteps(store.read(), id).map((step) => step.id),
    steps().map((step) => step.id),
  );
  t.assert.deepStrictEqual(store.read().projects[1].tasks, []);

  // An answer is the question's, written here, and says where it is from.
  yes(answer);
  t.assert.deepStrictEqual(
    store.read().answers.map(({createdAt: _, ...rest}) => rest),
    [
      {
        id: cardNow(answer).made,
        questionId: second.id,
        text: "Yes: at every width that was tried.",
        paperId: null,
        title: "From the meeting Widths",
        from: "self",
        verdict: null,
        summary:
          "Source: drafted by a model from notes typed in by hand, and accepted by Ada Park.",
        answeredOn: "2027-01-12",
      },
    ],
  );
  t.assert.ok(Date.parse(store.read().answers[0].createdAt) >= began - 1000);
  t.assert.deepStrictEqual(decided(answer), ["accepted", "Ada Park", true]);
  // Only a question of the meeting's own project is answered by it.
  t.assert.throws(
    () => yes(answerElsewhere),
    /That topic is not of this meeting's project\./v,
  );
  open(answerElsewhere);
  t.assert.strictEqual(store.read().answers.length, 1);

  // A follow-up meeting is planned in the same project: named as the card
  // says, on its day and at its time, as long and in the zone of the one
  // that was held, with those named who are known here (each once) and
  // the questions named that are the project's (each once). It is a plain
  // meeting of no series, with no parts on its agenda and nothing decided.
  // It was not held and nothing is drafted for it.
  yes(next);
  t.assert.strictEqual(store.read().plans.length, 2);
  const blankItem = {
    goal: "",
    ownerId: null,
    success: "",
    toTry: "",
    tried: "",
    outcome: "",
  };
  const {createdAt, ...planned} = store.read().plans.at(-1);
  t.assert.deepStrictEqual(planned, {
    id: cardNow(next).made,
    projectId: project.id,
    title: "Widths, the rerun",
    date: "2027-01-19",
    time: "10:00",
    zone: "Europe/Amsterdam",
    minutes: 45,
    people: [
      {personId: noor.id, role: "Lead"},
      {personId: ada.id, role: ""},
    ],
    guests: [],
    items: [
      {questionId: first.id, ...blankItem},
      {questionId: third.id, ...blankItem},
    ],
    type: "plain",
    objectives: "",
    place: "",
    parts: [],
    decision: "",
    series: null,
    reading: [],
    held: false,
    // It is whose the meeting that was held is: here nobody's, as nobody
    // is signed in. It has no record, memo or charter of its own.
    ownerId: null,
    summary: "",
    decisions: [],
    memo: null,
    reminded: "",
    // Nor does a reminder of its memo wait in Zulip.
    scheduled: null,
    charter: null,
    follow: null,
    thread: "",
    event: null,
  });
  t.assert.ok(Date.parse(createdAt) >= began - 1000);
  t.assert.notStrictEqual(planned.id, id);
  t.assert.deepStrictEqual(decided(next), ["accepted", "Ada Park", true]);
  t.assert.strictEqual(store.read().people.length, people);
  // A time means nothing without a day.
  yes(someTime);
  t.assert.deepStrictEqual(
    store
      .read()
      .plans.slice(1)
      .map((one) => [one.title, one.date, one.time, one.people, one.items]),
    [
      [
        "Widths, the rerun",
        "2027-01-19",
        "10:00",
        planned.people,
        planned.items,
      ],
      ["Some time", null, null, [], []],
    ],
  );
  t.assert.strictEqual(cardNow(someTime).made, store.read().plans[2].id);
  // The meeting that was held is as it was, but for what was agreed.
  t.assert.deepStrictEqual(
    [now().title, now().date, now().time, now().held, now().items.length],
    ["Widths", "2027-01-12", "15:30", true, 2],
  );

  // A summary is the meeting's own: kept on the meeting, without the
  // spaces around it. Where the window posted no copy of it in a thread,
  // the card says of nowhere that it was made.
  t.assert.strictEqual(now().summary, "");
  yes(postQuiet);
  t.assert.strictEqual(now().summary, "Three widths are rerun.");
  t.assert.deepStrictEqual(decided(postQuiet), ["accepted", "Ada Park", true]);
  t.assert.strictEqual(cardNow(postQuiet).made, "");
  yes(postNowhere, "Noor Haddad", {made: ""});
  t.assert.strictEqual(now().summary, "Three widths are rerun, by Noor.");
  t.assert.deepStrictEqual(decided(postNowhere), [
    "accepted",
    "Noor Haddad",
    true,
  ]);
  t.assert.strictEqual(cardNow(postNowhere).made, "");
  // Where the window did post a copy, the card says where that is; the
  // summary said yes to last is the meeting's.
  open(post);
  const where =
    "https://chat.invalid/#narrow/channel/77-probe-study/topic/2027-01-12.20Widths/near/900";
  yes(post, "Ada Park", {made: where});
  t.assert.deepStrictEqual(decided(post), ["accepted", "Ada Park", true]);
  t.assert.strictEqual(cardNow(post).made, where);
  t.assert.strictEqual(
    now().summary,
    "**After the meeting**\n- Rerun three widths.",
  );

  // A card that says nothing cannot be said yes to.
  t.assert.throws(() => yes(empty), /There is nothing in it to say yes to\./v);
  open(empty);
  t.assert.throws(
    () =>
      store.act({
        type: "follow-accept",
        id,
        cardId: crypto.randomUUID(),
        by: "Ada Park",
      }),
    /That proposal not found/v,
  );

  // Said yes to again, by whoever, nothing is done a second time and the
  // card says who said it first.
  const done = () => {
    const all = store.read();
    return JSON.stringify([all.projects, all.answers, all.plans]);
  };

  const once = done();
  for (const one of [agreed, agreedToo, todo, answer, next, someTime]) {
    yes(one, "Sam Okafor");
  }

  yes(post, "Sam Okafor", {made: "https://chat.invalid/elsewhere"});
  // Nor is an earlier summary the meeting's again by being said yes to
  // once more.
  yes(postQuiet, "Sam Okafor", {made: "https://chat.invalid/elsewhere"});
  t.assert.strictEqual(done(), once);
  t.assert.strictEqual(
    now().summary,
    "**After the meeting**\n- Rerun three widths.",
  );
  t.assert.strictEqual(cardNow(postQuiet).made, "");
  t.assert.strictEqual(steps().length, 3);
  t.assert.strictEqual(store.read().plans.length, 3);
  t.assert.strictEqual(cardNow(todo).decidedBy, "Ada Park");
  t.assert.strictEqual(cardNow(post).made, where);

  // What was said yes to is done: it is not changed, said no to or put
  // back any more.
  const change = {type: "follow-card", id, cardId: todo.id};
  for (const more of [
    {text: "Something else"},
    {state: "rejected", by: "Ada Park"},
    {state: "proposed"},
    {owner: "Ada Park"},
  ]) {
    t.assert.throws(
      () => store.act({...change, ...more}),
      /That was said yes to already\./v,
    );
  }

  t.assert.strictEqual(done(), once);

  // Drafted again, what was said yes to stays, in front and as it was; what
  // was open or said no to makes way for the new draft.
  store.act({
    type: "follow-card",
    id,
    cardId: empty.id,
    state: "rejected",
    by: "Ada Park",
  });
  const kept = now().follow.cards.filter((one) => one.state === "accepted");
  t.assert.deepStrictEqual(
    kept.map((one) => one.id),
    [
      agreed,
      agreedToo,
      agreedAgain,
      onSecond,
      todo,
      stranger,
      nobodys,
      answer,
      next,
      someTime,
      post,
      postQuiet,
      postNowhere,
    ].map((one) => one.id),
  );
  const fresh = card("todo", "Ask Sam about seed 3", {owner: "Ada Park"});
  const freshToo = card("post", "A shorter summary.");
  store.act({
    type: "plan-follow",
    id,
    follow: {
      by: "Noor Haddad",
      from: "the approved notes of Widths",
      cards: [fresh, freshToo],
    },
  });
  t.assert.deepStrictEqual(
    [now().follow.by, now().follow.from],
    ["Noor Haddad", "the approved notes of Widths"],
  );
  t.assert.deepStrictEqual(now().follow.cards, [
    ...kept,
    {...blankCard, ...fresh},
    {...blankCard, ...freshToo},
  ]);
  // What a card made is there whatever becomes of the draft: drafted
  // again, and taken off.
  const made = () => {
    const all = store.read();
    return [
      all.projects.map((one) => one.tasks.length),
      all.answers.length,
      all.plans.length,
      now().items.map((item) => item.outcome),
    ];
  };

  const whatWasMade = [
    [3, 0],
    1,
    3,
    [
      "Rerun 32, 64 and 128.\nNoor reruns them.",
      "Seed 3 looks odd.\nCheck it at width 64.",
    ],
  ];
  t.assert.deepStrictEqual(made(), whatWasMade);
  // A new card is said yes to like any other; all of it holds after a
  // restart.
  yes(fresh, "Noor Haddad");
  t.assert.deepStrictEqual(
    [steps().at(-1).text, steps().at(-1).ownerId, steps().at(-1).planId],
    ["Ask Sam about seed 3", ada.id, id],
  );
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
  store.act({type: "plan-follow", id, follow: null});
  t.assert.strictEqual(now().follow, null);
  t.assert.deepStrictEqual(made(), [[4, 0], ...whatWasMade.slice(1)]);
  t.assert.deepStrictEqual(store.read().projects[1].tasks, []);
});

test("Muse is asked with the meeting as it was planned, its notes and what it may name", async (t) => {
  const {store} = await fixture(t);
  const {project, first, second, third, ada, noor, id} = heldMeeting(store);
  // Noor leads it, Sam audits it without being in the project, and Ada
  // owns what the first question is to reach.
  store.act({type: "plan-person", id, name: "Noor Haddad"});
  store.act({type: "plan-role", id, personId: noor.id, role: "Lead"});
  store.act({type: "plan-person", id, name: "Sam Okafor"});
  const sam = personNamed(store.read(), "Sam Okafor");
  store.act({type: "plan-role", id, personId: sam.id, role: "Audit"});
  store.act({
    type: "plan-item",
    id,
    questionId: first.id,
    goal: "Agree on the widths to rerun.",
    success: "A list of three widths.",
    ownerId: ada.id,
    toTry: "Width 64.",
    outcome: "Rerun three of them.",
  });
  const library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  const request = followRequest(
    library,
    plan,
    "\n  Ada: we rerun 32, 64 and 128.\nNoor: I will do it.  \n\n",
    "2027-01-13",
  );
  t.assert.deepStrictEqual(request, {
    version: 1,
    today: "2027-01-13",
    meeting: {
      title: "Widths",
      project: "Probe study",
      date: "2027-01-12",
      time: "15:30",
      zone: "Europe/Amsterdam",
      lead: "Noor Haddad",
      // Whoever is in it, with what they are there as; an owner of a goal
      // is in it for that alone.
      people: [
        {name: "Noor Haddad", role: "Lead"},
        {name: "Sam Okafor", role: "Audit"},
        {name: "Ada Park", role: ""},
      ],
      // The agenda, each question under its id, with what was noted as
      // agreed already.
      agenda: [
        {
          id: first.id,
          question: "Does the probe fail at every width?",
          goal: "Agree on the widths to rerun.",
          success: "A list of three widths.",
          owner: "Ada Park",
          agreed: "Rerun three of them.",
        },
        {
          id: second.id,
          question: "Is seed 3 special?",
          goal: "",
          success: "",
          owner: "",
          agreed: "",
        },
      ],
    },
    // The notes without the empty lines around them.
    notes: "Ada: we rerun 32, 64 and 128.\nNoor: I will do it.",
    // Who can be named: the project's people, then whoever else was in the
    // meeting, each once.
    people: ["Ada Park", "Noor Haddad", "Sam Okafor"],
    // The project's questions, on the agenda or not; no other project's.
    questions: [
      {id: first.id, text: "Does the probe fail at every width?"},
      {id: second.id, text: "Is seed 3 special?"},
      {id: third.id, text: "Which seeds were run?"},
    ],
    // The project has no to-do that is not done, and the meeting is of no
    // series: nothing a status could be proposed for, and no next meeting
    // a new to-do would be due by.
    commitments: [],
    nextMeeting: null,
  });
  // It is what the two sides agreed on, and nothing is lost by sending it.
  t.assert.deepStrictEqual(followRequestSchema.parse(request), request);
  const sent = JSON.stringify(request);
  t.assert.deepStrictEqual(JSON.parse(sent), request);

  // A meeting with no day, nobody in it and nothing on its agenda is asked
  // about all the same.
  const bare = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  const little = followRequest(store.read(), bare, "Notes.", "2027-01-13");
  t.assert.deepStrictEqual(little.meeting, {
    title: "Meeting",
    project: "Probe study",
    date: null,
    time: null,
    zone: "",
    lead: "",
    people: [],
    agenda: [],
  });
  t.assert.deepStrictEqual(little.people, ["Ada Park", "Noor Haddad"]);
  t.assert.strictEqual(little.questions.length, 3);
  t.assert.strictEqual(followRequestSchema.safeParse(little).success, true);

  // Notes longer than Muse is sent are cut at the end of a line, never in
  // the middle of one; a single line that is too long is cut where it must
  // be. Notes that fit are sent whole.
  t.assert.strictEqual(followNotesLimit, 60_000);
  const notesOf = (notes) =>
    followRequest(library, plan, notes, "2027-01-13").notes;
  const line = "x".repeat(70);
  const lines = Array.from({length: 1000}, (_, at) => `${at} ${line}`);
  const cut = notesOf(lines.join("\n"));
  t.assert.ok(cut.length <= followNotesLimit);
  t.assert.ok(cut.length > followNotesLimit - 100);
  const whole = cut.split("\n");
  t.assert.deepStrictEqual(whole, lines.slice(0, whole.length));
  t.assert.strictEqual(notesOf("y".repeat(70_000)), "y".repeat(60_000));
  const fits = `${"z".repeat(29_999)}\n${"z".repeat(30_000)}`;
  t.assert.strictEqual(fits.length, followNotesLimit);
  t.assert.strictEqual(notesOf(fits), fits);
  t.assert.strictEqual(
    followRequestSchema.safeParse({...request, notes: cut}).success,
    true,
  );
});

test("of what Muse proposes, the cards that can be done are kept, each once and named as the library names people", async (t) => {
  const {store} = await fixture(t);
  const {first, second, third, other, id} = heldMeeting(store);
  const library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  const ids = [];
  const newId = () => {
    ids.push(crypto.randomUUID());
    return ids.at(-1);
  };

  const proposals = [
    // What was agreed on a question of the agenda: its words and the words
    // of the notes it rests on, without the spaces around them.
    {
      kind: "outcome",
      question: first.id,
      text: "  Rerun 32, 64 and 128. ",
      source: " we agreed to rerun three widths ",
    },
    // Not on the agenda, or no question at all: there is nowhere to note it.
    {kind: "outcome", question: third.id, text: "Not on the agenda"},
    {kind: "outcome", question: "no-such-question", text: "About nothing"},
    {kind: "outcome", text: "About nothing either"},
    // Said twice, it is one card; the same words on another question are
    // another.
    {kind: "outcome", question: first.id, text: "Rerun 32, 64 and 128."},
    {kind: "outcome", question: second.id, text: "Rerun 32, 64 and 128."},
    // A to-do is whose the library knows under that name, spelled as the
    // library spells it; a name it does not know is kept as it was typed,
    // and none is nobody's.
    {
      kind: "todo",
      text: "Rerun the sweep",
      owner: " noor HADDAD ",
      source: "Noor: I will do it.",
    },
    {kind: "todo", text: "Book a room", owner: " Someone Else "},
    {kind: "todo", text: "Write it up"},
    {kind: "todo", text: "Tidy the plots", owner: 7},
    {kind: "todo", text: "Rerun the sweep", owner: "Ada Park"},
    // What does not read as a card is left out, and the rest stays.
    {kind: "todo", text: " \n "},
    {kind: "todo"},
    {kind: "poem", text: "Roses are red"},
    {text: "Of no kind"},
    "not a card",
    null,
    7,
    ["todo", "Rerun"],
    {kind: "todo", text: "x".repeat(5001)},
    // An answer to a question of the project, on the agenda or not; not to
    // another project's.
    {kind: "answer", question: second.id, text: "Yes."},
    {kind: "answer", question: third.id, text: "Seeds 1 to 5."},
    {kind: "answer", question: other.id, text: "Not ours to answer"},
    {kind: "answer", question: second.id, text: "Yes."},
    // A meeting: its name is its words; of the questions named, those of
    // the project, each once; people as the library names them, and one
    // without a name is nobody.
    {
      kind: "meeting",
      title: " Widths, the rerun ",
      date: "2027-01-19",
      time: "10:00",
      questions: [first.id, other.id, "no-such-question", first.id, third.id],
      people: [
        {name: "noor haddad", role: " Lead "},
        {name: "A Stranger", role: "Audit"},
        {name: " \t ", role: "Audit"},
        {name: "Ada Park"},
      ],
      source: "let us meet again on the 19th",
    },
    // A time means nothing without a day; a day or a time that is none is
    // left out, and the meeting stays.
    {kind: "meeting", title: "Some time", date: null, time: "09:00"},
    {kind: "meeting", title: "Next week", date: "next week", time: "25:00"},
    {kind: "meeting", title: "Just a day", date: "2027-02-01", time: "late"},
    {kind: "meeting", title: "Only a name"},
    {kind: "meeting", text: "No name"},
    // A summary for the thread, as it is.
    {kind: "post", text: "**After the meeting**\n- Rerun three widths."},
    {
      kind: "post",
      text: "**After the meeting**\n- Rerun three widths.",
      source: "said again",
    },
    // The same words as a to-do are another card.
    {kind: "post", text: "Rerun the sweep"},
  ];
  const cards = followCards(library, plan, proposals, newId);
  const meeting = {kind: "meeting", questions: [], people: []};
  t.assert.deepStrictEqual(
    cards,
    [
      {
        kind: "outcome",
        questionId: first.id,
        text: "Rerun 32, 64 and 128.",
        source: "we agreed to rerun three widths",
      },
      {kind: "outcome", questionId: second.id, text: "Rerun 32, 64 and 128."},
      {
        kind: "todo",
        text: "Rerun the sweep",
        owner: "Noor Haddad",
        source: "Noor: I will do it.",
      },
      {kind: "todo", text: "Book a room", owner: "Someone Else"},
      {kind: "todo", text: "Write it up", owner: ""},
      {kind: "todo", text: "Tidy the plots", owner: ""},
      {kind: "answer", questionId: second.id, text: "Yes."},
      {kind: "answer", questionId: third.id, text: "Seeds 1 to 5."},
      {
        kind: "meeting",
        text: "Widths, the rerun",
        date: "2027-01-19",
        time: "10:00",
        questions: [first.id, third.id],
        people: [
          {name: "Noor Haddad", role: "Lead"},
          {name: "A Stranger", role: "Audit"},
          {name: "Ada Park", role: ""},
        ],
        source: "let us meet again on the 19th",
      },
      {...meeting, text: "Some time", date: null, time: null},
      {...meeting, text: "Next week", date: null, time: null},
      {...meeting, text: "Just a day", date: "2027-02-01", time: null},
      {...meeting, text: "Only a name", date: null, time: null},
      {kind: "post", text: "**After the meeting**\n- Rerun three widths."},
      {kind: "post", text: "Rerun the sweep"},
    ].map((card, at) => ({...blankCard, ...card, id: ids[at]})),
  );
  // Each card has an id of its own, and nothing was asked for more often
  // than a card was made.
  t.assert.strictEqual(new Set(ids).size, cards.length);
  t.assert.strictEqual(ids.length, cards.length);

  // They are cards as a meeting keeps them: put on it, they are there as
  // they were made.
  store.act({
    type: "plan-follow",
    id,
    follow: {by: "Ada Park", from: "notes typed in by hand", cards},
  });
  t.assert.deepStrictEqual(
    store.read().plans.find((one) => one.id === id).follow.cards,
    cards,
  );

  // Nothing proposed, or nothing that can be done, is no cards.
  t.assert.deepStrictEqual(followCards(library, plan, [], newId), []);
  t.assert.deepStrictEqual(
    followCards(library, plan, [null, {kind: "outcome", text: "x"}], newId),
    [],
  );
  // No more than sixty are taken, the first there are.
  const many = Array.from({length: 75}, (_, at) => ({
    kind: "todo",
    text: `To-do ${at + 1}`,
  }));
  t.assert.deepStrictEqual(
    followCards(library, plan, many, newId).map((card) => card.text),
    many.slice(0, 60).map((one) => one.text),
  );

  // A proposal as Muse sends it, and its answers while and after it works.
  t.assert.deepStrictEqual(
    followProposalSchema.parse({kind: "todo", text: " Rerun ", more: true}),
    {kind: "todo", text: "Rerun", owner: "", due: null, source: ""},
  );
  t.assert.deepStrictEqual(
    followProposalSchema.parse({kind: "meeting", title: "Again"}),
    {
      kind: "meeting",
      title: "Again",
      date: null,
      time: null,
      questions: [],
      people: [],
      source: "",
    },
  );
  for (const answer of [
    {status: "queued", id: "r1"},
    {status: "running"},
    {status: "done", cards: [{kind: "todo", text: "Rerun"}, "not a card"]},
    {status: "done"},
    {status: "failed", detail: "The notes were empty."},
    {status: "expired"},
  ]) {
    t.assert.deepStrictEqual(followAnswerSchema.parse(answer), answer);
  }

  for (const answer of [
    {},
    {status: "finished"},
    {cards: []},
    {status: "done", cards: "none"},
    {status: "failed", detail: 7},
    null,
    "done",
  ]) {
    t.assert.strictEqual(followAnswerSchema.safeParse(answer).success, false);
  }
});

test("a summary Muse wrote is posted under a label that says so, and whether it was read", (t) => {
  // Folded away under a label: a model's words, through whom, and how they
  // begin. Yellow where the person said yes to this summary itself.
  t.assert.strictEqual(
    followPost("A shorter summary.", "Ada Park", true),
    "```spoiler \u{1F7E1} Muse, via Ada Park | A shorter summary.\nA shorter summary.\n```",
  );
  // Red where it was said yes to with everything else, unread.
  t.assert.strictEqual(
    followPost("A shorter summary.", "Ada Park", false),
    "```spoiler \u{1F534} Muse, via Ada Park | A shorter summary.\nA shorter summary.\n```",
  );
  // Before Zulip has said who is signed in, it is via the page.
  t.assert.strictEqual(
    followPost("A shorter summary.", "", true),
    "```spoiler \u{1F7E1} Muse, via the meeting's page | A shorter summary.\nA shorter summary.\n```",
  );
  // The label begins as the summary's first line with words does, without
  // its marks; the summary itself is whole, but for empty lines around it.
  t.assert.strictEqual(
    followPost(
      "\n\n## **After the meeting**\n\n- Rerun `three` widths.\n\n",
      "Ada Park",
      true,
    ),
    "```spoiler \u{1F7E1} Muse, via Ada Park | After the meeting\n## **After the meeting**\n\n- Rerun `three` widths.\n```",
  );
  for (const [line, shown] of [
    ["- Rerun three widths", "Rerun three widths"],
    ["* Rerun three widths", "Rerun three widths"],
    ["1. Rerun three widths", "Rerun three widths"],
    ["2) Rerun three widths", "Rerun three widths"],
    ["> Rerun three widths", "Rerun three widths"],
    ["   Rerun *three* `widths`", "Rerun three widths"],
    ["x".repeat(200), "x".repeat(80)],
  ]) {
    t.assert.strictEqual(
      followPost(`${line}\nMore.`, "Ada Park", true),
      `\`\`\`spoiler \u{1F7E1} Muse, via Ada Park | ${shown}\n${line}\nMore.\n\`\`\``,
      line,
    );
  }

  // A name cannot close the block or its label.
  t.assert.strictEqual(
    followPost("Summary.", "Ada `Park`", true),
    "```spoiler \u{1F7E1} Muse, via Ada Park | Summary.\nSummary.\n```",
  );
  // Nor can a block inside the summary: the one around it has a longer
  // fence than any within, however far in (up to three spaces) that is.
  const fenced = (inner) => `Code:\n${inner}python\nx = 1\n${inner}\nDone.`;
  t.assert.strictEqual(
    followPost(fenced("```"), "Ada Park", true),
    `\`\`\`\`spoiler \u{1F7E1} Muse, via Ada Park | Code:\n${fenced("```")}\n\`\`\`\``,
  );
  t.assert.strictEqual(
    followPost(fenced("   `````"), "Ada Park", false),
    `\`\`\`\`\`\`spoiler \u{1F534} Muse, via Ada Park | Code:\n${fenced("   `````")}\n\`\`\`\`\`\``,
  );
  // Backticks within a line are no fence.
  t.assert.match(
    followPost("Use ````x```` here.", "Ada Park", true),
    /^```spoiler /v,
  );
});

test("a planned meeting is called by its project, its first question and who leads it", async (t) => {
  const {store} = await fixture(t);
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const ask = (text) =>
    store
      .act({type: "ask", text, detail: "", projectId: project.id})
      .questions.at(-1);
  const widths = ask("Does the probe fail at every width?");
  const seed = ask("Is seed 3 special?");
  const plan = (id) => store.read().plans.find((one) => one.id === id);
  const all = (id) => {
    const library = store.read();
    return [
      planName(library, plan(id)),
      planTopic(library, plan(id)),
      planAgenda(library, plan(id)),
    ];
  };

  const rename = (id, title, date = null) =>
    store.act({
      type: "save-plan",
      id,
      title,
      date,
      time: null,
      minutes: 60,
    });

  // About no question yet, and led by nobody: its project and its name.
  const {id: bare} = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  t.assert.strictEqual(planLead(store.read(), plan(bare)), undefined);
  t.assert.deepStrictEqual(all(bare), [
    "Probe study: Meeting",
    "Meeting",
    "Probe study\nAgenda: no topic yet.",
  ]);
  rename(bare, "Kick-off", "2027-01-12");
  t.assert.deepStrictEqual(all(bare), [
    "Probe study: Kick-off",
    "2027-01-12 Kick-off",
    "Probe study\nAgenda: no topic yet.",
  ]);

  // About one question, under the name made up for it: the question says
  // what it is about, so the made-up name is left out.
  const {id} = store
    .act({type: "plan-meeting", projectId: project.id, questionId: widths.id})
    .plans.at(-1);
  t.assert.strictEqual(
    plan(id).title,
    "Meeting on Does the probe fail at every width?",
  );
  t.assert.deepStrictEqual(all(id), [
    "Probe study: Does the probe fail at every width?",
    "Does the probe fail at every width?",
    "Probe study\nAgenda:\n1. Does the probe fail at every width?",
  ]);
  rename(id, "Meeting", "2027-01-12");
  t.assert.deepStrictEqual(all(id).slice(0, 2), [
    "Probe study: Does the probe fail at every width?",
    "2027-01-12 Does the probe fail at every width?",
  ]);
  // A topic in Zulip has room for 60 letters.
  const long = ask(`Why ${"does the probe fail ".repeat(8)}at all?`);
  const {id: wordy} = store
    .act({type: "plan-meeting", projectId: project.id, questionId: long.id})
    .plans.at(-1);
  rename(wordy, plan(wordy).title, "2027-01-12");
  t.assert.strictEqual(
    planTopic(store.read(), plan(wordy)),
    "2027-01-12 Why does the probe fail does the probe fail does",
  );
  t.assert.ok(planTopic(store.read(), plan(wordy)).length <= 60);

  // Whoever is in it as Lead leads it; failing that, the Moderator. What
  // the meeting is to reach on a question is on the agenda, in one line.
  store.act({type: "plan-person", id, name: "Ada Park"});
  store.act({type: "plan-person", id, name: "Noor Haddad"});
  store.act({type: "plan-person", id, name: "Sam Okafor"});
  const [ada, noor, sam] = store.read().people;
  const role = (person, as) =>
    store.act({type: "plan-role", id, personId: person.id, role: as});
  role(sam, "Audit");
  t.assert.strictEqual(planLead(store.read(), plan(id)), undefined);
  role(ada, " moderator ");
  t.assert.strictEqual(planLead(store.read(), plan(id)).name, "Ada Park");
  t.assert.strictEqual(
    planName(store.read(), plan(id)),
    "Probe study: Does the probe fail at every width? · led by Ada Park",
  );
  role(noor, "Lead");
  t.assert.strictEqual(planLead(store.read(), plan(id)).name, "Noor Haddad");
  store.act({
    type: "plan-item",
    id,
    questionId: widths.id,
    goal: "Agree on the widths to rerun.\nAnd on who reruns them.",
  });

  // A name of the person's own comes before the question; more questions
  // are counted, and the agenda has them all, in their order.
  rename(id, "Widths", "2027-01-12");
  store.act({type: "plan-question", id, questionId: seed.id, on: true});
  t.assert.deepStrictEqual(all(id), [
    "Probe study: Widths: Does the probe fail at every width? (+1 more) · led by Noor Haddad",
    "2027-01-12 Widths",
    [
      "Probe study · led by Noor Haddad",
      "Agenda:",
      "1. Does the probe fail at every width? (goal: Agree on the widths to rerun.)",
      "2. Is seed 3 special?",
    ].join("\n"),
  ]);
  role(noor, "");
  t.assert.match(planName(store.read(), plan(id)), / · led by Ada Park$/v);
  role(noor, "Lead");

  // A long question is cut short, not who leads or how many more there
  // are: the whole is no longer than a calendar shows.
  store.act({type: "plan-question", id: wordy, questionId: seed.id, on: true});
  store.act({type: "plan-person", id: wordy, name: "Noor Haddad"});
  store.act({
    type: "plan-role",
    id: wordy,
    personId: noor.id,
    role: "Lead",
  });
  const name = planName(store.read(), plan(wordy));
  t.assert.strictEqual(name.length, 160);
  t.assert.match(
    name,
    /^Probe study: Why does the probe fail does the probe fail .*\S… \(\+1 more\) · led by Noor Haddad$/v,
  );
  const shorter = planName(store.read(), plan(wordy), 80);
  t.assert.strictEqual(
    shorter,
    "Probe study: Why does the probe fail does the pr… (+1 more) · led by Noor Haddad",
  );
  t.assert.strictEqual(shorter.length, 80);
  // The agenda has the question whole.
  t.assert.ok(
    planAgenda(store.read(), plan(wordy)).includes(`1. ${long.text}`),
  );
});

test("a link to a Zulip channel is taken apart and made into links to its topics", (t) => {
  const channel = zulipChannel(
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study",
  );
  t.assert.deepStrictEqual(channel, {
    origin: "https://alignment-theory.zulipchat.com",
    id: 77,
    slug: "-probe-study",
  });
  const link = zulipTopicLink(channel, "2027-01-12 Widths (v2.1)?", 5);
  t.assert.strictEqual(
    link,
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/2027-01-12.20Widths.20(v2.2E1).3F/near/5",
  );
  t.assert.strictEqual(zulipTopic(link), "2027-01-12 Widths (v2.1)?");
  t.assert.strictEqual(
    threadLabel(link),
    "probe study › 2027-01-12 Widths (v2.1)?",
  );
  t.assert.strictEqual(
    zulipChannel("https://example.org/#narrow/stream/9/topic/x").id,
    9,
  );
  t.assert.strictEqual(
    zulipChannel("https://example.org/#narrow/dm/9"),
    undefined,
  );
  t.assert.strictEqual(zulipChannel("not a link"), undefined);
  t.assert.strictEqual(zulipTopic(""), undefined);
});

test("a meeting's time is said in a time zone, and guests are invited by address", async (t) => {
  const {store} = await fixture(t);
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const plan = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  t.assert.deepStrictEqual([plan.zone, plan.guests], ["", []]);
  const saved = {
    type: "save-plan",
    id: plan.id,
    title: "Widths",
    date: "2027-01-12",
    time: "15:30",
    minutes: 45,
  };
  // Without a zone its time is this computer's, as it was before zones.
  const here = planTimes(store.act(saved).plans[0]).start;
  t.assert.strictEqual(here.getHours() * 60 + here.getMinutes(), 930);
  // In a zone, it is that moment wherever it is read; summer time counts.
  const there = store.act({...saved, zone: "America/Los_Angeles"}).plans[0];
  t.assert.strictEqual(
    planTimes(there).start.toISOString(),
    "2027-01-12T23:30:00.000Z",
  );
  t.assert.strictEqual(
    planTimes(
      store.act({...saved, date: "2027-07-12", zone: "Europe/Amsterdam"})
        .plans[0],
    ).start.toISOString(),
    "2027-07-12T13:30:00.000Z",
  );
  // A change that names no zone leaves it; one that is none is refused.
  t.assert.strictEqual(store.act(saved).plans[0].zone, "Europe/Amsterdam");
  t.assert.throws(() => store.act({...saved, zone: "Mars/Olympus"}), Error);
  t.assert.strictEqual(
    clockIn(
      zonedMoment("2027-01-12", "15:30", "America/Los_Angeles"),
      "Europe/Amsterdam",
    ),
    "00:30",
  );
  t.assert.deepStrictEqual(
    [zonePlace("America/Los_Angeles"), isZone("Europe/Berlin"), isZone("")],
    ["Los Angeles", true, false],
  );

  // Guests are addresses on this meeting alone: each once, in lower case,
  // and no person of the library.
  const guest = {type: "plan-guest", id: plan.id, on: true};
  store.act({...guest, email: "Guest@Elsewhere.org"});
  store.act({...guest, email: "guest@elsewhere.org"});
  store.act({...guest, email: "second@elsewhere.org"});
  t.assert.throws(() => store.act({...guest, email: "not an address"}), Error);
  const now = () => store.read().plans[0];
  t.assert.deepStrictEqual(now().guests, [
    "guest@elsewhere.org",
    "second@elsewhere.org",
  ]);
  t.assert.deepStrictEqual(store.read().people, []);
  // They are invited along with everyone in it who has a Google account
  // linked, and counted, not named, in what is posted to Zulip.
  store.act({type: "plan-person", id: plan.id, name: "Ada Park"});
  store.act({type: "plan-person", id: plan.id, name: "Noor Haddad"});
  const [ada] = store.read().people;
  store.act({type: "link-google", personId: ada.id, google: "ada@iliad.ac"});
  const invited = planInvited(store.read(), now());
  t.assert.deepStrictEqual(invited.addresses, [
    "ada@iliad.ac",
    "guest@elsewhere.org",
    "second@elsewhere.org",
  ]);
  t.assert.deepStrictEqual(
    invited.unlinked.map((one) => one.name),
    ["Noor Haddad"],
  );
  t.assert.match(
    planMarkdown(store.read(), now()),
    /^\*\*Planned:\*\* 2027-01-12 15:30 Amsterdam time, 45 minutes\n\*\*People:\*\* Ada Park, Noor Haddad, 2 guests by email$/v,
  );
  store.act({...guest, email: "second@elsewhere.org", on: false});
  t.assert.deepStrictEqual(now().guests, ["guest@elsewhere.org"]);
  t.assert.strictEqual(
    zulipChannelLink("https://z.example", 88, "Made for a meeting (v2.1)"),
    "https://z.example/#narrow/channel/88-Made-for-a-meeting-(v2.2E1)",
  );
});

test("each Zulip account has a library of its own; the one from before goes to its owner", async (t) => {
  const {library: base, paper, store} = await fixture(t);
  const accounts = new SriAccounts(base);
  // Before any account was told, the library is where it always was.
  t.assert.strictEqual(accounts.last(), undefined);
  t.assert.strictEqual(accounts.directory(), base);
  store.act({
    type: "sync-people",
    me: 11,
    people: [{zulipId: 11, name: "Ada Park", email: ""}],
  });
  store.act({type: "create-project", title: "Ada's", description: ""});
  await store.importFiles([paper], null);
  const share = new SriShare(store);
  share.begin(store.read().projects[0].id);

  // Someone else signs in first: the library from before says it is Ada's
  // and goes to her, not to them. Theirs starts empty.
  const noors = accounts.use(12);
  t.assert.strictEqual(noors, path.join(base, "accounts", "12"));
  t.assert.strictEqual(accounts.last(), 12);
  store.use(noors);
  t.assert.deepStrictEqual(store.read().projects, []);
  t.assert.deepStrictEqual(share.revs(), {});
  store.act({type: "create-project", title: "Noor's", description: ""});
  const entries = async (directory) => (await fs.readdir(directory)).toSorted();
  t.assert.deepStrictEqual(await entries(base), ["account.json", "accounts"]);
  t.assert.deepStrictEqual(await entries(path.join(base, "accounts", "11")), [
    "library.json",
    "papers",
    "share.json",
  ]);

  // Signed out, there is no library: it reads as empty and takes nothing.
  t.assert.strictEqual(accounts.use(null), undefined);
  t.assert.strictEqual(accounts.directory(), undefined);
  store.use(accounts.directory());
  t.assert.strictEqual(store.signedOut(), true);
  t.assert.deepStrictEqual(store.read().projects, []);
  t.assert.throws(
    () =>
      store.act({type: "create-project", title: "Nobody's", description: ""}),
    /Nobody is signed in/v,
  );
  await t.assert.rejects(
    store.importFiles([paper], null),
    /Nobody is signed in/v,
  );

  // Ada signs in: everything of hers is there, files and what was shared.
  store.use(accounts.use(11));
  const hers = store.read();
  t.assert.deepStrictEqual(
    hers.projects.map((project) => project.title),
    ["Ada's"],
  );
  t.assert.strictEqual(artifactsOf(hers).length, 1);
  await fs.access(store.paperPath(hers.papers[0].id));
  t.assert.deepStrictEqual(Object.keys(share.revs()), [hers.projects[0].id]);
  // And Noor's is hers alone. It is remembered who was signed in last.
  store.use(accounts.use(12));
  t.assert.deepStrictEqual(
    store.read().projects.map((project) => project.title),
    ["Noor's"],
  );
  t.assert.strictEqual(new SriAccounts(base).directory(), noors);

  // Someone whose own library holds nothing is told of the others on this
  // computer, the one changed last first, and can take a copy of one: the
  // files come along, and the other library stays as it is.
  store.use(accounts.use(13));
  const others = accounts.others();
  t.assert.deepStrictEqual(
    others.map((one) => [one.id, one.owner, one.projects, one.artifacts]),
    [
      [12, "", 1, 0],
      [11, "Ada Park", 1, 1],
    ],
  );
  t.assert.throws(() => accounts.adopt(13), /not there/v);
  t.assert.throws(() => accounts.adopt(99), /not there/v);
  accounts.adopt(11);
  const copy = store.read();
  t.assert.deepStrictEqual(
    copy.projects.map((project) => project.title),
    ["Ada's"],
  );
  await fs.access(store.paperPath(copy.papers[0].id));
  // Only into a library that holds nothing; and whoever has something is
  // not offered anyone else's.
  t.assert.throws(() => accounts.adopt(12), /not empty/v);
  store.act({type: "create-project", title: "Thirteen's", description: ""});
  store.use(accounts.use(11));
  t.assert.deepStrictEqual(
    store.read().projects.map((project) => project.title),
    ["Ada's"],
  );
  // Signed out, there is nobody to take one.
  accounts.use(null);
  t.assert.throws(() => accounts.adopt(11), /Nobody is signed in/v);
  store.use(accounts.use(12));

  // A library that says nothing of whose it is goes to whoever signs in
  // first.
  const {library: other, store: plain} = await fixture(t);
  plain.act({type: "create-project", title: "Unnamed owner", description: ""});
  const taken = new SriAccounts(other).use(31);
  plain.use(taken);
  t.assert.deepStrictEqual(
    plain.read().projects.map((project) => project.title),
    ["Unnamed owner"],
  );
});

// A library from before accounts were told apart, as an earlier version of
// the app left it: a project, an artifact with its file, and what was
// shared of it. `owner` is the Zulip account it says it is of, if it says.
async function libraryFromBefore(t, owner) {
  const {library: base, paper, store} = await fixture(t);
  if (owner !== undefined) {
    store.act({
      type: "sync-people",
      me: owner,
      people: [{zulipId: owner, name: "Ada Park", email: ""}],
    });
  }

  store.act({type: "create-project", title: "From before", description: ""});
  await store.importFiles([paper], null);
  const share = new SriShare(store);
  share.begin(store.read().projects[0].id);
  return {
    base,
    store,
    share,
    // What a folder under it holds; nothing, if it is not there.
    entries: async (...under) =>
      fs.readdir(path.join(base, ...under)).then(
        (names) => names.toSorted(),
        () => [],
      ),
    // What the library that is in a folder holds, read by the store: its
    // projects, whether the file of its artifact can be read, and the
    // projects it has something shared of.
    async holds(directory) {
      store.use(directory);
      const {projects, papers} = store.read();
      return {
        projects: projects.map((one) => one.title),
        files: await Promise.all(
          papers.map(async (one) =>
            fs.access(store.paperPath(one.id)).then(
              () => true,
              () => false,
            ),
          ),
        ),
        shared: Object.keys(share.revs()).length,
      };
    },
  };
}

// The whole of it, as `holds` says it.
const fromBefore = {projects: ["From before"], files: [true], shared: 1};

// What is moved under `base` from here on, in the order it is moved: from
// where to where. A move that `refuse` picks is not made, as Windows does
// not move a file that another program has open.
const movesUnder = (t, base, refuse = () => false) => {
  const moved = [];
  const rename = fsSync.renameSync;
  t.mock.method(fsSync, "renameSync", (from, to) => {
    const names = [path.relative(base, from), path.relative(base, to)];
    if (refuse(names[0])) {
      throw Object.assign(
        new Error(`EPERM: operation not permitted, rename '${from}'`),
        {code: "EPERM"},
      );
    }

    moved.push(names);
    rename(from, to);
  });
  return moved;
};

// The first move of what is called `name`, and no later one.
const once = (name) => {
  let refused = false;
  return (moving) => {
    const now = moving === name && !refused;
    refused ||= now;
    return now;
  };
};

// What moving the whole of it to an account is: its files first, and what
// says what it holds last; then who is signed in is noted.
const movedTo = (id) => [
  ...["papers", "share.json", "library.json"].map((name) => [
    name,
    path.join("accounts", String(id), name),
  ]),
  ["account.json.tmp", "account.json"],
];

test("the library from before accounts were told apart is moved to the first account with its files first, and the file that says what it holds last", async (t) => {
  const {base, entries, holds} = await libraryFromBefore(t);
  t.assert.deepStrictEqual(await entries(), [
    "library.json",
    "papers",
    "share.json",
  ]);
  const moved = movesUnder(t, base);
  const accounts = new SriAccounts(base);
  const into = accounts.use(31);
  t.assert.strictEqual(into, path.join(base, "accounts", "31"));
  t.assert.deepStrictEqual(moved, movedTo(31));
  t.assert.deepStrictEqual(await entries(), ["account.json", "accounts"]);
  t.assert.deepStrictEqual(await entries("accounts", "31"), [
    "library.json",
    "papers",
    "share.json",
  ]);
  t.assert.deepStrictEqual(await holds(into), fromBefore);
  // Told again, nothing is moved again.
  moved.length = 0;
  t.assert.strictEqual(accounts.use(31), into);
  t.assert.deepStrictEqual(moved, [["account.json.tmp", "account.json"]]);
  t.assert.deepStrictEqual(await holds(into), fromBefore);
});

test("a move of the library from before that is cut short leaves the file that says what it holds where it was, and is finished the next time the account is told", async (t) => {
  // Whichever part of it could not be moved: its files, what was shared of
  // it, or the file that says what it holds.
  for (const stuck of ["papers", "share.json", "library.json"]) {
    // eslint-disable-next-line no-await-in-loop
    const {base, entries, holds} = await libraryFromBefore(t);
    const moved = movesUnder(t, base, once(stuck));
    // What was moved before the one that could not be.
    const before = movedTo(31).slice(
      0,
      ["papers", "share.json", "library.json"].indexOf(stuck),
    );
    const accounts = new SriAccounts(base);
    t.assert.throws(() => accounts.use(31), /EPERM/v, stuck);
    t.assert.deepStrictEqual(moved, before, stuck);
    // The library is still where it was, as far as its own file goes, and
    // nobody is noted as signed in: it is read there, as before.
    t.assert.ok(
      // eslint-disable-next-line no-await-in-loop
      (await entries()).includes("library.json"),
      stuck,
    );
    t.assert.ok(
      // eslint-disable-next-line no-await-in-loop
      !(await entries("accounts", "31")).includes("library.json"),
      stuck,
    );
    t.assert.deepStrictEqual(
      [accounts.last(), accounts.directory()],
      [undefined, base],
      stuck,
    );
    if (stuck === "papers") {
      // Nothing of it was moved at all: it reads whole where it was.
      t.assert.deepStrictEqual(
        // eslint-disable-next-line no-await-in-loop
        await entries(),
        ["accounts", "library.json", "papers", "share.json"],
      );
      // eslint-disable-next-line no-await-in-loop
      t.assert.deepStrictEqual(await holds(base), fromBefore);
    }

    // Told the account again, the rest of it follows, and it is whole
    // there: nothing is moved twice, and nothing is left behind.
    moved.length = 0;
    const into = accounts.use(31);
    t.assert.deepStrictEqual(moved, movedTo(31).slice(before.length), stuck);
    // eslint-disable-next-line no-await-in-loop
    t.assert.deepStrictEqual(await entries(), ["account.json", "accounts"]);
    t.assert.deepStrictEqual(
      // eslint-disable-next-line no-await-in-loop
      await entries("accounts", "31"),
      ["library.json", "papers", "share.json"],
      stuck,
    );
    // eslint-disable-next-line no-await-in-loop
    t.assert.deepStrictEqual(await holds(into), fromBefore, stuck);
    t.assert.strictEqual(accounts.last(), 31);
    t.mock.restoreAll();
  }
});

test("a move of the library from before that is cut short after its files went is finished where its files are, whichever account is told next", async (t) => {
  // The library says nothing of whose it is, so it is that of the first
  // account told: 31, to which its files went before the move was cut
  // short. Someone else signs in next.
  const {base, entries, holds} = await libraryFromBefore(t);
  movesUnder(t, base, once("share.json"));
  const accounts = new SriAccounts(base);
  t.assert.throws(() => accounts.use(31), /EPERM/v);
  t.assert.deepStrictEqual(await entries("accounts", "31"), ["papers"]);
  accounts.use(32);
  // The library is not parted from its files: whoever has the file that
  // says what it holds has the files it names beside it.
  const [has] = [31, 32].filter((id) =>
    fsSync.existsSync(path.join(base, "accounts", String(id), "library.json")),
  );
  t.assert.deepStrictEqual(
    await entries("accounts", String(has)),
    ["library.json", "papers", "share.json"],
    `the library went to account ${has}`,
  );
  t.assert.deepStrictEqual(
    await holds(path.join(base, "accounts", String(has))),
    fromBefore,
  );
});

test("an account that is told later does not take the library from before, which the first one has", async (t) => {
  // One that says nothing of whose it is went to whoever was told first.
  const {base, entries, holds} = await libraryFromBefore(t);
  const accounts = new SriAccounts(base);
  const first = accounts.use(31);
  const moved = movesUnder(t, base);
  const second = accounts.use(32);
  t.assert.strictEqual(second, path.join(base, "accounts", "32"));
  t.assert.deepStrictEqual(moved, [["account.json.tmp", "account.json"]]);
  t.assert.deepStrictEqual(await entries("accounts", "32"), []);
  t.assert.deepStrictEqual(await holds(second), {
    projects: [],
    files: [],
    shared: 0,
  });
  t.assert.deepStrictEqual(await holds(first), fromBefore);
  // Nor when the first one is told again after them, and they after it.
  t.assert.strictEqual(accounts.use(31), first);
  t.assert.strictEqual(accounts.use(32), second);
  t.assert.deepStrictEqual(moved, [
    ["account.json.tmp", "account.json"],
    ["account.json.tmp", "account.json"],
    ["account.json.tmp", "account.json"],
  ]);
  t.assert.deepStrictEqual(await entries("accounts", "32"), []);
  t.assert.deepStrictEqual(await holds(first), fromBefore);
  t.mock.restoreAll();

  // One that says whose it is went to them, whoever was told first: the
  // one told first has none of it, and neither has one told after.
  const named = await libraryFromBefore(t, 11);
  const theirs = new SriAccounts(named.base);
  theirs.use(12);
  theirs.use(13);
  t.assert.deepStrictEqual(await named.entries("accounts"), ["11", "12", "13"]);
  t.assert.deepStrictEqual(await named.entries("accounts", "12"), []);
  t.assert.deepStrictEqual(await named.entries("accounts", "13"), []);
  t.assert.deepStrictEqual(await named.holds(theirs.use(11)), fromBefore);
});

test("an account that has a library of its own keeps it when a library is found where the one from before was, and no other account is given that one unasked", async (t) => {
  const {base, entries, holds} = await libraryFromBefore(t);
  const accounts = new SriAccounts(base);
  const own = accounts.use(31);
  // A library is where the one from before was once more, with its own
  // file, files and what was shared: left there by an earlier version of
  // the app that was started again, say.
  const leftover = new SriStore(base);
  leftover.act({type: "create-project", title: "Leftover", description: ""});
  await fs.mkdir(path.join(base, "papers"), {recursive: true});
  await fs.writeFile(path.join(base, "papers", "stray.md"), "# Stray\n");
  await fs.writeFile(path.join(base, "share.json"), "{}");
  const there = [
    "account.json",
    "accounts",
    "library.json",
    "papers",
    "share.json",
  ];
  t.assert.deepStrictEqual(await entries(), there);
  const kept = async () =>
    Promise.all(
      ["library.json", "share.json"].map(async (name) =>
        fs.readFile(path.join(own, name), "utf8"),
      ),
    );
  const before = await kept();
  const papers = await entries("accounts", "31", "papers");

  // Signed out and in again: the account's library is the one it had, and
  // nothing of the other one was moved into it or over it.
  const moved = movesUnder(t, base);
  accounts.use(null);
  t.assert.strictEqual(accounts.use(31), own);
  t.assert.deepStrictEqual(moved, [
    ["account.json.tmp", "account.json"],
    ["account.json.tmp", "account.json"],
  ]);
  t.assert.deepStrictEqual(await kept(), before);
  t.assert.deepStrictEqual(await entries("accounts", "31", "papers"), papers);
  t.assert.deepStrictEqual(await holds(own), fromBefore);
  t.assert.deepStrictEqual(await entries(), there);

  // Someone else signs in, who has no library yet: theirs starts empty.
  // The one that was found stays where it is, and is offered to them as
  // one they can take a copy of.
  moved.length = 0;
  const other = accounts.use(32);
  t.assert.deepStrictEqual(moved, [["account.json.tmp", "account.json"]]);
  t.assert.deepStrictEqual(await entries("accounts", "32"), []);
  t.assert.deepStrictEqual(await entries(), there);
  t.assert.deepStrictEqual(await holds(other), {
    projects: [],
    files: [],
    shared: 0,
  });
  t.assert.deepStrictEqual(
    accounts.others().map((one) => [one.id, one.projects]),
    [
      [null, 1],
      [31, 1],
    ],
  );
  t.assert.deepStrictEqual(await holds(accounts.use(31)), fromBefore);
});

test("where a next step stands is said with who set it, when and at which meeting; renegotiated, it keeps what it said before", async (t) => {
  const {store, library: where} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  const [project] = store.read().projects;
  const plan = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  const add = {type: "add-task", projectId: project.id};
  const set = {type: "set-task", projectId: project.id};
  t.assert.deepStrictEqual(sriStepStatuses, {
    open: "Open",
    done: "Done",
    risk: "At risk",
    renegotiated: "Renegotiated",
  });

  // A step is added with the day it is to be done by, which is a calendar
  // day and nothing else.
  store.act({...add, text: "Rerun the sweep", due: "2027-01-08"});
  const {id} = store.read().projects[0].tasks[0];
  const step = () =>
    store.read().projects[0].tasks.find((one) => one.id === id);
  t.assert.deepStrictEqual(step(), {
    id,
    text: "Rerun the sweep",
    done: false,
    ownerId: null,
    planId: null,
    due: "2027-01-08",
    status: "open",
    history: [],
  });
  for (const due of ["2027-1-8", "tomorrow", "", "2027-01-08T10:00"]) {
    t.assert.throws(() => store.act({...add, text: "Not added", due}), Error);
    t.assert.throws(() => store.act({...set, id, due}), Error);
  }

  t.assert.strictEqual(store.read().projects[0].tasks.length, 1);
  t.assert.strictEqual(step().due, "2027-01-08");

  // What was set of it, without when; and one such entry.
  const said = () => step().history.map(({at: _, ...entry}) => entry);
  const entry = (status, more = {}) => ({
    by: "",
    status,
    planId: null,
    text: "",
    due: null,
    ...more,
  });

  // Said to be at risk on a meeting's page: it is, it is not done, and who
  // said so, when, and at which meeting is kept.
  const began = Date.now();
  store.act({...set, id, status: "risk", by: "Ada Park", at: plan.id});
  t.assert.deepStrictEqual([step().status, step().done], ["risk", false]);
  t.assert.deepStrictEqual(said(), [
    entry("risk", {by: "Ada Park", planId: plan.id}),
  ]);
  const when = Date.parse(step().history[0].at);
  t.assert.ok(when >= began - 1000);
  t.assert.ok(when <= Date.now() + 1000);
  t.assert.strictEqual(step().history[0].at, new Date(when).toISOString());
  // Said again, whoever says it, nothing is recorded; nor by taking a tick
  // away that was not there, which leaves it at risk.
  store.act({...set, id, status: "risk", by: "Noor Haddad"});
  store.act({...set, id, done: false, by: "Noor Haddad"});
  t.assert.deepStrictEqual([step().status, step().done], ["risk", false]);
  t.assert.strictEqual(said().length, 1);

  // Its words or its day alone just change: no change of where it stands.
  store.act({...set, id, text: "  Rerun the sweep at width 64 "});
  t.assert.strictEqual(step().text, "Rerun the sweep at width 64");
  store.act({...set, id, due: null});
  t.assert.strictEqual(step().due, null);
  store.act({...set, id, due: "2027-01-11"});
  t.assert.deepStrictEqual(
    [step().text, step().due, step().status, said().length],
    ["Rerun the sweep at width 64", "2027-01-11", "risk", 1],
  );
  t.assert.throws(() => store.act({...set, id, text: " ".repeat(3)}), Error);
  t.assert.throws(() => store.act({...set, id, status: "late"}), Error);
  t.assert.strictEqual(step().text, "Rerun the sweep at width 64");

  // Renegotiated: it gets its new words and its new day, and what it said
  // and when it was due before go into its history.
  store.act({
    ...set,
    id,
    status: "renegotiated",
    text: "Rerun the sweep at widths 64 and 128",
    due: "2027-01-15",
    by: "Noor Haddad",
    at: plan.id,
  });
  t.assert.deepStrictEqual(
    [step().text, step().due, step().status, step().done],
    [
      "Rerun the sweep at widths 64 and 128",
      "2027-01-15",
      "renegotiated",
      false,
    ],
  );
  t.assert.deepStrictEqual(said(), [
    entry("risk", {by: "Ada Park", planId: plan.id}),
    entry("renegotiated", {
      by: "Noor Haddad",
      planId: plan.id,
      text: "Rerun the sweep at width 64",
      due: "2027-01-11",
    }),
  ]);
  // Each renegotiation is recorded, though it was renegotiated already:
  // of the day alone, with the words it has and the day it had.
  store.act({
    ...set,
    id,
    status: "renegotiated",
    due: "2027-01-22",
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(
    [step().text, step().due],
    ["Rerun the sweep at widths 64 and 128", "2027-01-22"],
  );
  t.assert.deepStrictEqual(
    said().at(-1),
    entry("renegotiated", {
      by: "Ada Park",
      text: "Rerun the sweep at widths 64 and 128",
      due: "2027-01-15",
    }),
  );
  // Of the words, to no day at all.
  store.act({
    ...set,
    id,
    status: "renegotiated",
    text: "Rerun at 128",
    due: null,
  });
  t.assert.deepStrictEqual([step().text, step().due], ["Rerun at 128", null]);
  t.assert.deepStrictEqual(
    said().at(-1),
    entry("renegotiated", {
      text: "Rerun the sweep at widths 64 and 128",
      due: "2027-01-22",
    }),
  );
  t.assert.strictEqual(said().length, 4);
  // With the words and the day it has, nothing was renegotiated.
  store.act({
    ...set,
    id,
    status: "renegotiated",
    text: "Rerun at 128",
    due: null,
    by: "Ada Park",
  });
  store.act({...set, id, status: "renegotiated"});
  t.assert.strictEqual(said().length, 4);
  // From no day to one: before, it had none.
  store.act({...set, id, status: "renegotiated", due: "2027-02-01"});
  t.assert.deepStrictEqual(
    said().at(-1),
    entry("renegotiated", {text: "Rerun at 128", due: null}),
  );
  t.assert.strictEqual(step().due, "2027-02-01");

  // Ticked, it is done, set by nobody named and at no meeting where
  // neither is said; ticked or said to be done again, nothing is recorded.
  store.act({...set, id, done: true});
  t.assert.deepStrictEqual([step().status, step().done], ["done", true]);
  t.assert.deepStrictEqual(said().at(-1), entry("done"));
  store.act({...set, id, done: true, by: "Ada Park"});
  store.act({...set, id, status: "done", by: "Ada Park"});
  t.assert.strictEqual(said().length, 6);
  // Unticked, a step that was done is open.
  store.act({...set, id, done: false, by: "Ada Park"});
  t.assert.deepStrictEqual([step().status, step().done], ["open", false]);
  t.assert.deepStrictEqual(said().at(-1), entry("open", {by: "Ada Park"}));
  // Said to be done, it is ticked; said to stand otherwise, it is not.
  store.act({...set, id, status: "done"});
  t.assert.deepStrictEqual([step().status, step().done], ["done", true]);
  store.act({...set, id, status: "risk"});
  t.assert.deepStrictEqual([step().status, step().done], ["risk", false]);
  store.act({...set, id, status: "done"});
  store.act({...set, id, status: "open"});
  t.assert.deepStrictEqual([step().status, step().done], ["open", false]);
  t.assert.deepStrictEqual(
    said()
      .slice(-4)
      .map((one) => one.status),
    ["done", "risk", "done", "open"],
  );
  // New words and a new day with a status that is not "renegotiated" are
  // taken, and what it said before is not kept.
  store.act({
    ...set,
    id,
    status: "risk",
    text: "Rerun at 256",
    due: "2027-02-08",
  });
  t.assert.deepStrictEqual(
    [step().text, step().due, step().status],
    ["Rerun at 256", "2027-02-08", "risk"],
  );
  t.assert.deepStrictEqual(said().at(-1), entry("risk"));
  // Renegotiated with nothing said anew, it is marked so, with no before.
  store.act({...set, id, status: "renegotiated", by: "Ada Park"});
  t.assert.strictEqual(step().status, "renegotiated");
  t.assert.deepStrictEqual(
    said().at(-1),
    entry("renegotiated", {by: "Ada Park"}),
  );
  // Whose it is can be said in the same breath.
  store.act({type: "add-member", id: project.id, name: "Noor Haddad"});
  const [noor] = store.read().people;
  store.act({...set, id, status: "risk", ownerId: noor.id});
  t.assert.deepStrictEqual([step().status, step().ownerId], ["risk", noor.id]);
  const kept = said().length;
  t.assert.strictEqual(kept, 14);

  // A restart reads all of it as it was.
  t.assert.deepStrictEqual(
    new SriStore(where).read().projects[0].tasks,
    store.read().projects[0].tasks,
  );

  // The history keeps the last sixty changes.
  for (let turn = 0; turn < 70; turn++) {
    store.act({
      ...set,
      id,
      status: turn % 2 === 0 ? "open" : "risk",
      by: `Person ${turn}`,
    });
  }

  t.assert.strictEqual(said().length, 60);
  t.assert.deepStrictEqual(
    [said()[0].by, said().at(-1).by, said().at(-1).status, step().status],
    ["Person 10", "Person 69", "risk", "risk"],
  );
  t.assert.deepStrictEqual(
    new SriStore(where).read().projects[0].tasks,
    store.read().projects[0].tasks,
  );
});

test("a next step's tick and where it stands are made to agree when it is read: the tick says", async (t) => {
  const {store, library} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  const file = path.join(library, "library.json");
  const written = JSON.parse(await fs.readFile(file, "utf8"));
  const set = {
    at: "2027-01-04T10:00:00.000Z",
    by: "Ada Park",
    status: "risk",
    planId: null,
    text: "",
    due: null,
  };
  // As steps were written before they had a status, and as a tool that
  // knows only the tick leaves one whose tick it changed.
  const steps = [
    {text: "Ticked, as before", done: true},
    {text: "Not ticked, as before", done: false},
    {text: "Ticked since it was at risk", done: true, status: "risk"},
    {text: "Unticked since it was done", done: false, status: "done"},
    {text: "At risk", done: false, status: "risk", history: [set]},
    {
      text: "Renegotiated",
      done: false,
      status: "renegotiated",
      due: "2027-01-08",
    },
    {text: "Done both ways", done: true, status: "done"},
  ].map((one) => ({id: crypto.randomUUID(), ...one}));
  written.projects[0].tasks = steps;
  await fs.writeFile(file, JSON.stringify(written));
  const read = new SriStore(library).read().projects[0].tasks;
  t.assert.deepStrictEqual(
    read.map((one) => [one.text, one.done, one.status]),
    [
      ["Ticked, as before", true, "done"],
      ["Not ticked, as before", false, "open"],
      ["Ticked since it was at risk", true, "done"],
      ["Unticked since it was done", false, "open"],
      ["At risk", false, "risk"],
      ["Renegotiated", false, "renegotiated"],
      ["Done both ways", true, "done"],
    ],
  );
  // What else nobody said is nobody's, of no meeting, without a day and
  // without a history; what was said is kept.
  t.assert.deepStrictEqual(read[0], {
    ...steps[0],
    ownerId: null,
    planId: null,
    due: null,
    status: "done",
    history: [],
  });
  t.assert.deepStrictEqual(read[4].history, [set]);
  t.assert.strictEqual(read[5].due, "2027-01-08");
  // Reading it sets nothing: no history is made up for what the tick said.
  t.assert.deepStrictEqual(
    read.map((one) => one.history.length),
    [0, 0, 0, 0, 1, 0, 0],
  );
  // A status nobody knows is not read as one.
  written.projects[0].tasks = [{...steps[0], status: "late"}];
  await fs.writeFile(file, JSON.stringify(written));
  t.assert.throws(() => new SriStore(library).read(), Error);
});

test("a meeting has a type, which says what parts its agenda starts out with; parts are changed, added and taken away", async (t) => {
  const {store, library: where} = await fixture(t);
  t.assert.deepStrictEqual(sriPlanTypes, {
    plain: "Meeting",
    kickoff: "Kick-off",
    checkpoint: "Checkpoint",
    roundoff: "Round-off",
  });
  t.assert.deepStrictEqual(sriDecisions, {
    continue: "Continue",
    pivot: "Pivot",
    stop: "Stop",
  });
  // What each type starts out with.
  t.assert.deepStrictEqual(planTemplate("plain"), []);
  t.assert.deepStrictEqual(planTemplate("checkpoint"), [
    {kind: "commitments", title: "To-do check", minutes: 10},
    {kind: "blockers", title: "Blockers and key updates", minutes: 20},
    {kind: "next", title: "Next week's to-dos", minutes: 10},
  ]);
  t.assert.deepStrictEqual(
    planTemplate("kickoff").map((part) => [
      part.kind,
      part.title,
      part.minutes,
    ]),
    [
      ["text", "How the sprint is organised", null],
      ["text", "Object of study", null],
      ["text", "Main hypothesis for the month", null],
      ["text", "Success criteria", null],
      ["text", "4-week deliverables", null],
      ["text", "Decision criteria", null],
      ["next", "Week 1 to-dos", null],
    ],
  );
  t.assert.deepStrictEqual(
    planTemplate("roundoff").map((part) => [
      part.kind,
      part.title,
      part.minutes,
    ]),
    [
      ["text", "Review against the sprint charter", null],
      ["decision", "Decision: continue, pivot or stop", null],
      ["text", "Retro on the process", null],
    ],
  );

  store.act({type: "create-project", title: "Probe study", description: ""});
  const [project] = store.read().projects;
  const meet = {type: "plan-meeting", projectId: project.id, questionId: null};
  const started = (type) =>
    planTemplate(type).map((part) => ({...part, notes: ""}));
  const bare = (parts) => parts.map(({id: _, ...part}) => part);

  // Planned with no type said, a meeting is a plain one: no parts, nothing
  // decided, of no series.
  const plain = store.act(meet).plans.at(-1);
  t.assert.deepStrictEqual(
    [plain.type, plain.parts, plain.decision, plain.series],
    ["plain", [], "", null],
  );
  // Planned as a checkpoint, it has a checkpoint's parts, each its own.
  const {id} = store
    .act({...meet, title: "Sprint sync", planType: "checkpoint"})
    .plans.at(-1);
  const now = () => store.read().plans.find((one) => one.id === id);
  t.assert.strictEqual(now().type, "checkpoint");
  t.assert.deepStrictEqual(bare(now().parts), started("checkpoint"));
  t.assert.strictEqual(new Set(now().parts.map((part) => part.id)).size, 3);
  t.assert.ok(
    now().parts.every((part) => /^[\da-f]{8}-[\-\da-f]{27}$/v.test(part.id)),
  );
  t.assert.throws(() => store.act({...meet, planType: "standup"}), Error);
  t.assert.strictEqual(store.read().plans.length, 2);

  // A part is changed a piece at a time; what is not named stays.
  const [check, blockers, next] = now().parts;
  const part = {type: "plan-part", id, partId: blockers.id};
  store.act({...part, notes: "GPU quota.\nThe seeds."});
  store.act({...part, title: "  Blockers ", minutes: 15});
  t.assert.deepStrictEqual(now().parts[1], {
    id: blockers.id,
    kind: "blockers",
    title: "Blockers",
    minutes: 15,
    notes: "GPU quota.\nThe seeds.",
  });
  store.act({...part, minutes: null});
  store.act({...part, notes: ""});
  t.assert.deepStrictEqual(now().parts[1], {
    ...blockers,
    title: "Blockers",
    minutes: null,
  });
  t.assert.deepStrictEqual([now().parts[0], now().parts[2]], [check, next]);
  // It has a name, whole minutes that fit in a day's meeting, and is a
  // part of this meeting.
  for (const wrong of [
    {title: " ".repeat(3)},
    {minutes: -5},
    {minutes: 601},
    {minutes: 2.5},
    {notes: "x".repeat(5001)},
  ]) {
    t.assert.throws(() => store.act({...part, ...wrong}), Error);
  }

  t.assert.throws(
    () => store.act({...part, partId: crypto.randomUUID(), notes: "Lost"}),
    /That part of the agenda not found\./v,
  );
  t.assert.throws(
    () => store.act({...part, id: plain.id, notes: "Lost"}),
    /That part of the agenda not found\./v,
  );
  t.assert.throws(
    () => store.act({...part, id: crypto.randomUUID(), notes: "Lost"}),
    /Meeting not found\./v,
  );
  t.assert.deepStrictEqual(now().parts[1], {
    ...blockers,
    title: "Blockers",
    minutes: null,
  });

  // A part of one's own is added at the end: words and nothing besides.
  store.act({type: "plan-part-add", id, title: "  Any other business "});
  t.assert.strictEqual(now().parts.length, 4);
  const other = now().parts[3];
  t.assert.deepStrictEqual(other, {
    id: other.id,
    kind: "text",
    title: "Any other business",
    minutes: null,
    notes: "",
  });
  t.assert.throws(
    () => store.act({type: "plan-part-add", id, title: " "}),
    Error,
  );
  // A part is taken off the agenda, once.
  const drop = {type: "plan-part-drop", id, partId: check.id};
  store.act(drop);
  t.assert.deepStrictEqual(
    now().parts.map((one) => one.id),
    [blockers.id, next.id, other.id],
  );
  t.assert.throws(
    () => store.act(drop),
    /That part of the agenda not found\./v,
  );
  // A plain meeting gets parts the same way, and stays a plain one.
  store.act({type: "plan-part-add", id: plain.id, title: "Housekeeping"});
  const plainNow = () => store.read().plans.find((one) => one.id === plain.id);
  t.assert.deepStrictEqual(
    [plainNow().type, bare(plainNow().parts)],
    [
      "plain",
      [{kind: "text", title: "Housekeeping", minutes: null, notes: ""}],
    ],
  );
  // An agenda holds thirty parts and no more.
  for (let count = plainNow().parts.length; count < 30; count++) {
    store.act({type: "plan-part-add", id: plain.id, title: `Part ${count}`});
  }

  t.assert.throws(
    () => store.act({type: "plan-part-add", id: plain.id, title: "One more"}),
    /The agenda has as many parts as it can hold\./v,
  );
  t.assert.strictEqual(plainNow().parts.length, 30);

  // What a meeting decided: to continue, to pivot or to stop, or nothing
  // yet.
  const decide = (decision) => store.act({type: "plan-decision", id, decision});
  for (const decision of ["continue", "pivot", "stop", ""]) {
    decide(decision);
    t.assert.strictEqual(now().decision, decision);
  }

  t.assert.throws(() => decide("maybe"), Error);
  t.assert.throws(
    () =>
      store.act({
        type: "plan-decision",
        id: crypto.randomUUID(),
        decision: "stop",
      }),
    /Meeting not found\./v,
  );

  // Given another type, a meeting loses the parts nothing was noted under,
  // keeps those with notes, and has the new type's parts before them.
  store.act({type: "plan-part", id, partId: next.id, notes: "Ada: the sweep."});
  store.act({type: "plan-part", id, partId: other.id, notes: " ".repeat(3)});
  const save = {
    type: "save-plan",
    id,
    title: "Sprint sync",
    date: null,
    time: null,
    minutes: 60,
  };
  store.act({...save, planType: "roundoff"});
  t.assert.strictEqual(now().type, "roundoff");
  t.assert.deepStrictEqual(bare(now().parts), [
    ...started("roundoff"),
    {
      kind: "next",
      title: "Next week's to-dos",
      minutes: 10,
      notes: "Ada: the sweep.",
    },
  ]);
  t.assert.strictEqual(now().parts[3].id, next.id);
  t.assert.strictEqual(new Set(now().parts.map((one) => one.id)).size, 4);
  // Saved with the type it has, or with none said, its parts stay.
  const asItWas = now().parts;
  store.act({...save, planType: "roundoff"});
  store.act({...save, title: "Sprint sync, renamed"});
  t.assert.deepStrictEqual(
    [now().title, now().type, now().parts],
    ["Sprint sync, renamed", "roundoff", asItWas],
  );
  t.assert.throws(() => store.act({...save, planType: "standup"}), Error);
  // Made a plain meeting, it keeps only what was noted.
  store.act({...save, planType: "plain"});
  t.assert.deepStrictEqual([now().type, now().parts], ["plain", [asItWas[3]]]);
  // And a kick-off again: what the kick-off shows in a part of its own (the
  // to-dos made at it) is not shown twice, so the part that was kept
  // for its notes is a plain one from now on.
  store.act({...save, planType: "kickoff"});
  t.assert.deepStrictEqual(bare(now().parts), [
    ...started("kickoff"),
    {...bare([asItWas[3]])[0], kind: "text"},
  ]);
  // An agenda that is full of parts nothing was noted under has room for
  // another type's: they go, and it has the new type's alone.
  store.act({
    type: "save-plan",
    id: plain.id,
    title: "Meeting",
    date: null,
    time: null,
    minutes: 60,
    planType: "checkpoint",
  });
  t.assert.deepStrictEqual(
    [plainNow().type, bare(plainNow().parts)],
    ["checkpoint", started("checkpoint")],
  );
  // All of it holds after a restart.
  t.assert.deepStrictEqual(
    new SriStore(where).read().plans,
    store.read().plans,
  );
});

test("a meeting given another type loses no part that something was noted under, however full its agenda is", async (t) => {
  const {store} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  const [project] = store.read().projects;
  const {id} = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  const now = () => store.read().plans.find((one) => one.id === id);
  // As many parts as an agenda holds, with something noted under each.
  for (let count = 1; count <= 30; count++) {
    store.act({type: "plan-part-add", id, title: `Part ${count}`});
  }

  for (const [at, part] of now().parts.entries()) {
    store.act({
      type: "plan-part",
      id,
      partId: part.id,
      notes: `Noted under part ${at + 1}.`,
    });
  }

  const noted = () =>
    now()
      .parts.filter((part) => part.notes.startsWith("Noted under part "))
      .map((part) => part.notes);
  const before = noted();
  t.assert.strictEqual(before.length, 30);

  // A checkpoint's three parts would make 33. Whether the meeting is then
  // not given the type, or is given it some other way, what was noted is
  // all still there.
  try {
    store.act({
      type: "save-plan",
      id,
      title: "Meeting",
      date: null,
      time: null,
      minutes: 60,
      planType: "checkpoint",
    });
  } catch {
    // Refused: then it is as it was.
  }

  t.assert.deepStrictEqual(noted(), before);
  // The same where a full agenda is that of the first meeting of a series,
  // which stays the meeting it was.
  store.act({
    type: "save-plan",
    id,
    title: "Meeting",
    date: "2027-01-05",
    time: null,
    minutes: 60,
  });
  try {
    store.act({type: "plan-repeat", id, weeks: 1, count: 2});
  } catch {
    // Refused: then it is as it was.
  }

  t.assert.deepStrictEqual(noted(), before);
});

// A project with a meeting in it that has a day and a time, people with
// what they are in it as, and a guest; for making a series of.
function sprint(store, {date = "2027-01-05", question = false} = {}) {
  store.act({type: "create-project", title: "Probe", description: ""});
  const project = store.read().projects.at(-1);
  const asked = question
    ? store
        .act({
          type: "ask",
          text: "Does it hold?",
          detail: "",
          projectId: project.id,
        })
        .questions.at(-1)
    : null;
  const {id} = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: asked?.id ?? null,
      title: "Sprint sync",
    })
    .plans.at(-1);
  store.act({type: "plan-person", id, name: "Ada Park"});
  store.act({type: "plan-person", id, name: "Noor Haddad"});
  const named = (name) => store.read().people.find((one) => one.name === name);
  store.act({
    type: "plan-role",
    id,
    personId: named("Ada Park").id,
    role: "Lead",
  });
  store.act({type: "plan-guest", id, email: "guest@example.org", on: true});
  store.act({
    type: "save-plan",
    id,
    title: "Sprint sync",
    date,
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
  });
  const plan = (which = id) =>
    store.read().plans.find((one) => one.id === which);
  return {project, question: asked, id, plan, named};
}

// Gives the meetings of a series the types a sprint's have by their places:
// a kick-off, checkpoints and a round-off. A series made with `plan-repeat`
// is the same meeting again each time, so each is given its type as on its
// own page.
function typedByPlace(store, id) {
  const library = store.read();
  const all = seriesOf(
    library,
    library.plans.find((one) => one.id === id),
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

test("a meeting is made the first of a series: the same meeting again, of its type and under its name, one every so many weeks", async (t) => {
  const {store, library: where} = await fixture(t);
  store.act({type: "create-project", title: "Probe", description: ""});
  const [project] = store.read().projects;
  const question = store
    .act({
      type: "ask",
      text: "Does it hold?",
      detail: "",
      projectId: project.id,
    })
    .questions.at(-1);
  const {id} = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: question.id,
      title: "Sprint sync",
    })
    .plans.at(-1);
  const plan = (which = id) =>
    store.read().plans.find((one) => one.id === which);
  store.act({type: "plan-person", id, name: "Ada Park"});
  store.act({type: "plan-person", id, name: "Noor Haddad"});
  const [ada, noor] = store.read().people;
  store.act({type: "plan-role", id, personId: noor.id, role: "Lead"});
  store.act({type: "plan-guest", id, email: "guest@example.org", on: true});
  // Something of its own on its agenda, noted and not.
  store.act({type: "plan-part-add", id, title: "Housekeeping"});
  store.act({type: "plan-part-add", id, title: "Left empty"});
  const [housekeeping] = plan().parts;
  store.act({
    type: "plan-part",
    id,
    partId: housekeeping.id,
    notes: "Bring laptops.",
  });
  const repeat = {type: "plan-repeat", id, weeks: 1, count: 4};

  // A series starts on a day: without one there is none.
  t.assert.throws(
    () => store.act(repeat),
    /Give the meeting a day first: the series starts on it\./v,
  );
  t.assert.deepStrictEqual(
    [store.read().plans.length, plan().series, plan().type],
    [1, null, "plain"],
  );
  store.act({
    type: "save-plan",
    id,
    title: "Sprint sync",
    date: "2027-01-05",
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
  });
  // It has from two to 52 meetings, one every week up to every 52 weeks.
  for (const wrong of [
    {weeks: 0},
    {weeks: 53},
    {weeks: 1.5},
    {count: 1},
    {count: 53},
    {count: 2.5},
  ]) {
    t.assert.throws(() => store.act({...repeat, ...wrong}), Error);
  }

  t.assert.throws(
    () => store.act({...repeat, id: crypto.randomUUID()}),
    /Meeting not found\./v,
  );
  t.assert.strictEqual(store.read().plans.length, 1);

  // Four meetings, a week apart: the one there was and three more after
  // it, each a meeting of its own, in the same project, called the same,
  // at the same time in the same zone and as long.
  const before = plan();
  t.assert.strictEqual(store.act(repeat).plans.length, 4);
  const series = () => seriesOf(store.read(), plan());
  t.assert.deepStrictEqual(
    series().map((one) => [one.type, one.date, one.series.slot]),
    [
      ["plain", "2027-01-05", "2027-01-05"],
      ["plain", "2027-01-12", "2027-01-12"],
      ["plain", "2027-01-19", "2027-01-19"],
      ["plain", "2027-01-26", "2027-01-26"],
    ],
  );
  t.assert.strictEqual(series()[0].id, id);
  t.assert.strictEqual(new Set(series().map((one) => one.id)).size, 4);
  t.assert.strictEqual(new Set(series().map((one) => one.series.id)).size, 1);
  for (const one of series()) {
    t.assert.deepStrictEqual(
      [
        one.projectId,
        one.title,
        one.time,
        one.zone,
        one.minutes,
        one.series.weeks,
      ],
      [project.id, "Sprint sync", "15:30", "Europe/Amsterdam", 45, 1],
    );
    // Its people, with what they are in it as, and its guests.
    t.assert.deepStrictEqual(one.people, [
      {personId: ada.id, role: ""},
      {personId: noor.id, role: "Lead"},
    ]);
    t.assert.deepStrictEqual(one.guests, ["guest@example.org"]);
    // Planned, not held; nowhere but here yet.
    t.assert.deepStrictEqual(
      [one.held, one.event, one.thread, one.reading, one.follow, one.decision],
      [false, null, "", [], null, ""],
    );
    t.assert.ok(Date.parse(one.createdAt) > 0);
  }

  // The first was a plain meeting and stays one, as it was: what was put
  // on its agenda, noted or not, and its question. The others are plain
  // meetings too: no parts, as a plain meeting starts out with none, and
  // no question.
  const parts = (one) =>
    one.parts.map((part) => [part.kind, part.title, part.minutes, part.notes]);
  t.assert.deepStrictEqual(parts(series()[0]), [
    ["text", "Housekeeping", null, "Bring laptops."],
    ["text", "Left empty", null, ""],
  ]);
  t.assert.deepStrictEqual(series()[0].parts, before.parts);
  t.assert.strictEqual(series()[0].parts[0].id, housekeeping.id);
  t.assert.deepStrictEqual(series()[0].items, before.items);
  t.assert.deepStrictEqual(
    series()
      .slice(1)
      .map((one) => [one.type, parts(one), one.items]),
    [
      ["plain", [], []],
      ["plain", [], []],
      ["plain", [], []],
    ],
  );
  // No part is one meeting's and another's at once.
  const partIds = series().flatMap((one) => one.parts.map((part) => part.id));
  t.assert.strictEqual(new Set(partIds).size, partIds.length);
  // The people of one are not those of another: changed in one, the rest
  // keep theirs.
  store.act({
    type: "plan-role",
    id: series()[1].id,
    personId: ada.id,
    role: "Audit",
  });
  store.act({
    type: "plan-guest",
    id: series()[1].id,
    email: "other@example.org",
    on: true,
  });
  t.assert.deepStrictEqual(
    series().map((one) => [one.people[0].role, one.guests.length]),
    [
      ["", 1],
      ["Audit", 2],
      ["", 1],
      ["", 1],
    ],
  );

  // A meeting of a series is not made the first of another.
  for (const one of series()) {
    t.assert.throws(
      () => store.act({...repeat, id: one.id, weeks: 2, count: 3}),
      /This meeting is one of a series already\./v,
    );
  }

  t.assert.strictEqual(store.read().plans.length, 4);
  t.assert.deepStrictEqual(
    new SriStore(where).read().plans,
    store.read().plans,
  );

  // Which of its series a meeting is, and the ones beside it.
  const ids = series().map((one) => one.id);
  const beside = (which) => {
    const {
      before: one,
      after,
      at,
      of,
    } = seriesNeighbours(store.read(), plan(which));
    return [one?.id, after?.id, at, of];
  };

  t.assert.deepStrictEqual(beside(ids[0]), [undefined, ids[1], 1, 4]);
  t.assert.deepStrictEqual(beside(ids[1]), [ids[0], ids[2], 2, 4]);
  t.assert.deepStrictEqual(beside(ids[3]), [ids[2], undefined, 4, 4]);
  // Which of them a change with a scope is for.
  const scope = (which, how) =>
    seriesScope(store.read(), plan(which), how).map((one) => one.id);
  t.assert.deepStrictEqual(scope(ids[1], "one"), [ids[1]]);
  t.assert.deepStrictEqual(scope(ids[1], "following"), ids.slice(1));
  t.assert.deepStrictEqual(scope(ids[1], "all"), ids);
  t.assert.deepStrictEqual(scope(ids[3], "following"), [ids[3]]);
  // Meetings that were held are the record and are left out of it, but
  // for the meeting the change is made on.
  store.act({type: "plan-held", id: ids[0], held: true});
  store.act({type: "plan-held", id: ids[2], held: true});
  t.assert.deepStrictEqual(scope(ids[1], "following"), [ids[1], ids[3]]);
  t.assert.deepStrictEqual(scope(ids[1], "all"), [ids[1], ids[3]]);
  t.assert.deepStrictEqual(scope(ids[2], "one"), [ids[2]]);
  t.assert.deepStrictEqual(scope(ids[2], "following"), [ids[2], ids[3]]);
  t.assert.deepStrictEqual(scope(ids[2], "all"), [ids[1], ids[2], ids[3]]);
  // They are still meetings of the series, where they were.
  t.assert.deepStrictEqual(
    series().map((one) => one.id),
    ids,
  );
  t.assert.deepStrictEqual(beside(ids[3]), [ids[2], undefined, 4, 4]);

  // A meeting of no series is alone, whatever the scope.
  const loose = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  t.assert.deepStrictEqual(seriesOf(store.read(), loose), [loose]);
  t.assert.deepStrictEqual(beside(loose.id), [undefined, undefined, 1, 1]);
  for (const how of ["one", "following", "all"]) {
    t.assert.deepStrictEqual(scope(loose.id, how), [loose.id]);
  }
});

test("a series is as many weeks apart as was said, over the turn of a year and of the clocks, and every meeting of it has the type its first meeting had", async (t) => {
  const {store} = await fixture(t);
  const days = (id) =>
    seriesOf(
      store.read(),
      store.read().plans.find((one) => one.id === id),
    ).map((one) => [one.type, one.date]);

  // Every two weeks, over the end of the year.
  const year = sprint(store, {date: "2026-12-22"});
  store.act({type: "plan-repeat", id: year.id, weeks: 2, count: 3});
  t.assert.deepStrictEqual(days(year.id), [
    ["plain", "2026-12-22"],
    ["plain", "2027-01-05"],
    ["plain", "2027-01-19"],
  ]);
  t.assert.deepStrictEqual(
    seriesOf(store.read(), year.plan()).map((one) => one.series.weeks),
    [2, 2, 2],
  );
  // Every week, over the days the clocks change on, here or elsewhere, and
  // over the end of February.
  const spring = sprint(store, {date: "2027-02-22"});
  store.act({type: "plan-repeat", id: spring.id, weeks: 1, count: 7});
  t.assert.deepStrictEqual(
    days(spring.id).map(([, date]) => date),
    [
      "2027-02-22",
      "2027-03-01",
      "2027-03-08",
      "2027-03-15",
      "2027-03-22",
      "2027-03-29",
      "2027-04-05",
    ],
  );
  const autumn = sprint(store, {date: "2027-10-20"});
  store.act({type: "plan-repeat", id: autumn.id, weeks: 1, count: 4});
  t.assert.deepStrictEqual(
    days(autumn.id).map(([, date]) => date),
    ["2027-10-20", "2027-10-27", "2027-11-03", "2027-11-10"],
  );
  // Two meetings, a year apart less a day: the same plain meeting twice.
  const two = sprint(store);
  store.act({type: "plan-repeat", id: two.id, weeks: 52, count: 2});
  t.assert.deepStrictEqual(days(two.id), [
    ["plain", "2027-01-05"],
    ["plain", "2028-01-04"],
  ]);
  t.assert.deepStrictEqual(
    seriesOf(store.read(), two.plan()).map((one) => one.parts),
    [[], []],
  );
  // A first meeting that had a type keeps it, with its parts as they were;
  // the others are of that type too, whatever their places, each with the
  // parts that type starts out with, which are its own.
  const typed = sprint(store);
  const save = {
    type: "save-plan",
    id: typed.id,
    title: "Sprint sync",
    date: "2027-01-05",
    time: null,
    minutes: 45,
  };
  store.act({...save, planType: "checkpoint"});
  const partsBefore = typed.plan().parts;
  store.act({type: "plan-repeat", id: typed.id, weeks: 1, count: 3});
  t.assert.deepStrictEqual(days(typed.id), [
    ["checkpoint", "2027-01-05"],
    ["checkpoint", "2027-01-12"],
    ["checkpoint", "2027-01-19"],
  ]);
  t.assert.deepStrictEqual(typed.plan().parts, partsBefore);
  const typedParts = seriesOf(store.read(), typed.plan()).map((one) =>
    one.parts.map(({id: _, ...part}) => part),
  );
  t.assert.deepStrictEqual(
    typedParts,
    [1, 2, 3].map(() =>
      planTemplate("checkpoint").map((part) => ({...part, notes: ""})),
    ),
  );
  const typedIds = seriesOf(store.read(), typed.plan()).flatMap((one) =>
    one.parts.map((part) => part.id),
  );
  t.assert.strictEqual(new Set(typedIds).size, 9);
  t.assert.deepStrictEqual(
    seriesOf(store.read(), typed.plan()).map((one) => one.title),
    ["Sprint sync", "Sprint sync", "Sprint sync"],
  );
  // With a day and no time, none of them has a time.
  t.assert.deepStrictEqual(
    seriesOf(store.read(), typed.plan()).map((one) => one.time),
    [null, null, null],
  );
  // The longest there is: 52 meetings.
  const long = sprint(store);
  store.act({type: "plan-repeat", id: long.id, weeks: 1, count: 52});
  t.assert.strictEqual(days(long.id).length, 52);
  t.assert.deepStrictEqual(days(long.id).at(-1), ["plain", "2027-12-28"]);
  t.assert.strictEqual(
    days(long.id).filter(([type]) => type === "plain").length,
    52,
  );
});

test("a change to a meeting of a series is that meeting's alone, or also of those after it, or of all that were not held", async (t) => {
  const {store, library: where} = await fixture(t);
  const {id, plan} = sprint(store);
  store.act({type: "plan-repeat", id, weeks: 1, count: 5});
  const ids = seriesOf(store.read(), plan()).map((one) => one.id);
  const shown = () =>
    ids.map((one) => {
      const {title, date, time, minutes, zone, series} = plan(one);
      return [title, date, time, minutes, zone, series.slot];
    });
  const sync = (date, slot = date) => [
    "Sprint sync",
    date,
    "15:30",
    45,
    "Europe/Amsterdam",
    slot,
  ];
  const save = (which, change, scope) =>
    store.act({
      type: "save-plan",
      id: which,
      title: plan(which).title,
      date: plan(which).date,
      time: plan(which).time,
      minutes: plan(which).minutes,
      ...change,
      ...(scope !== undefined && {scope}),
    });
  t.assert.deepStrictEqual(shown(), [
    sync("2027-01-05"),
    sync("2027-01-12"),
    sync("2027-01-19"),
    sync("2027-01-26"),
    sync("2027-02-02"),
  ]);

  // With no scope said, a change is this meeting's alone. Moved alone, it
  // is elsewhere than its place in the series, which stays.
  save(ids[1], {date: "2027-01-13", time: "16:00"});
  t.assert.deepStrictEqual(shown(), [
    sync("2027-01-05"),
    [
      "Sprint sync",
      "2027-01-13",
      "16:00",
      45,
      "Europe/Amsterdam",
      "2027-01-12",
    ],
    sync("2027-01-19"),
    sync("2027-01-26"),
    sync("2027-02-02"),
  ]);
  save(ids[1], {title: "Sprint sync, the second"}, "one");
  t.assert.deepStrictEqual(
    shown().map(([title]) => title),
    [
      "Sprint sync",
      "Sprint sync, the second",
      "Sprint sync",
      "Sprint sync",
      "Sprint sync",
    ],
  );
  save(ids[1], {title: "Sprint sync"}, "one");

  // For this and the following: its name, time, length and zone are
  // theirs too, and each is moved by as many days. Their places in the
  // series stay, as the series' own days do: only a move of the whole
  // series moves those. The ones before it stay as they are.
  save(
    ids[2],
    {
      title: "Sprint review",
      date: "2027-01-21",
      time: "10:00",
      minutes: 30,
      zone: "America/New_York",
    },
    "following",
  );
  const review = (date, slot = date) => [
    "Sprint review",
    date,
    "10:00",
    30,
    "America/New_York",
    slot,
  ];
  const second = [
    "Sprint sync",
    "2027-01-13",
    "16:00",
    45,
    "Europe/Amsterdam",
    "2027-01-12",
  ];
  t.assert.deepStrictEqual(shown(), [
    sync("2027-01-05"),
    second,
    review("2027-01-21", "2027-01-19"),
    review("2027-01-28", "2027-01-26"),
    review("2027-02-04", "2027-02-02"),
  ]);

  // Only what was changed of this one is changed of the others: a new
  // name for all leaves each its own day, time, length and zone.
  save(ids[0], {title: "Sprint"}, "all");
  t.assert.deepStrictEqual(shown(), [
    ["Sprint", ...sync("2027-01-05").slice(1)],
    ["Sprint", ...second.slice(1)],
    ["Sprint", ...review("2027-01-21", "2027-01-19").slice(1)],
    ["Sprint", ...review("2027-01-28", "2027-01-26").slice(1)],
    ["Sprint", ...review("2027-02-04", "2027-02-02").slice(1)],
  ]);
  // A zone that is left out stays, for each of them.
  t.assert.deepStrictEqual(
    shown().map((one) => one[4]),
    [
      "Europe/Amsterdam",
      "Europe/Amsterdam",
      "America/New_York",
      "America/New_York",
      "America/New_York",
    ],
  );

  // A meeting that was held is the record: a change for all leaves it as
  // it is. Here all are moved a day earlier and made an hour long from the
  // second, which was a day after its place and still is.
  store.act({type: "plan-held", id: ids[3], held: true});
  save(ids[1], {date: "2027-01-12", minutes: 60}, "all");
  t.assert.deepStrictEqual(shown(), [
    ["Sprint", "2027-01-04", "15:30", 60, "Europe/Amsterdam", "2027-01-04"],
    ["Sprint", "2027-01-12", "16:00", 60, "Europe/Amsterdam", "2027-01-11"],
    ["Sprint", "2027-01-20", "10:00", 60, "America/New_York", "2027-01-18"],
    // The held one keeps its day; its place moves with the whole series'.
    ["Sprint", "2027-01-28", "10:00", 30, "America/New_York", "2027-01-25"],
    ["Sprint", "2027-02-03", "10:00", 60, "America/New_York", "2027-02-01"],
  ]);
  // Changed itself with a scope, a held meeting is changed, and those
  // after it that were not held with it.
  save(ids[3], {title: "Sprint, held", date: "2027-01-29"}, "following");
  t.assert.deepStrictEqual(shown().slice(2), [
    ["Sprint", "2027-01-20", "10:00", 60, "America/New_York", "2027-01-18"],
    [
      "Sprint, held",
      "2027-01-29",
      "10:00",
      30,
      "America/New_York",
      "2027-01-25",
    ],
    [
      "Sprint, held",
      "2027-02-04",
      "10:00",
      60,
      "America/New_York",
      "2027-02-01",
    ],
  ]);

  // Another type is the meeting's alone, whatever the scope: the others
  // stay the plain meetings the series was made of.
  const types = () => ids.map((one) => plan(one).type);
  t.assert.deepStrictEqual(types(), [
    "plain",
    "plain",
    "plain",
    "plain",
    "plain",
  ]);
  save(ids[4], {planType: "checkpoint"}, "all");
  save(ids[0], {planType: "kickoff"}, "following");
  t.assert.deepStrictEqual(types(), [
    "kickoff",
    "plain",
    "plain",
    "plain",
    "checkpoint",
  ]);
  t.assert.deepStrictEqual(
    plan(ids[4]).parts.map((part) => part.kind),
    ["commitments", "blockers", "next"],
  );
  t.assert.deepStrictEqual(
    plan(ids[0]).parts.map((part) => part.title),
    planTemplate("kickoff").map((part) => part.title),
  );
  t.assert.deepStrictEqual(plan(ids[1]).parts, []);

  // Its day taken away with a scope, the others keep theirs: nothing says
  // by how many days they would move. Its time goes with its day, and is
  // this meeting's alone to lose: the others keep their times too.
  const days = () => ids.map((one) => [plan(one).date, plan(one).time]);
  const stood = days();
  save(ids[1], {date: null, time: null}, "all");
  t.assert.deepStrictEqual(days(), [
    stood[0],
    [null, null],
    stood[2],
    stood[3],
    stood[4],
  ]);
  // A scope it is not, is refused.
  t.assert.throws(() => save(ids[1], {}, "some"), Error);
  // All of it holds after a restart.
  t.assert.deepStrictEqual(
    new SriStore(where).read().plans,
    store.read().plans,
  );

  // A meeting of no series is changed as before, whatever the scope.
  const loose = sprint(store);
  save(loose.id, {title: "Alone", date: "2027-03-01"}, "all");
  t.assert.deepStrictEqual(
    [loose.plan().title, loose.plan().date, loose.plan().series],
    ["Alone", "2027-03-01", null],
  );
  t.assert.strictEqual(plan(ids[0]).title, "Sprint");
});

test("meetings of a series are deleted one, from one on, or all that were not held; none that is in the calendar", async (t) => {
  const {store} = await fixture(t);
  const {id, plan, project} = sprint(store);
  store.act({type: "plan-repeat", id, weeks: 1, count: 5});
  const ids = seriesOf(store.read(), plan()).map((one) => one.id);
  const left = () => store.read().plans.map((one) => ids.indexOf(one.id));
  const event = (repeating = "") => ({
    id: "event1",
    url: "",
    meet: "",
    invited: [],
    sentAt: new Date().toISOString(),
    by: null,
    master: repeating,
  });
  // A to-do of one of them, which is the project's.
  store.act({
    type: "add-task",
    projectId: project.id,
    text: "Rerun the sweep",
    planId: ids[1],
  });

  // While any of those that would go is in the calendar, none goes: its
  // event would be left behind.
  store.setPlanEvent(ids[2], event());
  t.assert.throws(
    () => store.act({type: "delete-plan", id: ids[2]}),
    /Cancel the meeting's calendar event first\./v,
  );
  t.assert.throws(
    () => store.act({type: "delete-plan", id: ids[1], scope: "following"}),
    /Cancel the calendar events of these meetings first\./v,
  );
  t.assert.throws(
    () => store.act({type: "delete-plan", id: ids[0], scope: "all"}),
    /Cancel the calendar events of these meetings first\./v,
  );
  t.assert.deepStrictEqual(left(), [0, 1, 2, 3, 4]);
  // One that is not among them does not stand in the way.
  store.act({type: "delete-plan", id: ids[4], scope: "following"});
  t.assert.deepStrictEqual(left(), [0, 1, 2, 3]);
  store.setPlanEvent(ids[2], null);
  // Alone in its scope, the last one with an event is "the meeting".
  store.setPlanEvent(ids[3], event());
  t.assert.throws(
    () => store.act({type: "delete-plan", id: ids[3], scope: "following"}),
    /Cancel the meeting's calendar event first\./v,
  );
  store.setPlanEvent(ids[3], null);

  // One alone, which is what is meant where no scope is said.
  store.act({type: "delete-plan", id: ids[1]});
  t.assert.deepStrictEqual(left(), [0, 2, 3]);
  // Its to-do stays the project's.
  t.assert.deepStrictEqual(
    store.read().projects[0].tasks.map((step) => step.text),
    ["Rerun the sweep"],
  );
  // The rest are still a series, counted as they now are.
  t.assert.deepStrictEqual(
    [
      seriesNeighbours(store.read(), plan(ids[2])).at,
      seriesNeighbours(store.read(), plan(ids[2])).of,
    ],
    [2, 3],
  );
  // All that were not held: one that was held stays, as the record.
  store.act({type: "plan-held", id: ids[2], held: true});
  store.act({type: "delete-plan", id: ids[0], scope: "all"});
  t.assert.deepStrictEqual(left(), [2]);
  // The one deleted itself goes, held or not.
  store.act({type: "delete-plan", id: ids[2], scope: "all"});
  t.assert.deepStrictEqual(left(), []);
  t.assert.throws(
    () => store.act({type: "delete-plan", id: ids[2], scope: "all"}),
    /Meeting not found\./v,
  );

  // From one on: those before it stay.
  const again = sprint(store);
  store.act({type: "plan-repeat", id: again.id, weeks: 2, count: 4});
  const more = seriesOf(store.read(), again.plan()).map((one) => one.id);
  store.act({type: "delete-plan", id: more[2], scope: "following"});
  t.assert.deepStrictEqual(
    store.read().plans.map((one) => one.id),
    [more[0], more[1]],
  );
  t.assert.throws(
    () => store.act({type: "delete-plan", id: more[0], scope: "some"}),
    Error,
  );
  // A meeting of no series is deleted as before, whatever the scope.
  const loose = sprint(store);
  store.act({type: "delete-plan", id: loose.id, scope: "all"});
  t.assert.deepStrictEqual(
    store.read().plans.map((one) => one.id),
    [more[0], more[1]],
  );
});

test("the people of a meeting of a series are made those of the meetings after it, or of all that were not held", async (t) => {
  const {store} = await fixture(t);
  const {id, plan, named} = sprint(store);
  store.act({type: "plan-repeat", id, weeks: 1, count: 4});
  const ids = seriesOf(store.read(), plan()).map((one) => one.id);
  const [ada, noor] = [named("Ada Park"), named("Noor Haddad")];
  const people = () => ids.map((one) => [plan(one).people, plan(one).guests]);
  const asMade = [
    [
      {personId: ada.id, role: "Lead"},
      {personId: noor.id, role: ""},
    ],
    ["guest@example.org"],
  ];
  t.assert.deepStrictEqual(people(), [asMade, asMade, asMade, asMade]);

  // The second gets someone new, with what they are in it as, loses Noor,
  // and has another guest.
  store.act({type: "plan-person", id: ids[1], name: "Sam Okafor"});
  const sam = named("Sam Okafor");
  store.act({type: "plan-role", id: ids[1], personId: sam.id, role: "Audit"});
  store.act({type: "plan-drop-person", id: ids[1], personId: noor.id});
  store.act({
    type: "plan-guest",
    id: ids[1],
    email: "other@example.org",
    on: true,
  });
  store.act({
    type: "plan-guest",
    id: ids[1],
    email: "guest@example.org",
    on: false,
  });
  const changed = [
    [
      {personId: ada.id, role: "Lead"},
      {personId: sam.id, role: "Audit"},
    ],
    ["other@example.org"],
  ];
  t.assert.deepStrictEqual(people(), [asMade, changed, asMade, asMade]);

  // For the meetings after it: those before keep theirs, and so does one
  // that was held.
  store.act({type: "plan-held", id: ids[2], held: true});
  const copy = {type: "plan-people-copy", id: ids[1]};
  store.act({...copy, scope: "following"});
  t.assert.deepStrictEqual(people(), [asMade, changed, asMade, changed]);
  // For all that were not held.
  store.act({...copy, scope: "all"});
  t.assert.deepStrictEqual(people(), [changed, changed, asMade, changed]);
  // Each has them as its own: a change in one is not a change in another.
  store.act({type: "plan-role", id: ids[1], personId: sam.id, role: "Notes"});
  store.act({
    type: "plan-guest",
    id: ids[3],
    email: "third@example.org",
    on: true,
  });
  t.assert.deepStrictEqual(
    ids.map((one) => [plan(one).people[1].role, plan(one).guests.length]),
    [
      ["Audit", 1],
      ["Notes", 1],
      ["", 1],
      ["Audit", 2],
    ],
  );
  // From the last there is nobody after it; it is for others or for none.
  store.act({type: "plan-people-copy", id: ids[3], scope: "following"});
  t.assert.strictEqual(plan(ids[1]).people[1].role, "Notes");
  t.assert.throws(() => store.act({...copy, scope: "one"}), Error);
  t.assert.throws(
    () => store.act({...copy, id: crypto.randomUUID(), scope: "all"}),
    /Meeting not found\./v,
  );
  // A meeting of no series has nobody to give its people to.
  const loose = sprint(store);
  store.act({type: "plan-people-copy", id: loose.id, scope: "all"});
  t.assert.strictEqual(plan(ids[0]).people[1].role, "Audit");
});

test("a typed meeting says its type and its place in its series in its name, its agenda and its thread", async (t) => {
  const {store} = await fixture(t);
  const {id, plan, project, question, named} = sprint(store, {question: true});
  const ada = named("Ada Park");
  const name = (which) => planName(store.read(), plan(which));
  const agenda = (which) => planAgenda(store.read(), plan(which));
  const thread = (which) => planMarkdown(store.read(), plan(which));
  const onIt = (which, on = true) =>
    store.act({
      type: "plan-question",
      id: which,
      questionId: question.id,
      on,
    });

  // A plain meeting of no series is named as before: its project, the name
  // it was given before its question, and who leads it.
  t.assert.strictEqual(
    name(id),
    "Probe: Sprint sync: Does it hold? · led by Ada Park",
  );
  t.assert.strictEqual(
    agenda(id),
    ["Probe · led by Ada Park", "Agenda:", "1. Does it hold?"].join("\n"),
  );
  t.assert.strictEqual(
    thread(id).split("\n")[0],
    "**Planned:** 2027-01-05 15:30 Amsterdam time, 45 minutes",
  );

  // Made the first of a series, it is the same plain meeting again each
  // time, under the same name: none says a type or a place.
  store.act({type: "plan-repeat", id, weeks: 1, count: 4});
  const ids = seriesOf(store.read(), plan()).map((one) => one.id);
  t.assert.deepStrictEqual(
    ids.map((one) => name(one)),
    [
      "Probe: Sprint sync: Does it hold? · led by Ada Park",
      "Probe: Sprint sync · led by Ada Park",
      "Probe: Sprint sync · led by Ada Park",
      "Probe: Sprint sync · led by Ada Park",
    ],
  );
  t.assert.strictEqual(
    agenda(ids[1]),
    "Probe · led by Ada Park\nAgenda: no topic yet.",
  );
  // Given types, each says its type and which of how many it is: after
  // the name it was given, and before the question it is about.
  typedByPlace(store, id);
  t.assert.deepStrictEqual(
    ids.map((one) => name(one)),
    [
      "Probe: Sprint sync, kick-off 1 of 4: Does it hold? · led by Ada Park",
      "Probe: Sprint sync, checkpoint 2 of 4 · led by Ada Park",
      "Probe: Sprint sync, checkpoint 3 of 4 · led by Ada Park",
      "Probe: Sprint sync, round-off 4 of 4 · led by Ada Park",
    ],
  );
  // Nobody leading it, it says nobody.
  store.act({type: "plan-role", id: ids[2], personId: ada.id, role: ""});
  t.assert.strictEqual(name(ids[2]), "Probe: Sprint sync, checkpoint 3 of 4");
  // Made a plain meeting, it says no type, and still counts as one of them.
  const retype = (which, planType) =>
    store.act({
      type: "save-plan",
      id: which,
      title: plan(which).title,
      date: plan(which).date,
      time: plan(which).time,
      minutes: plan(which).minutes,
      planType,
    });
  retype(ids[2], "plain");
  t.assert.strictEqual(name(ids[2]), "Probe: Sprint sync");
  t.assert.strictEqual(
    name(ids[3]),
    "Probe: Sprint sync, round-off 4 of 4 · led by Ada Park",
  );
  retype(ids[2], "checkpoint");
  // Under a name that was made up for it, the question is its name, and
  // the type comes after it.
  const bare = (which, title) =>
    store.act({
      type: "save-plan",
      id: which,
      title,
      date: plan(which).date,
      time: plan(which).time,
      minutes: plan(which).minutes,
    });
  onIt(ids[1]);
  t.assert.strictEqual(
    name(ids[1]),
    "Probe: Sprint sync, checkpoint 2 of 4: Does it hold? · led by Ada Park",
  );
  bare(ids[1], "Meeting on Does it hold?");
  t.assert.strictEqual(
    name(ids[1]),
    "Probe: Does it hold?, checkpoint 2 of 4 · led by Ada Park",
  );
  bare(ids[1], "Meeting");
  t.assert.strictEqual(
    name(ids[1]),
    "Probe: Does it hold?, checkpoint 2 of 4 · led by Ada Park",
  );
  onIt(ids[1], false);
  t.assert.strictEqual(
    name(ids[1]),
    "Probe: Meeting, checkpoint 2 of 4 · led by Ada Park",
  );
  bare(ids[1], "Sprint sync");
  // A typed meeting of no series says its type and no place.
  const alone = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: null,
      title: "Midweek",
      planType: "checkpoint",
    })
    .plans.at(-1);
  t.assert.strictEqual(name(alone.id), "Probe: Midweek, checkpoint");
  onIt(alone.id);
  t.assert.strictEqual(
    name(alone.id),
    "Probe: Midweek, checkpoint: Does it hold?",
  );
  // What is cut short to fit is still the name, not who leads.
  t.assert.strictEqual(
    planName(store.read(), plan(ids[0]), 60),
    "Probe: Sprint sync, kick-off 1 of 4: Does… · led by Ada Park",
  );
  t.assert.strictEqual(planName(store.read(), plan(ids[0]), 60).length, 60);

  // The agenda in a few lines: the type after the project, then the parts
  // with the minutes each is given, then the questions, numbered on.
  t.assert.strictEqual(
    agenda(ids[1]),
    [
      "Probe · Checkpoint · led by Ada Park",
      "Agenda:",
      "1. To-do check (10 min)",
      "2. Blockers and key updates (20 min)",
      "3. Next week's to-dos (10 min)",
    ].join("\n"),
  );
  onIt(ids[1]);
  store.act({
    type: "plan-item",
    id: ids[1],
    questionId: question.id,
    goal: "Decide.\nOr not.",
  });
  const [check, blockers] = plan(ids[1]).parts;
  store.act({type: "plan-part", id: ids[1], partId: check.id, minutes: null});
  store.act({type: "plan-part", id: ids[1], partId: blockers.id, minutes: 0});
  t.assert.strictEqual(
    agenda(ids[1]),
    [
      "Probe · Checkpoint · led by Ada Park",
      "Agenda:",
      "1. To-do check",
      "2. Blockers and key updates (0 min)",
      "3. Next week's to-dos (10 min)",
      "4. Does it hold? (goal: Decide.)",
    ].join("\n"),
  );
  t.assert.strictEqual(
    agenda(ids[0]),
    [
      "Probe · Kick-off · led by Ada Park",
      "Agenda:",
      "1. How the sprint is organised",
      "2. Object of study",
      "3. Main hypothesis for the month",
      "4. Success criteria",
      "5. 4-week deliverables",
      "6. Decision criteria",
      "7. Week 1 to-dos",
      "8. Does it hold?",
    ].join("\n"),
  );
  // With neither a part nor a question there is no agenda yet.
  for (const part of plan(alone.id).parts) {
    store.act({type: "plan-part-drop", id: alone.id, partId: part.id});
  }

  onIt(alone.id, false);
  t.assert.strictEqual(
    agenda(alone.id),
    "Probe · Checkpoint\nAgenda: no topic yet.",
  );

  // For its thread: what kind of meeting was planned, a block for each
  // part with what was noted under it, then the questions, then what is to
  // be done, each with whose it is, the day it is due by and whether it is
  // at risk or was renegotiated.
  store.act({
    type: "plan-part",
    id: ids[1],
    partId: blockers.id,
    notes: "  GPU quota.\nThe seeds.\n",
  });
  const add = {type: "add-task", projectId: project.id, planId: ids[1]};
  for (const step of [
    {text: "Rerun the sweep", ownerId: ada.id, due: "2027-01-15"},
    {text: "Write it up", due: "2027-01-12"},
    {text: "Ask Sam"},
    {text: "Book a room", ownerId: ada.id},
    {text: "Tidy the notebook"},
    {text: "Send the plots", due: "2027-01-19"},
  ]) {
    store.act({...add, ...step});
  }

  const [rerun, write, ask] = store.read().projects[0].tasks;
  const send = store.read().projects[0].tasks[5];
  const set = {type: "set-task", projectId: project.id};
  store.act({...set, id: rerun.id, status: "risk"});
  store.act({...set, id: write.id, done: true});
  store.act({...set, id: ask.id, status: "renegotiated"});
  store.act({
    ...set,
    id: send.id,
    status: "renegotiated",
    text: "Send the plots of width 64",
    due: "2027-01-26",
  });
  t.assert.strictEqual(
    thread(ids[1]),
    [
      "**Planned checkpoint:** 2027-01-12 15:30 Amsterdam time, 45 minutes",
      "**People:** Ada Park (Lead), Noor Haddad, 1 guest by email",
      "",
      "**To-do check**",
      "",
      "**Blockers and key updates** (0 min)",
      "GPU quota.\nThe seeds.",
      "",
      "**Next week's to-dos** (10 min)",
      "",
      "**1. Does it hold?**",
      "- **Objectives:** Decide.\nOr not.",
      "",
      "**To do**",
      "- Rerun the sweep (Ada Park, by 2027-01-15, at risk)",
      "- ✔ Write it up (by 2027-01-12)",
      "- Ask Sam (renegotiated)",
      "- Book a room (Ada Park)",
      "- Tidy the notebook",
      "- Send the plots of width 64 (by 2027-01-26, renegotiated)",
    ].join("\n"),
  );
  // Once it was held, it says so of the same kind of meeting.
  store.act({type: "plan-held", id: ids[1], held: true});
  t.assert.strictEqual(
    thread(ids[1]).split("\n")[0],
    "**Held checkpoint:** 2027-01-12 15:30 Amsterdam time, 45 minutes",
  );
  // A round-off says what was decided, under the part that decides it,
  // before what was noted there; undecided, it says nothing of it.
  const [review, decision] = plan(ids[3]).parts;
  const closing = (...decided) =>
    [
      "**Planned round-off:** 2027-01-26 15:30 Amsterdam time, 45 minutes",
      "**People:** Ada Park (Lead), Noor Haddad, 1 guest by email",
      "",
      "**Review against the sprint charter**",
      "Two of three deliverables.",
      "",
      "**Decision: continue, pivot or stop**",
      ...decided,
      "",
      "**Retro on the process**",
    ].join("\n");
  store.act({
    type: "plan-part",
    id: ids[3],
    partId: review.id,
    notes: "Two of three deliverables.",
  });
  t.assert.strictEqual(thread(ids[3]), closing());
  store.act({type: "plan-decision", id: ids[3], decision: "pivot"});
  t.assert.strictEqual(thread(ids[3]), closing("- **Decided:** Pivot"));
  store.act({
    type: "plan-part",
    id: ids[3],
    partId: decision.id,
    notes: "The probe does not hold at width 64.",
  });
  t.assert.strictEqual(
    thread(ids[3]),
    closing("- **Decided:** Pivot", "The probe does not hold at width 64."),
  );
  for (const [said, shown] of [
    ["continue", "Continue"],
    ["stop", "Stop"],
  ]) {
    store.act({type: "plan-decision", id: ids[3], decision: said});
    t.assert.ok(thread(ids[3]).includes(`\n- **Decided:** ${shown}\n`));
  }

  // The agenda names the round-off's parts like any other's.
  t.assert.strictEqual(
    agenda(ids[3]),
    [
      "Probe · Round-off · led by Ada Park",
      "Agenda:",
      "1. Review against the sprint charter",
      "2. Decision: continue, pivot or stop",
      "3. Retro on the process",
    ].join("\n"),
  );
});

// Zulip says who is who: Ada, who is signed in here, and Noor, each with a
// Google account of the organization.
const signedIn = {
  type: "sync-people",
  me: 11,
  people: [
    {zulipId: 11, name: "Ada Park", email: "ada@iliad.ac"},
    {zulipId: 12, name: "Noor Haddad", email: "noor@iliad.ac"},
  ],
};

// A project of Ada and Noor with a sprint of four meetings, a week apart:
// a kick-off, two checkpoints and a round-off.
function signedInSprint(store) {
  store.act(signedIn);
  const [ada, noor] = store.read().people;
  store.act({type: "create-project", title: "Probe study", description: ""});
  store.act({type: "create-project", title: "Elsewhere", description: ""});
  const [project, elsewhere] = store.read().projects;
  store.act({type: "add-member", id: project.id, name: "Noor Haddad"});
  const {id} = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: null,
      title: "Sprint sync",
    })
    .plans.at(-1);
  store.act({
    type: "save-plan",
    id,
    title: "Sprint sync",
    date: "2027-01-05",
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
  });
  store.act({type: "plan-repeat", id, weeks: 1, count: 4});
  typedByPlace(store, id);
  const ids = seriesOf(
    store.read(),
    store.read().plans.find((one) => one.id === id),
  ).map((one) => one.id);
  return {project, elsewhere, ada, noor, ids};
}

test("a meeting is whose planned it, as are the meetings of its series and the one that follows from it; it is given to someone else or to nobody", async (t) => {
  const {store, library} = await fixture(t);
  // Before Zulip has said who is signed in, a meeting is nobody's.
  store.act({type: "create-project", title: "Early", description: ""});
  const early = store
    .act({
      type: "plan-meeting",
      projectId: store.read().projects[0].id,
      questionId: null,
    })
    .plans.at(-1);
  t.assert.strictEqual(early.ownerId, null);
  t.assert.strictEqual(store.read().me, null);

  // Once it has, a meeting is whose planned it, and so is each meeting of
  // the series it is made the first of.
  const {project, ada, noor, ids} = signedInSprint(store);
  t.assert.strictEqual(store.read().me, ada.id);
  const plan = (id) => store.read().plans.find((one) => one.id === id);
  const owners = () => ids.map((id) => plan(id).ownerId);
  t.assert.deepStrictEqual(owners(), [ada.id, ada.id, ada.id, ada.id]);
  t.assert.strictEqual(plan(early.id).ownerId, null);

  // Given to someone else, it is theirs: that meeting alone, unless more
  // of its series is said.
  const own = {type: "plan-owner", id: ids[1]};
  store.act({...own, ownerId: noor.id});
  t.assert.deepStrictEqual(owners(), [ada.id, noor.id, ada.id, ada.id]);
  store.act({...own, ownerId: null, scope: "one"});
  t.assert.deepStrictEqual(owners(), [ada.id, null, ada.id, ada.id]);
  store.act({...own, ownerId: noor.id, scope: "following"});
  t.assert.deepStrictEqual(owners(), [ada.id, noor.id, noor.id, noor.id]);
  store.act({...own, ownerId: null, scope: "all"});
  t.assert.deepStrictEqual(owners(), [null, null, null, null]);
  // A meeting that was held is the record: it stays whose it was, unless
  // it is the one that is given.
  store.act({...own, id: ids[0], ownerId: ada.id, scope: "all"});
  store.act({type: "plan-held", id: ids[0], held: true});
  store.act({type: "plan-held", id: ids[2], held: true});
  store.act({...own, ownerId: noor.id, scope: "all"});
  t.assert.deepStrictEqual(owners(), [ada.id, noor.id, ada.id, noor.id]);
  store.act({...own, id: ids[2], ownerId: null, scope: "following"});
  t.assert.deepStrictEqual(owners(), [ada.id, noor.id, null, null]);
  // A meeting of no series is given alone, whatever is said of a series.
  store.act({type: "plan-owner", id: early.id, ownerId: noor.id, scope: "all"});
  t.assert.strictEqual(plan(early.id).ownerId, noor.id);
  t.assert.deepStrictEqual(owners(), [ada.id, noor.id, null, null]);

  // It is given to someone the library knows, and it is a meeting there is.
  t.assert.throws(
    () => store.act({...own, ownerId: crypto.randomUUID()}),
    /Person not found\./v,
  );
  t.assert.throws(
    () => store.act({...own, id: crypto.randomUUID(), ownerId: ada.id}),
    /Meeting not found\./v,
  );
  t.assert.throws(() => store.act({...own, ownerId: "Noor Haddad"}), Error);
  t.assert.throws(
    () => store.act({...own, ownerId: noor.id, scope: "some"}),
    Error,
  );
  t.assert.throws(() => store.act(own), Error);
  t.assert.deepStrictEqual(owners(), [ada.id, noor.id, null, null]);

  // A meeting that follows from one that was held is whose that one is:
  // Noor's from Noor's, nobody's from nobody's, whoever is signed in.
  const follows = (from, title) => {
    const card = {id: crypto.randomUUID(), kind: "meeting", text: title};
    store.act({
      type: "plan-follow",
      id: from,
      follow: {by: "Ada Park", from: "notes typed in by hand", cards: [card]},
    });
    store.act({
      type: "follow-accept",
      id: from,
      cardId: card.id,
      by: "Ada Park",
    });
    return plan(card.id);
  };

  store.act({type: "plan-held", id: ids[1], held: true});
  const afterNoors = follows(ids[1], "After Noor's");
  t.assert.deepStrictEqual(
    [afterNoors.title, afterNoors.ownerId, afterNoors.projectId],
    ["After Noor's", noor.id, project.id],
  );
  t.assert.strictEqual(follows(ids[2], "After nobody's").ownerId, null);
  t.assert.strictEqual(follows(ids[0], "After Ada's").ownerId, ada.id);
  // Whose the others are is as it was, and all of it holds after a restart.
  t.assert.deepStrictEqual(owners(), [ada.id, noor.id, null, null]);
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("a meeting has a record: what it came to, and the decisions it took, each with who noted it", async (t) => {
  const {store, library} = await fixture(t);
  const {id} = heldMeeting(store);
  const now = () => store.read().plans.find((one) => one.id === id);
  const began = Date.now();
  // A meeting starts out with neither.
  t.assert.deepStrictEqual([now().summary, now().decisions], ["", []]);

  // Its summary is kept as it is written, and with nothing it has none.
  store.act({
    type: "plan-summary",
    id,
    summary: "Three widths are rerun.\nNoor does it.\n",
  });
  t.assert.strictEqual(
    now().summary,
    "Three widths are rerun.\nNoor does it.\n",
  );
  store.act({type: "plan-summary", id, summary: "x".repeat(5000)});
  t.assert.strictEqual(now().summary.length, 5000);
  t.assert.throws(
    () => store.act({type: "plan-summary", id, summary: "x".repeat(5001)}),
    Error,
  );
  t.assert.throws(() => store.act({type: "plan-summary", id}), Error);
  t.assert.throws(
    () =>
      store.act({type: "plan-summary", id: crypto.randomUUID(), summary: "x"}),
    /Meeting not found\./v,
  );
  t.assert.strictEqual(now().summary.length, 5000);
  store.act({type: "plan-summary", id, summary: ""});
  t.assert.strictEqual(now().summary, "");
  store.act({type: "plan-summary", id, summary: "Three widths are rerun."});

  // A decision is noted with who noted it and when, without the spaces
  // around its words; where nobody is said, by nobody named.
  const decide = {type: "plan-decided", id};
  store.act({...decide, text: "  Rerun 32, 64 and 128. ", by: "Ada Park"});
  store.act({...decide, text: "Drop width 16."});
  const [first, second] = now().decisions;
  t.assert.deepStrictEqual(
    now().decisions.map(({at: _, ...rest}) => rest),
    [
      {id: first.id, text: "Rerun 32, 64 and 128.", by: "Ada Park"},
      {id: second.id, text: "Drop width 16.", by: ""},
    ],
  );
  t.assert.notStrictEqual(first.id, second.id);
  for (const one of now().decisions) {
    t.assert.match(
      one.id,
      /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/v,
    );
    t.assert.ok(Date.parse(one.at) >= began - 1000);
    t.assert.ok(Date.parse(one.at) <= Date.now() + 1000);
  }

  // The same words twice are two decisions: each was noted.
  store.act({...decide, text: "Drop width 16.", by: "Noor Haddad"});
  t.assert.strictEqual(now().decisions.length, 3);
  // It has words, and no more than a thousand letters of them.
  for (const text of ["", " \n ", "x".repeat(1001)]) {
    t.assert.throws(() => store.act({...decide, text}), Error);
  }

  t.assert.throws(
    () => store.act({...decide, id: crypto.randomUUID(), text: "Lost"}),
    /Meeting not found\./v,
  );
  t.assert.strictEqual(now().decisions.length, 3);

  // Taken off the record, that one is gone and the others stay.
  const undo = {type: "plan-undecided", id};
  store.act({...undo, decisionId: second.id});
  t.assert.deepStrictEqual(
    now().decisions.map((one) => [one.text, one.by]),
    [
      ["Rerun 32, 64 and 128.", "Ada Park"],
      ["Drop width 16.", "Noor Haddad"],
    ],
  );
  t.assert.throws(
    () => store.act({...undo, decisionId: second.id}),
    /That decision not found\./v,
  );
  t.assert.throws(
    () => store.act({...undo, id: crypto.randomUUID(), decisionId: first.id}),
    /Meeting not found\./v,
  );
  t.assert.strictEqual(now().decisions.length, 2);

  // A decision Muse proposed goes into the record when someone says yes
  // to it: under the card's own id, in the words of the card, noted by
  // whoever said yes. A card with no words is no decision.
  const card = (text) => ({id: crypto.randomUUID(), kind: "decision", text});
  const proposed = card("  Seed 3 is rerun before anything else. ");
  const long = card("y".repeat(1200));
  const empty = card(" \n ");
  store.act({
    type: "plan-follow",
    id,
    follow: {
      by: "Ada Park",
      from: "notes typed in by hand",
      cards: [proposed, long, empty],
    },
  });
  const yes = (one, by) =>
    store.act({type: "follow-accept", id, cardId: one.id, by});
  const cardNow = (one) =>
    now().follow.cards.find((each) => each.id === one.id);
  t.assert.strictEqual(now().decisions.length, 2);
  yes(proposed, "Noor Haddad");
  t.assert.deepStrictEqual(
    now().decisions.map(({at: _, ...rest}) => rest),
    [
      {id: first.id, text: "Rerun 32, 64 and 128.", by: "Ada Park"},
      {id: now().decisions[1].id, text: "Drop width 16.", by: "Noor Haddad"},
      {
        id: proposed.id,
        text: "Seed 3 is rerun before anything else.",
        by: "Noor Haddad",
      },
    ],
  );
  t.assert.ok(Date.parse(now().decisions[2].at) >= began - 1000);
  t.assert.deepStrictEqual(
    [
      cardNow(proposed).state,
      cardNow(proposed).decidedBy,
      cardNow(proposed).made,
    ],
    ["accepted", "Noor Haddad", proposed.id],
  );
  // Longer than a decision may be, it is cut to that.
  yes(long, "Ada Park");
  t.assert.strictEqual(now().decisions[3].text, "y".repeat(1000));
  t.assert.throws(
    () => yes(empty, "Ada Park"),
    /There is nothing in it to say yes to\./v,
  );
  t.assert.strictEqual(cardNow(empty).state, "proposed");
  // Said yes to again, it is not noted twice; nor does it come back once
  // someone took it off the record.
  const once = JSON.stringify(now().decisions);
  yes(proposed, "Ada Park");
  yes(long, "Noor Haddad");
  t.assert.strictEqual(JSON.stringify(now().decisions), once);
  store.act({...undo, decisionId: proposed.id});
  yes(proposed, "Ada Park");
  t.assert.deepStrictEqual(
    now().decisions.map((one) => one.id),
    [first.id, now().decisions[1].id, long.id],
  );
  // The summary was left alone by all of that, and nothing else was made.
  t.assert.strictEqual(now().summary, "Three widths are rerun.");
  t.assert.deepStrictEqual(
    [
      store.read().projects.map((one) => one.tasks.length),
      store.read().answers.length,
      store.read().plans.length,
    ],
    [[0, 0], 0, 1],
  );
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("a checkpoint's memo is written, changed and taken away, and says who wrote it last; it is due a day before the meeting, and its people are reminded once", async (t) => {
  const {store, library} = await fixture(t);
  const {project, ids} = signedInSprint(store);
  const [kickoff, id, , roundoff] = ids;
  const plan = (which = id) =>
    store.read().plans.find((one) => one.id === which);
  const began = Date.now();
  // No meeting starts out with a memo, or with its people reminded.
  t.assert.deepStrictEqual(
    ids.map((one) => [plan(one).memo, plan(one).reminded]),
    ids.map(() => [null, ""]),
  );

  // Written, it has its four parts, those not said being empty, with who
  // wrote it and when.
  const write = {type: "plan-memo", id};
  store.act({
    ...write,
    memo: {state: "The sweep ran at three widths.", blockers: "No GPU."},
    by: "Noor Haddad",
  });
  const first = plan().memo;
  t.assert.deepStrictEqual(first, {
    state: "The sweep ran at three widths.",
    changed: "",
    blockers: "No GPU.",
    next: "",
    by: "Noor Haddad",
    at: first.at,
  });
  t.assert.ok(Date.parse(first.at) >= began - 1000);
  t.assert.ok(Date.parse(first.at) <= Date.now() + 1000);
  t.assert.strictEqual(first.at, new Date(first.at).toISOString());
  // Changed, it is the four parts as they are now said: one left out is
  // empty again. Where nobody is said to have changed it, it stays whose
  // it was.
  store.act({
    ...write,
    memo: {
      state: "The sweep ran at four widths.",
      changed: "Width 128 was added.",
      next: "Rerun seed 3.",
    },
  });
  t.assert.deepStrictEqual(plan().memo, {
    state: "The sweep ran at four widths.",
    changed: "Width 128 was added.",
    blockers: "",
    next: "Rerun seed 3.",
    by: "Noor Haddad",
    at: plan().memo.at,
  });
  t.assert.ok(plan().memo.at >= first.at);
  store.act({...write, memo: plan().memo, by: ""});
  t.assert.strictEqual(plan().memo.by, "Noor Haddad");
  // Changed by someone else, it says so.
  store.act({
    ...write,
    memo: {state: "All four widths hold.", blockers: "Seed 3."},
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(
    [
      plan().memo.state,
      plan().memo.changed,
      plan().memo.blockers,
      plan().memo.by,
    ],
    ["All four widths hold.", "", "Seed 3.", "Ada Park"],
  );
  // A part is no longer than two thousand letters, and a memo is of a
  // meeting there is.
  t.assert.throws(
    () =>
      store.act({...write, memo: {state: "x".repeat(2001)}, by: "Ada Park"}),
    Error,
  );
  t.assert.throws(() => store.act({...write, memo: "All is well"}), Error);
  t.assert.throws(() => store.act({...write, by: "Ada Park"}), Error);
  t.assert.throws(
    () =>
      store.act({
        ...write,
        id: crypto.randomUUID(),
        memo: {state: "Lost"},
        by: "Ada Park",
      }),
    /Meeting not found\./v,
  );
  t.assert.strictEqual(plan().memo.state, "All four widths hold.");
  store.act({...write, memo: {next: "y".repeat(2000)}, by: "Ada Park"});
  t.assert.strictEqual(plan().memo.next.length, 2000);

  // Taken away, there is none; taken away again, there is still none. One
  // written after that is whose writes it: nobody's, where nobody is said.
  store.act({...write, memo: null, by: "Ada Park"});
  t.assert.strictEqual(plan().memo, null);
  store.act({...write, memo: null});
  t.assert.strictEqual(plan().memo, null);
  store.act({...write, memo: {state: "Anew."}});
  t.assert.deepStrictEqual([plan().memo.state, plan().memo.by], ["Anew.", ""]);
  // The other meetings of the series have none of it.
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).memo === null),
    [true, false, true, true],
  );

  // It is due a day before the checkpoint starts, as its own time zone
  // says that: here 15:30 in Amsterdam, which in January is 14:30 UTC.
  t.assert.strictEqual(
    memoDue(plan()).toISOString(),
    "2027-01-11T14:30:00.000Z",
  );
  t.assert.strictEqual(
    planTimes(plan()).start.getTime() - memoDue(plan()).getTime(),
    24 * 3_600_000,
  );
  // Over the turn of the clocks it is 24 hours before, not the same time
  // of the day before.
  const moved = {
    type: "save-plan",
    id,
    title: "Sprint sync",
    minutes: 45,
    zone: "Europe/Amsterdam",
  };
  store.act({...moved, date: "2027-03-28", time: "15:30"});
  t.assert.strictEqual(
    memoDue(plan()).toISOString(),
    "2027-03-27T13:30:00.000Z",
  );
  // Only a checkpoint has a memo that is due, and only one with a day and
  // a time.
  t.assert.strictEqual(memoDue(plan(kickoff)), undefined);
  t.assert.strictEqual(memoDue(plan(roundoff)), undefined);
  store.act({...moved, date: "2027-01-12", time: null});
  t.assert.strictEqual(memoDue(plan()), undefined);
  store.act({...moved, date: null, time: null});
  t.assert.strictEqual(memoDue(plan()), undefined);
  store.act({...moved, date: "2027-01-12", time: "15:30", planType: "plain"});
  t.assert.strictEqual(memoDue(plan()), undefined);
  store.act({
    ...moved,
    date: "2027-01-12",
    time: "15:30",
    planType: "checkpoint",
  });
  t.assert.strictEqual(
    memoDue(plan()).toISOString(),
    "2027-01-11T14:30:00.000Z",
  );
  const loose = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: null,
      planType: "checkpoint",
    })
    .plans.at(-1);
  t.assert.strictEqual(memoDue(loose), undefined);

  // That its people were reminded is kept with when; the memo is as it
  // was, and so are the other meetings.
  const before = Date.now();
  store.act({type: "plan-reminded", id});
  const {reminded} = plan();
  t.assert.ok(Date.parse(reminded) >= before - 1000);
  t.assert.ok(Date.parse(reminded) <= Date.now() + 1000);
  t.assert.strictEqual(reminded, new Date(reminded).toISOString());
  t.assert.strictEqual(plan().memo.state, "Anew.");
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).reminded === ""),
    [true, false, true, true],
  );
  t.assert.throws(
    () => store.act({type: "plan-reminded", id: crypto.randomUUID()}),
    /Meeting not found\./v,
  );
  // A memo written or taken away after that leaves it said.
  store.act({...write, memo: null});
  t.assert.deepStrictEqual([plan().memo, plan().reminded], [null, reminded]);
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("the reminder of a memo that waits in Zulip is noted on its meeting: who scheduled it, for when, and Zulip's number of each message; and that none waits any more", async (t) => {
  const {store, library} = await fixture(t);
  const {ids} = signedInSprint(store);
  const [, id] = ids;
  const plan = (which = id) =>
    store.read().plans.find((one) => one.id === which);
  // No meeting starts out with one.
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).scheduled),
    [null, null, null, null],
  );

  // Noted, it is kept as it was said: the Zulip number of whoever's
  // account the messages wait in, the moment they are for, and for each
  // person written to the number Zulip gave their message.
  const scheduled = {
    by: 11,
    at: memoDue(plan()).toISOString(),
    ids: [
      {to: 12, id: 7001},
      {to: 13, id: 7002},
    ],
  };
  t.assert.strictEqual(scheduled.at, "2027-01-11T14:30:00.000Z");
  const before = plan();
  store.act({type: "plan-scheduled", id, scheduled});
  t.assert.deepStrictEqual(plan().scheduled, scheduled);
  // Nothing else of the meeting changes with it: its people are not
  // thereby reminded. Nor does any other meeting.
  t.assert.deepStrictEqual({...plan(), scheduled: null}, before);
  t.assert.strictEqual(plan().reminded, "");
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).scheduled === null),
    [true, false, true, true],
  );
  // It is kept with the library.
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
  t.assert.deepStrictEqual(
    new SriStore(library).read().plans.find((one) => one.id === id).scheduled,
    scheduled,
  );

  // Said again, the later one stands: other people, at another moment.
  const moved = {
    by: 11,
    at: "2027-01-12T09:00:00.000Z",
    ids: [{to: 12, id: 8}],
  };
  store.act({type: "plan-scheduled", id, scheduled: moved});
  t.assert.deepStrictEqual(plan().scheduled, moved);
  // That its people were reminded leaves it as it is, and so does a memo:
  // the app takes it back in Zulip first, and then says that none waits.
  store.act({type: "plan-reminded", id});
  store.act({
    type: "plan-memo",
    id,
    memo: {state: "On track.", changed: "", blockers: "", next: ""},
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(plan().scheduled, moved);
  // With null none waits any more; what else the meeting says stays.
  const waiting = plan();
  store.act({type: "plan-scheduled", id, scheduled: null});
  t.assert.strictEqual(plan().scheduled, null);
  t.assert.deepStrictEqual(plan(), {...waiting, scheduled: null});
  t.assert.notStrictEqual(plan().reminded, "");
  store.act({type: "plan-scheduled", id, scheduled: null});
  t.assert.strictEqual(plan().scheduled, null);
  // Of a meeting there is not, and what is no such note, nothing is kept.
  const kept = JSON.stringify(store.read());
  t.assert.throws(
    () =>
      store.act({
        type: "plan-scheduled",
        id: crypto.randomUUID(),
        scheduled,
      }),
    /Meeting not found\./v,
  );
  for (const wrong of [
    undefined,
    {},
    {...scheduled, by: 0},
    {...scheduled, by: "11"},
    {...scheduled, at: undefined},
    {...scheduled, at: "x".repeat(41)},
    {...scheduled, ids: undefined},
    {...scheduled, ids: [{to: 12}]},
    {...scheduled, ids: [{to: 12, id: 0}]},
    {...scheduled, ids: [{to: 1.5, id: 7}]},
    {
      ...scheduled,
      ids: Array.from({length: 301}, (_, at) => ({to: 12, id: at + 1})),
    },
  ]) {
    t.assert.throws(
      () => store.act({type: "plan-scheduled", id, scheduled: wrong}),
      {name: "ZodError"},
      JSON.stringify(wrong),
    );
  }

  t.assert.strictEqual(JSON.stringify(store.read()), kept);
});

test("a sprint's charter is kept on its kick-off: started from what was noted there, changed, approved, and to be approved again once it is changed", async (t) => {
  const {store, library} = await fixture(t);
  const {project, ids} = signedInSprint(store);
  const [id, checkpoint, , roundoff] = ids;
  const plan = (which = id) =>
    store.read().plans.find((one) => one.id === which);
  const began = Date.now();
  const none = {
    object: "",
    hypothesis: "",
    success: "",
    deliverables: "",
    criteria: "",
  };
  const write = {type: "plan-charter", id};
  const approve = {type: "plan-charter-approve", id};
  // No meeting starts out with one, and there is nothing to approve.
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).charter),
    [null, null, null, null],
  );
  for (const one of ids) {
    t.assert.strictEqual(sprintCharter(store.read(), plan(one)), undefined);
  }

  t.assert.throws(
    () => store.act({...approve, by: "Ada Park"}),
    /There is no charter to approve yet\./v,
  );

  // What was noted under the kick-off's parts.
  const note = (title, notes) =>
    store.act({
      type: "plan-part",
      id,
      partId: plan().parts.find((part) => part.title === title).id,
      notes,
    });
  note("How the sprint is organised", "Weekly, on Tuesdays.");
  note("Object of study", "  Linear probes on the residual stream.\n");
  note("Main hypothesis for the month", "They fail above width 64.");
  note("Success criteria", "A sweep over five widths.");
  note("4-week deliverables", "A report and the sweep's code.");
  note("Week 1 to-dos", "Ada sets up the sweep.");

  // Started from the notes, each part is what was noted under the part of
  // the agenda it is named after, without the spaces around it; nothing
  // was noted under the decision criteria, so that part is empty. The day
  // of the decision meeting is that of the last meeting of the series. It
  // says who started it and when, and is not approved.
  store.act({...write, charter: none, fromNotes: true, by: "Ada Park"});
  const started = plan().charter;
  t.assert.deepStrictEqual(started, {
    object: "Linear probes on the residual stream.",
    hypothesis: "They fail above width 64.",
    success: "A sweep over five widths.",
    deliverables: "A report and the sweep's code.",
    criteria: "",
    decisionDay: "2027-01-26",
    by: "Ada Park",
    at: started.at,
    approvedBy: "",
    approvedAt: "",
  });
  t.assert.ok(Date.parse(started.at) >= began - 1000);
  t.assert.ok(Date.parse(started.at) <= Date.now() + 1000);
  // It is the kick-off's, and the sprint's: every meeting of the series
  // is held against it.
  t.assert.deepStrictEqual(
    ids.map((one) => plan(one).charter === null),
    [false, true, true, true],
  );
  for (const one of ids) {
    const found = sprintCharter(store.read(), plan(one));
    t.assert.deepStrictEqual(found.charter, started);
    t.assert.strictEqual(found.of.id, id);
  }

  // The notes it was started from are as they were.
  t.assert.strictEqual(
    plan().parts.find((part) => part.title === "Object of study").notes,
    "  Linear probes on the residual stream.\n",
  );

  // Approved, it says by whom and when.
  store.act({...approve, by: "Noor Haddad"});
  t.assert.deepStrictEqual(
    [plan().charter.approvedBy, plan().charter.approvedAt >= started.at],
    ["Noor Haddad", true],
  );
  t.assert.strictEqual(
    plan().charter.approvedAt,
    new Date(plan().charter.approvedAt).toISOString(),
  );
  t.assert.deepStrictEqual(
    {...plan().charter, approvedBy: "", approvedAt: ""},
    started,
  );

  // Changed, it is the parts as they are now said, and is to be approved
  // again; it is still whose started it, since when it was started. The
  // day of the decision meeting stays where no other is said.
  const changed = {
    ...none,
    object: "Linear probes on the residual stream.",
    hypothesis: "They fail above width 128.",
    criteria: "Continue if three of five widths hold.",
  };
  store.act({...write, charter: changed, by: "Noor Haddad"});
  t.assert.deepStrictEqual(plan().charter, {
    ...changed,
    decisionDay: "2027-01-26",
    by: "Ada Park",
    at: started.at,
    approvedBy: "",
    approvedAt: "",
  });
  // Another day for the decision meeting is a change like any other.
  store.act({...approve, by: "Ada Park"});
  t.assert.strictEqual(plan().charter.approvedBy, "Ada Park");
  store.act({
    ...write,
    charter: {...changed, decisionDay: "2027-02-02"},
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(
    [
      plan().charter.decisionDay,
      plan().charter.approvedBy,
      plan().charter.approvedAt,
    ],
    ["2027-02-02", "", ""],
  );
  // Said again as it is, it is still to be approved again.
  store.act({...approve, by: "Ada Park"});
  store.act({
    ...write,
    charter: {...changed, decisionDay: "2027-02-02"},
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(
    [plan().charter.approvedBy, plan().charter.approvedAt],
    ["", ""],
  );
  // Started from the notes once more, only the parts left empty are taken
  // from them, as they are noted by now: what the charter says stays.
  note("Decision criteria", "Stop if none of five widths holds.");
  note("Success criteria", "A sweep over six widths.");
  store.act({
    ...write,
    charter: {...changed, criteria: ""},
    fromNotes: true,
    by: "Noor Haddad",
  });
  t.assert.deepStrictEqual(
    [
      plan().charter.object,
      plan().charter.hypothesis,
      plan().charter.success,
      plan().charter.deliverables,
      plan().charter.criteria,
      plan().charter.by,
    ],
    [
      "Linear probes on the residual stream.",
      "They fail above width 128.",
      "A sweep over six widths.",
      "A report and the sweep's code.",
      "Stop if none of five widths holds.",
      "Ada Park",
    ],
  );

  // What is not a charter is refused, and what was there stays.
  const was = plan().charter;
  t.assert.throws(
    () => store.act({...write, charter: {...none, object: "x".repeat(3001)}}),
    Error,
  );
  t.assert.throws(
    () => store.act({...write, charter: {...none, decisionDay: "in a month"}}),
    Error,
  );
  t.assert.throws(() => store.act({...write}), Error);
  t.assert.throws(
    () => store.act({...write, id: crypto.randomUUID(), charter: none}),
    /Meeting not found\./v,
  );
  t.assert.throws(
    () => store.act({...approve, id: crypto.randomUUID(), by: "Ada Park"}),
    /Meeting not found\./v,
  );
  t.assert.throws(() => store.act(approve), Error);
  t.assert.deepStrictEqual(plan().charter, was);

  // Taken away, there is none, for no meeting of the series, and nothing
  // to approve.
  store.act({...write, charter: null});
  t.assert.strictEqual(plan().charter, null);
  t.assert.strictEqual(sprintCharter(store.read(), plan(roundoff)), undefined);
  t.assert.throws(
    () => store.act({...approve, by: "Ada Park"}),
    /There is no charter to approve yet\./v,
  );
  // Written without the notes, a part left empty is empty, and it is
  // whose writes it now.
  store.act({
    ...write,
    charter: {...none, success: "Five widths."},
    by: "Noor Haddad",
  });
  t.assert.deepStrictEqual(
    {...plan().charter, at: ""},
    {
      ...none,
      success: "Five widths.",
      decisionDay: "2027-01-26",
      by: "Noor Haddad",
      at: "",
      approvedBy: "",
      approvedAt: "",
    },
  );

  // A meeting of no series has a charter of its own, with no day for a
  // decision meeting unless one is said, and nothing to start it from
  // where its agenda has no such parts.
  const loose = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  store.act({
    ...write,
    id: loose.id,
    charter: {...none, object: "Seeds."},
    fromNotes: true,
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(
    {...plan(loose.id).charter, at: ""},
    {
      ...none,
      object: "Seeds.",
      decisionDay: null,
      by: "Ada Park",
      at: "",
      approvedBy: "",
      approvedAt: "",
    },
  );
  t.assert.strictEqual(
    sprintCharter(store.read(), plan(loose.id)).of.id,
    loose.id,
  );
  // The sprint's own is not that one, nor the other way about.
  t.assert.strictEqual(
    sprintCharter(store.read(), plan(checkpoint)).charter.success,
    "Five widths.",
  );
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("saying yes to a charter Muse proposed sets it on the kick-off of the series, approved by whoever said yes", async (t) => {
  const {store, library} = await fixture(t);
  const {project, ids} = signedInSprint(store);
  const [kickoff, checkpoint, later, roundoff] = ids;
  const plan = (which) => store.read().plans.find((one) => one.id === which);
  const began = Date.now();
  const none = {
    object: "",
    hypothesis: "",
    success: "",
    deliverables: "",
    criteria: "",
  };
  const fields = {
    object: "Linear probes.",
    hypothesis: "They fail above width 64.",
    success: "A sweep over five widths.",
    deliverables: "",
    criteria: "Continue if three of five hold.",
  };
  // A draft of one charter card on a meeting.
  const draft = (id, more) => {
    const card = {id: crypto.randomUUID(), kind: "charter", ...more};
    store.act({
      type: "plan-follow",
      id,
      follow: {by: "Ada Park", from: "notes typed in by hand", cards: [card]},
    });
    return card;
  };

  const yes = (id, card, by) =>
    store.act({type: "follow-accept", id, cardId: card.id, by});
  const cardNow = (id, card) =>
    plan(id).follow.cards.find((one) => one.id === card.id);
  const charters = () => ids.map((id) => plan(id).charter?.object ?? null);

  // A charter with nothing in any of its parts cannot be said yes to,
  // whatever day it names.
  const empty = draft(checkpoint, {
    fields: {...none, success: " \n "},
    date: "2027-01-26",
  });
  t.assert.throws(
    () => yes(checkpoint, empty, "Ada Park"),
    /There is nothing in it to say yes to\./v,
  );
  t.assert.strictEqual(cardNow(checkpoint, empty).state, "proposed");
  t.assert.deepStrictEqual(charters(), [null, null, null, null]);
  // Its parts are changed before it is said yes to, and its day; it needs
  // no words of its own for that.
  store.act({
    type: "follow-card",
    id: checkpoint,
    cardId: empty.id,
    fields,
    text: "",
    date: "2027-01-26",
  });
  t.assert.deepStrictEqual(cardNow(checkpoint, empty), {
    ...blankCard,
    id: empty.id,
    kind: "charter",
    fields,
    date: "2027-01-26",
  });
  // A part left out when it is changed is empty.
  store.act({
    type: "follow-card",
    id: checkpoint,
    cardId: empty.id,
    fields: {object: "Linear probes."},
  });
  t.assert.deepStrictEqual(cardNow(checkpoint, empty).fields, {
    ...none,
    object: "Linear probes.",
  });
  store.act({type: "follow-card", id: checkpoint, cardId: empty.id, fields});

  // Said yes to on a checkpoint, it is the charter of the series' kick-off:
  // the card's parts and its day, written by whoever had it drafted, as the
  // draft says, and approved by whoever said yes. The card says which
  // meeting holds it.
  yes(checkpoint, empty, "Noor Haddad");
  const set = plan(kickoff).charter;
  t.assert.deepStrictEqual(set, {
    ...fields,
    decisionDay: "2027-01-26",
    by: "Ada Park",
    at: set.at,
    approvedBy: "Noor Haddad",
    approvedAt: set.at,
  });
  t.assert.ok(Date.parse(set.at) >= began - 1000);
  t.assert.deepStrictEqual(charters(), ["Linear probes.", null, null, null]);
  t.assert.deepStrictEqual(
    [
      cardNow(checkpoint, empty).state,
      cardNow(checkpoint, empty).decidedBy,
      cardNow(checkpoint, empty).made,
    ],
    ["accepted", "Noor Haddad", kickoff],
  );
  // Said yes to again, by whoever, nothing is set a second time: not even
  // after someone changed the charter by hand, which is then still to be
  // approved again.
  yes(checkpoint, empty, "Ada Park");
  t.assert.deepStrictEqual(plan(kickoff).charter, set);
  store.act({
    type: "plan-charter",
    id: kickoff,
    charter: {...fields, object: "Linear probes, by hand."},
    by: "Noor Haddad",
  });
  yes(checkpoint, empty, "Ada Park");
  // (It still says who had it drafted, not who changed it since.)
  t.assert.deepStrictEqual(
    [
      plan(kickoff).charter.object,
      plan(kickoff).charter.approvedBy,
      plan(kickoff).charter.by,
    ],
    ["Linear probes, by hand.", "", "Ada Park"],
  );

  // Another one, said yes to on the round-off, is set on the charter the
  // kick-off has: what it says of a part takes the place of what was there,
  // a part it says nothing of stays as it was, and so does the day of the
  // decision meeting where it names none. It is approved again.
  const second = draft(roundoff, {
    fields: {...none, object: "Second.", success: " \n "},
  });
  yes(roundoff, second, "Ada Park");
  t.assert.deepStrictEqual(
    {...plan(kickoff).charter, at: "", approvedAt: ""},
    {
      ...fields,
      object: "Second.",
      decisionDay: "2027-01-26",
      by: "Ada Park",
      at: "",
      approvedBy: "Ada Park",
      approvedAt: "",
    },
  );
  // With a day of its own, that is the day.
  const dated = draft(roundoff, {
    fields: {...none, deliverables: "A report."},
    date: "2027-02-02",
  });
  yes(roundoff, dated, "Noor Haddad");
  t.assert.deepStrictEqual(
    [
      plan(kickoff).charter.object,
      plan(kickoff).charter.deliverables,
      plan(kickoff).charter.decisionDay,
      plan(kickoff).charter.approvedBy,
    ],
    ["Second.", "A report.", "2027-02-02", "Noor Haddad"],
  );
  t.assert.strictEqual(cardNow(roundoff, dated).made, kickoff);
  t.assert.strictEqual(cardNow(roundoff, second).made, kickoff);
  t.assert.deepStrictEqual(charters(), ["Second.", null, null, null]);

  // Where another meeting of the series holds the charter and the
  // kick-off has none, it is set on that one: a series has one charter.
  store.act({type: "plan-charter", id: kickoff, charter: null});
  store.act({
    type: "plan-charter",
    id: later,
    charter: {...none, object: "On a checkpoint."},
    by: "Ada Park",
  });
  const third = draft(kickoff, {fields: {...none, object: "Third."}});
  yes(kickoff, third, "Ada Park");
  t.assert.deepStrictEqual(charters(), [null, null, "Third.", null]);
  t.assert.strictEqual(cardNow(kickoff, third).made, later);
  t.assert.strictEqual(sprintCharter(store.read(), plan(kickoff)).of.id, later);
  // Of two that have one, it is the first of the series.
  store.act({
    type: "plan-charter",
    id: roundoff,
    charter: {...none, object: "On the round-off."},
    by: "Ada Park",
  });
  const fourth = draft(checkpoint, {fields: {...none, object: "Fourth."}});
  yes(checkpoint, fourth, "Ada Park");
  t.assert.deepStrictEqual(charters(), [
    null,
    null,
    "Fourth.",
    "On the round-off.",
  ]);
  t.assert.strictEqual(cardNow(checkpoint, fourth).made, later);

  // A series with no kick-off keeps it on its first meeting.
  store.act({type: "plan-charter", id: later, charter: null});
  store.act({type: "plan-charter", id: roundoff, charter: null});
  store.act({type: "delete-plan", id: kickoff});
  const fifth = draft(roundoff, {fields: {...none, object: "Fifth."}});
  yes(roundoff, fifth, "Noor Haddad");
  t.assert.deepStrictEqual(
    [checkpoint, later, roundoff].map((id) => plan(id).charter?.object ?? null),
    ["Fifth.", null, null],
  );
  t.assert.strictEqual(cardNow(roundoff, fifth).made, checkpoint);

  // A meeting of no series keeps it itself.
  const loose = store
    .act({type: "plan-meeting", projectId: project.id, questionId: null})
    .plans.at(-1);
  const sixth = draft(loose.id, {
    fields: {...none, criteria: "Sixth."},
    date: "2027-03-01",
  });
  yes(loose.id, sixth, "Ada Park");
  t.assert.deepStrictEqual(
    [
      plan(loose.id).charter.criteria,
      plan(loose.id).charter.decisionDay,
      plan(loose.id).charter.approvedBy,
      cardNow(loose.id, sixth).made,
    ],
    ["Sixth.", "2027-03-01", "Ada Park", loose.id],
  );
  t.assert.strictEqual(plan(checkpoint).charter.object, "Fifth.");
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("saying yes to where a to-do stands changes it as on the meeting's page; a to-do Muse proposed is due by its day", async (t) => {
  const {store, library} = await fixture(t);
  const {project, elsewhere, noor, id} = heldMeeting(store);
  const now = () => store.read().plans.find((one) => one.id === id);
  const began = Date.now();
  const add = (text, more = {}) =>
    store
      .act({type: "add-task", projectId: project.id, text, ...more})
      .projects[0].tasks.at(-1);
  const sweep = add("Rerun the sweep", {due: "2027-01-08", ownerId: noor.id});
  const report = add("Write the report", {due: "2027-01-15"});
  const plots = add("Tidy the plots");
  const seeds = add("List the seeds", {due: "2027-01-10"});
  const bare = add("Ask for a GPU");
  const gone = add("Book a room");
  const foreign = store
    .act({type: "add-task", projectId: elsewhere.id, text: "Not ours"})
    .projects[1].tasks.at(-1);
  const step = (one) =>
    store.read().projects[0].tasks.find((each) => each.id === one.id);
  const said = (one) => step(one).history.map(({at: _, ...entry}) => entry);
  const card = (kind, more = {}) => ({id: crypto.randomUUID(), kind, ...more});
  const status = (one, how, more = {}) =>
    card("status", {stepId: one.id, status: how, ...more});

  const done = status(sweep, "done", {
    // Words and a day that are not a renegotiation's are not the step's.
    text: "Not its new words",
    date: "2027-03-01",
    source: "Noor: the sweep is through.",
  });
  const renegotiated = status(report, "renegotiated", {
    text: "  Write the report, without the appendix ",
    date: "2027-01-22",
  });
  const atRisk = status(plots, "risk");
  const dayOnly = status(seeds, "renegotiated", {date: "2027-01-17"});
  const marked = status(bare, "renegotiated");
  const long = status(plots, "renegotiated", {text: "z".repeat(300)});
  const lost = status(gone, "done");
  const notOurs = status(foreign, "done");
  const noStep = card("status", {status: "done", text: "Something is done"});
  const noStatus = card("status", {stepId: sweep.id, text: "Somehow"});
  const todo = card("todo", {
    text: "Rerun seed 3",
    owner: "Noor Haddad",
    date: "2027-01-19",
  });
  const todoNoDay = card("todo", {text: "Tidy up"});
  const cards = [
    done,
    renegotiated,
    atRisk,
    dayOnly,
    marked,
    long,
    lost,
    notOurs,
    noStep,
    noStatus,
    todo,
    todoNoDay,
  ];
  store.act({
    type: "plan-follow",
    id,
    follow: {by: "Ada Park", from: "notes typed in by hand", cards},
  });
  const yes = (one, by = "Ada Park") =>
    store.act({type: "follow-accept", id, cardId: one.id, by});
  const cardNow = (one) =>
    now().follow.cards.find((each) => each.id === one.id);
  const open = (one) =>
    t.assert.deepStrictEqual(
      [cardNow(one).state, cardNow(one).decidedBy, cardNow(one).made],
      ["proposed", "", ""],
    );
  const entry = (how, more = {}) => ({
    by: "Ada Park",
    status: how,
    planId: id,
    text: "",
    due: null,
    ...more,
  });
  // A card of this kind is kept with the step it is about and where that
  // would stand; the draft itself changes nothing.
  t.assert.deepStrictEqual(cardNow(done), {
    ...blankCard,
    id: done.id,
    kind: "status",
    stepId: sweep.id,
    status: "done",
    text: "Not its new words",
    date: "2027-03-01",
    source: "Noor: the sweep is through.",
  });
  t.assert.deepStrictEqual(
    store.read().projects[0].tasks.map((one) => [one.status, one.history]),
    Array.from({length: 6}, () => ["open", []]),
  );

  // Done: it is, and ticked, set by whoever said yes, at this meeting; its
  // words and its day are as they were. The card says which step it set.
  yes(done, "Noor Haddad");
  t.assert.deepStrictEqual(step(sweep), {
    ...sweep,
    done: true,
    status: "done",
    history: step(sweep).history,
  });
  t.assert.deepStrictEqual(said(sweep), [entry("done", {by: "Noor Haddad"})]);
  t.assert.ok(Date.parse(step(sweep).history[0].at) >= began - 1000);
  t.assert.deepStrictEqual(
    [cardNow(done).state, cardNow(done).decidedBy, cardNow(done).made],
    ["accepted", "Noor Haddad", sweep.id],
  );

  // Renegotiated: it gets the card's words, without the spaces around
  // them, and its day; what it said and when it was due go into its
  // history.
  yes(renegotiated);
  t.assert.deepStrictEqual(
    [
      step(report).text,
      step(report).due,
      step(report).status,
      step(report).done,
    ],
    [
      "Write the report, without the appendix",
      "2027-01-22",
      "renegotiated",
      false,
    ],
  );
  t.assert.deepStrictEqual(said(report), [
    entry("renegotiated", {text: "Write the report", due: "2027-01-15"}),
  ]);
  t.assert.strictEqual(cardNow(renegotiated).made, report.id);
  // Of its day alone, it keeps its words; with neither new words nor a new
  // day, it is marked so and nothing is kept from before.
  yes(dayOnly);
  t.assert.deepStrictEqual(
    [step(seeds).text, step(seeds).due, step(seeds).status],
    ["List the seeds", "2027-01-17", "renegotiated"],
  );
  t.assert.deepStrictEqual(said(seeds), [
    entry("renegotiated", {text: "List the seeds", due: "2027-01-10"}),
  ]);
  yes(marked);
  t.assert.deepStrictEqual(
    [step(bare).text, step(bare).due, step(bare).status],
    ["Ask for a GPU", null, "renegotiated"],
  );
  t.assert.deepStrictEqual(said(bare), [entry("renegotiated")]);
  // At risk: it is, and nothing else of it changes.
  yes(atRisk);
  t.assert.deepStrictEqual(step(plots), {
    ...plots,
    status: "risk",
    history: step(plots).history,
  });
  t.assert.deepStrictEqual(said(plots), [entry("risk")]);
  // New words are no longer than a to-do's.
  yes(long, "Noor Haddad");
  t.assert.strictEqual(step(plots).text, "z".repeat(240));
  t.assert.deepStrictEqual(said(plots), [
    entry("risk"),
    entry("renegotiated", {by: "Noor Haddad", text: "Tidy the plots"}),
  ]);

  // A to-do that is gone, or is another project's, is not changed, and
  // the card stays open.
  store.act({type: "delete-task", projectId: project.id, id: gone.id});
  for (const one of [lost, notOurs]) {
    t.assert.throws(
      () => yes(one),
      /That to-do is not this project's any more\./v,
    );
    open(one);
  }

  t.assert.deepStrictEqual(
    [store.read().projects[1].tasks[0].status, foreign.status],
    ["open", "open"],
  );
  // Without the step it is about, or without where that would stand, there
  // is nothing to say yes to, whatever its words.
  for (const one of [noStep, noStatus]) {
    t.assert.throws(() => yes(one), /There is nothing in it to say yes to\./v);
    open(one);
  }

  // Its words may be taken away before that, which a to-do's may not.
  const change = {type: "follow-card", id};
  store.act({...change, cardId: noStatus.id, text: ""});
  t.assert.strictEqual(cardNow(noStatus).text, "");
  store.act({...change, cardId: noStatus.id, text: " \n "});
  for (const one of [todo, todoNoDay]) {
    t.assert.throws(
      () => store.act({...change, cardId: one.id, text: " \n "}),
      /Say what it is, or say no to it\./v,
    );
  }

  t.assert.strictEqual(cardNow(todo).text, "Rerun seed 3");

  // A to-do is due by the day its card says, or by none; the day is
  // changed on the card before it is said yes to.
  yes(todo);
  t.assert.deepStrictEqual(step({id: cardNow(todo).made}), {
    id: todo.id,
    text: "Rerun seed 3",
    done: false,
    ownerId: noor.id,
    planId: id,
    due: "2027-01-19",
    status: "open",
    history: [],
  });
  store.act({...change, cardId: todoNoDay.id, date: "2027-02-02"});
  store.act({...change, cardId: todoNoDay.id, date: null});
  yes(todoNoDay);
  t.assert.deepStrictEqual(
    [step(todoNoDay).text, step(todoNoDay).due, step(todoNoDay).planId],
    ["Tidy up", null, id],
  );

  // Said yes to again, by whoever, nothing is set a second time: not even
  // where someone has changed the step by hand since.
  const set = {type: "set-task", projectId: project.id};
  store.act({...set, id: sweep.id, done: false, by: "Ada Park"});
  store.act({...set, id: report.id, text: "Write it", due: null});
  const once = JSON.stringify(store.read().projects);
  for (const one of [done, renegotiated, atRisk, dayOnly, marked, long, todo]) {
    yes(one, "Sam Okafor");
  }

  t.assert.strictEqual(JSON.stringify(store.read().projects), once);
  t.assert.deepStrictEqual(
    [step(sweep).status, step(report).text, cardNow(done).decidedBy],
    ["open", "Write it", "Noor Haddad"],
  );
  t.assert.strictEqual(store.read().projects[0].tasks.length, 7);
  // What was said yes to is not changed any more.
  t.assert.throws(
    () => store.act({...change, cardId: done.id, text: ""}),
    /That was said yes to already\./v,
  );
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("that a draft is there is said in the meeting's thread once for each draft", async (t) => {
  const {store, library} = await fixture(t);
  const {id} = heldMeeting(store);
  const now = () => store.read().plans.find((one) => one.id === id);
  const todo = {id: crypto.randomUUID(), kind: "todo", text: "Rerun the sweep"};
  const follow = {by: "Ada Park", from: "notes typed in by hand"};
  // A meeting with no draft has nothing that was said, and stays so.
  store.act({type: "follow-announced", id});
  t.assert.strictEqual(now().follow, null);
  t.assert.throws(
    () => store.act({type: "follow-announced", id: crypto.randomUUID()}),
    /Meeting not found\./v,
  );

  // A draft starts out not said; once it was said, that is kept, whatever
  // becomes of its cards.
  store.act({type: "plan-follow", id, follow: {...follow, cards: [todo]}});
  const {draftedAt} = now().follow;
  t.assert.deepStrictEqual(now().follow, {
    draftedAt,
    ...follow,
    cards: [{...blankCard, ...todo}],
    announced: false,
  });
  store.act({type: "follow-announced", id});
  t.assert.deepStrictEqual(now().follow, {
    draftedAt,
    ...follow,
    cards: [{...blankCard, ...todo}],
    announced: true,
  });
  store.act({type: "follow-announced", id});
  store.act({type: "follow-card", id, cardId: todo.id, text: "Rerun it"});
  store.act({type: "follow-accept", id, cardId: todo.id, by: "Ada Park"});
  t.assert.strictEqual(now().follow.announced, true);
  t.assert.deepStrictEqual(
    new SriStore(library).read().plans.find((one) => one.id === id).follow,
    now().follow,
  );

  // Drafted again, there is a draft that was not said yet, though what was
  // said yes to stays in it.
  const next = {id: crypto.randomUUID(), kind: "decision", text: "Drop 16."};
  store.act({type: "plan-follow", id, follow: {...follow, cards: [next]}});
  t.assert.deepStrictEqual(
    [now().follow.announced, now().follow.cards.map((one) => one.id)],
    [false, [todo.id, next.id]],
  );
});

test("an event that is in Google Calendar already becomes a meeting, and one that repeats a series; nobody is put in it who was not invited", async (t) => {
  const {store, library} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  const [project] = store.read().projects;
  const occurrence = (eventId, date, more = {}) => ({
    id: eventId,
    date,
    time: "15:30",
    zone: "Europe/Amsterdam",
    minutes: 45,
    url: `https://calendar.google.com/event?eid=${eventId}`,
    meet: "https://meet.google.com/abc-defg-hij",
    ...more,
  });
  const link = {type: "plan-link", projectId: project.id};
  const plans = () => store.read().plans;
  const began = Date.now();

  // Before Zulip has said who is signed in, an event of one's own becomes
  // a meeting that is nobody's, with nobody in it: nobody is made up for
  // an address.
  store.act({
    ...link,
    title: "Before sign-in",
    mine: true,
    organiser: "ada@iliad.ac",
    people: ["ada@iliad.ac"],
    occurrences: [occurrence("early", "2027-01-04")],
  });
  t.assert.deepStrictEqual(
    [
      plans()[0].ownerId,
      plans()[0].people,
      plans()[0].event.by,
      plans()[0].event.foreign,
    ],
    [null, [], null, false],
  );
  t.assert.deepStrictEqual(store.read().people, []);

  store.act(signedIn);
  const [ada, noor] = store.read().people;
  // Sam is known by name, with a Google account elsewhere; Kim has none.
  store.act({type: "add-member", id: project.id, name: "Sam Okafor"});
  store.act({type: "add-member", id: project.id, name: "Kim Lee"});
  const sam = personNamed(store.read(), "Sam Okafor");
  store.act({
    type: "link-google",
    personId: sam.id,
    google: "sam@elsewhere.org",
  });

  // One event of one's own: a plain meeting of no series, named as the
  // event, on its day at its time in its zone and as long, whose the
  // person's own. In it are those invited whose Google account the library
  // knows, however the address is written; it keeps the event with every
  // address that was invited, as it was given, and says that it is in
  // this person's calendar and not someone else's.
  const people = ["Ada@Iliad.ac", "sam@elsewhere.org", "stranger@example.org"];
  store.act({
    ...link,
    title: "Widths",
    mine: true,
    organiser: "ada@iliad.ac",
    // The repeating event it would be of means nothing for one meeting.
    master: "rec0",
    people,
    occurrences: [occurrence("ev1", "2027-01-12")],
  });
  t.assert.strictEqual(plans().length, 2);
  const {createdAt, ...single} = plans().at(-1);
  t.assert.deepStrictEqual(single, {
    id: single.id,
    projectId: project.id,
    title: "Widths",
    date: "2027-01-12",
    time: "15:30",
    zone: "Europe/Amsterdam",
    minutes: 45,
    people: [
      {personId: ada.id, role: ""},
      {personId: sam.id, role: ""},
    ],
    guests: ["stranger@example.org"],
    items: [],
    type: "plain",
    objectives: "",
    place: "",
    parts: [],
    decision: "",
    series: null,
    reading: [],
    held: false,
    ownerId: ada.id,
    summary: "",
    decisions: [],
    memo: null,
    reminded: "",
    scheduled: null,
    charter: null,
    follow: null,
    thread: "",
    event: {
      id: "ev1",
      url: "https://calendar.google.com/event?eid=ev1",
      meet: "https://meet.google.com/abc-defg-hij",
      invited: people,
      sentAt: single.event.sentAt,
      by: ada.id,
      master: "",
      organiser: "ada@iliad.ac",
      foreign: false,
    },
  });
  t.assert.ok(Date.parse(createdAt) >= began - 1000);
  t.assert.ok(Date.parse(single.event.sentAt) >= began - 1000);

  // An event is one meeting: linked again, in whatever project, it is
  // refused and nothing is made.
  t.assert.throws(
    () =>
      store.act({
        ...link,
        title: "Widths, again",
        mine: true,
        people,
        occurrences: [occurrence("ev1", "2027-01-12")],
      }),
    /That event is linked to a meeting already\./v,
  );
  t.assert.strictEqual(plans().length, 2);

  // An event of someone else's that repeats: a series, one meeting for
  // each occurrence in the order of their days, however they were given;
  // the first its kick-off, the last its round-off and those between its
  // checkpoints, each with the parts of its type. They are as many weeks
  // apart as the first two. The series is whose the event is, if the
  // library knows them by their Google account, however that is written.
  const days = ["2027-02-02", "2027-02-16", "2027-03-02", "2027-03-16"];
  store.act({
    ...link,
    title: "Sprint sync",
    mine: false,
    organiser: "Noor@Iliad.AC",
    master: "rec1",
    people: ["noor@iliad.ac", "ada@iliad.ac", "kim@example.org"],
    occurrences: [3, 0, 2, 1].map((at) =>
      occurrence(`rec1_${at}`, days[at], {
        url: `https://calendar.google.com/event?eid=rec1_${at}`,
      }),
    ),
  });
  t.assert.strictEqual(plans().length, 6);
  const series = plans().slice(2);
  t.assert.deepStrictEqual(
    series.map((one) => [one.type, one.date, one.series.slot, one.event.id]),
    [
      ["kickoff", "2027-02-02", "2027-02-02", "rec1_0"],
      ["checkpoint", "2027-02-16", "2027-02-16", "rec1_1"],
      ["checkpoint", "2027-03-02", "2027-03-02", "rec1_2"],
      ["roundoff", "2027-03-16", "2027-03-16", "rec1_3"],
    ],
  );
  t.assert.strictEqual(new Set(series.map((one) => one.series.id)).size, 1);
  t.assert.strictEqual(new Set(series.map((one) => one.id)).size, 4);
  t.assert.deepStrictEqual(
    seriesOf(store.read(), series[2]).map((one) => one.id),
    series.map((one) => one.id),
  );
  const partIds = series.flatMap((one) => one.parts.map((part) => part.id));
  t.assert.strictEqual(new Set(partIds).size, partIds.length);
  for (const [at, one] of series.entries()) {
    t.assert.deepStrictEqual(
      [
        one.projectId,
        one.title,
        one.time,
        one.zone,
        one.minutes,
        one.series.weeks,
        one.ownerId,
        one.held,
        one.guests,
        one.items,
      ],
      [
        project.id,
        "Sprint sync",
        "15:30",
        "Europe/Amsterdam",
        45,
        2,
        noor.id,
        false,
        // Whoever is invited and not known to the library stays invited,
        // as a guest by their address.
        ["kim@example.org"],
        [],
      ],
    );
    // Those invited whom the library knows, in the library's order; each
    // meeting has people of its own.
    t.assert.deepStrictEqual(one.people, [
      {personId: ada.id, role: ""},
      {personId: noor.id, role: ""},
    ]);
    t.assert.deepStrictEqual(
      one.parts.map((part) => [
        part.kind,
        part.title,
        part.minutes,
        part.notes,
      ]),
      planTemplate(one.type).map((part) => [
        part.kind,
        part.title,
        part.minutes,
        "",
      ]),
    );
    // Its event is the occurrence, of the repeating event, in the
    // calendar of whose it is: someone else's.
    t.assert.deepStrictEqual(one.event, {
      id: `rec1_${at}`,
      url: `https://calendar.google.com/event?eid=rec1_${at}`,
      meet: "https://meet.google.com/abc-defg-hij",
      invited: ["noor@iliad.ac", "ada@iliad.ac", "kim@example.org"],
      sentAt: one.event.sentAt,
      by: noor.id,
      master: "rec1",
      organiser: "Noor@Iliad.AC",
      foreign: true,
    });
  }

  store.act({
    type: "plan-role",
    id: series[0].id,
    personId: ada.id,
    role: "Lead",
  });
  t.assert.deepStrictEqual(
    plans()
      .slice(2)
      .map((one) => one.people[0].role),
    ["Lead", "", "", ""],
  );

  // Occurrences that are meetings already are left out, and the rest are
  // a series of their own: here two, a kick-off and a round-off, three
  // weeks apart. Its organiser is nobody the library knows, so the series
  // is nobody's.
  store.act({
    ...link,
    title: "Sprint sync",
    mine: false,
    organiser: "someone@example.org",
    master: "rec1",
    people: ["someone@example.org"],
    occurrences: [
      occurrence("rec1_3", "2027-03-16"),
      occurrence("rec1_5", "2027-04-20"),
      occurrence("rec1_0", "2027-02-02"),
      occurrence("rec1_4", "2027-03-30"),
    ],
  });
  t.assert.strictEqual(plans().length, 8);
  const more = plans().slice(6);
  t.assert.deepStrictEqual(
    more.map((one) => [
      one.type,
      one.date,
      one.series.weeks,
      one.event.id,
      one.event.master,
      one.ownerId,
      one.event.by,
      one.event.foreign,
      one.event.organiser,
      one.people,
    ]),
    [
      [
        "kickoff",
        "2027-03-30",
        3,
        "rec1_4",
        "rec1",
        null,
        null,
        true,
        "someone@example.org",
        [],
      ],
      [
        "roundoff",
        "2027-04-20",
        3,
        "rec1_5",
        "rec1",
        null,
        null,
        true,
        "someone@example.org",
        [],
      ],
    ],
  );
  t.assert.strictEqual(more[0].series.id, more[1].series.id);
  t.assert.notStrictEqual(more[0].series.id, series[0].series.id);
  // One occurrence left of a repeating event is a meeting of no series.
  store.act({
    ...link,
    title: "Sprint sync",
    mine: true,
    master: "rec1",
    occurrences: [
      occurrence("rec1_5", "2027-04-20"),
      occurrence("rec1_6", "2027-05-04"),
    ],
  });
  t.assert.deepStrictEqual(
    [
      plans().length,
      plans().at(-1).type,
      plans().at(-1).series,
      plans().at(-1).event.id,
      plans().at(-1).event.master,
      plans().at(-1).event.organiser,
      plans().at(-1).event.invited,
      plans().at(-1).ownerId,
    ],
    [9, "plain", null, "rec1_6", "", "", [], ada.id],
  );
  // With all of them linked there is nothing to make.
  t.assert.throws(
    () =>
      store.act({
        ...link,
        title: "Sprint sync",
        mine: false,
        master: "rec1",
        occurrences: [0, 1, 2, 3, 4, 5, 6].map((at) =>
          occurrence(`rec1_${at}`, "2027-06-01"),
        ),
      }),
    /That event is linked to a meeting already\./v,
  );
  t.assert.strictEqual(plans().length, 9);

  // Occurrences less than a week apart, or on one day, are a series of
  // meetings a week apart, in the order of their times; ones far apart
  // are as many weeks apart as that comes to, a year at most.
  const weeks = (title, occurrences) =>
    store
      .act({...link, title, mine: true, occurrences})
      .plans.filter((one) => one.title === title)
      .map((one) => [one.type, one.event.id, one.series.weeks]);
  t.assert.deepStrictEqual(
    weeks("Twice a day", [
      occurrence("day_b", "2027-07-01", {time: "16:00"}),
      occurrence("day_a", "2027-07-01", {time: "09:00"}),
      occurrence("day_c", "2027-07-03", {time: "09:00"}),
    ]),
    [
      ["kickoff", "day_a", 1],
      ["checkpoint", "day_b", 1],
      ["roundoff", "day_c", 1],
    ],
  );
  t.assert.deepStrictEqual(
    weeks("Every ten days", [
      occurrence("ten_a", "2027-08-01"),
      occurrence("ten_b", "2027-08-11"),
    ]),
    [
      ["kickoff", "ten_a", 1],
      ["roundoff", "ten_b", 1],
    ],
  );
  t.assert.deepStrictEqual(
    weeks("Every other year", [
      occurrence("far_a", "2027-09-01"),
      occurrence("far_b", "2029-09-01"),
    ]),
    [
      ["kickoff", "far_a", 52],
      ["roundoff", "far_b", 52],
    ],
  );

  // What is no event, or is of no project there is, is refused, and
  // nothing is made.
  const made = plans().length;
  const good = {
    ...link,
    title: "Not made",
    mine: true,
    occurrences: [occurrence("new1", "2027-10-01")],
  };
  for (const wrong of [
    {occurrences: []},
    {occurrences: [occurrence("new1", "1 October")]},
    {occurrences: [occurrence("new1", "2027-10-01", {time: "25:00"})]},
    {occurrences: [occurrence("new1", "2027-10-01", {zone: "Mars/Olympus"})]},
    {occurrences: [occurrence("new1", "2027-10-01", {minutes: 2})]},
    {occurrences: [occurrence("", "2027-10-01")]},
    {
      occurrences: Array.from({length: 61}, (_, at) =>
        occurrence(`many_${at}`, "2027-10-01"),
      ),
    },
    {title: " "},
    {mine: undefined},
    {projectId: "the probe study"},
  ]) {
    t.assert.throws(() => store.act({...good, ...wrong}), Error);
  }

  t.assert.throws(
    () => store.act({...good, projectId: crypto.randomUUID()}),
    /Project not found\./v,
  );
  t.assert.strictEqual(plans().length, made);
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("an event is linked to whatever the addresses of those invited to it look like; those the app does not know are its guests", async (t) => {
  const {store} = await fixture(t);
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const linked = (id, people) =>
    store
      .act({
        type: "plan-link",
        projectId: project.id,
        title: "Widths",
        mine: true,
        people,
        occurrences: [
          {
            id,
            date: "2027-01-12",
            time: "15:30",
            zone: "Europe/Amsterdam",
            minutes: 45,
          },
        ],
      })
      .plans.at(-1);

  // Whoever is invited and not known to the library is a guest by their
  // address: each once, however the address is written. What is no address
  // at all is nobody's; the event keeps what it was given.
  const given = [
    "Kim@Example.org",
    "kim@example.org",
    "o'brien@example.org",
    "no address",
    "two@@example.org",
    "x@y",
  ];
  const first = linked("ev1", given);
  t.assert.deepStrictEqual(first.guests, [
    "kim@example.org",
    "o'brien@example.org",
  ]);
  t.assert.deepStrictEqual([first.people, first.event.invited], [[], given]);

  // An address that Google takes and the app's own check of addresses
  // does not (a name with a letter beyond a to z, two dots in a row, an
  // ending of one letter) is no reason not to make the meeting: the event
  // is linked to all the same, with everyone who is invited to it there,
  // and the others are its guests.
  for (const [id, address] of [
    ["ev2", "jörg@example.org"],
    ["ev3", "a..b@example.org"],
    ["ev4", "sam@example.x"],
  ]) {
    const plan = linked(id, [address, "kim@example.org"]);
    t.assert.deepStrictEqual(
      [plan.event.id, plan.event.invited],
      [id, [address, "kim@example.org"]],
      address,
    );
    t.assert.ok(plan.guests.includes("kim@example.org"), address);
  }

  t.assert.strictEqual(store.read().plans.length, 4);
});

test("the meeting made of one event is of the type that was said, with that type's parts; the meetings of a series have theirs by their place, whatever was said", async (t) => {
  const {store, library} = await fixture(t);
  store.act(signedIn);
  const [ada] = store.read().people;
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const occurrence = (id, date) => ({
    id,
    date,
    time: "15:30",
    zone: "Europe/Amsterdam",
    minutes: 45,
  });
  const link = {type: "plan-link", projectId: project.id, mine: true};
  const called = (title) =>
    store.read().plans.filter((one) => one.title === title);
  // What a meeting starts out as: its type, and each part of its agenda.
  const shape = (plan) => [
    plan.type,
    plan.parts.map((part) => [part.kind, part.title, part.minutes, part.notes]),
  ];
  const startsAs = (type) => [
    type,
    planTemplate(type).map((part) => [part.kind, part.title, part.minutes, ""]),
  ];

  // One event, with a type said: one meeting of no series, of that type,
  // whose agenda starts out with the parts of the type, and which is
  // otherwise as a meeting made of an event is.
  for (const type of Object.keys(sriPlanTypes)) {
    store.act({
      ...link,
      title: `One ${type}`,
      planType: type,
      people: ["ada@iliad.ac", "stranger@example.org"],
      occurrences: [occurrence(`one_${type}`, "2027-01-12")],
    });
    const made = called(`One ${type}`);
    t.assert.strictEqual(made.length, 1, type);
    t.assert.deepStrictEqual(shape(made[0]), startsAs(type), type);
    t.assert.deepStrictEqual(
      [
        made[0].series,
        made[0].date,
        made[0].time,
        made[0].zone,
        made[0].minutes,
        made[0].people,
        made[0].guests,
        made[0].ownerId,
        made[0].event.id,
        made[0].event.master,
        made[0].event.foreign,
      ],
      [
        null,
        "2027-01-12",
        "15:30",
        "Europe/Amsterdam",
        45,
        [{personId: ada.id, role: ""}],
        ["stranger@example.org"],
        ada.id,
        `one_${type}`,
        "",
        false,
      ],
      type,
    );
  }

  // The types there are, each of which was made: the parts of the three
  // that are not plain are something, and each part is a part of its own.
  t.assert.deepStrictEqual(Object.keys(sriPlanTypes), [
    "plain",
    "kickoff",
    "checkpoint",
    "roundoff",
  ]);
  t.assert.deepStrictEqual(called("One plain")[0].parts, []);
  for (const type of ["kickoff", "checkpoint", "roundoff"]) {
    t.assert.ok(called(`One ${type}`)[0].parts.length > 0, type);
  }

  const partIds = store
    .read()
    .plans.flatMap((one) => one.parts.map((part) => part.id));
  t.assert.strictEqual(new Set(partIds).size, partIds.length);

  // With no type said it is a plain meeting, as before.
  store.act({
    ...link,
    title: "No type said",
    occurrences: [occurrence("untyped", "2027-01-13")],
  });
  t.assert.deepStrictEqual(shape(called("No type said")[0]), ["plain", []]);

  // An event that repeats: its meetings are a kick-off, checkpoints and a
  // round-off by their place, whatever type was said.
  const days = ["2027-02-02", "2027-02-09", "2027-02-16"];
  for (const [title, type, count] of [
    ["Series said to be round-offs", "roundoff", 3],
    ["Series said to be checkpoints", "checkpoint", 3],
    ["Series said to be plain", "plain", 2],
    ["Series said to be kick-offs", "kickoff", 2],
  ]) {
    store.act({
      ...link,
      title,
      planType: type,
      master: `rec_${type}`,
      occurrences: days
        .slice(0, count)
        .map((day, at) => occurrence(`rec_${type}_${at}`, day)),
    });
    const places =
      count === 3
        ? ["kickoff", "checkpoint", "roundoff"]
        : ["kickoff", "roundoff"];
    t.assert.deepStrictEqual(
      called(title).map((one) => shape(one)),
      places.map((place) => startsAs(place)),
      title,
    );
    t.assert.strictEqual(
      new Set(called(title).map((one) => one.series.id)).size,
      1,
      title,
    );
  }

  // The one occurrence of a repeating event that is not a meeting yet is
  // one event: a meeting of no series, of the type that was said.
  store.act({
    ...link,
    title: "The one that was left",
    planType: "checkpoint",
    master: "rec_roundoff",
    occurrences: [
      occurrence("rec_roundoff_2", days[2]),
      occurrence("rec_roundoff_3", "2027-02-23"),
    ],
  });
  t.assert.deepStrictEqual(
    called("The one that was left").map((one) => [
      ...shape(one),
      one.series,
      one.event.id,
      one.event.master,
    ]),
    [[...startsAs("checkpoint"), null, "rec_roundoff_3", ""]],
  );

  // What is no type is refused, and nothing is made.
  const made = store.read().plans.length;
  for (const wrong of ["retro", "Checkpoint", "", null, 2]) {
    t.assert.throws(
      () =>
        store.act({
          ...link,
          title: "Not made",
          planType: wrong,
          occurrences: [occurrence("not_made", "2027-03-01")],
        }),
      Error,
      String(wrong),
    );
  }

  t.assert.strictEqual(store.read().plans.length, made);
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("a meeting that is planned is linked to an event that is in Google Calendar already: it takes the event's day, time and length and those invited to it, and keeps the rest", async (t) => {
  const {store, library} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  const [project] = store.read().projects;
  const plan = (id) => store.read().plans.find((one) => one.id === id);
  // A meeting planned in the project, of which only its name is said.
  const planned = (title, more = {}) =>
    store
      .act({
        type: "plan-meeting",
        projectId: project.id,
        questionId: null,
        title,
        ...more,
      })
      .plans.at(-1).id;
  const occurrence = (eventId, more = {}) => ({
    id: eventId,
    date: "2027-01-12",
    time: "15:30",
    zone: "Europe/Amsterdam",
    minutes: 45,
    url: `https://calendar.google.com/event?eid=${eventId}`,
    meet: "https://meet.google.com/abc-defg-hij",
    ...more,
  });
  // Linked to an event of the person's own, unless it is said otherwise.
  const attach = (id, eventId, more = {}) =>
    store.act({
      type: "plan-attach",
      id,
      mine: true,
      organiser: "ada@iliad.ac",
      occurrence: occurrence(eventId),
      ...more,
    });
  const began = Date.now();

  // Before Zulip has said who is signed in, a meeting is nobody's, and
  // linked to an event of one's own it stays nobody's: nobody is made up.
  const early = planned("Before sign-in");
  attach(early, "early");
  t.assert.deepStrictEqual(
    [
      plan(early).ownerId,
      plan(early).people,
      plan(early).guests,
      plan(early).event.by,
      plan(early).event.foreign,
      plan(early).event.invited,
    ],
    [null, [], [], null, false, []],
  );
  t.assert.deepStrictEqual(store.read().people, []);

  store.act(signedIn);
  const [ada, noor] = store.read().people;
  // Sam is known by name, with a Google account elsewhere; Kim has none.
  store.act({type: "add-member", id: project.id, name: "Sam Okafor"});
  store.act({type: "add-member", id: project.id, name: "Kim Lee"});
  const sam = personNamed(store.read(), "Sam Okafor");
  const kim = personNamed(store.read(), "Kim Lee");
  store.act({
    type: "link-google",
    personId: sam.id,
    google: "sam@elsewhere.org",
  });

  // A checkpoint that is planned: Ada's, on a day at a time, with Ada to
  // moderate it and Kim in it, two guests by their address, a thread, a
  // question on its agenda with its goal, something noted under a part of
  // it, a summary, and a to-do that came out of it.
  const id = planned("Widths", {planType: "checkpoint"});
  store.act({
    type: "save-plan",
    id,
    title: "Widths",
    date: "2027-01-05",
    time: "10:00",
    minutes: 30,
    zone: "UTC",
  });
  store.act({type: "plan-person", id, name: "Kim Lee"});
  store.act({type: "plan-role", id, personId: ada.id, role: "Moderator"});
  for (const email of ["guest@example.org", "Old@Example.org"]) {
    store.act({type: "plan-guest", id, email, on: true});
  }

  store.act({
    type: "plan-thread",
    id,
    thread:
      "https://alignment-theory.zulipchat.com/#narrow/channel/7-probe/topic/Widths",
  });
  const question = store
    .act({
      type: "ask",
      text: "Is seed 3 special?",
      detail: "",
      projectId: project.id,
    })
    .questions.at(-1);
  store.act({type: "plan-question", id, questionId: question.id, on: true});
  store.act({
    type: "plan-item",
    id,
    questionId: question.id,
    goal: "Decide whether to rerun",
  });
  store.act({
    type: "plan-part",
    id,
    partId: plan(id).parts[0].id,
    notes: "The sweep ran over the weekend.",
  });
  store.act({type: "plan-summary", id, summary: "Seed 3 is not special."});
  store.act({
    type: "add-task",
    projectId: project.id,
    text: "Rerun the sweep",
    ownerId: ada.id,
    planId: id,
    due: "2027-01-19",
  });
  const before = plan(id);
  const libraryBefore = store.read();
  t.assert.deepStrictEqual(
    [before.ownerId, before.people, before.guests, before.event],
    [
      ada.id,
      [
        {personId: ada.id, role: "Moderator"},
        {personId: kim.id, role: ""},
      ],
      ["guest@example.org", "old@example.org"],
      null,
    ],
  );
  t.assert.deepStrictEqual(
    [before.items.length, before.parts.length > 0, before.parts[0].notes],
    [1, true, "The sweep ran over the weekend."],
  );

  // Linked to an event of Ada's own: the meeting is on the event's day, at
  // its time in its zone, and as long. Those invited whose Google account
  // the library knows, however the address is written, are put in it
  // behind those it had, each once: Ada was in it and stays what she was
  // there as, and Kim stays in it, who is not invited. Whoever else is
  // invited is its guest by their address, each once, with the guests it
  // had; what is no address is nobody's. The event is kept with every
  // address as it was given, as one of this person's own calendar.
  const people = [
    "Ada@Iliad.ac",
    "noor@iliad.ac",
    "NOOR@iliad.ac",
    "sam@elsewhere.org",
    "Stranger@Example.org",
    "stranger@example.org",
    "guest@example.org",
    "no address",
  ];
  attach(id, "ev1", {people});
  const after = plan(id);
  t.assert.deepStrictEqual(after, {
    // Its name, type, agenda, thread, record and the rest are as they were.
    ...before,
    date: "2027-01-12",
    time: "15:30",
    zone: "Europe/Amsterdam",
    minutes: 45,
    people: [
      {personId: ada.id, role: "Moderator"},
      {personId: kim.id, role: ""},
      {personId: noor.id, role: ""},
      {personId: sam.id, role: ""},
    ],
    guests: ["guest@example.org", "old@example.org", "stranger@example.org"],
    event: {
      id: "ev1",
      url: "https://calendar.google.com/event?eid=ev1",
      meet: "https://meet.google.com/abc-defg-hij",
      invited: people,
      sentAt: after.event.sentAt,
      by: ada.id,
      master: "",
      organiser: "ada@iliad.ac",
      foreign: false,
    },
  });
  t.assert.deepStrictEqual(
    [after.title, after.type, after.ownerId, after.thread, after.summary],
    [
      "Widths",
      "checkpoint",
      ada.id,
      "https://alignment-theory.zulipchat.com/#narrow/channel/7-probe/topic/Widths",
      "Seed 3 is not special.",
    ],
  );
  t.assert.ok(Date.parse(after.event.sentAt) >= began - 1000);
  // Nothing else of the library is touched: its people, the project with
  // its to-dos, the questions and the other meeting are as they were.
  t.assert.deepStrictEqual(
    {...store.read(), plans: store.read().plans.filter((one) => one.id !== id)},
    {
      ...libraryBefore,
      plans: libraryBefore.plans.filter((one) => one.id !== id),
    },
  );
  t.assert.deepStrictEqual(
    planSteps(store.read(), id).map((step) => [step.text, step.due]),
    [["Rerun the sweep", "2027-01-19"]],
  );

  // A meeting that is in the calendar is not linked again, to whatever
  // event; and an event that a meeting is linked to is no other meeting's,
  // whether it was linked to or a meeting was made of it. Nothing changes.
  const other = planned("Another");
  store.act({
    type: "plan-link",
    projectId: project.id,
    title: "Made of an event",
    mine: true,
    occurrences: [occurrence("made1")],
  });
  const refused = store.read();
  t.assert.throws(
    () => attach(id, "ev2"),
    /^Error: This meeting is in the calendar already\.$/v,
  );
  t.assert.throws(
    () => attach(id, "ev1"),
    /^Error: This meeting is in the calendar already\.$/v,
  );
  for (const taken of ["ev1", "made1", "early"]) {
    t.assert.throws(
      () => attach(other, taken, {people}),
      /^Error: That event is linked to a meeting already\.$/v,
      taken,
    );
  }

  // It is a meeting there is, and an event with a day, a time, a time
  // zone there is and a length a meeting can have.
  t.assert.throws(
    () => attach(crypto.randomUUID(), "ev3"),
    /Meeting not found\./v,
  );
  for (const wrong of [
    {occurrence: occurrence("")},
    {occurrence: occurrence("ev3", {date: "12 January"})},
    {occurrence: occurrence("ev3", {date: null})},
    {occurrence: occurrence("ev3", {time: "25:00"})},
    {occurrence: occurrence("ev3", {time: null})},
    {occurrence: occurrence("ev3", {zone: "Mars/Olympus"})},
    {occurrence: occurrence("ev3", {minutes: 2})},
    {occurrence: occurrence("ev3", {minutes: 1441})},
    {occurrence: undefined},
    {mine: undefined},
    {people: "noor@iliad.ac"},
    {id: "Another"},
  ]) {
    t.assert.throws(
      () => attach(other, "ev3", wrong),
      Error,
      JSON.stringify(wrong),
    );
  }

  t.assert.deepStrictEqual(store.read(), refused);

  // Whose the meeting is: it stays whose it was. A meeting that was
  // nobody's becomes the person's own with an event of their own, and with
  // someone else's event theirs, if the library knows whose Google account
  // the organiser's is (however it is written), and nobody's if not. The
  // event says in whose calendar it is, and that it is someone else's.
  const whose = (title, ownerId, more) => {
    const made = planned(title);
    store.act({type: "plan-owner", id: made, ownerId});
    attach(made, `event of ${title}`, more);
    const {event, ...rest} = plan(made);
    return [
      rest.ownerId,
      event.by,
      event.foreign,
      event.organiser,
      // It had no day; now it has the event's.
      [rest.date, rest.time, rest.zone, rest.minutes],
      rest.people,
      rest.guests,
    ];
  };

  const when = ["2027-01-12", "15:30", "Europe/Amsterdam", 45];
  const adaIn = [{personId: ada.id, role: ""}];
  t.assert.deepStrictEqual(whose("Nobody's, own event", null, {}), [
    ada.id,
    ada.id,
    false,
    "ada@iliad.ac",
    when,
    adaIn,
    [],
  ]);
  t.assert.deepStrictEqual(
    whose("Nobody's, Noor's event", null, {
      mine: false,
      organiser: "Noor@Iliad.AC",
      people: ["noor@iliad.ac"],
    }),
    [
      noor.id,
      noor.id,
      true,
      "Noor@Iliad.AC",
      when,
      [...adaIn, {personId: noor.id, role: ""}],
      [],
    ],
  );
  t.assert.deepStrictEqual(
    whose("Nobody's, a stranger's event", null, {
      mine: false,
      organiser: "chair@example.org",
      people: ["chair@example.org", "ada@iliad.ac"],
    }),
    [null, null, true, "chair@example.org", when, adaIn, ["chair@example.org"]],
  );
  // Whose the event is may not be said at all.
  t.assert.deepStrictEqual(
    whose("Nobody's, an event of nobody known", null, {
      mine: false,
      organiser: undefined,
    }),
    [null, null, true, "", when, adaIn, []],
  );
  t.assert.deepStrictEqual(
    whose("Ada's, Noor's event", ada.id, {
      mine: false,
      organiser: "noor@iliad.ac",
    }),
    [ada.id, noor.id, true, "noor@iliad.ac", when, adaIn, []],
  );
  t.assert.deepStrictEqual(whose("Noor's, own event", noor.id, {}), [
    noor.id,
    ada.id,
    false,
    "ada@iliad.ac",
    when,
    adaIn,
    [],
  ]);
  t.assert.deepStrictEqual(
    whose("Sam's, a stranger's event", sam.id, {
      mine: false,
      organiser: "chair@example.org",
    }),
    [sam.id, null, true, "chair@example.org", when, adaIn, []],
  );

  // A meeting of a series is linked alone: its place in the series stays,
  // and the others of the series are as they were.
  const first = planned("Sprint sync");
  store.act({
    type: "save-plan",
    id: first,
    title: "Sprint sync",
    date: "2027-03-02",
    time: "09:00",
    minutes: 60,
    zone: "UTC",
    planType: "checkpoint",
  });
  // A checkpoint every week: each of the series is one.
  store.act({type: "plan-repeat", id: first, weeks: 1, count: 3});
  const series = seriesOf(store.read(), plan(first));
  attach(series[1].id, "sync2", {
    occurrence: occurrence("sync2", {date: "2027-03-10", minutes: 25}),
  });
  t.assert.deepStrictEqual(
    seriesOf(store.read(), plan(first)).map((one) => [
      one.id,
      one.type,
      one.date,
      one.time,
      one.zone,
      one.minutes,
      one.series,
      one.event?.id,
      one.event?.master,
    ]),
    [
      [
        series[0].id,
        "checkpoint",
        "2027-03-02",
        "09:00",
        "UTC",
        60,
        series[0].series,
        undefined,
        undefined,
      ],
      [
        series[1].id,
        "checkpoint",
        "2027-03-10",
        "15:30",
        "Europe/Amsterdam",
        25,
        series[1].series,
        "sync2",
        "",
      ],
      [
        series[2].id,
        "checkpoint",
        "2027-03-16",
        "09:00",
        "UTC",
        60,
        series[2].series,
        undefined,
        undefined,
      ],
    ],
  );
  t.assert.deepStrictEqual(plan(series[1].id).parts, series[1].parts);
  t.assert.deepStrictEqual(
    plan(series[1].id).parts.map((part) => part.title),
    ["To-do check", "Blockers and key updates", "Next week's to-dos"],
  );

  // An event that was let go of is linked to again, by this meeting or
  // another; and the meeting that let go of it, to another event.
  store.setPlanEvent(id, null);
  attach(other, "ev1");
  attach(id, "ev2");
  t.assert.deepStrictEqual(
    [plan(other).event.id, plan(id).event.id],
    ["ev1", "ev2"],
  );
  // Nobody is put in the meeting twice, and no guest is its guest twice,
  // when the same people are invited to the event it is linked to next.
  t.assert.deepStrictEqual(
    [plan(id).people, plan(id).guests, plan(id).event.invited],
    [after.people, after.guests, []],
  );
  store.setPlanEvent(id, null);
  attach(id, "ev3", {people});
  t.assert.deepStrictEqual(
    [plan(id).people, plan(id).guests, plan(id).event.invited],
    [after.people, after.guests, people],
  );
  // All of it holds after a restart.
  t.assert.deepStrictEqual(new SriStore(library).read(), store.read());
});

test("Muse is told what the project is committed to and when the series next meets, and may propose where a to-do stands, a decision and the sprint's charter", async (t) => {
  const {store} = await fixture(t);
  const {project, elsewhere, noor, ids} = signedInSprint(store);
  const [kickoff, id, later, roundoff] = ids;
  const plan = (which = id) =>
    store.read().plans.find((one) => one.id === which);
  const add = (text, more = {}, projectId = project.id) =>
    store
      .act({type: "add-task", projectId, text, ...more})
      .projects.find((one) => one.id === projectId)
      .tasks.at(-1);
  const set = {type: "set-task", projectId: project.id};
  // The project's to-dos: of no meeting, of the kick-off, of the
  // checkpoint itself and of the one after it; one that is done, and one
  // of another project.
  const loose = add("Ask for a GPU");
  const fromKickoff = add("Rerun the sweep", {
    planId: kickoff,
    ownerId: noor.id,
    due: "2027-01-12",
  });
  const own = add("Tidy the plots", {planId: id});
  const finished = add("Book a room", {planId: kickoff});
  store.act({...set, id: finished.id, done: true});
  const atRisk = add("Write the report", {planId: kickoff, due: "2027-01-26"});
  store.act({...set, id: atRisk.id, status: "risk"});
  const fromLater = add("List the seeds", {planId: later});
  const foreign = add("Not ours", {}, elsewhere.id);
  const request = (which) =>
    followRequest(store.read(), plan(which), "Notes.", "2027-01-13");
  const commitment = (step, more) => ({
    id: step.id,
    text: step.text,
    owner: "",
    due: null,
    status: "open",
    fromLast: false,
    ...more,
  });

  // Asked about the first checkpoint: every to-do of the project that is
  // not done, each with whose it is by name, its day and where it stands;
  // those made at the meeting before it in the series come first, the
  // rest in the project's order. The series next meets on the day of the
  // meeting after it.
  const asked = request(id);
  t.assert.deepStrictEqual(asked.commitments, [
    commitment(fromKickoff, {
      owner: "Noor Haddad",
      due: "2027-01-12",
      fromLast: true,
    }),
    commitment(atRisk, {due: "2027-01-26", status: "risk", fromLast: true}),
    commitment(loose),
    commitment(own),
    commitment(fromLater),
  ]);
  t.assert.strictEqual(asked.nextMeeting, "2027-01-19");
  t.assert.deepStrictEqual(followRequestSchema.parse(asked), asked);
  const sent = JSON.stringify(asked);
  t.assert.deepStrictEqual(JSON.parse(sent), asked);
  // About the second checkpoint, the first one's come first; about the
  // kick-off, which has none before it, none does; the round-off is the
  // last, so the series does not meet again.
  t.assert.deepStrictEqual(
    request(later).commitments.map((one) => [one.text, one.fromLast]),
    [
      ["Tidy the plots", true],
      ["Ask for a GPU", false],
      ["Rerun the sweep", false],
      ["Write the report", false],
      ["List the seeds", false],
    ],
  );
  t.assert.strictEqual(request(later).nextMeeting, "2027-01-26");
  t.assert.deepStrictEqual(
    request(kickoff).commitments.map((one) => [one.text, one.fromLast]),
    [
      ["Ask for a GPU", false],
      ["Rerun the sweep", false],
      ["Tidy the plots", false],
      ["Write the report", false],
      ["List the seeds", false],
    ],
  );
  t.assert.strictEqual(request(kickoff).nextMeeting, "2027-01-12");
  t.assert.strictEqual(request(roundoff).nextMeeting, null);
  t.assert.deepStrictEqual(
    request(roundoff).commitments.map((one) => one.fromLast),
    [true, false, false, false, false],
  );
  // What the two sides agreed on needs both.
  t.assert.strictEqual(
    followRequestSchema.safeParse({...asked, commitments: undefined}).success,
    false,
  );
  t.assert.strictEqual(
    followRequestSchema.safeParse({...asked, nextMeeting: undefined}).success,
    false,
  );
  t.assert.strictEqual(
    followRequestSchema.safeParse({...asked, nextMeeting: null}).success,
    true,
  );

  // What Muse may propose besides, as it sends it.
  t.assert.deepStrictEqual(
    followProposalSchema.parse({
      kind: "todo",
      text: "Rerun seed 3",
      due: "2027-01-19",
    }),
    {
      kind: "todo",
      text: "Rerun seed 3",
      owner: "",
      due: "2027-01-19",
      source: "",
    },
  );
  t.assert.deepStrictEqual(
    followProposalSchema.parse({kind: "status", step: "s1", status: "done"}),
    {
      kind: "status",
      step: "s1",
      status: "done",
      text: "",
      due: null,
      source: "",
    },
  );
  t.assert.deepStrictEqual(
    followProposalSchema.parse({kind: "decision", text: " Drop width 16. "}),
    {kind: "decision", text: "Drop width 16.", source: ""},
  );
  t.assert.deepStrictEqual(
    followProposalSchema.parse({
      kind: "charter",
      object: "Probes.",
      hypothesis: 7,
    }),
    {
      kind: "charter",
      object: "Probes.",
      hypothesis: "",
      success: "",
      deliverables: "",
      criteria: "",
      decisionDay: null,
      source: "",
    },
  );
  for (const wrong of [
    {kind: "status", status: "done"},
    {kind: "status", step: "s1"},
    {kind: "status", step: "s1", status: "late"},
    {kind: "decision"},
    {kind: "decision", text: " "},
  ]) {
    t.assert.strictEqual(followProposalSchema.safeParse(wrong).success, false);
  }

  const ids2 = [];
  const newId = () => {
    ids2.push(crypto.randomUUID());
    return ids2.at(-1);
  };

  const fields = {
    object: "Linear probes.",
    hypothesis: "They fail above width 64.",
    success: "",
    deliverables: "A report.",
    criteria: "",
  };
  const proposals = [
    // A to-do with the day it is to be done by; a day that is none is
    // left out, and the to-do stays.
    {
      kind: "todo",
      text: "Rerun seed 3",
      owner: "noor haddad",
      due: "2027-01-19",
    },
    {kind: "todo", text: "Tidy up", due: "next week"},
    // Where a to-do of the project stands. Words and a day are a
    // renegotiation's alone: for any other status they are left out.
    {
      kind: "status",
      step: fromKickoff.id,
      status: "done",
      text: "Not its new words",
      due: "2027-02-01",
      source: " Noor: the sweep is through. ",
    },
    {
      kind: "status",
      step: atRisk.id,
      status: "renegotiated",
      text: "  Write the report, without the appendix ",
      due: "2027-02-02",
    },
    {kind: "status", step: loose.id, status: "renegotiated", due: "soon"},
    {kind: "status", step: own.id, status: "risk"},
    // One to-do stands in one way: said again, or otherwise, it is the
    // first that is kept.
    {kind: "status", step: fromKickoff.id, status: "done"},
    {kind: "status", step: fromKickoff.id, status: "risk"},
    // A renegotiation in other words is another card.
    {
      kind: "status",
      step: atRisk.id,
      status: "renegotiated",
      text: "Write half the report",
    },
    // One that was done already can be said to stand otherwise.
    {kind: "status", step: finished.id, status: "open"},
    // A to-do the project does not have, another project's, and a status
    // there is none of: left out.
    {kind: "status", step: crypto.randomUUID(), status: "done"},
    {kind: "status", step: foreign.id, status: "done"},
    {kind: "status", step: "no-such-step", status: "done"},
    {kind: "status", step: own.id, status: "late"},
    {kind: "status", status: "done"},
    // A decision, each once; the same words as a to-do are another card.
    {kind: "decision", text: " Drop width 16. ", source: "we drop 16"},
    {kind: "decision", text: "Drop width 16."},
    {kind: "decision", text: "Rerun seed 3"},
    {kind: "decision", text: " \n "},
    // The sprint's charter: its parts as they are, and the day of the
    // decision meeting. One with nothing in any part is left out, and of
    // two the first is kept.
    {kind: "charter", success: " ", decisionDay: "2027-01-26"},
    {kind: "charter"},
    {
      kind: "charter",
      ...fields,
      success: 7,
      decisionDay: "2027-01-26",
      source: "what we set out to do",
    },
    {kind: "charter", object: "Another one."},
  ];
  const cards = followCards(store.read(), plan(), proposals, newId);
  const status = {kind: "status", text: "", date: null};
  t.assert.deepStrictEqual(
    cards,
    [
      {
        kind: "todo",
        text: "Rerun seed 3",
        owner: "Noor Haddad",
        date: "2027-01-19",
      },
      {kind: "todo", text: "Tidy up", date: null},
      {
        ...status,
        stepId: fromKickoff.id,
        status: "done",
        source: "Noor: the sweep is through.",
      },
      {
        ...status,
        stepId: atRisk.id,
        status: "renegotiated",
        text: "Write the report, without the appendix",
        date: "2027-02-02",
      },
      {...status, stepId: loose.id, status: "renegotiated"},
      {...status, stepId: own.id, status: "risk"},
      {
        ...status,
        stepId: atRisk.id,
        status: "renegotiated",
        text: "Write half the report",
      },
      {...status, stepId: finished.id, status: "open"},
      {kind: "decision", text: "Drop width 16.", source: "we drop 16"},
      {kind: "decision", text: "Rerun seed 3"},
      {
        kind: "charter",
        fields,
        date: "2027-01-26",
        source: "what we set out to do",
      },
    ].map((card, at) => ({...blankCard, ...card, id: ids2[at]})),
  );
  t.assert.strictEqual(ids2.length, cards.length);
  t.assert.strictEqual(new Set(ids2).size, cards.length);

  // They are cards as a meeting keeps them: put on it, they are there as
  // they were made, and each can be said yes to.
  store.act({
    type: "plan-follow",
    id,
    follow: {by: "Ada Park", from: "notes typed in by hand", cards},
  });
  t.assert.deepStrictEqual(plan().follow.cards, cards);
  for (const card of cards) {
    store.act({type: "follow-accept", id, cardId: card.id, by: "Ada Park"});
  }

  const steps = store.read().projects[0].tasks;
  const step = (one) => steps.find((each) => each.id === one.id);
  t.assert.deepStrictEqual(
    [fromKickoff, atRisk, loose, own, finished].map((one) => [
      step(one).text,
      step(one).due,
      step(one).status,
      step(one).done,
    ]),
    [
      ["Rerun the sweep", "2027-01-12", "done", true],
      ["Write half the report", "2027-02-02", "renegotiated", false],
      ["Ask for a GPU", null, "renegotiated", false],
      ["Tidy the plots", null, "risk", false],
      ["Book a room", null, "open", false],
    ],
  );
  t.assert.deepStrictEqual(
    steps.slice(-2).map((one) => [one.text, one.ownerId, one.due, one.planId]),
    [
      ["Rerun seed 3", noor.id, "2027-01-19", id],
      ["Tidy up", null, null, id],
    ],
  );
  t.assert.deepStrictEqual(
    plan().decisions.map((one) => [one.text, one.by]),
    [
      ["Drop width 16.", "Ada Park"],
      ["Rerun seed 3", "Ada Park"],
    ],
  );
  t.assert.deepStrictEqual(
    {...plan(kickoff).charter, at: "", approvedAt: ""},
    {
      ...fields,
      decisionDay: "2027-01-26",
      by: "Ada Park",
      at: "",
      approvedBy: "Ada Park",
      approvedAt: "",
    },
  );
  t.assert.strictEqual(store.read().projects[1].tasks[0].status, "open");
});

test("a meeting written before meetings had an owner, a record, a memo and a charter is read as one that has none", async (t) => {
  const {store, library} = await fixture(t);
  const {first, id} = heldMeeting(store);
  const file = path.join(library, "library.json");
  const written = JSON.parse(await fs.readFile(file, "utf8"));
  // As a meeting was kept before: with a draft that says nothing of having
  // been announced, cards of the kinds there were then, and an event of
  // which nobody said whose it was in the calendar.
  const card = {
    id: crypto.randomUUID(),
    kind: "outcome",
    state: "proposed",
    text: "Rerun 32, 64 and 128.",
    questionId: first.id,
    owner: "",
    date: null,
    time: null,
    questions: [],
    people: [],
    source: "",
    made: "",
    decidedBy: "",
    decidedAt: "",
  };
  const [plan] = written.plans;
  for (const later of [
    "ownerId",
    "summary",
    "decisions",
    "memo",
    "reminded",
    "scheduled",
    "charter",
  ]) {
    t.assert.ok(later in plan, later);
    delete plan[later];
  }

  plan.follow = {
    draftedAt: "2027-01-12T17:00:00.000Z",
    by: "Ada Park",
    from: "notes typed in by hand",
    cards: [card],
  };
  plan.event = {
    id: "event1",
    url: "https://calendar.google.com/event?eid=event1",
    meet: "",
    invited: ["ada@iliad.ac"],
    sentAt: "2027-01-10T09:00:00.000Z",
  };
  await fs.writeFile(file, JSON.stringify(written));
  const read = new SriStore(library).read().plans.find((one) => one.id === id);
  t.assert.deepStrictEqual(
    [
      read.ownerId,
      read.summary,
      read.decisions,
      read.memo,
      read.reminded,
      read.scheduled,
      read.charter,
    ],
    [null, "", [], null, "", null, null],
  );
  t.assert.deepStrictEqual(read.follow, {
    ...plan.follow,
    cards: [{...blankCard, ...card}],
    announced: false,
  });
  // The event is one the app made, in this computer's own calendar.
  t.assert.deepStrictEqual(read.event, {
    ...plan.event,
    by: null,
    master: "",
    organiser: "",
    foreign: false,
  });
  // The rest of it is as it was, and it is changed like any other.
  t.assert.deepStrictEqual(
    [read.title, read.date, read.held, read.items.length],
    ["Widths", "2027-01-12", true, 2],
  );
  const fresh = new SriStore(library);
  fresh.act({type: "plan-summary", id, summary: "Three widths are rerun."});
  fresh.act({type: "follow-accept", id, cardId: card.id, by: "Ada Park"});
  const now = fresh.read().plans.find((one) => one.id === id);
  t.assert.deepStrictEqual(
    [now.summary, now.items[0].outcome, now.follow.cards[0].state],
    ["Three widths are rerun.", "Rerun 32, 64 and 128.", "accepted"],
  );
  // A card of a kind nobody knows, or about a status there is none of, is
  // not read as one.
  for (const wrong of [
    {kind: "poem"},
    {kind: "status", status: "late"},
    {kind: "status", stepId: "the first one"},
    {kind: "charter", fields: {object: 7}},
  ]) {
    plan.follow.cards = [{...card, ...wrong}];
    // eslint-disable-next-line no-await-in-loop
    await fs.writeFile(file, JSON.stringify(written));
    t.assert.throws(() => new SriStore(library).read(), Error);
  }
});

// A project of Ada, who is signed in here and so its manager, with Noor,
// Sam and Lin in it as members.
function staffed(store) {
  store.act({
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "ada@iliad.ac"},
      {zulipId: 12, name: "Noor Haddad", email: "noor@iliad.ac"},
      {zulipId: 13, name: "Sam Okafor", email: "sam@iliad.ac"},
      {zulipId: 14, name: "Lin Wei", email: "lin@iliad.ac"},
    ],
  });
  const [ada, noor, sam, lin] = store.read().people;
  store.act({type: "create-project", title: "Probe study", description: ""});
  const project = store.read().projects.at(-1);
  for (const name of ["Noor Haddad", "Sam Okafor", "Lin Wei"]) {
    store.act({type: "add-member", id: project.id, name});
  }

  const members = () =>
    store
      .read()
      .projects.find((one) => one.id === project.id)
      .members.map((one) => [
        store.read().people.find((person) => person.id === one.personId).name,
        one.role,
        one.as,
      ]);
  return {project, ada, noor, sam, lin, members};
}

test("someone in a project is its manager, its scientific lead, a member or an observer: one lead, and a manager is nothing beside that", async (t) => {
  const {store, library: where} = await fixture(t);
  // What the page calls each seat, and what a manager is called.
  t.assert.deepStrictEqual(sriMemberSeats, {
    manager: "Manager",
    lead: "Scientific lead",
    member: "Member",
    observer: "Observer",
  });
  t.assert.deepStrictEqual(sriMemberRoles, {
    owner: "Manager",
    member: "Member",
  });
  t.assert.deepStrictEqual(
    [
      memberSeat({role: "owner", as: ""}),
      memberSeat({role: "member", as: "lead"}),
      memberSeat({role: "member", as: ""}),
      memberSeat({role: "member", as: "observer"}),
      // A manager is a manager, whatever else was once said of them.
      memberSeat({role: "owner", as: "lead"}),
    ],
    ["manager", "lead", "member", "observer", "manager"],
  );

  const {project, ada, noor, sam, lin, members} = staffed(store);
  const seat = (person, as) =>
    store.act({type: "member-as", id: project.id, personId: person.id, as});
  // Whoever makes a project manages it; those put in it are plain members.
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", ""],
  ]);

  // A member is made the scientific lead, another an observer.
  seat(noor, "lead");
  seat(lin, "observer");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "lead"],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", "observer"],
  ]);
  // There is one lead: making someone else the lead makes the one who was a
  // plain member again. The observer stays one.
  seat(sam, "lead");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "member", "lead"],
    ["Lin Wei", "member", "observer"],
  ]);
  // Said again, it is as it was; and there may be several observers.
  seat(sam, "lead");
  seat(noor, "observer");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "observer"],
    ["Sam Okafor", "member", "lead"],
    ["Lin Wei", "member", "observer"],
  ]);
  // An observer made the lead takes the lead's seat; neither again, they
  // are plain members, and the project then has no lead.
  seat(lin, "lead");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "observer"],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", "lead"],
  ]);
  seat(lin, "");
  seat(noor, "");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", ""],
  ]);

  // A manager has no such seat: an observer's is not given to one.
  seat(ada, "observer");
  t.assert.deepStrictEqual(members()[0], ["Ada Park", "owner", ""]);
  // Made the manager, the lead is that and nothing beside it, and Ada, who
  // managed the project until then, is a member. The manager is not made a
  // member; once Ada is appointed again, Sam is one, and a plain one.
  seat(sam, "lead");
  const role = (person, to) =>
    store.act({
      type: "member-role",
      id: project.id,
      personId: person.id,
      role: to,
    });
  role(sam, "owner");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "member", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "owner", ""],
    ["Lin Wei", "member", ""],
  ]);
  t.assert.throws(() => role(sam, "member"), {message: sriOneManager});
  t.assert.deepStrictEqual(members()[2], ["Sam Okafor", "owner", ""]);
  role(ada, "owner");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", ""],
  ]);
  // Made a member, which they are, an observer stays an observer.
  seat(lin, "observer");
  role(lin, "member");
  t.assert.deepStrictEqual(members()[3], ["Lin Wei", "member", "observer"]);

  // It is a seat of someone in this project, and one of those there are.
  const stranger = store
    .act({type: "create-project", title: "Elsewhere", description: ""})
    .projects.at(-1);
  t.assert.throws(
    () =>
      store.act({
        type: "member-as",
        id: stranger.id,
        personId: noor.id,
        as: "lead",
      }),
    /Member not found\./v,
  );
  t.assert.throws(
    () =>
      store.act({
        type: "member-as",
        id: crypto.randomUUID(),
        personId: noor.id,
        as: "lead",
      }),
    /Project not found\./v,
  );
  t.assert.throws(() => seat(noor, "chair"), Error);
  t.assert.throws(() => seat(noor, "manager"), Error);
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", "observer"],
  ]);

  // It holds after a restart; and a project written before there were
  // seats is read as one whose people have none.
  seat(noor, "lead");
  t.assert.deepStrictEqual(
    new SriStore(where).read().projects[0].members,
    store.read().projects[0].members,
  );
  const file = path.join(where, "library.json");
  const older = JSON.parse(await fs.readFile(file, "utf8"));
  for (const member of older.projects[0].members) {
    t.assert.ok("as" in member);
    delete member.as;
  }

  await fs.writeFile(file, JSON.stringify(older));
  t.assert.deepStrictEqual(
    new SriStore(where).read().projects[0].members.map((one) => one.as),
    ["", "", "", ""],
  );
});

test("making a manager the scientific lead, which a manager cannot be, leaves the lead there is", async (t) => {
  const {store} = await fixture(t);
  const {project, ada, noor, members} = staffed(store);
  store.act({
    type: "member-as",
    id: project.id,
    personId: noor.id,
    as: "lead",
  });
  // Ada manages the project, so she is not made its lead: nobody is, and
  // so nobody stops being it.
  store.act({type: "member-as", id: project.id, personId: ada.id, as: "lead"});
  t.assert.deepStrictEqual(members().slice(0, 2), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "lead"],
  ]);
});

test("a project names the conversation its meetings are posted in, and links to what else bears on it, each once", async (t) => {
  const {store, library: where} = await fixture(t);
  store.act({type: "create-project", title: "Probe study", description: ""});
  store.act({type: "create-project", title: "Elsewhere", description: ""});
  const [project, elsewhere] = store.read().projects;
  const now = () => store.read().projects[0];
  // A new project has neither.
  t.assert.deepStrictEqual([project.meetings, project.links], ["", []]);

  // The meetings thread: a link, or none again.
  const thread =
    "https://chat.invalid/#narrow/channel/5-probe/topic/Meetings/with/41";
  const meetings = (link, id = project.id) =>
    store.act({type: "project-meetings", id, thread: link});
  meetings(thread);
  t.assert.strictEqual(now().meetings, thread);
  for (const wrong of ["Meetings", "http://chat.invalid/#narrow/channel/5"]) {
    t.assert.throws(() => meetings(wrong), Error);
  }

  t.assert.throws(
    () => meetings(thread, crypto.randomUUID()),
    /Project not found\./v,
  );
  t.assert.strictEqual(now().meetings, thread);
  // It is this project's alone, and saving the project leaves it.
  t.assert.strictEqual(store.read().projects[1].meetings, "");
  store.act({
    type: "save-project",
    id: project.id,
    title: "Probe study, renamed",
    description: "",
    notes: "",
    tasks: [],
  });
  t.assert.strictEqual(now().meetings, thread);
  meetings("");
  t.assert.strictEqual(now().meetings, "");
  meetings(thread);

  // A link has an address and, if it was said, what it is called.
  const link = (url, title, id = project.id) =>
    store.act({
      type: "project-link",
      id,
      url,
      ...(title !== undefined && {title}),
    });
  const wiki = "https://wiki.invalid/probes";
  const topic = "https://chat.invalid/#narrow/channel/9-theory/topic/Probes";
  link(wiki, "  The wiki page on probes ");
  link(topic);
  t.assert.deepStrictEqual(
    now().links.map(({id: _, ...rest}) => rest),
    [
      {url: wiki, title: "The wiki page on probes"},
      {url: topic, title: ""},
    ],
  );
  const [first, second] = now().links;
  t.assert.match(first.id, /^[\da-f]{8}-[\-\da-f]{27}$/v);
  t.assert.notStrictEqual(first.id, second.id);
  // The same address is linked once: said again, under whatever name,
  // nothing changes.
  link(wiki, "Said again");
  link(topic, "Probes in the theory channel");
  t.assert.deepStrictEqual(now().links, [first, second]);
  // It starts with https, is no longer than a link is, and is a link of a
  // project there is.
  for (const wrong of [
    "http://wiki.invalid/probes",
    "wiki.invalid/probes",
    "",
    `https://wiki.invalid/${"x".repeat(2000)}`,
  ]) {
    t.assert.throws(() => link(wrong), Error);
  }

  t.assert.throws(() => link(wiki, "x".repeat(241)), Error);
  t.assert.throws(
    () => link("https://wiki.invalid/other", "", crypto.randomUUID()),
    /Project not found\./v,
  );
  t.assert.deepStrictEqual(now().links, [first, second]);
  // Another project links to it for itself.
  link(wiki, "", elsewhere.id);
  t.assert.deepStrictEqual(
    store.read().projects[1].links.map((one) => [one.url, one.title]),
    [[wiki, ""]],
  );

  // A link is taken away by what it is, from the project it is of.
  const unlink = (linkId, id = project.id) =>
    store.act({type: "project-unlink", id, linkId});
  t.assert.throws(() => unlink(crypto.randomUUID()), /That link not found\./v);
  t.assert.throws(
    () => unlink(first.id, elsewhere.id),
    /That link not found\./v,
  );
  t.assert.throws(
    () => unlink(first.id, crypto.randomUUID()),
    /Project not found\./v,
  );
  t.assert.deepStrictEqual(now().links, [first, second]);
  unlink(first.id);
  t.assert.deepStrictEqual(now().links, [second]);
  t.assert.throws(() => unlink(first.id), /That link not found\./v);
  // Taken away, it can be linked again, as a new link.
  link(wiki, "The wiki");
  t.assert.deepStrictEqual(
    now().links.map((one) => [one.url, one.title]),
    [
      [topic, ""],
      [wiki, "The wiki"],
    ],
  );
  t.assert.notStrictEqual(now().links[1].id, first.id);
  t.assert.strictEqual(store.read().projects[1].links.length, 1);

  // All of it holds after a restart; a project written before there was
  // either is read as one that has none.
  t.assert.deepStrictEqual(
    new SriStore(where).read().projects,
    store.read().projects,
  );
  const file = path.join(where, "library.json");
  const older = JSON.parse(await fs.readFile(file, "utf8"));
  delete older.projects[0].meetings;
  delete older.projects[0].links;
  await fs.writeFile(file, JSON.stringify(older));
  const read = new SriStore(where).read().projects[0];
  t.assert.deepStrictEqual([read.meetings, read.links], ["", []]);
});

test("a meeting says what it is to bring and where it is held; saved without either said, both stay", async (t) => {
  const {store, library: where} = await fixture(t);
  const {id, plan} = sprint(store);
  // A meeting starts out with neither.
  t.assert.deepStrictEqual([plan().objectives, plan().place], ["", ""]);
  const save = (change, which = id) =>
    store.act({
      type: "save-plan",
      id: which,
      title: plan(which).title,
      date: plan(which).date,
      time: plan(which).time,
      minutes: plan(which).minutes,
      ...change,
    });

  // Its objectives are kept as typed, its place without the spaces around.
  save({
    objectives: "Decide on the width.\n- A plot of every seed\n",
    place: "  Room 4.12 ",
  });
  t.assert.deepStrictEqual(
    [plan().objectives, plan().place],
    ["Decide on the width.\n- A plot of every seed\n", "Room 4.12"],
  );
  // Saved without them, as its dialog for the time does, both stay.
  save({title: "Sprint sync, renamed", time: "16:00"});
  t.assert.deepStrictEqual(
    [plan().title, plan().time, plan().objectives, plan().place],
    [
      "Sprint sync, renamed",
      "16:00",
      "Decide on the width.\n- A plot of every seed\n",
      "Room 4.12",
    ],
  );
  // One is changed and the other left; said to be empty, it is empty.
  save({place: "Online"});
  t.assert.deepStrictEqual(
    [plan().objectives, plan().place],
    ["Decide on the width.\n- A plot of every seed\n", "Online"],
  );
  save({objectives: ""});
  t.assert.deepStrictEqual([plan().objectives, plan().place], ["", "Online"]);
  save({objectives: "A decision.", place: ""});
  t.assert.deepStrictEqual(
    [plan().objectives, plan().place],
    ["A decision.", ""],
  );
  // Neither is longer than there is room for.
  t.assert.throws(() => save({objectives: "x".repeat(5001)}), Error);
  t.assert.throws(() => save({place: "x".repeat(201)}), Error);
  t.assert.deepStrictEqual(
    [plan().objectives, plan().place],
    ["A decision.", ""],
  );

  // They are in what is kept of it, and hold after a restart.
  save({place: "Room 4.12"});
  t.assert.deepStrictEqual(
    new SriStore(where).read().plans.find((one) => one.id === id),
    plan(),
  );
  // A meeting written before meetings had them is read as one with neither.
  const file = path.join(where, "library.json");
  const older = JSON.parse(await fs.readFile(file, "utf8"));
  for (const later of ["objectives", "place"]) {
    t.assert.ok(later in older.plans[0], later);
    delete older.plans[0][later];
  }

  await fs.writeFile(file, JSON.stringify(older));
  const read = new SriStore(where).read().plans[0];
  t.assert.deepStrictEqual([read.objectives, read.place], ["", ""]);
});

test("a sprint's meetings are planned in one go: one series, each meeting of the type it was given, with the project's people who work in it", async (t) => {
  const {store, library: where} = await fixture(t);
  const began = Date.now();
  const {project, ada, noor, sam, lin} = staffed(store);
  // Sam is the scientific lead, Lin only looks on.
  store.act({type: "member-as", id: project.id, personId: sam.id, as: "lead"});
  store.act({
    type: "member-as",
    id: project.id,
    personId: lin.id,
    as: "observer",
  });
  const lay = {
    type: "plan-sprint",
    projectId: project.id,
    title: "  Sprint sync ",
    zone: "Europe/Amsterdam",
    place: "  Room 4.12 ",
    objectives: "Where the sprint stands.",
    meetings: [
      {
        date: "2027-01-05",
        time: "15:30",
        minutes: 90,
        planType: "kickoff",
        title: "The sprint's kick-off",
        objectives: "Agree on the charter.",
      },
      {date: "2027-01-19", time: "15:30", planType: "checkpoint"},
      // One with a day and no time, and one that is no part of the rhythm.
      {date: "2027-02-02", time: null, minutes: 30, planType: "plain"},
      {
        date: "2027-02-16",
        time: "10:00",
        minutes: 120,
        planType: "roundoff",
        objectives: "",
      },
    ],
  };
  t.assert.strictEqual(store.act(lay).plans.length, 4);
  const plans = () => store.read().plans;
  const [kickoff, checkpoint, plain, roundoff] = plans();

  // Each as it was laid out: its day, time and length (an hour where none
  // was said), its type, and the name and objectives it was given or else
  // the sprint's; all in the one time zone and place.
  t.assert.deepStrictEqual(
    plans().map((one) => [
      one.type,
      one.title,
      one.date,
      one.time,
      one.minutes,
      one.zone,
      one.place,
      one.objectives,
    ]),
    [
      [
        "kickoff",
        "The sprint's kick-off",
        "2027-01-05",
        "15:30",
        90,
        "Europe/Amsterdam",
        "Room 4.12",
        "Agree on the charter.",
      ],
      [
        "checkpoint",
        "Sprint sync",
        "2027-01-19",
        "15:30",
        60,
        "Europe/Amsterdam",
        "Room 4.12",
        "Where the sprint stands.",
      ],
      [
        "plain",
        "Sprint sync",
        "2027-02-02",
        null,
        30,
        "Europe/Amsterdam",
        "Room 4.12",
        "Where the sprint stands.",
      ],
      // Objectives said to be none are none, not the sprint's.
      [
        "roundoff",
        "Sprint sync",
        "2027-02-16",
        "10:00",
        120,
        "Europe/Amsterdam",
        "Room 4.12",
        "",
      ],
    ],
  );
  // The parts of each are those its type starts out with, each its own.
  t.assert.deepStrictEqual(
    plans().map((one) => one.parts.map(({id: _, ...part}) => part)),
    ["kickoff", "checkpoint", "plain", "roundoff"].map((type) =>
      planTemplate(type).map((part) => ({...part, notes: ""})),
    ),
  );
  t.assert.deepStrictEqual(
    plans().map((one) => one.parts.length),
    [7, 3, 0, 3],
  );
  const partIds = plans().flatMap((one) => one.parts.map((part) => part.id));
  t.assert.strictEqual(new Set(partIds).size, 13);

  // They are one series, every two weeks as its first two days say, each in
  // its place on its own day.
  t.assert.strictEqual(new Set(plans().map((one) => one.series.id)).size, 1);
  t.assert.match(kickoff.series.id, /^[\da-f]{8}-[\-\da-f]{27}$/v);
  t.assert.deepStrictEqual(
    plans().map((one) => [one.series.weeks, one.series.slot]),
    [
      [2, "2027-01-05"],
      [2, "2027-01-19"],
      [2, "2027-02-02"],
      [2, "2027-02-16"],
    ],
  );
  t.assert.deepStrictEqual(
    seriesOf(store.read(), checkpoint).map((one) => one.id),
    [kickoff.id, checkpoint.id, plain.id, roundoff.id],
  );
  const {before, after, at, of} = seriesNeighbours(store.read(), checkpoint);
  t.assert.deepStrictEqual(
    [before.id, after.id, at, of],
    [kickoff.id, plain.id, 2, 4],
  );
  t.assert.strictEqual(
    planName(store.read(), roundoff),
    "Probe study: Sprint sync, round-off 4 of 4",
  );

  // In each: whoever plans it and those of the project who work in it,
  // each once and with no word on what they are in it as; not who only
  // looks on. It is whose planned it.
  for (const one of plans()) {
    t.assert.deepStrictEqual(one.people, [
      {personId: ada.id, role: ""},
      {personId: noor.id, role: ""},
      {personId: sam.id, role: ""},
    ]);
    t.assert.strictEqual(one.ownerId, ada.id);
    t.assert.strictEqual(one.projectId, project.id);
    // Planned and nothing else yet: about no question, with nobody from
    // outside, not held, nowhere but here.
    t.assert.deepStrictEqual(
      [
        one.items,
        one.guests,
        one.reading,
        one.held,
        one.decision,
        one.summary,
        one.decisions,
        one.memo,
        one.charter,
        one.follow,
        one.thread,
        one.event,
      ],
      [[], [], [], false, "", "", [], null, null, null, "", null],
    );
    t.assert.ok(Date.parse(one.createdAt) >= began - 1000);
  }

  t.assert.strictEqual(new Set(plans().map((one) => one.id)).size, 4);
  // The people of one are its own: changed there, the others keep theirs.
  store.act({
    type: "plan-role",
    id: checkpoint.id,
    personId: noor.id,
    role: "Lead",
  });
  t.assert.deepStrictEqual(
    plans().map((one) => one.people[1].role),
    ["", "Lead", "", ""],
  );
  // They are a sprint like any other: the charter written on its kick-off
  // is that of each of its meetings, and is decided on the day of its
  // last one.
  store.act({
    type: "plan-charter",
    id: kickoff.id,
    charter: {
      object: "Linear probes.",
      hypothesis: "",
      success: "",
      deliverables: "",
      criteria: "",
    },
    by: "Ada Park",
  });
  const found = sprintCharter(store.read(), plans()[1]);
  t.assert.deepStrictEqual(
    [found.of.id, found.charter.object, found.charter.decisionDay],
    [kickoff.id, "Linear probes.", "2027-02-16"],
  );
  t.assert.deepStrictEqual(
    plans()
      .slice(0, 4)
      .map((one) => one.charter !== null),
    [true, false, false, false],
  );
  t.assert.deepStrictEqual(new SriStore(where).read().plans, plans());

  // Whoever plans it is in it though the project does not name them: and
  // someone who is both is in it once.
  store.act({type: "drop-member", id: project.id, personId: ada.id});
  const alone = store
    .act({
      ...lay,
      title: "Second sprint",
      meetings: [{date: "2027-03-02", time: "09:00", planType: "kickoff"}],
    })
    .plans.at(-1);
  t.assert.deepStrictEqual(
    alone.people.map((one) => one.personId),
    [ada.id, noor.id, sam.id],
  );
  // One meeting is a meeting, not a series.
  t.assert.deepStrictEqual(
    [alone.series, alone.type, alone.title, alone.parts.length],
    [null, "kickoff", "Second sprint", 7],
  );
  t.assert.strictEqual(plans().length, 5);

  // How far apart: the weeks between its first two days, whatever order
  // they were said in, and one week at the least.
  const weeks = (...days) =>
    store
      .act({
        ...lay,
        meetings: days.map((date) => ({
          date,
          time: null,
          planType: "checkpoint",
        })),
      })
      .plans.at(-1).series.weeks;
  t.assert.strictEqual(weeks("2027-04-06", "2027-04-13", "2027-05-04"), 1);
  t.assert.strictEqual(weeks("2027-04-27", "2027-04-06", "2027-05-18"), 3);
  t.assert.strictEqual(weeks("2027-04-06", "2027-04-08"), 1);
  t.assert.strictEqual(weeks("2027-04-06", "2027-04-06"), 1);
  // Over the day the clocks change, four weeks are four weeks.
  t.assert.strictEqual(weeks("2027-03-16", "2027-04-13"), 4);
  t.assert.strictEqual(weeks("2027-01-05", "2029-01-02"), 52);
  const laidOut = plans().length;

  // It is of a project there is, has a name, a time zone there is, from
  // one meeting to 52, each on a day, of a type there is and as long as a
  // meeting may be.
  const one = lay.meetings[1];
  for (const wrong of [
    {title: " "},
    {zone: "Mars/Olympus"},
    {place: "x".repeat(201)},
    {objectives: "x".repeat(5001)},
    {meetings: []},
    {meetings: Array.from({length: 53}, () => one)},
    {meetings: [{...one, date: "5 January"}]},
    {meetings: [{...one, date: null}]},
    {meetings: [{...one, time: "25:00"}]},
    {meetings: [{...one, minutes: 4}]},
    {meetings: [{...one, minutes: 1441}]},
    {meetings: [{...one, planType: "standup"}]},
    {meetings: [{...one, title: " "}]},
    {meetings: [{date: one.date, time: one.time}]},
  ]) {
    t.assert.throws(() => store.act({...lay, ...wrong}), Error);
  }

  t.assert.throws(
    () => store.act({...lay, projectId: crypto.randomUUID()}),
    /Project not found\./v,
  );
  // Refused, it made none of its meetings.
  t.assert.strictEqual(plans().length, laidOut);
  // The longest there is: 52 meetings, in the order they were said.
  const long = store.act({
    ...lay,
    meetings: Array.from({length: 52}, (_, at) => ({
      date: toDay(new Date(2028, 0, 4 + at * 7, 12)),
      time: "15:30",
      planType: at === 0 ? "kickoff" : at === 51 ? "roundoff" : "checkpoint",
    })),
  }).plans;
  t.assert.strictEqual(long.length, laidOut + 52);
  t.assert.deepStrictEqual(
    [long.at(-52).date, long.at(-1).date, long.at(-1).series.weeks],
    ["2028-01-04", "2028-12-26", 1],
  );
  t.assert.strictEqual(seriesOf(store.read(), long.at(-1)).length, 52);
});

test("a sprint planned before Zulip has said who is who is nobody's, with the project's people in it", async (t) => {
  const {store} = await fixture(t);
  store.act({type: "create-project", title: "Early", description: ""});
  const [project] = store.read().projects;
  store.act({type: "add-member", id: project.id, name: "Noor Haddad"});
  store.act({type: "add-member", id: project.id, name: "Lin Wei"});
  const [noor, lin] = store.read().people;
  store.act({
    type: "member-as",
    id: project.id,
    personId: lin.id,
    as: "observer",
  });
  const made = store.act({
    type: "plan-sprint",
    projectId: project.id,
    title: "Early: sprint sync",
    zone: "",
    meetings: [
      {date: "2027-01-05", time: null, planType: "kickoff"},
      {date: "2027-01-12", time: null, planType: "roundoff"},
    ],
  }).plans;
  t.assert.deepStrictEqual(
    made.map((one) => [
      one.ownerId,
      one.people,
      one.zone,
      one.place,
      one.objectives,
      one.type,
      one.series.weeks,
    ]),
    [
      [null, [{personId: noor.id, role: ""}], "", "", "", "kickoff", 1],
      [null, [{personId: noor.id, role: ""}], "", "", "", "roundoff", 1],
    ],
  );
});

test("an artifact says who added it: whoever is at this computer, by name", async (t) => {
  const {store, paper, directory, library: where} = await fixture(t);
  // Before Zulip has said who is at this computer, nobody is named.
  const early = (await store.importFiles([paper], null)).papers.at(-1);
  t.assert.strictEqual(early.by, "");
  const typed = store.addDocument("Early notes", "# Early\n", "meeting");
  const by = (id) => store.read().papers.find((one) => one.id === id).by;
  t.assert.strictEqual(by(typed), "");

  // Once it has, a file that is imported and a document that is added say
  // that person's name; so does the file of an answer.
  store.act({
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "ada@iliad.ac"},
      {zulipId: 12, name: "Noor Haddad", email: "noor@iliad.ac"},
    ],
  });
  const second = path.join(directory, "Second_paper.md");
  const third = path.join(directory, "Third_paper.md");
  await fs.writeFile(second, "# Second\n");
  await fs.writeFile(third, "# Third\n");
  const both = (await store.importFiles([second, third], null)).papers.slice(
    -2,
  );
  t.assert.deepStrictEqual(
    both.map((one) => [one.title, one.by]),
    [
      ["Second paper", "Ada Park"],
      ["Third paper", "Ada Park"],
    ],
  );
  const written = store.addDocument("Sync, 2027-01-05", "# Sync\n", "meeting");
  t.assert.strictEqual(by(written), "Ada Park");
  const ofAnswer = (await store.importFiles([second], null, true)).papers.at(
    -1,
  );
  t.assert.deepStrictEqual(
    [ofAnswer.ofAnswer, ofAnswer.by],
    [true, "Ada Park"],
  );
  // Those from before keep saying nobody.
  t.assert.deepStrictEqual([by(early.id), by(typed)], ["", ""]);

  // It is the name they had then: renamed in Zulip, what they added before
  // says the old name and what they add now the new one. Changing the
  // artifact leaves who added it.
  store.act({
    type: "sync-people",
    me: 11,
    people: [{zulipId: 11, name: "Ada Park-Lee", email: "ada@iliad.ac"}],
  });
  const fourth = path.join(directory, "Fourth_paper.md");
  await fs.writeFile(fourth, "# Fourth\n");
  const later = (await store.importFiles([fourth], null)).papers.at(-1);
  t.assert.strictEqual(later.by, "Ada Park-Lee");
  store.act({
    type: "save-paper",
    id: both[0].id,
    title: "Second paper, renamed",
    tags: [],
    projectId: null,
  });
  t.assert.strictEqual(by(both[0].id), "Ada Park");
  // It holds after a restart; an artifact written before artifacts said
  // who added them is read as one that does not say.
  t.assert.deepStrictEqual(
    new SriStore(where).read().papers.map((one) => one.by),
    store.read().papers.map((one) => one.by),
  );
  const file = path.join(where, "library.json");
  const older = JSON.parse(await fs.readFile(file, "utf8"));
  for (const one of older.papers) {
    t.assert.ok("by" in one);
    delete one.by;
  }

  await fs.writeFile(file, JSON.stringify(older));
  t.assert.deepStrictEqual(
    new SriStore(where).read().papers.map((one) => one.by),
    older.papers.map(() => ""),
  );
});

test("what people read: the app's name, and to-dos where there were commitments", (t) => {
  t.assert.strictEqual(workspaceName, "Central Command");
  // The parts a meeting's type starts out with that are about to-dos.
  const titles = (type, kind) =>
    planTemplate(type)
      .filter((part) => part.kind === kind)
      .map((part) => part.title);
  t.assert.deepStrictEqual(titles("checkpoint", "commitments"), [
    "To-do check",
  ]);
  t.assert.deepStrictEqual(titles("checkpoint", "blockers"), [
    "Blockers and key updates",
  ]);
  t.assert.deepStrictEqual(titles("checkpoint", "next"), [
    "Next week's to-dos",
  ]);
  t.assert.deepStrictEqual(titles("kickoff", "next"), ["Week 1 to-dos"]);
  t.assert.strictEqual(planTemplate("kickoff").at(-1).title, "Week 1 to-dos");
  // A checkpoint's memo.
  t.assert.deepStrictEqual(sriMemoParts, {
    state: "Current state",
    changed: "What changed",
    blockers: "Blockers",
    next: "Next week's to-dos",
  });
  // Nothing a type starts out with is still called a commitment.
  for (const type of Object.keys(sriPlanTypes)) {
    for (const part of planTemplate(type)) {
      t.assert.doesNotMatch(part.title, /commitment/iv);
    }
  }
});

test("the meetings a meeting is repeated as are held where it is and are to bring what it is; a posted meeting says both", async (t) => {
  const {store} = await fixture(t);
  store.act({type: "create-project", title: "Probe", description: ""});
  const [project] = store.read().projects;
  const {id} = store
    .act({
      type: "plan-meeting",
      projectId: project.id,
      questionId: null,
      title: "Weekly sync",
    })
    .plans.at(-1);
  store.act({
    type: "save-plan",
    id,
    title: "Weekly sync",
    date: "2027-01-05",
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
    place: "Room 2",
    objectives: "Agree the widths.\nName who reruns them.",
  });
  store.act({type: "plan-repeat", id, weeks: 1, count: 3});
  const library = store.read();
  t.assert.deepStrictEqual(
    library.plans.map((one) => [one.date, one.place, one.objectives]),
    ["2027-01-05", "2027-01-12", "2027-01-19"].map((day) => [
      day,
      "Room 2",
      "Agree the widths.\nName who reruns them.",
    ]),
  );
  // What is posted of a meeting, and shown of it in a calendar, says where
  // it is held and what it is to bring, after when it is; one that says
  // neither has neither line.
  t.assert.deepStrictEqual(
    planMarkdown(library, library.plans[1]).split("\n").slice(0, 5),
    [
      "**Planned:** 2027-01-12 15:30 Amsterdam time, 45 minutes",
      "**Where:** Room 2",
      "",
      "**Objectives and deliverables**",
      "Agree the widths.",
    ],
  );
  store.act({
    type: "save-plan",
    id,
    title: "Weekly sync",
    date: "2027-01-05",
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
    place: "",
    objectives: "",
  });
  t.assert.strictEqual(
    planMarkdown(store.read(), store.read().plans[0]),
    "**Planned:** 2027-01-05 15:30 Amsterdam time, 45 minutes",
  );
});

test("a project has one manager: appointing someone makes whoever managed it a member, and the manager is not made anything else", async (t) => {
  const {store, library: where} = await fixture(t);
  const {project, ada, noor, sam, lin, members} = staffed(store);
  const file = path.join(where, "library.json");
  const role = (person, to, id = project.id) =>
    store.act({type: "member-role", id, personId: person.id, role: to});
  const seat = (person, as) =>
    store.act({type: "member-as", id: project.id, personId: person.id, as});
  // What is said to whoever tries to make the manager something else.
  t.assert.strictEqual(
    sriOneManager,
    "A project always has one manager. To change who that is, appoint another person as its manager: whoever was before is then a member.",
  );

  // Ada made the project and manages it. She is not made a member: that is
  // said, and nothing is written.
  const before = await fs.readFile(file, "utf8");
  t.assert.throws(() => role(ada, "member"), {
    name: "Error",
    message: sriOneManager,
  });
  t.assert.strictEqual(await fs.readFile(file, "utf8"), before);
  // Appointed while she is the manager, she is that still, and nobody
  // else is anything else.
  role(ada, "owner");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", ""],
  ]);

  // Noor, the scientific lead, is appointed: she is the manager and nothing
  // beside it, and Ada is a member. Who observes still does.
  seat(noor, "lead");
  seat(lin, "observer");
  role(noor, "owner");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "member", ""],
    ["Noor Haddad", "owner", ""],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "member", "observer"],
  ]);
  // Neither is the new manager made a member, by herself or by anyone.
  t.assert.throws(() => role(noor, "member"), {message: sriOneManager});
  t.assert.deepStrictEqual(members()[1], ["Noor Haddad", "owner", ""]);
  // A member made a member is what they were.
  role(sam, "member");
  t.assert.deepStrictEqual(members()[2], ["Sam Okafor", "member", ""]);

  // A project from when it could have several managers: appointing one
  // person makes every other of them a member, and an observer who is
  // appointed observes no longer.
  const older = JSON.parse(await fs.readFile(file, "utf8"));
  for (const member of older.projects[0].members.slice(0, 3)) {
    member.role = "owner";
  }

  await fs.writeFile(file, JSON.stringify(older));
  t.assert.deepStrictEqual(
    members().map(([, what]) => what),
    ["owner", "owner", "owner", "member"],
  );
  role(lin, "owner");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park", "member", ""],
    ["Noor Haddad", "member", ""],
    ["Sam Okafor", "member", ""],
    ["Lin Wei", "owner", ""],
  ]);

  // It is the manager of this project that is appointed: another project
  // keeps its own, and only someone who is in a project is appointed.
  const elsewhere = store
    .act({type: "create-project", title: "Elsewhere", description: ""})
    .projects.at(-1);
  store.act({type: "add-member", id: elsewhere.id, name: "Sam Okafor"});
  role(sam, "owner", elsewhere.id);
  const seats = (id) =>
    store
      .read()
      .projects.find((one) => one.id === id)
      .members.map((one) => [one.personId, one.role]);
  t.assert.deepStrictEqual(seats(elsewhere.id), [
    [ada.id, "member"],
    [sam.id, "owner"],
  ]);
  t.assert.deepStrictEqual(seats(project.id).at(-1), [lin.id, "owner"]);
  t.assert.throws(
    () => role(noor, "owner", elsewhere.id),
    /Member not found\./v,
  );
  t.assert.throws(
    () => role(noor, "owner", crypto.randomUUID()),
    /Project not found\./v,
  );
  t.assert.deepStrictEqual(seats(elsewhere.id), [
    [ada.id, "member"],
    [sam.id, "owner"],
  ]);
  // It holds after a restart.
  t.assert.deepStrictEqual(
    new SriStore(where).read().projects.map((one) => one.members),
    store.read().projects.map((one) => one.members),
  );
});

// A library whose person, Ada, only observes a project that Noor manages:
// a project with notes, a to-do, a topic and its answer, a meeting and an
// artifact, all from before she observed it. Beside it she has a project of
// her own and an artifact in no project.
async function observing(t) {
  const {store, library: where, paper, directory} = await fixture(t);
  const {project, ada, noor, sam, members} = staffed(store);
  const {id} = project;
  store.act({type: "add-task", projectId: id, text: "Rerun the sweep"});
  const topic = store
    .act({type: "ask", text: "Every width?", detail: "", projectId: id})
    .questions.at(-1);
  const answer = store
    .act({
      type: "answer",
      questionId: topic.id,
      text: "Not yet.",
      paperId: null,
      title: "",
      from: "self",
      verdict: null,
      summary: "",
    })
    .answers.at(-1);
  const plan = store
    .act({type: "plan-meeting", projectId: id, questionId: topic.id})
    .plans.at(-1);
  const inIt = (await store.importFiles([paper], id)).papers.at(-1);
  const loose = (await store.importFiles([paper], null)).papers.at(-1);
  const own = store
    .act({type: "create-project", title: "Her own", description: ""})
    .projects.at(-1);
  store.act({type: "member-role", id, personId: noor.id, role: "owner"});
  store.act({type: "member-as", id, personId: ada.id, as: "observer"});
  const file = path.join(where, "library.json");
  const said =
    "You are an observer of Probe study: an observer reads a project and changes nothing in it.";
  // The change is refused in those words, and nothing is written.
  const refused = async (action) => {
    const before = await fs.readFile(file, "utf8");
    t.assert.throws(
      () => store.act(action),
      {name: "Error", message: said},
      action.type,
    );
    t.assert.strictEqual(await fs.readFile(file, "utf8"), before, action.type);
  };

  return {
    store,
    where,
    paper,
    directory,
    file,
    id,
    project: () => store.read().projects.find((one) => one.id === id),
    ada,
    noor,
    sam,
    members,
    topic,
    answer,
    plan,
    inIt,
    loose,
    own,
    said,
    refused,
  };
}

test("an observer reads a project and changes nothing in it: not its notes, a to-do, a topic, an answer, a meeting or an artifact", async (t) => {
  const {
    store,
    where,
    paper,
    file,
    id,
    project,
    ada,
    sam,
    members,
    topic,
    answer,
    plan,
    inIt,
    loose,
    own,
    said,
    refused,
  } = await observing(t);
  t.assert.deepStrictEqual(members().slice(0, 2), [
    ["Ada Park", "member", "observer"],
    ["Noor Haddad", "owner", ""],
  ]);
  t.assert.strictEqual(store.read().me, ada.id);
  const [task] = project().tasks;

  // What the project says of itself: its name, its notes, its links, the
  // thread of its meetings, and who is its lead.
  await refused({
    type: "save-project",
    id,
    title: "Probe study",
    description: "",
    notes: "Typed by an observer.",
    tasks: project().tasks,
  });
  await refused({
    type: "project-link",
    id,
    url: "https://wiki.example.org/probe-study",
    title: "",
  });
  await refused({
    type: "project-meetings",
    id,
    thread: "https://chat.invalid/#narrow/channel/77-probe/topic/Meetings",
  });
  await refused({type: "member-as", id, personId: sam.id, as: "lead"});
  // Nor does she say that she observes no longer: whoever manages it does.
  await refused({type: "member-as", id, personId: ada.id, as: ""});

  // A to-do: none is added, ticked, given to someone or taken away.
  await refused({type: "add-task", projectId: id, text: "An observer's"});
  await refused({type: "set-task", projectId: id, id: task.id, done: true});
  await refused({
    type: "set-task",
    projectId: id,
    id: task.id,
    ownerId: ada.id,
  });
  await refused({type: "delete-task", projectId: id, id: task.id});

  // A topic: none is added, reworded, taken up, moved into the project
  // from elsewhere or deleted.
  await refused({type: "ask", text: "May I ask?", detail: "", projectId: id});
  const save = {
    type: "save-question",
    id: topic.id,
    text: "Every width, really?",
    detail: "",
    projectId: id,
    askedBy: "",
    threads: [],
  };
  await refused(save);
  await refused({...save, text: topic.text, projectId: null});
  await refused({type: "question-people", id: topic.id, people: ["Ada Park"]});
  await refused({type: "delete-question", id: topic.id});
  const hers = store
    .act({type: "ask", text: "Her own?", detail: "", projectId: own.id})
    .questions.at(-1);
  await refused({...save, id: hers.id, text: hers.text});

  // An answer to a topic of it.
  const said2 = {
    text: "Now it is.",
    paperId: null,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  };
  await refused({type: "answer", questionId: topic.id, ...said2});
  await refused({type: "save-answer", id: answer.id, ...said2});
  await refused({type: "delete-answer", id: answer.id});

  // A meeting: none is planned, alone or as a sprint's, changed, said to
  // have been held, or deleted.
  await refused({type: "plan-meeting", projectId: id, questionId: null});
  await refused({
    type: "plan-sprint",
    projectId: id,
    title: "Sprint 4",
    zone: "Europe/Amsterdam",
    meetings: [
      {date: "2027-01-05", time: "15:00", minutes: 45, planType: "kickoff"},
      {date: "2027-01-12", time: "15:00", minutes: 45, planType: "roundoff"},
    ],
  });
  await refused({
    type: "save-plan",
    id: plan.id,
    title: "An observer's name for it",
    date: "2027-01-05",
    time: "15:00",
    minutes: 45,
  });
  await refused({type: "plan-held", id: plan.id, held: true});
  await refused({type: "plan-decided", id: plan.id, text: "Ship it.", by: ""});
  await refused({type: "delete-plan", id: plan.id});
  await refused({type: "delete-plan", id: plan.id, events: "keep"});

  // An artifact: none of hers is put in the project, by filing it there,
  // by sharing it there or by putting it on a meeting to be read; and none
  // that is in it is renamed, taken out of it or deleted.
  await refused({
    type: "save-paper",
    id: loose.id,
    title: loose.title,
    tags: [],
    projectId: id,
  });
  await refused({type: "paper-share", id: loose.id, projectId: id, on: true});
  await refused({type: "plan-reading", id: plan.id, paperId: loose.id});
  await refused({
    type: "save-paper",
    id: inIt.id,
    title: "An observer's name for it",
    tags: [],
    projectId: id,
  });
  await refused({
    type: "save-paper",
    id: inIt.id,
    title: inIt.title,
    tags: [],
    projectId: null,
  });
  await refused({type: "paper-share", id: inIt.id, projectId: id, on: false});
  await refused({type: "delete-paper", id: inIt.id});
  // Its file is still there, as the artifact is.
  await fs.access(store.paperPath(inIt.id));

  // Nor is a file added to the project: none is copied, none is listed.
  const copies = async () =>
    (await fs.readdir(path.join(where, "papers"))).toSorted();
  const [had, before] = [await copies(), await fs.readFile(file, "utf8")];
  await t.assert.rejects(store.importFiles([paper], id), {
    name: "Error",
    message: said,
  });
  t.assert.deepStrictEqual(await copies(), had);
  t.assert.strictEqual(await fs.readFile(file, "utf8"), before);

  // The project is as it was, through all of it.
  t.assert.deepStrictEqual(
    [
      project().notes,
      project().tasks.map((one) => [one.text, one.done, one.ownerId]),
      project().links,
      project().meetings,
      store
        .read()
        .questions.map((one) => [one.text, one.projectId, one.people]),
      store.read().answers.map((one) => one.text),
      store.read().plans.map((one) => [one.title, one.held, one.reading]),
      store.read().papers.map((one) => [one.title, one.projectId, one.shares]),
    ],
    [
      "",
      [["Rerun the sweep", false, null]],
      [],
      "",
      [
        ["Every width?", id, []],
        ["Her own?", own.id, []],
      ],
      ["Not yet."],
      [["Meeting on Every width?", false, []]],
      [
        ["A research paper", id, []],
        ["A research paper", null, []],
      ],
    ],
  );
});

test("an observer changes what is not the project's: other projects, their own artifacts and Google account; and takes themselves out", async (t) => {
  const {store, paper, id, project, ada, members, loose, own, refused} =
    await observing(t);
  // Her own Google account is hers to link, though the project says it to
  // its people.
  t.assert.ok(sharedDocs(store.read(), id).has("person/11"));
  store.act({
    type: "link-google",
    personId: ada.id,
    google: "ada.park@example.org",
  });
  t.assert.strictEqual(
    store.read().people.find((one) => one.id === ada.id).google,
    "ada.park@example.org",
  );
  t.assert.strictEqual(
    sharedDocs(store.read(), id).get("person/11").google,
    "ada.park@example.org",
  );

  // Another project is changed as ever: its notes, a to-do, a topic, a
  // meeting, an artifact.
  store.act({
    type: "save-project",
    id: own.id,
    title: "Her own",
    description: "",
    notes: "Hers to write.",
    tasks: [],
  });
  store.act({type: "add-task", projectId: own.id, text: "Hers to do"});
  const topic = store
    .act({type: "ask", text: "Her own?", detail: "", projectId: own.id})
    .questions.at(-1);
  store.act({type: "plan-meeting", projectId: own.id, questionId: topic.id});
  await store.importFiles([paper], own.id);
  store.act({type: "paper-share", id: loose.id, projectId: own.id, on: true});
  store.act({
    type: "save-paper",
    id: loose.id,
    title: "Renamed by her",
    tags: ["hers"],
    projectId: own.id,
  });
  const mine = store.read();
  t.assert.deepStrictEqual(
    [
      mine.projects.find((one) => one.id === own.id).notes,
      mine.projects.find((one) => one.id === own.id).tasks.map((x) => x.text),
      mine.questions.filter((one) => one.projectId === own.id).length,
      mine.plans.filter((one) => one.projectId === own.id).length,
      mine.papers
        .filter((one) => one.projectId === own.id)
        .map((one) => one.title),
    ],
    [
      "Hers to write.",
      ["Hers to do"],
      1,
      1,
      ["Renamed by her", "A research paper"],
    ],
  );
  // What is in no project is hers too, and that she looked at the project
  // is noted on her computer.
  store.act({type: "ask", text: "In no project?", detail: "", projectId: null});
  await store.importFiles([paper], null);
  t.assert.strictEqual(project().openedAt, null);
  store.act({type: "visit-project", id});
  t.assert.notStrictEqual(project().openedAt, null);

  // Still nothing of the observed project is hers to change...
  await refused({type: "add-task", projectId: id, text: "An observer's"});
  // ...but she takes herself out of it, and is in it no longer.
  store.act({type: "drop-member", id, personId: ada.id});
  t.assert.deepStrictEqual(
    members().map(([name]) => name),
    ["Noor Haddad", "Sam Okafor", "Lin Wei"],
  );
});

// What is owed in a project is part of what the project holds, and the
// store takes a record off by itself once it is done or not wanted. In a
// project the person only observes that is not theirs to do: left to
// them, it would be the observer's change, and the library would refuse
// whatever they were doing at that moment, in any project.
test("a record of something owed in a project the person observes is left to the others, and stops nothing of the observer's own", async (t) => {
  const {store, id, project, ada, own, refused} = await observing(t);
  // As it arrives from the service: a record that is owed no more (the
  // meetings conversation it was about is there), and one of a memo's
  // reminder, which is never owed.
  const stale = [
    {
      id: crypto.randomUUID(),
      what: "meetings-thread",
      about: id,
      for: 12,
      since: "2027-01-04T09:00:00.000Z",
      reason: "the bot is not in that channel",
      via: "Claude in a test",
    },
    {
      id: crypto.randomUUID(),
      what: "memo-reminder",
      about: store.read().plans[0].id,
      for: 12,
      since: "2027-01-04T09:00:00.000Z",
      reason: "",
      via: "Claude in a test",
    },
  ];
  store.change((draft) => {
    const observed = draft.projects.find((one) => one.id === id);
    observed.channel = "https://chat.invalid/#narrow/channel/77-probe";
    observed.meetings =
      "https://chat.invalid/#narrow/channel/77-probe/topic/Meetings";
    observed.owed = stale;
  });
  // Her own things are changed as ever, and the records stay as they are.
  store.act({type: "add-task", projectId: own.id, text: "Hers to do"});
  store.act({type: "visit-project", id});
  store.act({type: "ask", text: "In no project?", detail: "", projectId: null});
  t.assert.deepStrictEqual(project().owed, stale);
  t.assert.deepStrictEqual(owedFor(store.read(), new Date()), []);
  await refused({type: "add-task", projectId: id, text: "An observer's"});
  // No longer an observer, her library tidies them like anyone's.
  store.change((draft) => {
    draft.projects
      .find((one) => one.id === id)
      .members.find((one) => one.personId === ada.id).as = "";
  });
  store.act({type: "visit-project", id});
  t.assert.deepStrictEqual(project().owed, []);
});

test("an observer deletes the project from their library, and what they added to it before stays theirs", async (t) => {
  const {store, id, inIt, own} = await observing(t);
  store.act({type: "delete-project", id});
  const after = store.read();
  t.assert.deepStrictEqual(
    after.projects.map((one) => one.id),
    [own.id],
  );
  t.assert.deepStrictEqual(after.plans, []);
  t.assert.deepStrictEqual(
    after.papers.map((one) => [one.projectId, one.origin]),
    [
      [null, "own"],
      [null, "own"],
    ],
  );
  await fs.access(store.paperPath(inIt.id));
});

// What the app does by itself, as opposed to what the person does: it takes
// from Zulip what people are called. The project names whoever has a seat
// in it, a to-do or a part in a meeting, so a new name of any of them (the
// observer's own, to begin with) changes what the project holds. Refused,
// an observer's library is left without that name, and without any account
// that is new in the same answer.
test("what people are called in Zulip is not an observer's change: their own new name is taken, and a new account with it", async (t) => {
  const {store, id, ada} = await observing(t);
  t.assert.deepStrictEqual(
    sharedDocs(store.read(), id).get(`project/${id}`).seats,
    [{who: {z: 11, n: "Ada Park"}, as: "observer"}],
  );
  // Ada is renamed in Zulip, and another account is new to this computer
  // in the same answer.
  store.act({
    type: "sync-people",
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park-Lee", email: "ada@iliad.ac"},
      {zulipId: 15, name: "Kai Brandt", email: "kai@iliad.ac"},
    ],
  });
  t.assert.deepStrictEqual(
    store
      .read()
      .people.filter((one) => [11, 15].includes(one.zulipId))
      .map((one) => one.name),
    ["Ada Park-Lee", "Kai Brandt"],
  );
  // She observes the project still, under her new name.
  t.assert.strictEqual(store.read().me, ada.id);
  t.assert.deepStrictEqual(
    sharedDocs(store.read(), id).get(`project/${id}`).seats,
    [{who: {z: 11, n: "Ada Park-Lee"}, as: "observer"}],
  );
});

// The app of whoever a meeting is sends the reminder of its memo, and then
// notes that it did. Refused, the meeting stays unreminded, and the page
// sends the reminder again a quarter of a minute later, and again.
test("that a memo's reminder was sent is not an observer's change: it is noted on a meeting that is theirs", async (t) => {
  const {store, plan, ada} = await observing(t);
  // The meeting is hers: she planned it before she observed the project.
  t.assert.strictEqual(store.read().plans[0].ownerId, ada.id);
  t.assert.strictEqual(store.read().plans[0].reminded, "");
  store.act({type: "plan-reminded", id: plan.id});
  t.assert.notStrictEqual(store.read().plans[0].reminded, "");
});

// Before the memo is due, that app puts the reminder in Zulip to wait there
// and notes on the meeting which messages those are, and takes them back
// and notes that too. Refused, it would know of none and schedule another
// for everyone at each round, and could take none of them back.
test("which reminders of a memo wait in Zulip is not an observer's change: it is noted on a meeting that is theirs, and noted as gone", async (t) => {
  const {store, plan, ada} = await observing(t);
  t.assert.strictEqual(store.read().plans[0].ownerId, ada.id);
  t.assert.strictEqual(store.read().plans[0].scheduled, null);
  const scheduled = {
    by: 11,
    at: "2027-01-11T14:30:00.000Z",
    ids: [{to: 12, id: 7001}],
  };
  store.act({type: "plan-scheduled", id: plan.id, scheduled});
  t.assert.deepStrictEqual(store.read().plans[0].scheduled, scheduled);
  store.act({type: "plan-scheduled", id: plan.id, scheduled: null});
  t.assert.strictEqual(store.read().plans[0].scheduled, null);
});

// The same of a draft of what follows from a meeting: the app of whoever the
// meeting is says in its thread that the draft is there, and then notes
// that it did. Refused, the draft stays unsaid, and the page posts the same
// message in the thread again a quarter of a minute later, and again.
test("that a draft was said in the meeting's thread is not an observer's change: it is noted on a meeting that is theirs", async (t) => {
  const {store, plan, ada} = await observing(t);
  // A draft for her meeting, as it reaches her computer from the service
  // when someone else's app, or her agent, proposed it.
  store.change((draft) => {
    draft.plans[0].follow = {
      draftedAt: new Date().toISOString(),
      by: "Noor Haddad",
      from: "notes typed in by hand",
      cards: [
        {
          ...blankCard,
          id: crypto.randomUUID(),
          kind: "todo",
          text: "Rerun the sweep",
        },
      ],
      announced: false,
    };
  });
  t.assert.strictEqual(store.read().plans[0].ownerId, ada.id);
  t.assert.strictEqual(store.read().plans[0].follow.announced, false);
  store.act({type: "follow-announced", id: plan.id});
  t.assert.strictEqual(store.read().plans[0].follow.announced, true);
});

test("a meeting that is in Google Calendar is deleted all the same where its event is to stay there: one meeting, or those of a series", async (t) => {
  const {store} = await fixture(t);
  const {id, plan, project} = sprint(store);
  store.act({type: "plan-repeat", id, weeks: 1, count: 5});
  const ids = seriesOf(store.read(), plan()).map((one) => one.id);
  const left = () => store.read().plans.map((one) => ids.indexOf(one.id));
  const event = {
    id: "event1",
    url: "",
    meet: "",
    invited: [],
    sentAt: new Date().toISOString(),
    by: null,
    master: "",
  };
  store.setPlanEvent(ids[1], event);
  store.setPlanEvent(ids[3], {...event, id: "event3"});
  store.act({
    type: "add-task",
    projectId: project.id,
    text: "Rerun the sweep",
    planId: ids[1],
  });

  // Unless it is said that the event stays, a meeting that is in the
  // calendar is not deleted: not where nothing is said, and not where it
  // is said that the event was cancelled.
  const gone = {type: "delete-plan", id: ids[1]};
  t.assert.throws(
    () => store.act(gone),
    /Cancel the meeting's calendar event first\./v,
  );
  t.assert.throws(
    () => store.act({...gone, events: "cancelled"}),
    /Cancel the meeting's calendar event first\./v,
  );
  t.assert.throws(
    () => store.act({...gone, scope: "following"}),
    /Cancel the calendar events of these meetings first\./v,
  );
  t.assert.throws(() => store.act({...gone, events: "delete"}), Error);
  t.assert.deepStrictEqual(left(), [0, 1, 2, 3, 4]);

  // Said to stay, the event does not stand in the way: the one meeting
  // goes, the others stay with theirs, and its to-do stays the project's.
  store.act({...gone, events: "keep"});
  t.assert.deepStrictEqual(left(), [0, 2, 3, 4]);
  t.assert.deepStrictEqual(
    store.read().plans.map((one) => one.event?.id ?? null),
    [null, null, "event3", null],
  );
  t.assert.deepStrictEqual(
    store.read().projects[0].tasks.map((step) => step.text),
    ["Rerun the sweep"],
  );

  // From one on, one of which is in the calendar: refused, and then all
  // of them go.
  const following = {type: "delete-plan", id: ids[2], scope: "following"};
  t.assert.throws(
    () => store.act(following),
    /Cancel the calendar events of these meetings first\./v,
  );
  t.assert.deepStrictEqual(left(), [0, 2, 3, 4]);
  store.act({...following, events: "keep"});
  t.assert.deepStrictEqual(left(), [0]);

  // All that were not held, two of which are in the calendar: the one that
  // was held stays, as the record, with its event.
  const again = sprint(store);
  store.act({type: "plan-repeat", id: again.id, weeks: 1, count: 4});
  const more = seriesOf(store.read(), again.plan()).map((one) => one.id);
  for (const [at, one] of more.entries()) {
    if (at > 0) {
      store.setPlanEvent(one, {...event, id: `again${at}`, master: "again"});
    }
  }

  store.act({type: "plan-held", id: more[1], held: true});
  const all = {type: "delete-plan", id: more[2], scope: "all"};
  t.assert.throws(
    () => store.act(all),
    /Cancel the calendar events of these meetings first\./v,
  );
  store.act({...all, events: "keep"});
  t.assert.deepStrictEqual(
    store.read().plans.map((one) => [one.id, one.event?.id ?? null]),
    [
      [ids[0], null],
      [more[1], "again1"],
    ],
  );
  // A meeting with no event is deleted the same way, whatever is said.
  store.act({type: "delete-plan", id: ids[0], events: "keep"});
  t.assert.deepStrictEqual(
    store.read().plans.map((one) => one.id),
    [more[1]],
  );
  // A meeting of no series that is in the calendar.
  const loose = sprint(store);
  store.setPlanEvent(loose.id, {...event, id: "loose"});
  t.assert.throws(
    () => store.act({type: "delete-plan", id: loose.id, scope: "all"}),
    /Cancel the meeting's calendar event first\./v,
  );
  store.act({type: "delete-plan", id: loose.id, scope: "all", events: "keep"});
  t.assert.deepStrictEqual(
    store.read().plans.map((one) => one.id),
    [more[1]],
  );
});

// An artifact that came from a project on the service, as the library has
// it once its file was fetched: what is said of it, and its file.
async function arrived(store, projectId, title, shares = []) {
  const id = crypto.randomUUID();
  const body = `# ${title}\n`;
  store.change((draft) => {
    draft.papers.push({
      id,
      title,
      fileName: `${id}.md`,
      size: body.length,
      tags: [],
      projectId,
      createdAt: new Date().toISOString(),
      openedAt: null,
      kind: null,
      description: "",
      ofAnswer: false,
      by: "Noor Haddad",
      shares,
      sha256: crypto.createHash("sha256").update(body).digest("hex"),
      here: true,
      origin: "shared",
    });
  });
  const file = store.paperPath(id);
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, body);
  return {id, file};
}

const projectsNamed = (store, ...titles) =>
  titles.map((title) =>
    store.act({type: "create-project", title, description: ""}).projects.at(-1),
  );

test("an artifact is shared in a further project or taken out of one: out of the project it is filed under, it is filed under the next, or under none", async (t) => {
  const {store, paper} = await fixture(t);
  const [a, b, c] = projectsNamed(store, "Probe study", "Sweeps", "Writing");
  const report = (await store.importFiles([paper], null)).papers.at(-1);
  const share = (projectId, on = true, id = report.id) =>
    store.act({type: "paper-share", id, projectId, on});
  const now = (id = report.id) => {
    const one = store.read().papers.find((each) => each.id === id);
    return one && [one.projectId, one.shares];
  };

  const sharedIn = (id = report.id) =>
    [a, b, c]
      .filter((one) => sharedDocs(store.read(), one.id).has(`paper/${id}`))
      .map((one) => one.title);

  // Just added, it is in no project and shared with nobody.
  t.assert.deepStrictEqual(
    [now(), paperProjects(report), sharedIn()],
    [[null, []], [], []],
  );
  // Shared in a project while it is filed under none, it is filed there.
  share(a.id);
  t.assert.deepStrictEqual([now(), sharedIn()], [[a.id, []], ["Probe study"]]);
  // In a further project it is shared as well, once however often that is
  // said; where it is filed it is shared already.
  share(b.id);
  share(b.id);
  share(a.id);
  t.assert.deepStrictEqual(now(), [a.id, [b.id]]);
  share(c.id);
  t.assert.deepStrictEqual(now(), [a.id, [b.id, c.id]]);
  t.assert.deepStrictEqual(paperProjects(store.read().papers[0]), [
    a.id,
    b.id,
    c.id,
  ]);
  t.assert.deepStrictEqual(sharedIn(), ["Probe study", "Sweeps", "Writing"]);

  // Taken out of a further project, it stays where it is filed; taken out
  // of one it is not in, or of none there is, nothing changes.
  share(b.id, false);
  t.assert.deepStrictEqual(now(), [a.id, [c.id]]);
  share(b.id, false);
  share(crypto.randomUUID(), false);
  t.assert.deepStrictEqual(now(), [a.id, [c.id]]);
  t.assert.deepStrictEqual(sharedIn(), ["Probe study", "Writing"]);
  // Taken out of the project it is filed under, it is filed under the next
  // it is shared in; out of the last one, under none. It is the person's
  // own, and stays in the library with its file.
  share(b.id);
  t.assert.deepStrictEqual(now(), [a.id, [c.id, b.id]]);
  share(a.id, false);
  t.assert.deepStrictEqual(now(), [c.id, [b.id]]);
  share(c.id, false);
  t.assert.deepStrictEqual(now(), [b.id, []]);
  share(b.id, false);
  t.assert.deepStrictEqual([now(), sharedIn()], [[null, []], []]);
  t.assert.strictEqual(store.read().papers[0].origin, "own");
  await fs.access(store.paperPath(report.id));

  // It is an artifact that is shared, in a project there is.
  t.assert.throws(() => share(crypto.randomUUID()), /Project not found\./v);
  t.assert.throws(
    () => share(a.id, true, crypto.randomUUID()),
    /Paper not found\./v,
  );
  const ofAnswer = (await store.importFiles([paper], null, true)).papers.at(-1);
  t.assert.throws(() => share(a.id, true, ofAnswer.id), {
    message: "An answer's file is the answer's, and no artifact.",
  });
  t.assert.throws(
    () => store.act({type: "paper-share", id: report.id, projectId: a.id}),
    Error,
  );
  t.assert.deepStrictEqual(now(), [null, []]);

  // Out of a project, it is off what that project's meetings are to read,
  // unless its file is in Zulip for the others: then its name and that
  // place stay. What another project's meeting is to read is left alone.
  const planIn = (project) =>
    store
      .act({type: "plan-meeting", projectId: project.id, questionId: null})
      .plans.at(-1).id;
  const [first, second, other] = [planIn(a), planIn(a), planIn(b)];
  for (const id of [first, second, other]) {
    store.act({type: "plan-reading", id, paperId: report.id});
  }

  t.assert.deepStrictEqual(now(), [a.id, [b.id]]);
  const reading = (id) =>
    store.read().plans.find((one) => one.id === id).reading;
  const where = "https://chat.invalid/user_uploads/2/ab/A_research-paper.md";
  store.act({
    type: "plan-reading-url",
    id: second,
    readingId: reading(second)[0].id,
    url: where,
  });
  share(a.id, false);
  t.assert.deepStrictEqual(now(), [b.id, []]);
  t.assert.deepStrictEqual(
    [first, second, other].map((id) =>
      reading(id).map((one) => [one.title, one.paperId, one.url]),
    ),
    [
      [],
      [["A research paper", null, where]],
      [["A research paper", report.id, ""]],
    ],
  );

  // An artifact that came from a project is not the person's own: still
  // in another project, it stays, filed under that one; in none any more,
  // it leaves the library, and its file the computer.
  const theirs = await arrived(store, a.id, "Noor's notes", [b.id]);
  t.assert.deepStrictEqual(now(theirs.id), [a.id, [b.id]]);
  share(a.id, false, theirs.id);
  t.assert.deepStrictEqual(now(theirs.id), [b.id, []]);
  await fs.access(theirs.file);
  share(b.id, false, theirs.id);
  t.assert.strictEqual(now(theirs.id), undefined);
  await t.assert.rejects(fs.access(theirs.file), /ENOENT/v);
  // The person's own are all still there.
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => one.id),
    [report.id, ofAnswer.id],
  );
});

test("what a meeting's people are to read is an artifact of the meeting's project from then on", async (t) => {
  const {store, paper} = await fixture(t);
  const [a, b] = projectsNamed(store, "Probe study", "Sweeps");
  const plan = store
    .act({type: "plan-meeting", projectId: a.id, questionId: null})
    .plans.at(-1);
  await store.importFiles([paper], null);
  await store.importFiles([paper], b.id);
  await store.importFiles([paper], a.id);
  const [loose, elsewhere, there] = store.read().papers;
  const read = (paperId) =>
    store.act({type: "plan-reading", id: plan.id, paperId});
  const now = () =>
    store.read().papers.map((one) => [one.projectId, one.shares]);

  // One that is in no project is filed under the meeting's; one that is
  // filed under another project is shared in the meeting's as well; one
  // that is the meeting's project's already stays as it is.
  read(loose.id);
  read(elsewhere.id);
  read(there.id);
  const filed = [
    [a.id, []],
    [b.id, [a.id]],
    [a.id, []],
  ];
  t.assert.deepStrictEqual(now(), filed);
  // Put on it again, nothing is said twice.
  read(loose.id);
  read(elsewhere.id);
  t.assert.deepStrictEqual(now(), filed);
  t.assert.strictEqual(store.read().plans[0].reading.length, 3);

  // So the project's people are told of each, and which artifact each
  // thing to read is; the other project has the one that is filed there.
  const docs = sharedDocs(store.read(), a.id);
  t.assert.deepStrictEqual(
    [...docs.keys()].filter((key) => key.startsWith("paper/")).toSorted(),
    [loose, elsewhere, there].map((one) => `paper/${one.id}`).toSorted(),
  );
  t.assert.deepStrictEqual(
    docs.get(`plan/${plan.id}`).reading.map((one) => one.paper),
    [loose.id, elsewhere.id, there.id],
  );
  t.assert.deepStrictEqual(
    [...sharedDocs(store.read(), b.id).keys()].filter((key) =>
      key.startsWith("paper/"),
    ),
    [`paper/${elsewhere.id}`],
  );

  // Taken off the meeting, it is still the project's artifact.
  store.act({
    type: "plan-drop-reading",
    id: plan.id,
    readingId: store.read().plans[0].reading[0].id,
  });
  t.assert.deepStrictEqual(now(), filed);
  // An answer's file is put on no meeting, and in no project by it.
  const ofAnswer = (await store.importFiles([paper], null, true)).papers.at(-1);
  t.assert.throws(
    () => read(ofAnswer.id),
    /An answer's file is no artifact\./v,
  );
  t.assert.deepStrictEqual(store.read().papers.at(-1).projectId, null);
});

test("deleting a project takes its artifacts out of it: the person's own stay, filed under another project or none, and those that came from it go", async (t) => {
  const {store, paper} = await fixture(t);
  const [a, b] = projectsNamed(store, "Probe study", "Sweeps");
  await store.importFiles([paper], a.id);
  await store.importFiles([paper], a.id);
  await store.importFiles([paper], b.id);
  await store.importFiles([paper], null);
  const [mine, both, other, loose] = store.read().papers;
  store.act({type: "paper-share", id: both.id, projectId: b.id, on: true});
  store.act({type: "paper-share", id: other.id, projectId: a.id, on: true});
  const theirs = await arrived(store, a.id, "Noor's notes");
  const theirsToo = await arrived(store, a.id, "Noor's sweep", [b.id]);
  const theirsElsewhere = await arrived(store, b.id, "Sam's notes", [a.id]);
  // A meeting of the other project is to read one that came from this one.
  const plan = store
    .act({type: "plan-meeting", projectId: b.id, questionId: null})
    .plans.at(-1);
  store.act({type: "plan-reading", id: plan.id, paperId: theirsToo.id});
  store.act({type: "ask", text: "Every width?", detail: "", projectId: a.id});

  const after = store.act({type: "delete-project", id: a.id});
  t.assert.deepStrictEqual(
    after.projects.map((one) => one.title),
    ["Sweeps"],
  );
  t.assert.deepStrictEqual(
    after.papers.map((one) => [one.id, one.projectId, one.shares, one.origin]),
    [
      [mine.id, null, [], "own"],
      [both.id, b.id, [], "own"],
      [other.id, b.id, [], "own"],
      [loose.id, null, [], "own"],
      [theirsToo.id, b.id, [], "shared"],
      [theirsElsewhere.id, b.id, [], "shared"],
    ],
  );
  // The file of the one that went is deleted; every other file is there.
  await t.assert.rejects(fs.access(theirs.file), /ENOENT/v);
  for (const one of after.papers) {
    // eslint-disable-next-line no-await-in-loop
    await fs.access(store.paperPath(one.id));
  }

  // What the other project's meeting is to read is still that artifact,
  // and the topic of the project that went is in no project.
  t.assert.deepStrictEqual(
    after.plans[0].reading.map((one) => one.paperId),
    [theirsToo.id],
  );
  t.assert.deepStrictEqual(
    after.questions.map((one) => [one.text, one.projectId]),
    [["Every width?", null]],
  );
  // Nothing of the project is said of an artifact any more.
  t.assert.ok(after.papers.every((one) => !paperProjects(one).includes(a.id)));
});

test("an artifact says the SHA-256 of its file from when it is added, that the file is on this computer and that it is the person's own; one from before says no hash yet", async (t) => {
  const {store, paper, directory, library: where} = await fixture(t);
  const hash = (bytes) =>
    crypto.createHash("sha256").update(bytes).digest("hex");
  // A file that is imported: the hash of its bytes, whatever they are.
  const figure = path.join(directory, "Figure_1.png");
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x00, 0xff]);
  await fs.writeFile(figure, bytes);
  const copy = path.join(directory, "The_same-again.md");
  await fs.copyFile(paper, copy);
  const {papers} = await store.importFiles([paper, figure, copy], null);
  // The SHA-256 of "# A paper\nLocal research notes.", as any tool says it.
  const known =
    "ebec11c6516db0d4bfada2c5e2e9f7086a7462bb96814854b28ac7fc71602892";
  t.assert.strictEqual(hash(await fs.readFile(paper)), known);
  t.assert.deepStrictEqual(
    papers.map((one) => [one.title, one.sha256, one.size]),
    [
      ["A research paper", known, 31],
      ["Figure 1", hash(bytes), 8],
      ["The same again", known, 31],
    ],
  );
  for (const one of papers) {
    t.assert.match(one.sha256, /^[\da-f]{64}$/v);
    t.assert.deepStrictEqual(
      [one.here, one.origin, one.shares],
      [true, "own", []],
    );
    // It is the hash of the library's own copy.
    t.assert.strictEqual(
      // eslint-disable-next-line no-await-in-loop
      hash(await fs.readFile(store.paperPath(one.id))),
      one.sha256,
    );
  }

  // The file of an answer has one too, and a document written here the
  // hash of its text as it is written to the file.
  const ofAnswer = (await store.importFiles([paper], null, true)).papers.at(-1);
  t.assert.strictEqual(ofAnswer.sha256, papers[0].sha256);
  const text = "# Sync\n\nNoor: the café sweep, 3 × 4.\n";
  const written = store.addDocument("Sync, 2027-01-05", text, "meeting");
  const typed = store.read().papers.find((one) => one.id === written);
  t.assert.deepStrictEqual(
    [typed.sha256, typed.size, typed.here, typed.origin, typed.shares],
    [hash(Buffer.from(text, "utf8")), Buffer.byteLength(text), true, "own", []],
  );
  t.assert.strictEqual(
    hash(await fs.readFile(store.paperPath(written))),
    typed.sha256,
  );

  // What is noted of an artifact later: its hash, its size, that its file
  // is here. Nothing else of it changes, and nothing of one there is not.
  const [first] = papers;
  const other = hash("other bytes");
  const noted = store.notePaper(first.id, {sha256: other, size: 11});
  t.assert.deepStrictEqual(noted.papers[0], {
    ...first,
    sha256: other,
    size: 11,
  });
  t.assert.strictEqual(
    store.notePaper(first.id, {here: false}).papers[0].here,
    false,
  );
  t.assert.deepStrictEqual(
    store.notePaper(crypto.randomUUID(), {here: false}),
    store.read(),
  );
  // A hash is sixty-four hexadecimal digits, or not known yet.
  t.assert.throws(() => store.notePaper(first.id, {sha256: "abc"}), Error);
  t.assert.throws(
    () => store.notePaper(first.id, {sha256: other.toUpperCase()}),
    Error,
  );
  t.assert.strictEqual(
    store.notePaper(first.id, {sha256: ""}).papers[0].sha256,
    "",
  );

  // A library written before artifacts were shared says none of it: each
  // artifact is read as the person's own, its file here, in no further
  // project, its hash not known yet.
  const file = path.join(where, "library.json");
  const older = JSON.parse(await fs.readFile(file, "utf8"));
  for (const one of older.papers) {
    for (const key of ["shares", "sha256", "here", "origin"]) {
      t.assert.ok(key in one, key);
      delete one[key];
    }
  }

  await fs.writeFile(file, JSON.stringify(older));
  t.assert.deepStrictEqual(
    new SriStore(where)
      .read()
      .papers.map((one) => [one.shares, one.sha256, one.here, one.origin]),
    older.papers.map(() => [[], "", true, "own"]),
  );
});

test("half of a character is taken out of what is written: a meeting named after a topic is cut at 240 characters, not through an emoji", async (t) => {
  const {store, library: where} = await fixture(t);
  const [project] = projectsNamed(store, "Probe study");
  // The emoji is characters 229 and 230 of the topic: named "Meeting on"
  // it, the meeting's name ends after the first of the two.
  const text = `${"a".repeat(228)}😀 and what follows`;
  t.assert.deepStrictEqual(
    [text.charCodeAt(228), text.charCodeAt(229), text.codePointAt(228)],
    [0xd8_3d, 0xde_00, 0x1_f6_00],
  );
  t.assert.strictEqual(
    `Meeting on ${text}`.slice(0, 240).isWellFormed(),
    false,
  );
  const topic = store
    .act({type: "ask", text, detail: "", projectId: project.id})
    .questions.at(-1);
  // The topic itself is whole.
  t.assert.strictEqual(topic.text, text);
  const made = store.act({
    type: "plan-meeting",
    projectId: project.id,
    questionId: topic.id,
  });
  const name = `Meeting on ${"a".repeat(228)}`;
  t.assert.strictEqual(name.length, 239);
  // As it is handed back, as it is read, and as a restart reads it.
  t.assert.strictEqual(made.plans[0].title, name);
  t.assert.strictEqual(store.read().plans[0].title, name);
  t.assert.strictEqual(new SriStore(where).read().plans[0].title, name);
  const file = path.join(where, "library.json");
  const written = await fs.readFile(file, "utf8");
  t.assert.doesNotMatch(written, /\\ud[89a-f][\da-f]{2}/iv);
  t.assert.ok(written.isWellFormed());
  // The whole emoji of the topic is still in it.
  t.assert.ok(written.includes(text));

  // So is it in any other text: a project's notes, a to-do, an answer; a
  // whole character beside the half stays.
  const half = "\uD83D";
  store.act({
    type: "save-project",
    id: project.id,
    title: `Probe${half} study`,
    description: "",
    notes: `Half ${half}here, whole 😀 there, and the other half \uDE00.`,
    tasks: [],
  });
  store.act({
    type: "add-task",
    projectId: project.id,
    text: `Rerun ${half}the sweep`,
  });
  const after = store.act({
    type: "answer",
    questionId: topic.id,
    text: `It ${half}holds.`,
    paperId: null,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  t.assert.deepStrictEqual(
    [
      after.projects[0].title,
      after.projects[0].notes,
      after.projects[0].tasks[0].text,
      after.answers[0].text,
    ],
    [
      "Probe study",
      "Half here, whole 😀 there, and the other half .",
      "Rerun the sweep",
      "It holds.",
    ],
  );
  t.assert.ok(JSON.stringify(store.read()).isWellFormed());
  t.assert.doesNotMatch(
    await fs.readFile(file, "utf8"),
    /\\ud[89a-f][\da-f]{2}/iv,
  );
  // What the project's people are sent of it can be sent.
  t.assert.ok(
    JSON.stringify([...sharedDocs(store.read(), project.id)]).isWellFormed(),
  );
});

test("the file of an artifact that leaves the library is deleted from the computer, whichever way it leaves; no other file is", async (t) => {
  const {store, paper, directory, library: where} = await fixture(t);
  const [a] = projectsNamed(store, "Probe study");
  const mine = (await store.importFiles([paper], a.id)).papers.at(-1);
  const copies = async () =>
    (await fs.readdir(path.join(where, "papers"))).toSorted();

  // Brought together with what the service has (`change`): an artifact
  // that came from a project which shares it no longer is not in the
  // library that is written, and its file goes once that is written.
  const first = await arrived(store, a.id, "Noor's notes");
  const second = await arrived(store, a.id, "Noor's sweep");
  t.assert.strictEqual((await copies()).length, 3);
  // A change that takes no artifact away deletes nothing.
  store.change((draft) => {
    draft.projects[0].notes = "Changed.";
  });
  t.assert.strictEqual((await copies()).length, 3);
  store.change((draft) => {
    draft.papers = draft.papers.filter((one) => one.id !== first.id);
  });
  await t.assert.rejects(fs.access(first.file), /ENOENT/v);
  t.assert.deepStrictEqual(
    await copies(),
    [mine.fileName, `${second.id}.md`].toSorted(),
  );
  // A change that cannot be written deletes nothing either.
  t.assert.throws(
    () =>
      store.change((draft) => {
        draft.papers = draft.papers.filter((one) => one.id !== second.id);
        draft.projects[0].title = "";
      }),
    Error,
  );
  await fs.access(second.file);

  // Done by the person (`act`): taken out of its last project, the one
  // that came from it goes with its file; the person's own stays.
  store.act({type: "paper-share", id: second.id, projectId: a.id, on: false});
  store.act({type: "paper-share", id: mine.id, projectId: a.id, on: false});
  await t.assert.rejects(fs.access(second.file), /ENOENT/v);
  t.assert.deepStrictEqual(await copies(), [mine.fileName]);
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => [one.id, one.projectId]),
    [[mine.id, null]],
  );

  // An artifact whose file is not on this computer yet leaves without one,
  // and one whose file would not be the library's takes no file with it.
  const outside = path.join(directory, "outside.md");
  await fs.writeFile(outside, "Not the library's.");
  const remote = await arrived(store, a.id, "Sam's notes");
  await fs.rm(remote.file);
  const file = path.join(where, "library.json");
  const library = JSON.parse(await fs.readFile(file, "utf8"));
  library.papers.push({
    ...library.papers.at(-1),
    id: crypto.randomUUID(),
    fileName: "../../outside.md",
  });
  await fs.writeFile(file, JSON.stringify(library));
  store.change((draft) => {
    draft.papers = draft.papers.filter((one) => one.id === mine.id);
  });
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => one.id),
    [mine.id],
  );
  t.assert.strictEqual(
    await fs.readFile(outside, "utf8"),
    "Not the library's.",
  );
  t.assert.deepStrictEqual(await copies(), [mine.fileName]);
});

// The Project box of an artifact's page files it with `save-paper`. For an
// artifact that came from a project, "None" there takes it out of its last
// project just as its × does: left in the library all the same, it is an
// artifact in no project whose file, if it was not fetched yet, nobody can
// fetch any more.
test("an artifact that came from a project and is filed under none leaves the library, as one taken out of its project does", async (t) => {
  const {store} = await fixture(t);
  const [a, b] = projectsNamed(store, "Probe study", "Sweeps");
  const theirs = await arrived(store, a.id, "Noor's notes");
  const both = await arrived(store, a.id, "Noor's sweep", [b.id]);
  // Not fetched yet: listed, its file on the service.
  await fs.rm(theirs.file);
  store.notePaper(theirs.id, {here: false});
  const file = (id, projectId) =>
    store.act({
      type: "save-paper",
      id,
      title: store.read().papers.find((one) => one.id === id).title,
      tags: [],
      projectId,
    });
  // Still shared in another project, it stays, in that one alone.
  file(both.id, null);
  t.assert.deepStrictEqual(
    paperProjects(store.read().papers.find((one) => one.id === both.id)),
    [b.id],
  );
  // In no project any more, it is gone.
  file(theirs.id, null);
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => [one.title, one.origin, one.here]),
    [["Noor's sweep", "shared", true]],
  );
  // So is the other, once it is in none, and its file with it.
  await fs.access(both.file);
  file(both.id, null);
  t.assert.deepStrictEqual(store.read().papers, []);
  await t.assert.rejects(fs.access(both.file), /ENOENT/v);
});

test("an artifact filed under another project by its page is in that project once, and out of the one it was filed under", async (t) => {
  const {store, paper} = await fixture(t);
  const [a, b, c] = projectsNamed(store, "Probe study", "Sweeps", "Writing");
  const mine = (await store.importFiles([paper], a.id)).papers.at(-1);
  store.act({type: "paper-share", id: mine.id, projectId: b.id, on: true});
  // A meeting of each of its two projects is to read it.
  const planIn = (project) =>
    store
      .act({type: "plan-meeting", projectId: project.id, questionId: null})
      .plans.at(-1).id;
  const [first, second] = [planIn(a), planIn(b)];
  for (const id of [first, second]) {
    store.act({type: "plan-reading", id, paperId: mine.id});
  }

  const now = () => {
    const [one] = store.read().papers;
    return [one.projectId, one.shares];
  };

  const read = () =>
    store.read().plans.map((one) => one.reading.map((each) => each.paperId));
  const file = (projectId, title = "A research paper") =>
    store.act({type: "save-paper", id: mine.id, title, tags: [], projectId});
  t.assert.deepStrictEqual(
    [now(), read()],
    [
      [a.id, [b.id]],
      [[mine.id], [mine.id]],
    ],
  );
  // Saved where it is filed, under another name: it is where it was.
  file(a.id, "Renamed");
  t.assert.deepStrictEqual(
    [now(), read()],
    [
      [a.id, [b.id]],
      [[mine.id], [mine.id]],
    ],
  );

  // Filed under the project it is shared in as well: it is in that one
  // once (its page would else say "also shared in" the project it is filed
  // under), and out of the first, whose meeting reads it no more.
  file(b.id);
  t.assert.deepStrictEqual(
    [now(), read()],
    [
      [b.id, []],
      [[], [mine.id]],
    ],
  );
  // Filed under a third while it is shared in the first: out of the
  // second, in the third and the first.
  store.act({type: "paper-share", id: mine.id, projectId: a.id, on: true});
  file(c.id);
  t.assert.deepStrictEqual(
    [now(), read()],
    [
      [c.id, [a.id]],
      [[], []],
    ],
  );
  t.assert.deepStrictEqual(paperProjects(store.read().papers[0]), [c.id, a.id]);
  // Filed under none while it is shared somewhere, it is filed there; under
  // none again, it is in no project, and the person's own still.
  file(null);
  t.assert.deepStrictEqual(now(), [a.id, []]);
  file(null);
  t.assert.deepStrictEqual(now(), [null, []]);
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => [one.id, one.title, one.origin]),
    [[mine.id, "A research paper", "own"]],
  );
  await fs.access(store.paperPath(mine.id));
  // It is filed under a project there is.
  t.assert.throws(() => file(crypto.randomUUID()), /Project not found\./v);
  t.assert.deepStrictEqual(now(), [null, []]);
});
