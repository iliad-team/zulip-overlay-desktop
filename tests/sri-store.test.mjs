import crypto from "node:crypto";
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
import {
  answeredDay,
  artifactsOf,
  askedDay,
  eventText,
  eventWhen,
  knownPeople,
  linksIn,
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
  planTopic,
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
  // A next step written before steps had an owner and a meeting is
  // nobody's, and came out of no meeting.
  t.assert.deepStrictEqual(
    restored.projects[0].tasks,
    tasks.map((task) => ({...task, ownerId: null, planId: null})),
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
  t.assert.deepStrictEqual(made.members, [{personId: ada.id, role: "owner"}]);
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
  t.assert.deepStrictEqual(store.read().projects[1].members, [
    {personId: ada.id, role: "owner"},
    {personId: noor.id, role: "owner"},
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
    {personId: noor.id, role: "owner"},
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

  // It is about questions of its own project and no others.
  for (const stranger of [other, loose]) {
    t.assert.throws(
      () =>
        store.act({
          type: "plan-question",
          id: plan.id,
          questionId: stranger.id,
          on: true,
        }),
      /questions of its own project/v,
    );
    t.assert.throws(
      () =>
        store.act({
          type: "plan-meeting",
          projectId: project.id,
          questionId: stranger.id,
        }),
      /questions of its own project/v,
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
      "- **Goal:** Agree on the widths to rerun.",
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

  // Added with nothing else said, it is nobody's, of no meeting, and open.
  store.act({...add, text: "  Rerun the sweep "});
  const [first] = steps();
  t.assert.deepStrictEqual(first, {
    id: first.id,
    text: "Rerun the sweep",
    done: false,
    ownerId: null,
    planId: null,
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
    /A meeting's next steps are its own project's\./v,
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

  // Ticked, the rest of it stays; given to someone or to nobody, it stays
  // ticked. What is not named is left alone.
  const set = {type: "set-task", projectId: project.id};
  store.act({...set, id: second.id, done: true});
  t.assert.deepStrictEqual(steps()[1], {...second, done: true});
  store.act({...set, id: second.id, ownerId: ada.id});
  t.assert.deepStrictEqual(steps()[1], {
    ...second,
    done: true,
    ownerId: ada.id,
  });
  store.act({...set, id: second.id, ownerId: null, done: false});
  t.assert.deepStrictEqual(steps()[1], {...second, ownerId: null});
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
    /Next step not found/v,
  );
  t.assert.throws(
    () =>
      store.act({
        type: "delete-task",
        projectId: elsewhere.id,
        id: first.id,
      }),
    /Next step not found/v,
  );

  // Removed, the others stay as they are; all of it holds after a restart.
  store.act({type: "delete-task", projectId: project.id, id: first.id});
  t.assert.deepStrictEqual(steps(), [{...second, ownerId: null}]);
  t.assert.throws(
    () => store.act({type: "delete-task", projectId: project.id, id: first.id}),
    /Next step not found/v,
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
    answer: "Answer",
    meeting: "Follow-up meeting",
    post: "Summary for the thread",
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
    /That question is not on this meeting's agenda\./v,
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
          "Source: drafted by Muse from the notes of the meeting, and accepted by Ada Park.",
        answeredOn: "2027-01-12",
      },
    ],
  );
  t.assert.ok(Date.parse(store.read().answers[0].createdAt) >= began - 1000);
  t.assert.deepStrictEqual(decided(answer), ["accepted", "Ada Park", true]);
  // Only a question of the meeting's own project is answered by it.
  t.assert.throws(
    () => yes(answerElsewhere),
    /That question is not of this meeting's project\./v,
  );
  open(answerElsewhere);
  t.assert.strictEqual(store.read().answers.length, 1);

  // A follow-up meeting is planned in the same project: named as the card
  // says, on its day and at its time, as long and in the zone of the one
  // that was held, with those named who are known here (each once) and
  // the questions named that are the project's (each once). It was not
  // held and nothing is drafted for it.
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
    reading: [],
    held: false,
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

  // A summary is posted by the window, which says where: without that it
  // was not posted, and the card stays open.
  t.assert.throws(() => yes(post), /The summary was not posted\./v);
  open(post);
  t.assert.throws(
    () => yes(post, "Ada Park", {made: ""}),
    /The summary was not posted\./v,
  );
  open(post);
  const where =
    "https://chat.invalid/#narrow/channel/77-probe-study/topic/2027-01-12.20Widths/near/900";
  yes(post, "Ada Park", {made: where});
  t.assert.deepStrictEqual(decided(post), ["accepted", "Ada Park", true]);
  t.assert.strictEqual(cardNow(post).made, where);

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
  t.assert.strictEqual(done(), once);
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
    {kind: "todo", text: "Rerun", owner: "", source: ""},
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
    "Probe study\nAgenda: no question yet.",
  ]);
  rename(bare, "Kick-off", "2027-01-12");
  t.assert.deepStrictEqual(all(bare), [
    "Probe study: Kick-off",
    "2027-01-12 Kick-off",
    "Probe study\nAgenda: no question yet.",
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
