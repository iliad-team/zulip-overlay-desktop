// Shared projects, without a window: two libraries on two "computers", each
// with its own record of what it last saw, and a stand-in for the service
// between them.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {merge3, mergeText, sharedDocs} from "../app/common/sri-share.ts";
import {
  paperProjects,
  planName,
  seriesOf,
  sprintCharter,
} from "../app/common/sri.ts";
import {SriShare} from "../app/main/sri-share.ts";
import {SriStore} from "../app/main/sri-store.ts";

import {FakeShareService} from "./share-service.mjs";

const zulip = [
  {zulipId: 11, name: "Ada Park", email: "ada@iliad.ac"},
  {zulipId: 12, name: "Noor Haddad", email: "user12@zulip.invalid"},
  {zulipId: 13, name: "Sam Okafor", email: "user13@zulip.invalid"},
];

// A computer: a library whose person is the Zulip account `me`.
async function computer(t, me) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-share-test-"));
  t.after(async () => fs.rm(directory, {recursive: true, force: true}));
  const store = new SriStore(directory);
  store.act({type: "sync-people", me, people: zulip});
  return {me, store, share: new SriShare(store)};
}

// What the window does for a shared project: asks what changed, hands the
// answer over, and sends what then differs here until nothing does.
function sync(service, {me, share}, id) {
  const since = share.revs()[id] ?? 0;
  const pulled = service.request(me, "GET", `/projects/${id}?since=${since}`);
  if (pulled.status !== 200) {
    return pulled.status;
  }

  let step = share.pulled(id, pulled.body);
  for (let round = 0; round < 4 && step.changes.length > 0; round++) {
    const sent = step.changes;
    const pushed = service.request(me, "POST", `/projects/${id}/docs`, {
      changes: sent,
    });
    step = share.pushed(id, sent, pushed.body);
  }

  return step.changes.length;
}

const named = (store, name) =>
  store.read().people.find((one) => one.name === name);

test("what only one side changed is taken from it, field by field and item by item", (t) => {
  const base = {
    title: "Probe",
    notes: "a",
    tasks: [
      {id: "1", text: "one", done: false},
      {id: "2", text: "two", done: false},
    ],
    people: ["Ada"],
  };
  const local = {
    ...base,
    notes: "a, and here",
    tasks: [
      {id: "1", text: "one", done: true},
      {id: "2", text: "two", done: false},
      {id: "3", text: "three, added here", done: false},
    ],
    people: ["Ada", "Noor"],
  };
  const server = {
    ...base,
    title: "Probe study",
    tasks: [
      {id: "2", text: "two, reworded there", done: false},
      {id: "4", text: "four, added there", done: false},
    ],
    people: ["Sam"],
  };
  t.assert.deepStrictEqual(merge3(base, local, server), {
    title: "Probe study",
    notes: "a, and here",
    // Step 1 was taken away there and ticked here: the deletion stands.
    tasks: [
      {id: "2", text: "two, reworded there", done: false},
      {id: "4", text: "four, added there", done: false},
      {id: "3", text: "three, added here", done: false},
    ],
    // Plain values as a set: Ada was taken away there, Noor added here.
    people: ["Sam", "Noor"],
  });
  // The same value changed on both sides: the server's stands.
  t.assert.strictEqual(merge3("a", "here", "there"), "there");
  t.assert.strictEqual(merge3("a", "a", "there"), "there");
  t.assert.strictEqual(merge3("a", "here", "a"), "here");
  // Deleted there and changed here, it is gone; deleted here and changed
  // there, it is back as changed.
  t.assert.strictEqual(merge3({a: 1}, {a: 2}, undefined), undefined);
  t.assert.deepStrictEqual(merge3({a: 1}, undefined, {a: 3}), {a: 3});
  // Made on both sides at once, the two are one.
  t.assert.deepStrictEqual(merge3(undefined, {a: 1}, {b: 2}), {b: 2, a: 1});
});

test("a text of several lines that two changed at once keeps what both wrote", (t) => {
  const lines = (...all) => all.join("\n");
  // Each wrote somewhere else: both hold.
  t.assert.strictEqual(
    mergeText(
      lines("One.", "Two.", "Three."),
      lines("One, here.", "Two.", "Three."),
      lines("One.", "Two.", "Three, there.", "Four."),
    ),
    lines("One, here.", "Two.", "Three, there.", "Four."),
  );
  // Both added at the end: the server's first, then this side's.
  t.assert.strictEqual(
    mergeText("Start.", "Start.\nTyped here.", "Start.\nAdded there."),
    "Start.\nAdded there.\nTyped here.",
  );
  t.assert.strictEqual(
    mergeText("Start.\n", "Start.\nTyped here.\n", "Start.\nAdded there.\n"),
    "Start.\nAdded there.\nTyped here.\n",
  );
  t.assert.strictEqual(mergeText("", "Here.", "There."), "There.\nHere.");
  // A line still being typed here, and a line added after it there.
  t.assert.strictEqual(
    mergeText(
      lines("Start.", "An idea"),
      lines("Start.", "An idea: use the basis"),
      lines("Start.", "An idea", "Added there."),
    ),
    lines("Start.", "An idea: use the basis", "Added there."),
  );
  t.assert.strictEqual(
    mergeText(
      lines("Start.", "An idea", "End."),
      lines("Start.", "Before, here.", "An idea", "End."),
      lines("Start.", "An idea, changed there", "End."),
    ),
    lines("Start.", "Before, here.", "An idea, changed there", "End."),
  );
  // The same line changed both ways: neither is dropped.
  t.assert.strictEqual(
    mergeText(
      lines("Start.", "The plan is A.", "End."),
      lines("Start.", "The plan is B.", "End."),
      lines("Start.", "The plan is C.", "End."),
    ),
    lines("Start.", "The plan is C.", "The plan is B.", "End."),
  );
  // Taken away on one side, left alone on the other: it is gone.
  t.assert.strictEqual(
    mergeText(
      lines("One.", "Two.", "Three."),
      lines("One.", "Three."),
      lines("One.", "Two.", "Three.", "Four."),
    ),
    lines("One.", "Three.", "Four."),
  );
  // The same change on both sides is one change.
  t.assert.strictEqual(mergeText("a\nb", "a\nc", "a\nc"), "a\nc");
  // Lines that repeat do not confuse where things belong.
  t.assert.strictEqual(
    mergeText(
      lines("-", "x", "-", "y", "-"),
      lines("-", "x", "-", "y", "-", "z"),
      lines("-", "w", "-", "x", "-", "y", "-"),
    ),
    lines("-", "w", "-", "x", "-", "y", "-", "z"),
  );
  // A long text with a change at each end.
  const long = Array.from({length: 3000}, (_, at) => `Line ${at}`);
  t.assert.strictEqual(
    mergeText(
      long.join("\n"),
      ["Top, here.", ...long].join("\n"),
      [...long, "Bottom, there."].join("\n"),
    ),
    ["Top, here.", ...long, "Bottom, there."].join("\n"),
  );

  // In a document, the notes are such a text and the name is not.
  t.assert.deepStrictEqual(
    merge3(
      {title: "Probe", notes: "Start."},
      {title: "Probe, here", notes: "Start.\nTyped here."},
      {title: "Probe, there", notes: "Start.\nAdded there."},
    ),
    {title: "Probe, there", notes: "Start.\nAdded there.\nTyped here."},
  );
  t.assert.deepStrictEqual(
    merge3(
      {notes: "One line"},
      {notes: "One line, here"},
      {notes: "One line, there"},
    ),
    {notes: "One line, there"},
  );
});

test("a shared project is the same on every computer, whoever changed what", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);

  // Ada has a project with questions, an answer and a meeting.
  const project = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "Why the probe fails",
  }).projects[0];
  const {id} = project;
  const ask = (store, text) =>
    store.act({type: "ask", text, detail: "", projectId: id}).questions.at(-1);
  const widths = ask(ada.store, "Every width?");
  const seed = ask(ada.store, "Is seed 3 special?");
  const elsewhere = ada.store
    .act({
      type: "ask",
      text: "Not of this project",
      detail: "",
      projectId: null,
    })
    .questions.at(-1);
  ada.store.act({
    type: "answer",
    questionId: seed.id,
    text: "It is.",
    paperId: null,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  const plan = ada.store
    .act({type: "plan-meeting", projectId: id, questionId: widths.id})
    .plans.at(-1);
  ada.store.act({
    type: "plan-item",
    id: plan.id,
    questionId: widths.id,
    goal: "Agree on the widths.",
    ownerId: named(ada.store, "Noor Haddad").id,
  });
  ada.store.act({
    type: "plan-role",
    id: plan.id,
    personId: named(ada.store, "Ada Park").id,
    role: "Moderator",
  });
  t.assert.deepStrictEqual(
    [...sharedDocs(ada.store.read(), id).keys()].toSorted(),
    [
      `answer/${ada.store.read().answers[0].id}`,
      "person/11",
      "person/12",
      `plan/${plan.id}`,
      `project/${id}`,
      `question/${seed.id}`,
      `question/${widths.id}`,
    ].toSorted(),
  );

  // She shares it and puts Noor in it. Nothing is left to send afterwards.
  t.assert.strictEqual(
    service.request(11, "POST", "/projects", {id}).status,
    200,
  );
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  t.assert.strictEqual(ada.share.begin(id).changes.length, 7);
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(ada.store.read().projects[0].shared, true);
  t.assert.strictEqual(sync(service, ada, id), 0);

  // Noor's computer hears of it from the service and has all of it: the
  // people are her library's own, found by their Zulip numbers.
  t.assert.deepStrictEqual(
    service.request(12, "GET", "/projects").body.projects,
    [{id, role: "member", rev: 7}],
  );
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const hers = noor.store.read();
  t.assert.deepStrictEqual(
    hers.projects.map((one) => [one.id, one.title, one.shared]),
    [[id, "Probe study", true]],
  );
  t.assert.deepStrictEqual(
    hers.projects[0].members.map((one) => [
      hers.people.find((person) => person.id === one.personId).name,
      one.role,
    ]),
    [
      ["Ada Park", "owner"],
      ["Noor Haddad", "member"],
    ],
  );
  t.assert.deepStrictEqual(
    hers.questions.map((one) => one.text),
    ["Every width?", "Is seed 3 special?"],
  );
  t.assert.deepStrictEqual(
    hers.answers.map((one) => [one.text, one.questionId, one.paperId]),
    [["It is.", seed.id, null]],
  );
  const herPlan = hers.plans[0];
  t.assert.strictEqual(
    herPlan.items[0].ownerId,
    named(noor.store, "Noor Haddad").id,
  );
  t.assert.deepStrictEqual(herPlan.people, [
    {personId: named(noor.store, "Ada Park").id, role: "Moderator"},
  ]);
  t.assert.notStrictEqual(
    named(noor.store, "Ada Park").id,
    named(ada.store, "Ada Park").id,
  );
  // The Google account linked to Ada is known to Noor through the project.
  t.assert.strictEqual(named(noor.store, "Ada Park").google, "ada@iliad.ac");
  t.assert.strictEqual(hers.me, named(noor.store, "Noor Haddad").id);

  // Both add a next step and change different things about the meeting at
  // the same time. After each has synced, both have everything.
  const step = (store, text) =>
    store.act({
      type: "save-project",
      id,
      title: store.read().projects[0].title,
      description: store.read().projects[0].description,
      notes: store.read().projects[0].notes,
      tasks: [
        ...store.read().projects[0].tasks,
        {id: crypto.randomUUID(), text, done: false},
      ],
    });
  step(ada.store, "Ada's step");
  step(noor.store, "Noor's step");
  const item = {type: "plan-item", id: plan.id, questionId: widths.id};
  ada.store.act({...item, success: "Three widths."});
  noor.store.act({...item, toTry: "Width 64."});
  noor.store.act({
    type: "link-google",
    personId: named(noor.store, "Noor Haddad").id,
    google: "noor@iliad.ac",
  });
  noor.store.act({
    type: "question-people",
    id: seed.id,
    people: ["Noor Haddad"],
  });
  ada.store.act({type: "question-people", id: seed.id, people: ["Ada Park"]});
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  for (const {store} of [ada, noor]) {
    const library = store.read();
    t.assert.deepStrictEqual(
      library.projects[0].tasks.map((task) => task.text),
      ["Ada's step", "Noor's step"],
    );
    const {goal, success, toTry} = library.plans[0].items[0];
    t.assert.deepStrictEqual(
      [goal, success, toTry],
      ["Agree on the widths.", "Three widths.", "Width 64."],
    );
    t.assert.deepStrictEqual(
      library.questions.find((one) => one.id === seed.id).people,
      ["Ada Park", "Noor Haddad"],
    );
    t.assert.strictEqual(
      library.people.find((one) => one.zulipId === 12).google,
      "noor@iliad.ac",
    );
  }

  // Both reword the same question. Whoever reaches the service first has
  // their words stand; the other's computer takes them.
  const reword = (store, text) =>
    store.act({
      type: "save-question",
      id: widths.id,
      text,
      detail: "",
      projectId: id,
      askedBy: "",
      threads: [],
    });
  reword(ada.store, "At every width?");
  reword(noor.store, "At each width?");
  sync(service, noor, id);
  sync(service, ada, id);
  sync(service, noor, id);
  for (const {store} of [ada, noor]) {
    t.assert.strictEqual(
      store.read().questions.find((one) => one.id === widths.id).text,
      "At each width?",
    );
  }

  // Noor deletes a question: it is gone from Ada's library too, with its
  // answer. What Ada keeps outside the project is nobody's business.
  noor.store.act({type: "delete-question", id: seed.id});
  sync(service, noor, id);
  sync(service, ada, id);
  const after = ada.store.read();
  t.assert.deepStrictEqual(
    after.questions.map((one) => one.text),
    ["At each width?", "Not of this project"],
  );
  t.assert.deepStrictEqual(after.answers, []);
  t.assert.ok(after.questions.some((one) => one.id === elsewhere.id));
  // A meeting Ada deletes is gone from Noor's.
  ada.store.act({type: "delete-plan", id: plan.id});
  sync(service, ada, id);
  sync(service, noor, id);
  t.assert.deepStrictEqual(noor.store.read().plans, []);

  // Sam, who is not in the project, is told it does not exist.
  const sam = await computer(t, 13);
  sam.share.begin(id);
  t.assert.strictEqual(sync(service, sam, id), 404);
  t.assert.deepStrictEqual(sam.store.read().projects, []);

  // Taken out of the project, Noor has it no longer: nothing is a project
  // on her computer alone. It leaves her library with its topic; what Ada
  // has of it is as it was.
  t.assert.deepStrictEqual(
    [noor.store.read().projects.length, noor.store.read().questions.length],
    [1, 1],
  );
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: null});
  t.assert.strictEqual(sync(service, noor, id), 404);
  const kept = noor.share.gone(id);
  t.assert.deepStrictEqual(
    [kept.projects, kept.questions, kept.answers, kept.plans],
    [[], [], [], []],
  );
  t.assert.deepStrictEqual(noor.store.read(), kept);
  t.assert.deepStrictEqual(noor.share.revs(), {});
  // The people she knows are still known to her computer.
  t.assert.deepStrictEqual(
    kept.people.map((one) => one.zulipId).toSorted(),
    [11, 12, 13],
  );
  // Asked again, her computer is told the same, and nothing comes back.
  t.assert.strictEqual(sync(service, noor, id), 404);
  t.assert.deepStrictEqual(noor.store.read().projects, []);
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.deepStrictEqual(
    ada.store.read().projects[0].tasks.map((task) => task.text),
    ["Ada's step", "Noor's step"],
  );
  t.assert.deepStrictEqual(
    ada.store.read().questions.map((one) => one.text),
    ["At each width?", "Not of this project"],
  );
});

test("whose a next step is, the meeting it came out of and what is to be read reach the others", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const files = await fs.mkdtemp(path.join(os.tmpdir(), "sri-share-files-"));
  t.after(async () => fs.rm(files, {recursive: true, force: true}));
  const report = path.join(files, "Sweep_report.md");
  await fs.writeFile(report, "# The sweep\n");

  // Ada's project: a meeting with something to read before it, one next
  // step that came out of it and is Noor's, and one that is nobody's.
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  // A project that was just made is neither on the service nor left.
  t.assert.deepStrictEqual([project.shared, project.left], [false, false]);
  const plan = ada.store
    .act({type: "plan-meeting", projectId: id, questionId: null})
    .plans.at(-1);
  await ada.store.importFiles([report], id);
  const [paper] = ada.store.read().papers;
  ada.store.act({type: "plan-reading", id: plan.id, paperId: paper.id});
  const [reading] = ada.store.read().plans[0].reading;
  const add = {type: "add-task", projectId: id};
  ada.store.act({
    ...add,
    text: "Rerun the sweep",
    ownerId: named(ada.store, "Noor Haddad").id,
    planId: plan.id,
  });
  ada.store.act({...add, text: "Write it up"});
  const [rerun, write] = ada.store.read().projects[0].tasks;

  // As it is shared: whose a step is, is said by Zulip number and name, as
  // people are everywhere; the day it is due by, where it stands and who
  // set that when go with it; what there is to read is the project's
  // artifact from when it is put on the meeting, and is named as that.
  const docs = sharedDocs(ada.store.read(), id);
  t.assert.deepStrictEqual(docs.get(`project/${id}`).tasks, [
    {
      id: rerun.id,
      text: "Rerun the sweep",
      done: false,
      planId: plan.id,
      due: null,
      status: "open",
      history: [],
      owner: {z: 12, n: "Noor Haddad"},
    },
    {
      id: write.id,
      text: "Write it up",
      done: false,
      planId: null,
      due: null,
      status: "open",
      history: [],
      owner: null,
    },
  ]);
  t.assert.deepStrictEqual(docs.get(`plan/${plan.id}`).reading, [
    {id: reading.id, title: "Sweep report", url: "", paper: paper.id},
  ]);
  t.assert.deepStrictEqual(docs.get(`paper/${paper.id}`), {
    title: "Sweep report",
    fileName: `${paper.id}.md`,
    size: 12,
    tags: [],
    kind: null,
    description: "",
    by: "Ada Park",
    sha256: crypto.createHash("sha256").update("# The sweep\n").digest("hex"),
    createdAt: paper.createdAt,
  });
  // Whoever a step is given to is someone of the project to the service.
  t.assert.ok(docs.has("person/12"));

  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  // Nothing of it changed on Ada's computer by being sent.
  t.assert.deepStrictEqual(ada.store.read().projects[0].tasks, [rerun, write]);
  t.assert.deepStrictEqual(ada.store.read().plans[0].reading, [reading]);

  // On Noor's computer the step is hers, her library's own person; it came
  // out of the same meeting; and what is to be read is the same artifact,
  // which her library now lists as one that came from the project, its
  // file not on her computer yet.
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const hers = () => noor.store.read();
  const herself = named(noor.store, "Noor Haddad");
  t.assert.strictEqual(hers().me, herself.id);
  t.assert.notStrictEqual(herself.id, named(ada.store, "Noor Haddad").id);
  t.assert.deepStrictEqual(hers().projects[0].tasks, [
    {...rerun, ownerId: herself.id},
    write,
  ]);
  t.assert.strictEqual(hers().plans[0].id, plan.id);
  t.assert.deepStrictEqual(hers().plans[0].reading, [
    {id: reading.id, title: "Sweep report", paperId: paper.id, url: ""},
  ]);
  t.assert.deepStrictEqual(hers().papers, [
    {...paper, here: false, origin: "shared"},
  ]);
  t.assert.deepStrictEqual(
    [paper.projectId, paper.shares, paper.here, paper.origin, paper.openedAt],
    [id, [], true, "own", null],
  );
  // Nothing is left for her computer to send: it has what the service has.
  t.assert.strictEqual(sync(service, noor, id), 0);

  // Ada puts the file in Zulip, and Noor ticks her step and gives the other
  // one to Ada, at the same time. Both have all of it afterwards; what is
  // to be read is still the one artifact on both computers.
  const where = "https://chat.invalid/user_uploads/2/ab/Sweep_report.md";
  ada.store.act({
    type: "plan-reading-url",
    id: plan.id,
    readingId: reading.id,
    url: where,
  });
  const set = {type: "set-task", projectId: id};
  noor.store.act({...set, id: rerun.id, done: true});
  noor.store.act({
    ...set,
    id: write.id,
    ownerId: named(noor.store, "Ada Park").id,
  });
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  for (const {store} of [ada, noor]) {
    const library = store.read();
    const zulipOf = (personId) =>
      library.people.find((one) => one.id === personId)?.zulipId ?? null;
    t.assert.deepStrictEqual(
      library.projects[0].tasks.map((step) => [
        step.text,
        step.done,
        zulipOf(step.ownerId),
        step.planId,
      ]),
      [
        ["Rerun the sweep", true, 12, plan.id],
        ["Write it up", false, 11, null],
      ],
    );
    t.assert.deepStrictEqual(
      library.plans[0].reading.map((one) => [one.id, one.title, one.url]),
      [[reading.id, "Sweep report", where]],
    );
  }

  t.assert.strictEqual(ada.store.read().plans[0].reading[0].paperId, paper.id);
  t.assert.strictEqual(hers().plans[0].reading[0].paperId, paper.id);
  t.assert.strictEqual(
    ada.store.read().projects[0].tasks[1].ownerId,
    ada.store.read().me,
  );

  // A step given back to nobody, and what is to be read taken off the
  // meeting, are so for the other too.
  ada.store.act({...set, id: write.id, ownerId: null});
  ada.store.act({
    type: "plan-drop-reading",
    id: plan.id,
    readingId: reading.id,
  });
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(hers().projects[0].tasks[1].ownerId, null);
  t.assert.deepStrictEqual(hers().plans[0].reading, []);
  // Off the meeting, the artifact is still the project's, for both.
  t.assert.deepStrictEqual(
    [ada, noor].map(({store}) =>
      store.read().papers.map((one) => [one.id, one.projectId]),
    ),
    [[[paper.id, id]], [[paper.id, id]]],
  );

  // A project whose sharing is ended on this computer (as the app does
  // before it deletes one, and as an earlier version did for one the
  // person was taken out of) is marked as left, so that it is not put back
  // on the service unasked; begun again it is not: on the service once
  // more, for the people in it.
  const state = (store) => {
    const [one] = store.read().projects;
    return [one.shared, one.left];
  };

  t.assert.deepStrictEqual(state(noor.store), [true, false]);
  noor.share.end(id);
  t.assert.deepStrictEqual(state(noor.store), [false, true]);
  // What a restart reads is the same.
  t.assert.deepStrictEqual(state(new SriStore(noor.store.where())), [
    false,
    true,
  ]);
  noor.share.begin(id);
  t.assert.deepStrictEqual(state(noor.store), [true, false]);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.deepStrictEqual(state(noor.store), [true, false]);
});

test("what Muse drafted after a meeting, and what each person says to it, reach the others", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);

  // Ada's project: a meeting about one of its two questions, which was
  // held.
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  const ask = (text) =>
    ada.store
      .act({type: "ask", text, detail: "", projectId: id})
      .questions.at(-1);
  const widths = ask("Every width?");
  const seed = ask("Is seed 3 special?");
  const plan = ada.store
    .act({type: "plan-meeting", projectId: id, questionId: widths.id})
    .plans.at(-1);
  ada.store.act({
    type: "save-plan",
    id: plan.id,
    title: "Widths",
    date: "2027-01-12",
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
  });
  ada.store.act({type: "plan-held", id: plan.id, held: true});
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const both = [ada, noor];
  const planOf = ({store}, which = plan.id) =>
    store.read().plans.find((one) => one.id === which);
  const cardOf = (which, card) =>
    planOf(which).follow.cards.find((one) => one.id === card.id);
  const everyone = () => {
    t.assert.strictEqual(sync(service, ada, id), 0);
    t.assert.strictEqual(sync(service, noor, id), 0);
    t.assert.strictEqual(sync(service, ada, id), 0);
  };

  // A meeting with no draft says so to the others, and has none there.
  t.assert.strictEqual(
    sharedDocs(ada.store.read(), id).get(`plan/${plan.id}`).follow,
    null,
  );
  t.assert.strictEqual(planOf(noor).follow, null);
  t.assert.strictEqual(planOf(noor).held, true);

  // Ada has Muse draft what follows. The draft is part of what is shared
  // of the meeting, as it is: its cards name people, not this library's
  // own ids for them, so it reads the same on Noor's computer.
  const card = (kind, text, more = {}) => ({
    id: crypto.randomUUID(),
    kind,
    text,
    ...more,
  });
  const agreed = card("outcome", "Rerun 32, 64 and 128.", {
    questionId: widths.id,
    source: "we agreed to rerun three widths",
  });
  const todo = card("todo", "Rerun the sweep", {owner: "Noor Haddad"});
  const answer = card("answer", "Yes, it is.", {questionId: seed.id});
  const next = card("meeting", "Widths, the rerun", {
    date: "2027-01-19",
    time: "10:00",
    questions: [seed.id],
    people: [
      {name: "Noor Haddad", role: "Lead"},
      {name: "Ada Park", role: ""},
    ],
  });
  const post = card("post", "**After the meeting**\n- Rerun three widths.");
  ada.store.act({
    type: "plan-follow",
    id: plan.id,
    follow: {
      by: "Ada Park",
      from: "notes typed in by hand",
      cards: [agreed, todo, answer, next, post],
    },
  });
  const drafted = planOf(ada).follow;
  t.assert.deepStrictEqual(
    sharedDocs(ada.store.read(), id).get(`plan/${plan.id}`).follow,
    drafted,
  );
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.deepStrictEqual(planOf(noor).follow, drafted);
  t.assert.deepStrictEqual(
    planOf(noor).follow.cards.map((one) => [one.kind, one.state, one.text]),
    [
      ["outcome", "proposed", "Rerun 32, 64 and 128."],
      ["todo", "proposed", "Rerun the sweep"],
      ["answer", "proposed", "Yes, it is."],
      ["meeting", "proposed", "Widths, the rerun"],
      ["post", "proposed", "**After the meeting**\n- Rerun three widths."],
    ],
  );
  // Nothing was done by it arriving, and nothing is left to send.
  for (const {store} of both) {
    t.assert.deepStrictEqual(store.read().projects[0].tasks, []);
    t.assert.deepStrictEqual(store.read().answers, []);
    t.assert.strictEqual(store.read().plans.length, 1);
  }

  t.assert.strictEqual(sync(service, noor, id), 0);

  // At the same time Ada says yes to the to-do, Noor says no to what was
  // agreed and changes the words of the summary. All three stand on both
  // computers, and the cards nobody touched are as they were.
  ada.store.act({
    type: "follow-accept",
    id: plan.id,
    cardId: todo.id,
    by: "Ada Park",
  });
  const change = {type: "follow-card", id: plan.id};
  noor.store.act({
    ...change,
    cardId: agreed.id,
    state: "rejected",
    by: "Noor Haddad",
  });
  noor.store.act({...change, cardId: post.id, text: "A shorter summary."});
  const yes = cardOf(ada, todo);
  const no = cardOf(noor, agreed);
  t.assert.deepStrictEqual(
    [yes.state, yes.decidedBy, no.state, no.decidedBy],
    ["accepted", "Ada Park", "rejected", "Noor Haddad"],
  );
  everyone();
  for (const each of both) {
    t.assert.deepStrictEqual(cardOf(each, todo), yes);
    t.assert.deepStrictEqual(cardOf(each, agreed), no);
    t.assert.deepStrictEqual(cardOf(each, post), {
      ...cardOf(ada, post),
      state: "proposed",
      text: "A shorter summary.",
    });
    t.assert.deepStrictEqual(
      planOf(each).follow.cards.map((one) => [one.id, one.state]),
      [
        [agreed.id, "rejected"],
        [todo.id, "accepted"],
        [answer.id, "proposed"],
        [next.id, "proposed"],
        [post.id, "proposed"],
      ],
    );
    t.assert.deepStrictEqual(
      [planOf(each).follow.by, planOf(each).follow.draftedAt],
      ["Ada Park", drafted.draftedAt],
    );
    // What was said no to was not done.
    t.assert.strictEqual(planOf(each).items[0].outcome, "");
  }

  t.assert.deepStrictEqual(planOf(noor).follow, planOf(ada).follow);

  // The to-do that yes made is the project's: a next step that came out of
  // this meeting, on both computers the one the card says it made, and
  // Noor's, who on her own computer is her library's own person.
  const herself = named(noor.store, "Noor Haddad");
  t.assert.strictEqual(noor.store.read().me, herself.id);
  for (const {store} of both) {
    t.assert.deepStrictEqual(store.read().projects[0].tasks, [
      {
        id: yes.made,
        text: "Rerun the sweep",
        done: false,
        ownerId: named(store, "Noor Haddad").id,
        planId: plan.id,
        due: null,
        status: "open",
        history: [],
      },
    ]);
  }

  t.assert.strictEqual(
    noor.store.read().projects[0].tasks[0].ownerId,
    herself.id,
  );

  // Noor puts back what she said no to and says yes to it, to the answer
  // and to the follow-up meeting; Ada, at the same time, says no to the
  // summary. On Ada's computer too the agreement is noted on the agenda,
  // the question has its answer and the meeting is planned, with Noor
  // leading it.
  noor.store.act({...change, cardId: agreed.id, state: "proposed"});
  for (const one of [agreed, answer, next]) {
    noor.store.act({
      type: "follow-accept",
      id: plan.id,
      cardId: one.id,
      by: "Noor Haddad",
    });
  }

  ada.store.act({
    ...change,
    cardId: post.id,
    state: "rejected",
    by: "Ada Park",
  });
  everyone();
  t.assert.deepStrictEqual(planOf(ada).follow, planOf(noor).follow);
  for (const each of both) {
    const {store} = each;
    const library = store.read();
    const zulipOf = (personId) =>
      library.people.find((one) => one.id === personId)?.zulipId ?? null;
    t.assert.deepStrictEqual(
      planOf(each).follow.cards.map((one) => [
        one.kind,
        one.state,
        one.decidedBy,
      ]),
      [
        ["outcome", "accepted", "Noor Haddad"],
        ["todo", "accepted", "Ada Park"],
        ["answer", "accepted", "Noor Haddad"],
        ["meeting", "accepted", "Noor Haddad"],
        ["post", "rejected", "Ada Park"],
      ],
    );
    t.assert.strictEqual(
      planOf(each).items[0].outcome,
      "Rerun 32, 64 and 128.",
    );
    t.assert.deepStrictEqual(
      library.answers.map((one) => [
        one.id,
        one.questionId,
        one.text,
        one.title,
        one.from,
        one.answeredOn,
      ]),
      [
        [
          cardOf(each, answer).made,
          seed.id,
          "Yes, it is.",
          "From the meeting Widths",
          "self",
          "2027-01-12",
        ],
      ],
    );
    t.assert.strictEqual(library.plans.length, 2);
    const planned = planOf(each, cardOf(each, next).made);
    t.assert.deepStrictEqual(
      [
        planned.title,
        planned.date,
        planned.time,
        planned.zone,
        planned.minutes,
        planned.held,
        planned.follow,
        planned.items.map((item) => item.questionId),
        planned.people.map((one) => [zulipOf(one.personId), one.role]),
      ],
      [
        "Widths, the rerun",
        "2027-01-19",
        "10:00",
        "Europe/Amsterdam",
        45,
        false,
        null,
        [seed.id],
        [
          [12, "Lead"],
          [11, ""],
        ],
      ],
    );
    // Still one to-do: nothing was done twice by arriving.
    t.assert.strictEqual(library.projects[0].tasks.length, 1);
  }

  // Drafted again on Noor's computer, what was said yes to stays in front
  // on Ada's too; taken off there, it is off for both, and what was done
  // stays done.
  const again = card("todo", "Ask Sam about seed 3", {owner: "Sam Okafor"});
  noor.store.act({
    type: "plan-follow",
    id: plan.id,
    follow: {
      by: "Noor Haddad",
      from: "the approved notes of Widths",
      cards: [again],
    },
  });
  everyone();
  t.assert.deepStrictEqual(planOf(ada).follow, planOf(noor).follow);
  t.assert.deepStrictEqual(
    [
      planOf(ada).follow.by,
      planOf(ada).follow.from,
      planOf(ada).follow.cards.map((one) => [one.id, one.state]),
    ],
    [
      "Noor Haddad",
      "the approved notes of Widths",
      [
        [agreed.id, "accepted"],
        [todo.id, "accepted"],
        [answer.id, "accepted"],
        [next.id, "accepted"],
        [again.id, "proposed"],
      ],
    ],
  );
  ada.store.act({type: "plan-follow", id: plan.id, follow: null});
  everyone();
  for (const each of both) {
    const library = each.store.read();
    t.assert.strictEqual(planOf(each).follow, null);
    t.assert.deepStrictEqual(
      [
        library.projects[0].tasks.length,
        library.answers.length,
        library.plans.length,
        planOf(each).items[0].outcome,
      ],
      [1, 1, 2, "Rerun 32, 64 and 128."],
    );
  }
});

test("next steps written without an owner, as before steps had one, are kept", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  ada.store.act({type: "add-task", projectId: id, text: "Ada's step"});
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);

  // Someone whose app is older, or an agent's tool (sri-cli), adds a step
  // as steps were written before: an id, the words, and whether it is done.
  const shared = () =>
    service
      .request(12, "GET", `/projects/${id}`)
      .body.docs.find((doc) => doc.kind === "project");
  const theirs = {id: crypto.randomUUID(), text: "Their step", done: true};
  const before = shared();
  service.request(12, "POST", `/projects/${id}/docs`, {
    changes: [
      {
        kind: "project",
        id,
        base: before.version,
        body: {...before.body, tasks: [...before.body.tasks, theirs]},
      },
    ],
  });

  // It arrives beside the one made here, nobody's and of no meeting; the
  // one made here is not lost by it, on this computer or on the service.
  sync(service, ada, id);
  t.assert.deepStrictEqual(
    ada.store
      .read()
      .projects[0].tasks.map((step) => [
        step.text,
        step.done,
        step.ownerId,
        step.planId,
      ]),
    [
      ["Ada's step", false, null, null],
      ["Their step", true, null, null],
    ],
  );
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.deepStrictEqual(
    shared().body.tasks.map((step) => step.text),
    ["Ada's step", "Their step"],
  );

  // The same for a project first heard of from the service, all of whose
  // steps are written that way.
  const noor = await computer(t, 12);
  const old = shared();
  service.request(12, "POST", `/projects/${id}/docs`, {
    changes: [
      {
        kind: "project",
        id,
        base: old.version,
        body: {
          ...old.body,
          tasks: old.body.tasks.map(({id: step, text, done}) => ({
            id: step,
            text,
            done,
          })),
        },
      },
    ],
  });
  noor.share.begin(id);
  sync(service, noor, id);
  t.assert.deepStrictEqual(
    noor.store.read().projects[0].tasks.map((step) => step.text),
    ["Ada's step", "Their step"],
  );
});

test("the whole library is kept on the service for the person's agents, and what they change comes back", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const {store, share} = ada;
  const library = () => store.read();
  // Nothing of it is anyone's but the person's until they say so.
  t.assert.deepStrictEqual(library().agents, {
    see: false,
    act: false,
    approve: false,
    space: null,
    kept: [],
  });
  store.act({type: "agents", see: true, act: false});
  const {space} = library().agents;
  t.assert.match(space, /^[\da-f\-]{36}$/v);
  store.act({
    type: "save-event",
    id: null,
    label: "Retreat",
    date: "2027-02-01",
    end: "2027-02-05",
    place: "Lisbon",
    detail: "",
  });
  store.act({
    type: "save-sprint",
    sprint: {label: "Sprint 3", start: "2027-01-04", end: "2027-01-29"},
  });
  store.act({
    type: "ask",
    text: "In no project?",
    detail: "Loose.",
    projectId: null,
  });
  const question = library().questions.find(
    (one) => one.text === "In no project?",
  );
  store.act({
    type: "answer",
    questionId: question.id,
    text: "Yes.",
    paperId: null,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  store.act({type: "create-project", title: "In a project", description: ""});
  const [project] = library().projects;
  store.act({
    type: "ask",
    text: "In a project?",
    detail: "",
    projectId: project.id,
  });
  share.held = () => [
    {
      id: "meet abc/2026-12-20",
      title: "Weekly",
      start: "2026-12-20T15:00:00Z",
      status: "prepared",
      participants: ["Ada Park", "Noor Haddad"],
      research: true,
      problem: "",
      notes: "## Decisions\n- Ship it.",
      notesShared: true,
      approved: false,
      censored: [
        {
          id: 1,
          quote: "my salary",
          category: "personal",
          whole: false,
          removed: true,
        },
      ],
      approvable: true,
      reason: "",
      reviewer: "",
      locked: false,
      sriUrl: null,
      brief: {
        inShort: "Ship it.",
        decisions: [],
        actions: [],
        questions: [],
        discussion: [],
      },
      driveUrl: null,
      transcript: `Ada: ${"word ".repeat(40_000)}`,
      transcriptShared: "Ada: ship it.",
    },
  ];

  service.request(11, "POST", "/projects", {id: space});
  share.begin(space);
  t.assert.strictEqual(sync(service, ada, space), 0);
  const docs = () =>
    new Map(
      service
        .request(11, "GET", `/projects/${space}`)
        .body.docs.filter((doc) => doc.body !== null)
        .map((doc) => [`${doc.kind}/${doc.id}`, doc]),
    );
  const kinds = () =>
    [...new Set([...docs().values()].map((doc) => doc.kind))].toSorted();
  t.assert.deepStrictEqual(kinds(), [
    "answer",
    "event",
    "held",
    "question",
    "space",
    "sprint",
    "transcript",
    "transcript-shared",
  ]);
  // What is in a project is the project's, not this place's.
  t.assert.ok(
    [...docs().values()].every((doc) => doc.body.text !== "In a project?"),
  );
  t.assert.deepStrictEqual(docs().get(`space/${space}`).body.of, 11);
  t.assert.strictEqual(docs().get(`space/${space}`).body.act, false);
  // A meeting that was held is there with its notes and, in parts, what
  // was said; its id is one the service takes.
  const held = docs().get("held/meet_abc_2026-12-20").body;
  t.assert.deepStrictEqual(
    [
      held.meeting,
      held.title,
      held.notes,
      held.transcriptParts,
      held.transcriptSharedParts,
    ],
    ["meet abc/2026-12-20", "Weekly", "## Decisions\n- Ship it.", 2, 1],
  );
  t.assert.strictEqual(
    docs().get("transcript/meet_abc_2026-12-20.1").body.text.length +
      docs().get("transcript/meet_abc_2026-12-20.2").body.text.length,
    200_005,
  );

  // An agent changes what goes both ways...
  const agent = (kind, id, change) => {
    const now = docs().get(`${kind}/${id}`);
    return service.request(
      11,
      "POST",
      `/projects/${space}/docs`,
      {
        changes: [
          {
            kind,
            id,
            base: now?.version ?? 0,
            body: change(structuredClone(now?.body)),
          },
        ],
      },
      "Claude in a test",
    );
  };

  const [event] = library().events;
  agent("event", event.id, (body) => ({
    ...body,
    place: "Porto",
    date: "2027-02-02",
  }));
  agent("event", "22222222-2222-4222-8222-222222222222", () => ({
    label: "Deadline",
    date: "2027-03-01",
    end: null,
    place: "",
    detail: "From the agent.",
    dismissed: false,
  }));
  agent("sprint", "sprint", (body) => ({
    ...body,
    label: "Sprint 3, extended",
    end: "2027-02-05",
  }));
  agent("question", question.id, (body) => ({
    ...body,
    detail: "Loose, and changed by the agent.",
  }));
  agent("question", "33333333-3333-4333-8333-333333333333", () => ({
    text: "The agent's, in no project?",
    detail: "",
    createdAt: new Date().toISOString(),
  }));
  // ...and what does not: a held meeting, and something not of a form.
  agent("held", "meet_abc_2026-12-20", (body) => ({
    ...body,
    notes: "Rewritten by the agent.",
  }));
  agent("event", "44444444-4444-4444-8444-444444444444", () => ({
    label: "",
    date: "soon",
  }));
  // Meanwhile the person changes the same event's name here.
  store.act({
    type: "save-event",
    id: event.id,
    label: "Winter retreat",
    date: "2027-02-01",
    end: "2027-02-05",
    place: "Lisbon",
    detail: "",
  });
  t.assert.strictEqual(sync(service, ada, space), 0);
  const after = library();
  t.assert.deepStrictEqual(
    after.events.map((one) => [one.label, one.date, one.place]).toSorted(),
    [
      ["Deadline", "2027-03-01", ""],
      ["Winter retreat", "2027-02-02", "Porto"],
    ],
  );
  t.assert.deepStrictEqual(after.schedule.sprint, {
    label: "Sprint 3, extended",
    start: "2027-01-04",
    end: "2027-02-05",
  });
  t.assert.deepStrictEqual(
    after.questions
      .map((one) => [one.text, one.projectId === null, one.detail])
      .toSorted(),
    [
      ["In a project?", false, ""],
      ["In no project?", true, "Loose, and changed by the agent."],
      ["The agent's, in no project?", true, ""],
    ],
  );
  t.assert.strictEqual(after.answers.length, 1);
  // The held meeting is as the app has it again, and the event that was
  // no event is taken away again.
  t.assert.strictEqual(
    docs().get("held/meet_abc_2026-12-20").body.notes,
    "## Decisions\n- Ship it.",
  );
  t.assert.ok(!docs().has("event/44444444-4444-4444-8444-444444444444"));
  t.assert.strictEqual(
    docs().get(`event/${event.id}`).body.label,
    "Winter retreat",
  );

  // An agent asks the app to do something: the app sees it, with the
  // agent's name, answers once, and the answer reaches the service.
  t.assert.deepStrictEqual(share.requests(), []);
  agent("request", "r1", () => ({
    do: "calendar",
    args: {meeting: "55555555-5555-4555-8555-555555555555", what: "send"},
    state: "asked",
    askedAt: "2026-12-22T20:00:00.000Z",
  }));
  sync(service, ada, space);
  const [asked] = share.requests();
  t.assert.deepStrictEqual(
    [asked.id, asked.via, asked.request.do, asked.request.state],
    ["r1", "Claude in a test", "calendar", "asked"],
  );
  // Not answered yet, it is neither taken away nor written over.
  sync(service, ada, space);
  t.assert.strictEqual(docs().get("request/r1").body.state, "asked");
  share.answer("r1", {
    ...asked.request,
    state: "done",
    result: "In Google Calendar.",
    doneAt: new Date().toISOString(),
  });
  t.assert.deepStrictEqual(share.requests(), []);
  sync(service, ada, space);
  t.assert.deepStrictEqual(
    [docs().get("request/r1").body.state, docs().get("request/r1").body.result],
    ["done", "In Google Calendar."],
  );
  t.assert.deepStrictEqual(share.requests(), []);
  // Asked again by the agent, it is a request again.
  agent("request", "r1", (body) => ({
    ...body,
    state: "asked",
    result: "",
    doneAt: "",
  }));
  sync(service, ada, space);
  t.assert.strictEqual(share.requests().length, 1);
  // One answered long ago is taken off the service.
  share.answer("r1", {
    ...asked.request,
    state: "done",
    result: "x",
    doneAt: "2026-11-01T00:00:00.000Z",
  });
  sync(service, ada, space);
  sync(service, ada, space);
  t.assert.ok(!docs().has("request/r1"));

  // Seeing switched off, nothing of the library is said there any more.
  store.act({type: "agents", see: false, act: true});
  t.assert.deepStrictEqual(library().agents, {
    see: false,
    act: false,
    approve: false,
    space,
    kept: [],
  });
  const before = service.request(11, "GET", `/projects/${space}`).body.rev;
  sync(service, ada, space);
  t.assert.strictEqual(
    service.request(11, "GET", `/projects/${space}`).body.rev,
    before,
  );
});

test("where a next step stands, its day and who set what, and a meeting's type, parts, decision and series reach the others", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);

  // Ada's project: a sprint of three meetings laid out in one go (a
  // kick-off, a checkpoint and a round-off), with something noted under a
  // part of the second and a part of her own on the first; and a next
  // step that came out of the first, with a day, which was said to be at
  // risk at the second and renegotiated there.
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  const sprintMeeting = {time: "15:30", minutes: 45};
  const [first] = ada.store.act({
    type: "plan-sprint",
    projectId: id,
    title: "Sprint sync",
    zone: "Europe/Amsterdam",
    place: "Room 2",
    objectives: "Whether the probe holds at every width.",
    meetings: [
      {...sprintMeeting, date: "2027-01-05", planType: "kickoff"},
      {...sprintMeeting, date: "2027-01-12", planType: "checkpoint"},
      {
        ...sprintMeeting,
        date: "2027-01-19",
        planType: "roundoff",
        objectives: "Continue, pivot or stop.",
      },
    ],
  }).plans;
  const meetings = (store) =>
    seriesOf(
      store.read(),
      store.read().plans.find((one) => one.id === first.id),
    );
  const ids = meetings(ada.store).map((one) => one.id);
  const meeting = (store, at) =>
    store.read().plans.find((one) => one.id === ids[at]);
  ada.store.act({type: "plan-part-add", id: ids[0], title: "Housekeeping"});
  const [, blockers] = meeting(ada.store, 1).parts;
  ada.store.act({
    type: "plan-part",
    id: ids[1],
    partId: blockers.id,
    notes: "GPU quota.",
    minutes: 15,
  });
  const add = {type: "add-task", projectId: id};
  const set = {type: "set-task", projectId: id};
  ada.store.act({
    ...add,
    text: "Rerun the sweep",
    ownerId: named(ada.store, "Noor Haddad").id,
    planId: ids[0],
    due: "2027-01-12",
  });
  ada.store.act({...add, text: "Write it up", due: "2027-01-19"});
  const [rerun, write] = ada.store.read().projects[0].tasks;
  ada.store.act({
    ...set,
    id: rerun.id,
    status: "risk",
    by: "Ada Park",
    at: ids[1],
  });
  ada.store.act({
    ...set,
    id: rerun.id,
    status: "renegotiated",
    text: "Rerun the sweep at width 64",
    due: "2027-01-19",
    by: "Ada Park",
    at: ids[1],
  });
  const step = (store, which = rerun.id) =>
    store.read().projects[0].tasks.find((one) => one.id === which);
  const history = step(ada.store).history.map(({at: _, ...entry}) => entry);
  t.assert.deepStrictEqual(history, [
    {by: "Ada Park", status: "risk", planId: ids[1], text: "", due: null},
    {
      by: "Ada Park",
      status: "renegotiated",
      planId: ids[1],
      text: "Rerun the sweep",
      due: "2027-01-12",
    },
  ]);

  // As it is shared: a step with its day, where it stands and all that was
  // set of it; a meeting with its type, its parts, what it decided, the
  // series it is one of, what it is to bring and where it is held.
  const docs = sharedDocs(ada.store.read(), id);
  t.assert.deepStrictEqual(docs.get(`project/${id}`).tasks[0], {
    id: rerun.id,
    text: "Rerun the sweep at width 64",
    done: false,
    planId: ids[0],
    due: "2027-01-19",
    status: "renegotiated",
    history: step(ada.store).history,
    owner: {z: 12, n: "Noor Haddad"},
  });
  const second = docs.get(`plan/${ids[1]}`);
  t.assert.deepStrictEqual(
    [second.type, second.decision, second.series],
    [
      "checkpoint",
      "",
      {id: meeting(ada.store, 0).series.id, weeks: 1, slot: "2027-01-12"},
    ],
  );
  t.assert.deepStrictEqual(second.parts, meeting(ada.store, 1).parts);
  t.assert.deepStrictEqual(
    [second.objectives, second.place],
    ["Whether the probe holds at every width.", "Room 2"],
  );

  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);

  // On Noor's computer all of it is as on Ada's: the step hers, with its
  // day, renegotiated, and what was set of it, at which meeting, by whom;
  // the three meetings a series in the same order, each of its type with
  // its parts and what is noted under them.
  const herself = named(noor.store, "Noor Haddad");
  t.assert.deepStrictEqual(noor.store.read().projects[0].tasks, [
    {...step(ada.store), ownerId: herself.id},
    write,
  ]);
  const shape = (one) => [
    one.id,
    one.type,
    one.date,
    one.parts,
    one.decision,
    one.series,
    one.objectives,
    one.place,
  ];
  t.assert.deepStrictEqual(
    meetings(noor.store).map((one) => shape(one)),
    meetings(ada.store).map((one) => shape(one)),
  );
  t.assert.deepStrictEqual(
    meetings(noor.store).map((one) => [one.type, one.series.slot]),
    [
      ["kickoff", "2027-01-05"],
      ["checkpoint", "2027-01-12"],
      ["roundoff", "2027-01-19"],
    ],
  );
  // What each meeting is to bring, the round-off in words of its own, and
  // where the sprint's meetings are held.
  t.assert.deepStrictEqual(
    meetings(noor.store).map((one) => [one.objectives, one.place]),
    [
      ["Whether the probe holds at every width.", "Room 2"],
      ["Whether the probe holds at every width.", "Room 2"],
      ["Continue, pivot or stop.", "Room 2"],
    ],
  );
  t.assert.strictEqual(
    meeting(noor.store, 0).parts.at(-1).title,
    "Housekeeping",
  );
  t.assert.deepStrictEqual(
    meetings(noor.store).map((one) => planName(noor.store.read(), one)),
    meetings(ada.store).map((one) => planName(ada.store.read(), one)),
  );
  t.assert.strictEqual(
    planName(noor.store.read(), meeting(noor.store, 1)),
    "Probe study: Sprint sync, checkpoint 2 of 3",
  );
  // The meeting a change was made at is the same meeting there.
  t.assert.strictEqual(
    noor.store
      .read()
      .plans.find((one) => one.id === step(noor.store).history[0].planId).series
      .slot,
    "2027-01-12",
  );
  t.assert.strictEqual(sync(service, noor, id), 0);

  // Noor says at the round-off that her step is done, while Ada gives it
  // to Sam: both hold on both computers, and the history has her change
  // after the two there were.
  noor.store.act({
    ...set,
    id: rerun.id,
    status: "done",
    by: "Noor Haddad",
    at: ids[2],
  });
  ada.store.act({
    ...set,
    id: rerun.id,
    ownerId: named(ada.store, "Sam Okafor").id,
  });
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  for (const {store} of [ada, noor]) {
    const one = step(store);
    t.assert.deepStrictEqual(
      [
        one.text,
        one.done,
        one.status,
        one.due,
        store.read().people.find((person) => person.id === one.ownerId).zulipId,
      ],
      ["Rerun the sweep at width 64", true, "done", "2027-01-19", 13],
    );
    t.assert.deepStrictEqual(
      one.history.map(({at: _, ...entry}) => entry),
      [
        ...history,
        {
          by: "Noor Haddad",
          status: "done",
          planId: ids[2],
          text: "",
          due: null,
        },
      ],
    );
  }

  t.assert.deepStrictEqual(step(noor.store).history, step(ada.store).history);

  // The other way round: Ada says the other step is at risk while Noor
  // takes it and gives it another day.
  ada.store.act({...set, id: write.id, status: "risk", by: "Ada Park"});
  noor.store.act({
    ...set,
    id: write.id,
    ownerId: herself.id,
    due: "2027-01-26",
  });
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  for (const {store} of [ada, noor]) {
    const one = step(store, write.id);
    t.assert.deepStrictEqual(
      [
        one.status,
        one.done,
        one.due,
        store.read().people.find((person) => person.id === one.ownerId).zulipId,
        one.history.map(({at: _, ...entry}) => entry),
      ],
      [
        "risk",
        false,
        "2027-01-26",
        12,
        [{by: "Ada Park", status: "risk", planId: null, text: "", due: null}],
      ],
    );
  }

  // Parts of the same meeting changed by two at once: Noor notes something
  // under one, Ada renames another, takes one off and adds one. And what
  // the round-off decided, which Noor chooses while Ada notes why.
  const [check, , next] = meeting(ada.store, 1).parts;
  noor.store.act({
    type: "plan-part",
    id: ids[1],
    partId: next.id,
    notes: "Noor: the write-up.",
  });
  ada.store.act({
    type: "plan-part",
    id: ids[1],
    partId: blockers.id,
    title: "Blockers",
  });
  ada.store.act({type: "plan-part-drop", id: ids[1], partId: check.id});
  ada.store.act({
    type: "plan-part-add",
    id: ids[1],
    title: "Any other business",
  });
  const [, decision] = meeting(ada.store, 2).parts;
  noor.store.act({type: "plan-decision", id: ids[2], decision: "pivot"});
  ada.store.act({
    type: "plan-part",
    id: ids[2],
    partId: decision.id,
    notes: "The probe does not hold.",
  });
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  for (const {store} of [ada, noor]) {
    t.assert.deepStrictEqual(
      meeting(store, 1).parts.map((part) => [
        part.kind,
        part.title,
        part.minutes,
        part.notes,
      ]),
      [
        ["blockers", "Blockers", 15, "GPU quota."],
        ["next", "Next week's to-dos", 10, "Noor: the write-up."],
        ["text", "Any other business", null, ""],
      ],
    );
    t.assert.deepStrictEqual(
      [meeting(store, 2).decision, meeting(store, 2).parts[1].notes],
      ["pivot", "The probe does not hold."],
    );
  }

  t.assert.deepStrictEqual(
    meeting(noor.store, 1).parts,
    meeting(ada.store, 1).parts,
  );

  // Noor moves the second meeting and those after it two days on, to
  // another time; Ada's have moved with them, each with its place in the
  // series. Then Ada gives the first another type and deletes the last:
  // so it is for Noor.
  noor.store.act({
    type: "save-plan",
    id: ids[1],
    title: "Sprint sync",
    date: "2027-01-14",
    time: "10:00",
    minutes: 45,
    scope: "following",
  });
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.deepStrictEqual(
    meetings(ada.store).map((one) => [one.date, one.time, one.series.slot]),
    [
      ["2027-01-05", "15:30", "2027-01-05"],
      ["2027-01-14", "10:00", "2027-01-12"],
      ["2027-01-21", "10:00", "2027-01-19"],
    ],
  );
  ada.store.act({
    type: "save-plan",
    id: ids[0],
    title: "Sprint sync",
    date: "2027-01-05",
    time: "15:30",
    minutes: 45,
    planType: "checkpoint",
  });
  ada.store.act({type: "delete-plan", id: ids[2]});
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.deepStrictEqual(
    meetings(noor.store).map((one) => [
      one.id,
      one.type,
      one.parts.map((part) => part.title),
    ]),
    [
      [
        ids[0],
        "checkpoint",
        ["To-do check", "Blockers and key updates", "Next week's to-dos"],
      ],
      [
        ids[1],
        "checkpoint",
        ["Blockers", "Next week's to-dos", "Any other business"],
      ],
    ],
  );
  t.assert.deepStrictEqual(
    meetings(noor.store).map((one) => shape(one)),
    meetings(ada.store).map((one) => shape(one)),
  );
  // The step that was set at the meeting now gone still says all else.
  t.assert.deepStrictEqual(
    step(noor.store).history.map((entry) => entry.status),
    ["risk", "renegotiated", "done"],
  );
  // Nothing is left for either to send.
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
});

// A project of Ada's that Noor and Sam are in, on a computer of each: who
// is what in it by name, the project and its shared document on each, and
// a round in which every computer has synced with nothing left to send.
async function projectOfThree(t) {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const sam = await computer(t, 13);
  const all = [ada, noor, sam];
  const [{id}] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const projectOf = ({store}) =>
    store.read().projects.find((one) => one.id === id);
  const seats = ({store}) =>
    projectOf({store}).members.map((member) => [
      store.read().people.find((one) => one.id === member.personId).name,
      member.role,
      member.as,
    ]);
  const docOf = ({store}) => sharedDocs(store.read(), id).get(`project/${id}`);
  // What the service has of the project itself.
  const kept = () => service.projects.get(id).docs.get(`project/${id}`);
  const everyone = () => {
    for (const one of [...all, ...all]) {
      sync(service, one, id);
    }

    for (const one of all) {
      t.assert.strictEqual(sync(service, one, id), 0);
    }
  };

  // Shared, with Noor and Sam put in it, and on every computer.
  const share = () => {
    service.request(11, "POST", "/projects", {id});
    for (const user of [12, 13]) {
      service.request(11, "PUT", `/projects/${id}/members/${user}`, {
        role: "member",
      });
    }

    for (const one of all) {
      one.share.begin(id);
    }

    everyone();
  };

  const as = (one, name, what) =>
    one.store.act({
      type: "member-as",
      id,
      personId: named(one.store, name).id,
      as: what,
    });
  return {
    service,
    ada,
    noor,
    sam,
    all,
    id,
    projectOf,
    seats,
    docOf,
    kept,
    everyone,
    share,
    as,
  };
}

test("who is a project's scientific lead and who an observer, the thread its meetings are posted in and its links reach the others", async (t) => {
  const {
    service,
    ada,
    noor,
    sam,
    all,
    id,
    projectOf,
    seats,
    docOf,
    kept,
    everyone,
    share,
    as,
  } = await projectOfThree(t);

  // A project says nothing of the three until something is said of them.
  t.assert.deepStrictEqual(
    [docOf(ada).seats, docOf(ada).meetings, docOf(ada).links],
    [[], "", []],
  );
  // Before she shares it, Ada puts Noor in it and makes her its scientific
  // lead. As it is shared, that is said of Noor as people are said
  // everywhere there, and nothing is said of a manager or a plain member.
  ada.store.act({type: "add-member", id, name: "Noor Haddad"});
  as(ada, "Noor Haddad", "lead");
  t.assert.deepStrictEqual(docOf(ada).seats, [
    {who: {z: 12, n: "Noor Haddad"}, as: "lead"},
  ]);
  share();
  const lead = [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "lead"],
    ["Sam Okafor", "member", ""],
  ];
  for (const one of all) {
    t.assert.deepStrictEqual(seats(one), lead);
  }

  // Sam only looks on; the meetings are posted in one conversation of the
  // project's channel; and two links bear on it, a Zulip conversation and
  // a page of the wiki. All of it is so on the other two computers, the
  // links the same links.
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Meetings/with/5001";
  const conversation =
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Widths/with/5002";
  const wiki = "https://wiki.example.org/probe-study";
  as(ada, "Sam Okafor", "observer");
  ada.store.act({type: "project-meetings", id, thread});
  ada.store.act({
    type: "project-link",
    id,
    url: conversation,
    title: "The widths thread",
  });
  ada.store.act({type: "project-link", id, url: wiki, title: ""});
  t.assert.deepStrictEqual(
    [docOf(ada).seats, docOf(ada).meetings, docOf(ada).links],
    [
      [
        {who: {z: 12, n: "Noor Haddad"}, as: "lead"},
        {who: {z: 13, n: "Sam Okafor"}, as: "observer"},
      ],
      thread,
      projectOf(ada).links,
    ],
  );
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(seats(one), [
      ["Ada Park", "owner", ""],
      ["Noor Haddad", "member", "lead"],
      ["Sam Okafor", "member", "observer"],
    ]);
    t.assert.strictEqual(projectOf(one).meetings, thread);
    t.assert.deepStrictEqual(
      projectOf(one).links.map(({url, title}) => [url, title]),
      [
        [conversation, "The widths thread"],
        [wiki, ""],
      ],
    );
    t.assert.deepStrictEqual(projectOf(one).links, projectOf(ada).links);
    t.assert.deepStrictEqual(docOf(one), docOf(ada));
  }

  // There is one scientific lead: Ada makes Sam it, and on every computer
  // Noor is a plain member again.
  as(ada, "Sam Okafor", "lead");
  t.assert.deepStrictEqual(docOf(ada).seats, [
    {who: {z: 13, n: "Sam Okafor"}, as: "lead"},
  ]);
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(seats(one), [
      ["Ada Park", "owner", ""],
      ["Noor Haddad", "member", ""],
      ["Sam Okafor", "member", "lead"],
    ]);
  }

  // Noor's computer says she only looks on, while Ada's says nothing new:
  // both are so everywhere.
  as(noor, "Noor Haddad", "observer");
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(seats(one), [
      ["Ada Park", "owner", ""],
      ["Noor Haddad", "member", "observer"],
      ["Sam Okafor", "member", "lead"],
    ]);
  }

  // A manager is that and nothing beside it. The service makes Sam one:
  // on every computer he is the lead no longer, the project's document
  // names him no more, and a member again he is a plain one.
  service.request(11, "PUT", `/projects/${id}/members/13`, {role: "owner"});
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(seats(one), [
      ["Ada Park", "owner", ""],
      ["Noor Haddad", "member", "observer"],
      ["Sam Okafor", "owner", ""],
    ]);
  }

  t.assert.deepStrictEqual(kept().body.seats, [
    {who: {z: 12, n: "Noor Haddad"}, as: "observer"},
  ]);
  // Asked to be the lead while a manager, he is not.
  as(sam, "Sam Okafor", "lead");
  t.assert.deepStrictEqual(seats(sam)[2], ["Sam Okafor", "owner", ""]);
  service.request(11, "PUT", `/projects/${id}/members/13`, {role: "member"});
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(seats(one), [
      ["Ada Park", "owner", ""],
      ["Noor Haddad", "member", "observer"],
      ["Sam Okafor", "member", ""],
    ]);
  }

  // Noor, who only looks on, takes no link away: her computer says so, and
  // the project is as it was there.
  t.assert.throws(
    () =>
      noor.store.act({
        type: "project-unlink",
        id,
        linkId: projectOf(noor).links[0].id,
      }),
    {
      message:
        "You are an observer of Probe study: an observer reads a project and changes nothing in it.",
    },
  );
  t.assert.deepStrictEqual(projectOf(noor).links, projectOf(ada).links);
  t.assert.strictEqual(sync(service, noor, id), 0);
  // Sam takes one link away while Ada adds another: both hold. A link
  // that is there already is not added once more.
  const paper = "https://arxiv.org/abs/2601.00001";
  sam.store.act({
    type: "project-unlink",
    id,
    linkId: projectOf(sam).links[0].id,
  });
  ada.store.act({type: "project-link", id, url: paper, title: "The paper"});
  ada.store.act({type: "project-link", id, url: wiki, title: "The wiki"});
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(
      projectOf(one).links.map(({url, title}) => [url, title]),
      [
        [wiki, ""],
        [paper, "The paper"],
      ],
    );
    t.assert.deepStrictEqual(projectOf(one).links, projectOf(ada).links);
  }

  // The thread is named anew on Sam's computer, and taken away on Ada's
  // afterwards: so it is for the others each time. Noor, the observer,
  // has it as the others do, and does not take it away herself.
  const other =
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Sprint.20meetings/with/5003";
  sam.store.act({type: "project-meetings", id, thread: other});
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => projectOf(one).meetings),
    [other, other, other],
  );
  t.assert.throws(
    () => noor.store.act({type: "project-meetings", id, thread: ""}),
    /^Error: You are an observer of Probe study: /v,
  );
  ada.store.act({type: "project-meetings", id, thread: ""});
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => projectOf(one).meetings),
    ["", "", ""],
  );

  // The project's document as an app from before writes it, saying nothing
  // of who is what: everyone stays what they were on each computer, and
  // the document says it again.
  as(ada, "Sam Okafor", "lead");
  everyone();
  const {seats: _, ...older} = kept().body;
  t.assert.strictEqual(
    service.request(13, "POST", `/projects/${id}/docs`, {
      changes: [{kind: "project", id, body: older, base: kept().version}],
    }).body.results[0].accepted,
    true,
  );
  t.assert.strictEqual("seats" in kept().body, false);
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(seats(one), [
      ["Ada Park", "owner", ""],
      ["Noor Haddad", "member", "observer"],
      ["Sam Okafor", "member", "lead"],
    ]);
  }

  t.assert.deepStrictEqual(kept().body.seats, [
    {who: {z: 12, n: "Noor Haddad"}, as: "observer"},
    {who: {z: 13, n: "Sam Okafor"}, as: "lead"},
  ]);
});

test("two make someone else the scientific lead at once: the project still has one lead, the same on every computer", async (t) => {
  const {ada, noor, all, seats, everyone, share, as} = await projectOfThree(t);
  share();
  as(ada, "Noor Haddad", "lead");
  as(noor, "Sam Okafor", "lead");
  everyone();
  const leads = all.map((one) =>
    seats(one)
      .filter(([, , what]) => what === "lead")
      .map(([name]) => name),
  );
  t.assert.deepStrictEqual(
    leads.map((names) => names.length),
    [1, 1, 1],
  );
  t.assert.deepStrictEqual(leads[1], leads[0]);
  t.assert.deepStrictEqual(leads[2], leads[0]);
});

test("the same link added on two computers at once is one link of the project", async (t) => {
  const {ada, noor, all, id, projectOf, everyone, share} =
    await projectOfThree(t);
  share();
  const wiki = "https://wiki.example.org/probe-study";
  ada.store.act({type: "project-link", id, url: wiki, title: "The wiki"});
  noor.store.act({type: "project-link", id, url: wiki, title: "Wiki"});
  everyone();
  for (const one of all) {
    t.assert.deepStrictEqual(
      projectOf(one).links.map(({url}) => url),
      [wiki],
    );
    t.assert.deepStrictEqual(projectOf(one).links, projectOf(ada).links);
  }
});

test("a project's document written by an app from before, which knows no meetings thread, links or seats, takes none of them away", async (t) => {
  const {service, ada, all, id, projectOf, seats, kept, everyone, share, as} =
    await projectOfThree(t);
  share();
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Meetings/with/5001";
  const wiki = "https://wiki.example.org/probe-study";
  as(ada, "Noor Haddad", "lead");
  ada.store.act({type: "project-meetings", id, thread});
  ada.store.act({type: "project-link", id, url: wiki, title: "The wiki"});
  everyone();
  // Sam's app is an earlier one: it writes the document as it knows it,
  // with a to-do of his ticked or a word of the notes changed.
  const {
    seats: _seats,
    meetings: _meetings,
    links: _links,
    ...older
  } = kept().body;
  t.assert.strictEqual(
    service.request(13, "POST", `/projects/${id}/docs`, {
      changes: [
        {
          kind: "project",
          id,
          body: {...older, notes: "Written by an earlier app."},
          base: kept().version,
        },
      ],
    }).body.results[0].accepted,
    true,
  );
  everyone();
  for (const one of all) {
    t.assert.strictEqual(projectOf(one).notes, "Written by an earlier app.");
    t.assert.deepStrictEqual(seats(one)[1], ["Noor Haddad", "member", "lead"]);
    // The thread is still the one the meetings are posted in (or the app
    // would make another), and the link is still the project's.
    t.assert.strictEqual(projectOf(one).meetings, thread);
    t.assert.deepStrictEqual(
      projectOf(one).links.map(({url, title}) => [url, title]),
      [[wiki, "The wiki"]],
    );
  }
});

test("a meeting's document written by an app from before, which knows no reminder, does not make its people be reminded of the memo again", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  const [, second] = ada.store.act({
    type: "plan-sprint",
    projectId: id,
    title: "Sprint sync",
    zone: "Europe/Amsterdam",
    meetings: [
      {time: "15:30", minutes: 45, date: "2027-01-05", planType: "kickoff"},
      {time: "15:30", minutes: 45, date: "2027-01-12", planType: "checkpoint"},
      {time: "15:30", minutes: 45, date: "2027-01-19", planType: "roundoff"},
    ],
  }).plans;
  const checkpoint = second.id;
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const planOf = ({store}) =>
    store.read().plans.find((one) => one.id === checkpoint);
  t.assert.strictEqual(planOf(ada).type, "checkpoint");

  // Ada's app has reminded the project's people, and the service knows.
  ada.store.act({type: "plan-reminded", id: checkpoint});
  const {reminded} = planOf(ada);
  t.assert.ok(Date.parse(reminded) > 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  const kept = () => service.projects.get(id).docs.get(`plan/${checkpoint}`);
  t.assert.strictEqual(kept().body.reminded, reminded);

  // Noor's app is an earlier one (meetings were shared ten days before
  // they had reminders): it writes the meeting as it knows it, without
  // `reminded`, with a word of its name changed.
  const older = Object.fromEntries(
    Object.entries(kept().body).filter(([key]) => key !== "reminded"),
  );
  t.assert.strictEqual("reminded" in older, false);
  t.assert.strictEqual(
    service.request(12, "POST", `/projects/${id}/docs`, {
      changes: [
        {
          kind: "plan",
          id: checkpoint,
          body: {...older, title: "Sprint sync, renamed"},
          base: kept().version,
        },
      ],
    }).body.results[0].accepted,
    true,
  );
  sync(service, ada, id);
  // The change arrives, and that the people were reminded is still known:
  // or Ada's app would write to every one of them again a minute later,
  // and again after each such document.
  t.assert.strictEqual(planOf(ada).title, "Sprint sync, renamed");
  t.assert.strictEqual(planOf(ada).reminded, reminded);
});

test("a service put back to how it was before a meeting's people were reminded does not make them be reminded again", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  const [, second] = ada.store.act({
    type: "plan-sprint",
    projectId: id,
    title: "Sprint sync",
    zone: "Europe/Amsterdam",
    meetings: [
      {time: "15:30", minutes: 45, date: "2027-01-05", planType: "kickoff"},
      {time: "15:30", minutes: 45, date: "2027-01-12", planType: "checkpoint"},
      {time: "15:30", minutes: 45, date: "2027-01-19", planType: "roundoff"},
    ],
  }).plans;
  const checkpoint = second.id;
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  const planOf = ({store}) =>
    store.read().plans.find((one) => one.id === checkpoint);
  const kept = () => service.projects.get(id).docs.get(`plan/${checkpoint}`);

  // The service's database is copied here, before anyone was reminded.
  const kept0 = service.projects.get(id);
  const backup = {rev: kept0.rev, docs: structuredClone(kept0.docs)};
  t.assert.strictEqual(kept().body.reminded, "");
  ada.store.act({type: "plan-reminded", id: checkpoint});
  const {reminded} = planOf(ada);
  t.assert.ok(Date.parse(reminded) > 0);
  sync(service, ada, id);
  t.assert.strictEqual(kept().body.reminded, reminded);

  // The service is put back to the copy (a deploy rolled back with its
  // database): its meeting says again that nobody was reminded.
  kept0.rev = backup.rev;
  kept0.docs = backup.docs;
  t.assert.strictEqual(kept().body.reminded, "");
  // Ada changes the meeting. The service refuses the change, as made from
  // a version it does not have, and what it has is brought together with
  // what is here.
  ada.store.act({type: "plan-decided", id: checkpoint, text: "x", by: "Ada"});
  sync(service, ada, id);
  // That the people were reminded is still known here: or Ada's app would
  // write to every one of them again a minute later. And the service is
  // told again.
  t.assert.strictEqual(planOf(ada).reminded, reminded);
  sync(service, ada, id);
  t.assert.strictEqual(kept().body.reminded, reminded);
});

// A project of Ada's with a sprint laid out in it, shared with Noor, on both
// their computers; its checkpoint, which is Ada's and a week and more off.
async function sharedCheckpoint(t) {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  const [, second] = ada.store.act({
    type: "plan-sprint",
    projectId: id,
    title: "Sprint sync",
    zone: "Europe/Amsterdam",
    meetings: [
      {time: "15:30", minutes: 45, date: "2027-01-05", planType: "kickoff"},
      {time: "15:30", minutes: 45, date: "2027-01-12", planType: "checkpoint"},
      {time: "15:30", minutes: 45, date: "2027-01-19", planType: "roundoff"},
    ],
  }).plans;
  const checkpoint = second.id;
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const planOf = ({store}) =>
    store.read().plans.find((one) => one.id === checkpoint);
  const docOf = ({store}) =>
    sharedDocs(store.read(), id).get(`plan/${checkpoint}`);
  // What the service has of the checkpoint.
  const kept = () => service.projects.get(id).docs.get(`plan/${checkpoint}`);
  const everyone = () => {
    t.assert.strictEqual(sync(service, ada, id), 0);
    t.assert.strictEqual(sync(service, noor, id), 0);
    t.assert.strictEqual(sync(service, ada, id), 0);
  };

  // The reminder of its memo as Ada's app has it wait in Zulip: one direct
  // message from her account to Noor, for a day before the meeting.
  const scheduled = {
    by: 11,
    at: "2027-01-11T14:30:00.000Z",
    ids: [{to: 12, id: 7001}],
  };
  return {
    service,
    ada,
    noor,
    id,
    checkpoint,
    planOf,
    docOf,
    kept,
    everyone,
    scheduled,
  };
}

test("which reminders of a meeting's memo wait in Zulip reaches the others with the meeting, and so does that none waits any more; an observer's computer takes it, and says it of a meeting that is theirs", async (t) => {
  const {
    service,
    ada,
    noor,
    id,
    checkpoint,
    planOf,
    docOf,
    kept,
    everyone,
    scheduled,
  } = await sharedCheckpoint(t);
  // A meeting is shared saying that none waits.
  t.assert.deepStrictEqual(
    [planOf(ada).scheduled, planOf(noor).scheduled, kept().body.scheduled],
    [null, null, null],
  );

  // Ada's app notes what it scheduled. It is shared as it is kept: Zulip's
  // numbers are the same on every computer.
  ada.store.act({type: "plan-scheduled", id: checkpoint, scheduled});
  t.assert.deepStrictEqual(docOf(ada).scheduled, scheduled);
  everyone();
  t.assert.deepStrictEqual(kept().body.scheduled, scheduled);
  t.assert.deepStrictEqual(planOf(noor).scheduled, scheduled);
  t.assert.deepStrictEqual(docOf(noor), docOf(ada));
  // Nobody is thereby reminded, on either computer.
  t.assert.deepStrictEqual(
    [planOf(ada).reminded, planOf(noor).reminded],
    ["", ""],
  );
  // What Noor changes of the meeting leaves it waiting.
  noor.store.act({
    type: "plan-memo",
    id: checkpoint,
    memo: {state: "On track.", changed: "", blockers: "", next: ""},
    by: "Noor Haddad",
  });
  everyone();
  t.assert.strictEqual(planOf(ada).memo.state, "On track.");
  t.assert.deepStrictEqual(planOf(ada).scheduled, scheduled);
  t.assert.deepStrictEqual(kept().body.scheduled, scheduled);

  // Ada's app has taken it back, and says that none waits: nor on Noor's.
  ada.store.act({type: "plan-scheduled", id: checkpoint, scheduled: null});
  everyone();
  t.assert.strictEqual(kept().body.scheduled, null);
  t.assert.strictEqual(planOf(noor).scheduled, null);
  t.assert.strictEqual(planOf(noor).memo.state, "On track.");

  // The meeting is given to Noor, who only looks on in the project: what
  // Ada's app scheduled before that reaches her computer as it does any
  // other, ...
  ada.store.act({type: "plan-scheduled", id: checkpoint, scheduled});
  ada.store.act({
    type: "plan-owner",
    id: checkpoint,
    ownerId: named(ada.store, "Noor Haddad").id,
  });
  ada.store.act({
    type: "member-as",
    id,
    personId: named(ada.store, "Noor Haddad").id,
    as: "observer",
  });
  everyone();
  t.assert.strictEqual(planOf(noor).ownerId, noor.store.read().me);
  t.assert.deepStrictEqual(planOf(noor).scheduled, scheduled);
  t.assert.throws(
    () => noor.store.act({type: "plan-held", id: checkpoint, held: true}),
    /^Error: You are an observer of Probe study: /v,
  );
  // ... and what her own app then schedules from her account, and takes
  // back, is noted there and reaches Ada's: it is the app's change to her
  // meeting, not hers to the project.
  const hers = {
    by: 12,
    at: "2027-01-11T14:30:00.000Z",
    ids: [{to: 11, id: 7002}],
  };
  noor.store.act({type: "plan-scheduled", id: checkpoint, scheduled: hers});
  t.assert.deepStrictEqual(planOf(noor).scheduled, hers);
  everyone();
  t.assert.deepStrictEqual(planOf(ada).scheduled, hers);
  t.assert.deepStrictEqual(kept().body.scheduled, hers);
  noor.store.act({type: "plan-scheduled", id: checkpoint, scheduled: null});
  everyone();
  t.assert.strictEqual(planOf(ada).scheduled, null);
  t.assert.strictEqual(kept().body.scheduled, null);
  t.assert.strictEqual(
    service.projects.get(id).docs.has(`plan/${checkpoint}`),
    true,
  );
});

test("a meeting's document written by an app from before, which says nothing of a reminder waiting in Zulip, is read as a meeting with none waiting", async (t) => {
  const {service, ada, noor, id, checkpoint, planOf, kept} =
    await sharedCheckpoint(t);
  // The meeting as an earlier app writes it: with no `scheduled` at all,
  // and a word of its name changed.
  const {scheduled: _, ...older} = kept().body;
  t.assert.strictEqual("scheduled" in older, false);
  t.assert.strictEqual(
    service.request(12, "POST", `/projects/${id}/docs`, {
      changes: [
        {
          kind: "plan",
          id: checkpoint,
          body: {...older, title: "Sprint sync, renamed"},
          base: kept().version,
        },
      ],
    }).body.results[0].accepted,
    true,
  );
  t.assert.strictEqual("scheduled" in kept().body, false);
  // It is taken on both computers, the change with it, and none waits.
  for (const one of [ada, noor]) {
    sync(service, one, id);
    t.assert.strictEqual(planOf(one).title, "Sprint sync, renamed");
    t.assert.strictEqual(planOf(one).scheduled, null);
  }

  // So it is on a computer the project is new to.
  const sam = await computer(t, 13);
  service.request(11, "PUT", `/projects/${id}/members/13`, {role: "member"});
  sam.share.begin(id);
  sync(service, sam, id);
  t.assert.strictEqual(planOf(sam).title, "Sprint sync, renamed");
  t.assert.strictEqual(planOf(sam).scheduled, null);
});

// As with `reminded` above. Ada's app scheduled the reminder and was then
// closed, which is what scheduling is for. If the note of it is lost from
// her library, her app, opened after the memo was due, finds an open
// checkpoint with nothing waiting and nobody reminded, and writes to
// everyone from there: a second reminder, after the one Zulip sent.
test("a meeting's document written by an app from before, which says nothing of a reminder waiting in Zulip, does not make the app that scheduled one forget it", async (t) => {
  const {service, ada, id, checkpoint, planOf, kept, scheduled} =
    await sharedCheckpoint(t);
  ada.store.act({type: "plan-scheduled", id: checkpoint, scheduled});
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.deepStrictEqual(kept().body.scheduled, scheduled);

  // Noor's app is an earlier one: it writes the meeting as it knows it,
  // without `scheduled`, with a word of its name changed.
  const {scheduled: _, ...older} = kept().body;
  t.assert.strictEqual(
    service.request(12, "POST", `/projects/${id}/docs`, {
      changes: [
        {
          kind: "plan",
          id: checkpoint,
          body: {...older, title: "Sprint sync, renamed"},
          base: kept().version,
        },
      ],
    }).body.results[0].accepted,
    true,
  );
  sync(service, ada, id);
  // The change arrives, and what waits in Zulip from Ada's account is
  // still known on her computer.
  t.assert.strictEqual(planOf(ada).title, "Sprint sync, renamed");
  t.assert.deepStrictEqual(planOf(ada).scheduled, scheduled);
});

test("what a meeting is to bring and where it is held reach the others, as does a meeting that repeats as the same meeting again", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const [{id}] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  // A plain meeting with its objectives and its place, which repeats every
  // two weeks, three times.
  const first = ada.store
    .act({
      type: "plan-meeting",
      projectId: id,
      questionId: null,
      title: "Reading group",
    })
    .plans.at(-1);
  const reading = {
    type: "save-plan",
    title: "Reading group",
    time: "15:30",
    minutes: 45,
    zone: "Europe/Amsterdam",
  };
  ada.store.act({
    ...reading,
    id: first.id,
    date: "2027-01-05",
    objectives: "Read the paper.\nSay what to try.",
    place: "Room 2",
  });
  ada.store.act({type: "plan-repeat", id: first.id, weeks: 2, count: 3});
  const meetings = ({store}) =>
    seriesOf(
      store.read(),
      store.read().plans.find((one) => one.id === first.id),
    );
  const ids = meetings(ada).map((one) => one.id);
  const planOf = ({store}, which) =>
    store.read().plans.find((one) => one.id === which);
  const shared = sharedDocs(ada.store.read(), id).get(`plan/${first.id}`);
  t.assert.deepStrictEqual(
    [shared.objectives, shared.place],
    ["Read the paper.\nSay what to try.", "Room 2"],
  );

  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const everyone = () => {
    t.assert.strictEqual(sync(service, ada, id), 0);
    t.assert.strictEqual(sync(service, noor, id), 0);
    t.assert.strictEqual(sync(service, ada, id), 0);
  };

  // On Noor's computer it is the same meeting three times, plain as the
  // first, with no parts, under its name; the first with what it is to
  // bring and where.
  t.assert.deepStrictEqual(
    meetings(noor).map((one) => [
      one.id,
      one.title,
      one.type,
      one.parts,
      one.date,
      one.series.weeks,
    ]),
    [
      [ids[0], "Reading group", "plain", [], "2027-01-05", 2],
      [ids[1], "Reading group", "plain", [], "2027-01-19", 2],
      [ids[2], "Reading group", "plain", [], "2027-02-02", 2],
    ],
  );
  t.assert.deepStrictEqual(
    [planOf(noor, ids[0]).objectives, planOf(noor, ids[0]).place],
    ["Read the paper.\nSay what to try.", "Room 2"],
  );
  t.assert.deepStrictEqual(
    meetings(noor).map((one) => [one.objectives, one.place]),
    meetings(ada).map((one) => [one.objectives, one.place]),
  );
  t.assert.deepStrictEqual(
    meetings(noor).map((one) => planName(noor.store.read(), one)),
    [
      "Probe study: Reading group",
      "Probe study: Reading group",
      "Probe study: Reading group",
    ],
  );

  // Noor says where the second is held while Ada says what it is to
  // bring: both hold on both computers. Saved without either, as the
  // meeting's day is changed, they stay.
  noor.store.act({
    ...reading,
    id: ids[1],
    date: "2027-01-19",
    place: "The library",
  });
  ada.store.act({
    ...reading,
    id: ids[1],
    date: "2027-01-19",
    objectives: "Decide on the widths.",
  });
  everyone();
  noor.store.act({...reading, id: ids[1], date: "2027-01-20"});
  everyone();
  for (const each of [ada, noor]) {
    const {date, objectives, place} = planOf(each, ids[1]);
    t.assert.deepStrictEqual(
      [date, objectives, place],
      ["2027-01-20", "Decide on the widths.", "The library"],
    );
  }

  // Both add a line to the first one's objectives at once: neither's is
  // lost. Taken away on one computer, they are gone from the other.
  ada.store.act({
    ...reading,
    id: ids[0],
    date: "2027-01-05",
    objectives: "Read the paper.\nSay what to try.\nAda: bring the plots.",
  });
  noor.store.act({
    ...reading,
    id: ids[0],
    date: "2027-01-05",
    objectives: "Read the paper.\nSay what to try.\nNoor: who presents?",
  });
  everyone();
  t.assert.strictEqual(
    planOf(noor, ids[0]).objectives,
    planOf(ada, ids[0]).objectives,
  );
  t.assert.match(
    planOf(ada, ids[0]).objectives,
    /^Read the paper\.\nSay what to try\.\n(?:Ada: bring the plots\.\nNoor: who presents\?|Noor: who presents\?\nAda: bring the plots\.)$/v,
  );
  noor.store.act({
    ...reading,
    id: ids[0],
    date: "2027-01-05",
    objectives: "",
    place: "",
  });
  everyone();
  t.assert.deepStrictEqual(
    [planOf(ada, ids[0]).objectives, planOf(ada, ids[0]).place],
    ["", ""],
  );
});

test("two people say at once where the same next step stands: what each set is kept, and it stands as was last set", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  ada.store.act({type: "add-task", projectId: id, text: "Rerun the sweep"});
  const [{id: step}] = ada.store.read().projects[0].tasks;
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);

  // Ada says that it is at risk; Noor, whose computer has not heard of
  // that yet, ticks it off.
  const set = {type: "set-task", projectId: id, id: step};
  ada.store.act({...set, status: "risk", by: "Ada Park"});
  noor.store.act({...set, done: true, by: "Noor Haddad"});
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.strictEqual(sync(service, ada, id), 0);
  const now = (one) => one.store.read().projects[0].tasks[0];
  // Both computers have the same of it.
  t.assert.deepStrictEqual(
    [now(noor).done, now(noor).status, now(noor).history],
    [now(ada).done, now(ada).status, now(ada).history],
  );
  for (const one of [ada, noor]) {
    // Neither's word is lost from what was set of it.
    t.assert.deepStrictEqual(
      now(one)
        .history.map((entry) => entry.by)
        .toSorted(),
      ["Ada Park", "Noor Haddad"],
    );
    // And where it stands is what its history says was set last.
    t.assert.strictEqual(now(one).history.at(-1).status, now(one).status);
  }
});

test("whose a meeting is, its memo, its sprint's charter, its summary and its decisions reach the others", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);

  // Ada's project: a sprint of three meetings she laid out (a kick-off, a
  // checkpoint and a round-off), which are hers.
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  const sprintMeeting = {time: "15:30", minutes: 45};
  const [first] = ada.store.act({
    type: "plan-sprint",
    projectId: id,
    title: "Sprint sync",
    zone: "Europe/Amsterdam",
    meetings: [
      {...sprintMeeting, date: "2027-01-05", planType: "kickoff"},
      {...sprintMeeting, date: "2027-01-12", planType: "checkpoint"},
      {...sprintMeeting, date: "2027-01-19", planType: "roundoff"},
    ],
  }).plans;
  const ids = seriesOf(
    ada.store.read(),
    ada.store.read().plans.find((one) => one.id === first.id),
  ).map((one) => one.id);
  const [kickoff, checkpoint, roundoff] = ids;
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const both = [ada, noor];
  const planOf = ({store}, which) =>
    store.read().plans.find((one) => one.id === which);
  const docOf = ({store}, which) =>
    sharedDocs(store.read(), id).get(`plan/${which}`);
  const everyone = () => {
    t.assert.strictEqual(sync(service, ada, id), 0);
    t.assert.strictEqual(sync(service, noor, id), 0);
    t.assert.strictEqual(sync(service, ada, id), 0);
  };

  // Whose each is, as the library's own person on that computer.
  const owners = ({store}) =>
    ids.map((one) => {
      const {ownerId} = planOf({store}, one);
      const person = store.read().people.find((each) => each.id === ownerId);
      return person ? [person.zulipId, person.name] : null;
    });

  // As it is shared, a meeting says whose it is as people are said
  // everywhere there: by Zulip number and name, not by this library's own
  // id for them. Nothing else of the new record is left out.
  const shared = docOf(ada, checkpoint);
  t.assert.deepStrictEqual(shared.owner, {z: 11, n: "Ada Park"});
  t.assert.strictEqual("ownerId" in shared, false);
  t.assert.deepStrictEqual(
    [
      shared.summary,
      shared.decisions,
      shared.memo,
      shared.reminded,
      shared.charter,
    ],
    ["", [], null, "", null],
  );
  // On Noor's computer the meetings are Ada's too, who there is another
  // person of the library than on her own.
  const adaAtNoors = named(noor.store, "Ada Park");
  t.assert.notStrictEqual(adaAtNoors.id, ada.store.read().me);
  t.assert.deepStrictEqual(
    ids.map((one) => planOf(noor, one).ownerId),
    [adaAtNoors.id, adaAtNoors.id, adaAtNoors.id],
  );
  t.assert.deepStrictEqual(docOf(noor, checkpoint), shared);

  // Ada gives the checkpoint and the round-off to Noor: on Noor's computer
  // they are her own.
  ada.store.act({
    type: "plan-owner",
    id: checkpoint,
    ownerId: named(ada.store, "Noor Haddad").id,
    scope: "following",
  });
  t.assert.deepStrictEqual(docOf(ada, checkpoint).owner, {
    z: 12,
    n: "Noor Haddad",
  });
  everyone();
  t.assert.deepStrictEqual(
    ids.map((one) => planOf(noor, one).ownerId),
    [adaAtNoors.id, noor.store.read().me, noor.store.read().me],
  );
  // Noor gives the round-off to nobody; Ada, at the same time, the
  // kick-off to someone who is known by name alone, whom Noor's library
  // then knows too.
  noor.store.act({type: "plan-owner", id: roundoff, ownerId: null});
  ada.store.act({type: "plan-person", id: kickoff, name: "Kim Lee"});
  ada.store.act({
    type: "plan-owner",
    id: kickoff,
    ownerId: named(ada.store, "Kim Lee").id,
  });
  t.assert.strictEqual(docOf(noor, roundoff).owner, null);
  t.assert.deepStrictEqual(docOf(ada, kickoff).owner, {z: null, n: "Kim Lee"});
  everyone();
  for (const each of both) {
    t.assert.deepStrictEqual(owners(each), [
      [null, "Kim Lee"],
      [12, "Noor Haddad"],
      null,
    ]);
  }

  t.assert.strictEqual(
    planOf(noor, kickoff).ownerId,
    named(noor.store, "Kim Lee").id,
  );

  // Noor writes the checkpoint's memo. It is on Ada's computer as she
  // wrote it, with who wrote it and when.
  const write = {type: "plan-memo", id: checkpoint};
  noor.store.act({
    ...write,
    memo: {state: "The sweep ran at three widths.", blockers: "No GPU."},
    by: "Noor Haddad",
  });
  const written = planOf(noor, checkpoint).memo;
  t.assert.deepStrictEqual(docOf(noor, checkpoint).memo, written);
  everyone();
  t.assert.deepStrictEqual(planOf(ada, checkpoint).memo, written);
  t.assert.deepStrictEqual(
    [
      written.state,
      written.changed,
      written.blockers,
      written.next,
      written.by,
    ],
    ["The sweep ran at three widths.", "", "No GPU.", "", "Noor Haddad"],
  );
  // Two write in it at once, each another part: both parts stand, on both
  // computers.
  ada.store.act({
    ...write,
    memo: {...written, next: "Rerun seed 3."},
    by: "Ada Park",
  });
  noor.store.act({
    ...write,
    memo: {...written, changed: "Width 128 was added."},
    by: "Noor Haddad",
  });
  everyone();
  for (const each of both) {
    const {memo} = planOf(each, checkpoint);
    t.assert.deepStrictEqual(
      [memo.state, memo.changed, memo.blockers, memo.next],
      [
        "The sweep ran at three widths.",
        "Width 128 was added.",
        "No GPU.",
        "Rerun seed 3.",
      ],
    );
  }

  t.assert.deepStrictEqual(
    planOf(noor, checkpoint).memo,
    planOf(ada, checkpoint).memo,
  );
  // That its people were reminded is known to both, so that nobody's app
  // reminds them again.
  noor.store.act({type: "plan-reminded", id: checkpoint});
  const {reminded} = planOf(noor, checkpoint);
  t.assert.ok(Date.parse(reminded) > 0);
  everyone();
  t.assert.strictEqual(planOf(ada, checkpoint).reminded, reminded);
  t.assert.deepStrictEqual(
    [planOf(ada, kickoff).reminded, planOf(ada, roundoff).reminded],
    ["", ""],
  );
  // Taken away on one computer, the memo is gone from the other.
  ada.store.act({...write, memo: null});
  everyone();
  t.assert.strictEqual(planOf(noor, checkpoint).memo, null);
  t.assert.strictEqual(planOf(noor, checkpoint).reminded, reminded);

  // Ada starts the sprint's charter on the kick-off from what she noted
  // there; Noor has it as it is, for every meeting of the series.
  const object = planOf(ada, kickoff).parts.find(
    (part) => part.title === "Object of study",
  );
  ada.store.act({
    type: "plan-part",
    id: kickoff,
    partId: object.id,
    notes: "Linear probes on the residual stream.",
  });
  ada.store.act({
    type: "plan-charter",
    id: kickoff,
    charter: {
      object: "",
      hypothesis: "They fail above width 64.",
      success: "",
      deliverables: "",
      criteria: "",
    },
    fromNotes: true,
    by: "Ada Park",
  });
  const started = planOf(ada, kickoff).charter;
  t.assert.deepStrictEqual(
    [
      started.object,
      started.hypothesis,
      started.decisionDay,
      started.by,
      started.approvedBy,
    ],
    [
      "Linear probes on the residual stream.",
      "They fail above width 64.",
      "2027-01-19",
      "Ada Park",
      "",
    ],
  );
  everyone();
  t.assert.deepStrictEqual(planOf(noor, kickoff).charter, started);
  t.assert.strictEqual(
    sprintCharter(noor.store.read(), planOf(noor, roundoff)).of.id,
    kickoff,
  );
  // Noor approves it, which Ada sees with by whom and when; Ada changes
  // it, and on Noor's computer too it is to be approved again.
  noor.store.act({
    type: "plan-charter-approve",
    id: kickoff,
    by: "Noor Haddad",
  });
  everyone();
  t.assert.deepStrictEqual(
    planOf(ada, kickoff).charter,
    planOf(noor, kickoff).charter,
  );
  t.assert.deepStrictEqual(
    [
      planOf(ada, kickoff).charter.approvedBy,
      Date.parse(planOf(ada, kickoff).charter.approvedAt) > 0,
    ],
    ["Noor Haddad", true],
  );
  ada.store.act({
    type: "plan-charter",
    id: kickoff,
    charter: {...started, success: "A sweep over five widths."},
    by: "Ada Park",
  });
  everyone();
  t.assert.deepStrictEqual(planOf(noor, kickoff).charter, {
    ...started,
    success: "A sweep over five widths.",
    approvedBy: "",
    approvedAt: "",
  });
  // Taken away, it is gone for both.
  noor.store.act({type: "plan-charter", id: kickoff, charter: null});
  everyone();
  t.assert.strictEqual(planOf(ada, kickoff).charter, null);
  t.assert.strictEqual(
    sprintCharter(ada.store.read(), planOf(ada, roundoff)),
    undefined,
  );

  // The kick-off was held. Ada writes what it came to and notes a
  // decision; Noor, at the same time, notes another. The summary and both
  // decisions are on both computers, each decision once.
  ada.store.act({type: "plan-held", id: kickoff, held: true});
  ada.store.act({
    type: "plan-summary",
    id: kickoff,
    summary: "Three widths are rerun.",
  });
  ada.store.act({
    type: "plan-decided",
    id: kickoff,
    text: "Rerun 32, 64 and 128.",
    by: "Ada Park",
  });
  noor.store.act({
    type: "plan-decided",
    id: kickoff,
    text: "Drop width 16.",
    by: "Noor Haddad",
  });
  everyone();
  for (const each of both) {
    t.assert.strictEqual(
      planOf(each, kickoff).summary,
      "Three widths are rerun.",
    );
    t.assert.deepStrictEqual(
      planOf(each, kickoff)
        .decisions.map((one) => [one.text, one.by])
        .toSorted(([a], [b]) => a.localeCompare(b)),
      [
        ["Drop width 16.", "Noor Haddad"],
        ["Rerun 32, 64 and 128.", "Ada Park"],
      ],
    );
  }

  t.assert.deepStrictEqual(
    planOf(noor, kickoff).decisions,
    planOf(ada, kickoff).decisions,
  );
  // Taken off the record by Noor, a decision is off it for Ada; the summary
  // Noor wrote on is Ada's too.
  const dropped = planOf(noor, kickoff).decisions.find(
    (one) => one.text === "Drop width 16.",
  );
  noor.store.act({
    type: "plan-undecided",
    id: kickoff,
    decisionId: dropped.id,
  });
  noor.store.act({
    type: "plan-summary",
    id: kickoff,
    summary: "Three widths are rerun.\nNoor does it.",
  });
  everyone();
  t.assert.deepStrictEqual(
    planOf(ada, kickoff).decisions.map((one) => one.text),
    ["Rerun 32, 64 and 128."],
  );
  t.assert.strictEqual(
    planOf(ada, kickoff).summary,
    "Three widths are rerun.\nNoor does it.",
  );

  // That a draft was said in the meeting's thread is known to both too.
  const card = {id: crypto.randomUUID(), kind: "decision", text: "Keep 64."};
  ada.store.act({
    type: "plan-follow",
    id: kickoff,
    follow: {by: "Ada Park", from: "notes typed in by hand", cards: [card]},
  });
  everyone();
  t.assert.strictEqual(planOf(noor, kickoff).follow.announced, false);
  ada.store.act({type: "follow-announced", id: kickoff});
  everyone();
  t.assert.strictEqual(planOf(noor, kickoff).follow.announced, true);
  t.assert.deepStrictEqual(
    planOf(noor, kickoff).follow,
    planOf(ada, kickoff).follow,
  );

  // A meeting Ada made of an event in Noor's calendar: on Noor's computer
  // it is her own meeting, and its event still one that was only linked to.
  ada.store.act({
    type: "link-google",
    personId: named(ada.store, "Noor Haddad").id,
    google: "noor@iliad.ac",
  });
  ada.store.act({
    type: "plan-link",
    projectId: id,
    title: "Noor's seminar",
    mine: false,
    organiser: "noor@iliad.ac",
    people: ["noor@iliad.ac", "ada@iliad.ac"],
    occurrences: [
      {
        id: "theirs1",
        date: "2027-02-02",
        time: "10:00",
        zone: "Europe/Amsterdam",
        minutes: 30,
        url: "https://calendar.google.com/event?eid=theirs1",
        meet: "",
      },
    ],
  });
  const linked = ada.store.read().plans.at(-1);
  everyone();
  const arrived = planOf(noor, linked.id);
  t.assert.deepStrictEqual(
    [arrived.title, arrived.ownerId, arrived.event],
    [
      "Noor's seminar",
      noor.store.read().me,
      {...linked.event, by: noor.store.read().me},
    ],
  );
  t.assert.deepStrictEqual(
    [arrived.event.organiser, arrived.event.foreign],
    ["noor@iliad.ac", true],
  );
  t.assert.deepStrictEqual(
    arrived.people.map(
      (one) =>
        noor.store.read().people.find((each) => each.id === one.personId)
          .zulipId,
    ),
    [11, 12],
  );

  // In the end both computers share the same of every meeting.
  for (const one of [...ids, linked.id]) {
    t.assert.deepStrictEqual(docOf(noor, one), docOf(ada, one));
  }
});

test("a card of a draft that cannot be read is left out when the draft arrives; the meeting and its other cards stand", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  ada.store.act({type: "add-task", projectId: id, text: "Rerun the sweep"});
  const [step] = ada.store.read().projects[0].tasks;
  const plan = ada.store
    .act({
      type: "plan-meeting",
      projectId: id,
      questionId: null,
      title: "Widths",
    })
    .plans.at(-1);
  ada.store.act({type: "plan-held", id: plan.id, held: true});
  const card = (kind, more = {}) => ({id: crypto.randomUUID(), kind, ...more});
  const mine = card("todo", {text: "Write it up"});
  ada.store.act({
    type: "plan-follow",
    id: plan.id,
    follow: {by: "Ada Park", from: "notes typed in by hand", cards: [mine]},
  });
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  const now = () => ada.store.read().plans.find((one) => one.id === plan.id);
  const drafted = now().follow;

  // An agent's tool, or a later version of the app, writes cards into the
  // draft: two that read as cards, written as briefly as a card may be,
  // and between them some that this app cannot read.
  const shared = () =>
    service
      .request(12, "GET", `/projects/${id}`)
      .body.docs.find((doc) => doc.kind === "plan" && doc.id === plan.id);
  const decision = card("decision", {text: "Drop width 16."});
  const status = card("status", {stepId: step.id, status: "done"});
  const write = (cards, more = {}) => {
    const before = shared();
    const answer = service.request(12, "POST", `/projects/${id}/docs`, {
      changes: [
        {
          kind: "plan",
          id: plan.id,
          base: before.version,
          body: {
            ...before.body,
            ...more,
            follow: {...before.body.follow, cards},
          },
        },
      ],
    });
    t.assert.strictEqual(answer.status, 200);
  };

  write(
    [
      ...shared().body.follow.cards,
      decision,
      card("poem", {text: "Roses are red"}),
      {kind: "todo", text: "A card with no id"},
      card("status", {stepId: "the first one", status: "done"}),
      card("status", {stepId: step.id, status: "late"}),
      card("charter", {fields: "all of them"}),
      "not a card",
      null,
      status,
    ],
    {summary: "Written by the tool."},
  );

  // The meeting arrives with what else was changed of it, and its draft
  // with every card that can be read, in the order they were written: the
  // one that was there, and the two new ones, filled in as cards are.
  sync(service, ada, id);
  const blank = {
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
  t.assert.deepStrictEqual(now().follow, {
    ...drafted,
    cards: [
      {...blank, ...mine},
      {...blank, ...decision},
      {...blank, ...status},
    ],
  });
  t.assert.deepStrictEqual(
    [now().title, now().held, now().summary, ada.store.read().plans.length],
    ["Widths", true, "Written by the tool.", 1],
  );
  // The cards that arrived are said yes to like any other.
  for (const one of [decision, status]) {
    ada.store.act({
      type: "follow-accept",
      id: plan.id,
      cardId: one.id,
      by: "Ada Park",
    });
  }

  t.assert.deepStrictEqual(
    [
      now().decisions.map((each) => each.text),
      ada.store.read().projects[0].tasks[0].status,
    ],
    [["Drop width 16."], "done"],
  );
  t.assert.strictEqual(sync(service, ada, id), 0);
  const onService = (one) =>
    shared().body.follow.cards.find((each) => each?.id === one.id)?.state;
  t.assert.deepStrictEqual(
    [mine, decision, status].map((one) => onService(one)),
    ["proposed", "accepted", "accepted"],
  );

  // A draft whose cards are no list of cards at all arrives as a draft
  // with none; the meeting stands, and so does what saying yes had done.
  write("none of them");
  sync(service, ada, id);
  t.assert.deepStrictEqual(
    [now().title, now().held, now().follow.cards, now().follow.by],
    ["Widths", true, [], "Ada Park"],
  );
  t.assert.deepStrictEqual(
    [
      now().decisions.map((each) => each.text),
      ada.store.read().projects[0].tasks[0].status,
      ada.store.read().plans.length,
    ],
    [["Drop width 16."], "done", 1],
  );
});

test("where a to-do stands, a decision, the charter and the summary that one says yes to are so for the others, each once", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);

  // Ada's project: two to-dos, one of them Noor's with a day, and a
  // meeting that was held.
  const [project] = ada.store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  const {id} = project;
  const add = {type: "add-task", projectId: id};
  ada.store.act({
    ...add,
    text: "Write the report",
    ownerId: named(ada.store, "Noor Haddad").id,
    due: "2027-01-15",
  });
  ada.store.act({...add, text: "Rerun the sweep"});
  const [report, sweep] = ada.store.read().projects[0].tasks;
  const plan = ada.store
    .act({
      type: "plan-meeting",
      projectId: id,
      questionId: null,
      title: "Widths",
    })
    .plans.at(-1);
  ada.store.act({type: "plan-held", id: plan.id, held: true});
  service.request(11, "POST", "/projects", {id});
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  ada.share.begin(id);
  t.assert.strictEqual(sync(service, ada, id), 0);
  noor.share.begin(id);
  t.assert.strictEqual(sync(service, noor, id), 0);
  const both = [ada, noor];
  const planOf = ({store}) =>
    store.read().plans.find((one) => one.id === plan.id);
  const cardOf = (which, card) =>
    planOf(which).follow.cards.find((one) => one.id === card.id);
  const stepOf = ({store}, step) =>
    store.read().projects[0].tasks.find((one) => one.id === step.id);
  const everyone = () => {
    t.assert.strictEqual(sync(service, ada, id), 0);
    t.assert.strictEqual(sync(service, noor, id), 0);
    t.assert.strictEqual(sync(service, ada, id), 0);
  };

  // Muse's draft on Ada's computer: the report is renegotiated, the sweep
  // is done; a decision, the charter and a summary. It reads the same on
  // Noor's, and nothing is done by its arriving.
  const card = (kind, more = {}) => ({id: crypto.randomUUID(), kind, ...more});
  const renegotiated = card("status", {
    stepId: report.id,
    status: "renegotiated",
    text: "Write the report, without the appendix",
    date: "2027-01-22",
  });
  const done = card("status", {stepId: sweep.id, status: "done"});
  const decision = card("decision", {text: "Drop width 16."});
  const charter = card("charter", {
    fields: {object: "Linear probes.", hypothesis: "They fail above 64."},
    date: "2027-02-02",
  });
  const post = card("post", {text: "Three widths are rerun."});
  ada.store.act({
    type: "plan-follow",
    id: plan.id,
    follow: {
      by: "Ada Park",
      from: "notes typed in by hand",
      cards: [renegotiated, done, decision, charter, post],
    },
  });
  everyone();
  t.assert.deepStrictEqual(planOf(noor).follow, planOf(ada).follow);
  t.assert.deepStrictEqual(
    planOf(noor).follow.cards.map((one) => [one.kind, one.stepId, one.status]),
    [
      ["status", report.id, "renegotiated"],
      ["status", sweep.id, "done"],
      ["decision", null, null],
      ["charter", null, null],
      ["post", null, null],
    ],
  );
  for (const each of both) {
    t.assert.deepStrictEqual(
      [report, sweep].map((one) => [
        stepOf(each, one).status,
        stepOf(each, one).history,
      ]),
      [
        ["open", []],
        ["open", []],
      ],
    );
    t.assert.deepStrictEqual(
      [planOf(each).decisions, planOf(each).charter, planOf(each).summary],
      [[], null, ""],
    );
  }

  // Noor says yes to the renegotiation and to the decision; Ada, at the
  // same time, to the charter and to the summary.
  const yes = ({store}, one, by) =>
    store.act({type: "follow-accept", id: plan.id, cardId: one.id, by});
  yes(noor, renegotiated, "Noor Haddad");
  yes(noor, decision, "Noor Haddad");
  yes(ada, charter, "Ada Park");
  yes(ada, post, "Ada Park");
  const set = stepOf(noor, report).history;
  t.assert.strictEqual(set.length, 1);
  everyone();
  for (const each of both) {
    // The to-do has its new words and day on both computers, is still
    // Noor's, and says once who set that, when, at which meeting, and what
    // it said before.
    const {ownerId, ...rest} = stepOf(each, report);
    t.assert.deepStrictEqual(rest, {
      id: report.id,
      text: "Write the report, without the appendix",
      done: false,
      planId: null,
      due: "2027-01-22",
      status: "renegotiated",
      history: [
        {
          at: set[0].at,
          by: "Noor Haddad",
          status: "renegotiated",
          planId: plan.id,
          text: "Write the report",
          due: "2027-01-15",
        },
      ],
    });
    t.assert.strictEqual(ownerId, named(each.store, "Noor Haddad").id);
    t.assert.deepStrictEqual(
      [stepOf(each, sweep).status, stepOf(each, sweep).history],
      ["open", []],
    );
    // The decision is in the meeting's record under the card's own id, the
    // charter is the meeting's own (it is of no series), drafted by Muse
    // and approved by Ada, and the summary is the meeting's.
    t.assert.deepStrictEqual(
      planOf(each).decisions.map(({at: _, ...one}) => one),
      [{id: decision.id, text: "Drop width 16.", by: "Noor Haddad"}],
    );
    t.assert.deepStrictEqual(
      {...planOf(each).charter, at: "", approvedAt: ""},
      {
        object: "Linear probes.",
        hypothesis: "They fail above 64.",
        success: "",
        deliverables: "",
        criteria: "",
        decisionDay: "2027-02-02",
        by: "Ada Park",
        at: "",
        approvedBy: "Ada Park",
        approvedAt: "",
      },
    );
    t.assert.strictEqual(planOf(each).summary, "Three widths are rerun.");
    t.assert.deepStrictEqual(
      planOf(each).follow.cards.map((one) => [
        one.kind,
        one.state,
        one.decidedBy,
        one.made,
      ]),
      [
        ["status", "accepted", "Noor Haddad", report.id],
        ["status", "proposed", "", ""],
        ["decision", "accepted", "Noor Haddad", decision.id],
        ["charter", "accepted", "Ada Park", plan.id],
        ["post", "accepted", "Ada Park", ""],
      ],
    );
  }

  t.assert.deepStrictEqual(planOf(noor).follow, planOf(ada).follow);
  t.assert.deepStrictEqual(planOf(noor).charter, planOf(ada).charter);
  // Said yes to again on the other computer, once it has arrived, nothing
  // is done a second time.
  yes(ada, renegotiated, "Ada Park");
  yes(ada, decision, "Ada Park");
  yes(noor, charter, "Noor Haddad");
  everyone();
  for (const each of both) {
    t.assert.strictEqual(stepOf(each, report).history.length, 1);
    t.assert.strictEqual(planOf(each).decisions.length, 1);
    t.assert.strictEqual(planOf(each).charter.approvedBy, "Ada Park");
    t.assert.strictEqual(cardOf(each, renegotiated).decidedBy, "Noor Haddad");
  }

  // Both say yes to the same card at the same moment, each on their own
  // computer: the to-do is done on both, and the two computers agree on
  // what was set of it and on the card.
  yes(ada, done, "Ada Park");
  yes(noor, done, "Noor Haddad");
  everyone();
  for (const each of both) {
    t.assert.deepStrictEqual(
      [
        stepOf(each, sweep).status,
        stepOf(each, sweep).done,
        cardOf(each, done).state,
        cardOf(each, done).made,
      ],
      ["done", true, "accepted", sweep.id],
    );
    t.assert.ok(
      stepOf(each, sweep).history.every(
        (one) => one.status === "done" && one.planId === plan.id,
      ),
    );
    t.assert.strictEqual(ada.store.read().projects[0].tasks.length, 2);
  }

  t.assert.deepStrictEqual(
    stepOf(noor, sweep).history,
    stepOf(ada, sweep).history,
  );
  t.assert.deepStrictEqual(planOf(noor).follow, planOf(ada).follow);
});

// A file to add to a library, in a folder that goes with the test.
async function fileNamed(t, name, text) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "sri-share-files-"));
  t.after(async () => fs.rm(folder, {recursive: true, force: true}));
  const file = path.join(folder, name);
  await fs.writeFile(file, text);
  return file;
}

const sha256 = (bytes) =>
  crypto.createHash("sha256").update(bytes).digest("hex");
const paperOf = ({store}, id) =>
  store.read().papers.find((one) => one.id === id);
// The file of an artifact that came from a project, once it was fetched:
// here it is written as the app writes it then.
async function fetched({store}, id, text) {
  const file = store.paperFile(paperOf({store}, id));
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, text);
  store.notePaper(id, {here: true});
  return file;
}

test("an artifact in a project is listed for everyone in it: what is said of it is the same everywhere, whose it is and whether its file is here are each computer's own", async (t) => {
  const {service, ada, noor, sam, all, id, everyone, share} =
    await projectOfThree(t);
  share();
  const text = "# The sweep\n\nWidths 16 to 4096.\n";
  await ada.store.importFiles(
    [await fileNamed(t, "Sweep_report.md", text)],
    id,
  );
  const [added] = ada.store.read().papers;
  // What is said of it to the project: this and nothing else.
  t.assert.deepStrictEqual(
    sharedDocs(ada.store.read(), id).get(`paper/${added.id}`),
    {
      title: "Sweep report",
      fileName: `${added.id}.md`,
      size: text.length,
      tags: [],
      kind: null,
      description: "",
      by: "Ada Park",
      sha256: sha256(text),
      createdAt: added.createdAt,
    },
  );
  everyone();
  t.assert.deepStrictEqual(
    service.projects.get(id).docs.get(`paper/${added.id}`).body,
    sharedDocs(ada.store.read(), id).get(`paper/${added.id}`),
  );

  // On the others' computers it is an artifact of the project that came
  // from there, with its name, who added it, how large its file is and
  // the file's hash; the file itself is not on their computers.
  for (const other of [noor, sam]) {
    t.assert.deepStrictEqual(other.store.read().papers, [
      {
        id: added.id,
        title: "Sweep report",
        fileName: `${added.id}.md`,
        size: text.length,
        tags: [],
        projectId: id,
        createdAt: added.createdAt,
        openedAt: null,
        kind: null,
        description: "",
        ofAnswer: false,
        by: "Ada Park",
        shares: [],
        sha256: sha256(text),
        here: false,
        origin: "shared",
      },
    ]);
    // eslint-disable-next-line no-await-in-loop
    await t.assert.rejects(
      fs.access(other.store.paperFile(paperOf(other, added.id))),
      /ENOENT/v,
    );
  }

  // On Ada's it is as she added it: her own, its file here.
  t.assert.deepStrictEqual(paperOf(ada, added.id), added);
  t.assert.deepStrictEqual([added.here, added.origin], [true, "own"]);

  // Noor gives it another name and says what it is; Ada tags and describes
  // it, at the same time. Everyone has all of that afterwards.
  const save = (one, change) => {
    const {title, tags, projectId} = paperOf(one, added.id);
    one.store.act({
      type: "save-paper",
      id: added.id,
      title,
      tags,
      projectId,
      ...change,
    });
  };

  save(noor, {title: "The width sweep", kind: "context"});
  save(ada, {tags: ["sweep"], description: "Run on the new cluster."});
  everyone();
  for (const one of all) {
    const {title, kind, tags, description} = paperOf(one, added.id);
    t.assert.deepStrictEqual(
      [title, kind, tags, description],
      ["The width sweep", "context", ["sweep"], "Run on the new cluster."],
    );
  }

  // Ada renames it in turn, and that reaches Noor and Sam.
  save(ada, {title: "Width sweep, final"});
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => paperOf(one, added.id).title),
    ["Width sweep, final", "Width sweep, final", "Width sweep, final"],
  );

  // Noor has its file fetched and opens it: that is her computer's own,
  // and neither Ada's nor Sam's library says anything else for it.
  const hers = await fetched(noor, added.id, text);
  noor.store.markOpened(added.id);
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => {
      const {here, origin, openedAt} = paperOf(one, added.id);
      return [here, origin, openedAt === null];
    }),
    [
      [true, "own", true],
      [true, "shared", false],
      [false, "shared", true],
    ],
  );

  // Sam takes it out of the project: it is gone from his computer and
  // from Noor's, with the file she had fetched; Ada, whose it is, still
  // has it, in no project, with its file.
  sam.store.act({
    type: "paper-share",
    id: added.id,
    projectId: id,
    on: false,
  });
  t.assert.deepStrictEqual(sam.store.read().papers, []);
  everyone();
  t.assert.deepStrictEqual(noor.store.read().papers, []);
  await t.assert.rejects(fs.access(hers), /ENOENT/v);
  t.assert.deepStrictEqual(ada.store.read().papers, [
    {...paperOf(ada, added.id), projectId: null, shares: []},
  ]);
  t.assert.deepStrictEqual(
    [paperOf(ada, added.id).title, paperOf(ada, added.id).origin],
    ["Width sweep, final", "own"],
  );
  t.assert.strictEqual(
    await fs.readFile(ada.store.paperPath(added.id), "utf8"),
    text,
  );
  t.assert.strictEqual(
    service.projects.get(id).docs.get(`paper/${added.id}`).body,
    null,
  );

  // She shares it in the project again: it is the others' again, the same
  // artifact. This time Noor deletes it: for Sam it is gone, and Ada has
  // it still, in no project.
  ada.store.act({type: "paper-share", id: added.id, projectId: id, on: true});
  everyone();
  t.assert.deepStrictEqual(
    [noor, sam].map((one) => {
      const {id: its, projectId, here, origin} = paperOf(one, added.id);
      return [its, projectId, here, origin];
    }),
    [
      [added.id, id, false, "shared"],
      [added.id, id, false, "shared"],
    ],
  );
  noor.store.act({type: "delete-paper", id: added.id});
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => one.store.read().papers.map((each) => each.projectId)),
    [[null], [], []],
  );
  await fs.access(ada.store.paperPath(added.id));

  // Shared once more, and now Ada herself takes it out: gone for the
  // others, hers still. Deleted by her while it is shared, it is gone for
  // everyone, and its file from her computer.
  ada.store.act({type: "paper-share", id: added.id, projectId: id, on: true});
  everyone();
  ada.store.act({type: "paper-share", id: added.id, projectId: id, on: false});
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => one.store.read().papers.length),
    [1, 0, 0],
  );
  ada.store.act({type: "paper-share", id: added.id, projectId: id, on: true});
  everyone();
  const file = ada.store.paperPath(added.id);
  ada.store.act({type: "delete-paper", id: added.id});
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => one.store.read().papers),
    [[], [], []],
  );
  await t.assert.rejects(fs.access(file), /ENOENT/v);
});

test("an artifact's document that names a file which is not the artifact's own is not taken", async (t) => {
  const {service, ada, noor, id, everyone, share} = await projectOfThree(t);
  share();
  // Written to the service by something other than the app: an artifact
  // whose file would be another artifact's, or somewhere else altogether.
  const body = {
    title: "Not as it should be",
    size: 10,
    tags: [],
    kind: null,
    description: "",
    by: "Sam Okafor",
    sha256: "",
    createdAt: new Date().toISOString(),
  };
  const put = (paper, fileName) =>
    service.request(13, "POST", `/projects/${id}/docs`, {
      changes: [{kind: "paper", id: paper, body: {...body, fileName}, base: 0}],
    }).body.results[0].accepted;
  const [one, two, three] = [1, 2, 3].map(() => crypto.randomUUID());
  t.assert.ok(put(one, `${two}.md`));
  t.assert.ok(put(two, "../../outside.md"));
  t.assert.ok(put(three, `${three}.md`));
  everyone();
  // Only the one whose file is named after it is an artifact here.
  for (const computer of [ada, noor]) {
    t.assert.deepStrictEqual(
      computer.store
        .read()
        .papers.map((paper) => [paper.id, paper.fileName, paper.here]),
      [[three, `${three}.md`, false]],
    );
  }
});

test("an artifact shared in two projects is one artifact for someone in both, and for someone in one of them", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const sam = await computer(t, 13);
  const all = [ada, noor, sam];
  const make = (title) =>
    ada.store
      .act({type: "create-project", title, description: ""})
      .projects.at(-1).id;
  const [probe, sweeps] = [make("Probe study"), make("Sweeps")];
  // Noor is in both projects, Sam in the second alone.
  for (const [id, users] of [
    [probe, [12]],
    [sweeps, [12, 13]],
  ]) {
    service.request(11, "POST", "/projects", {id});
    for (const user of users) {
      service.request(11, "PUT", `/projects/${id}/members/${user}`, {
        role: "member",
      });
    }
  }

  // Each computer brings up to date every project the service says is
  // its person's, as the window does.
  const everyone = () => {
    for (const one of [...all, ...all, ...all]) {
      const mine = service
        .request(one.me, "GET", "/projects")
        .body.projects.map((each) => each.id);
      for (const id of mine) {
        if (!(id in one.share.revs())) {
          one.share.begin(id);
        }

        sync(service, one, id);
      }
    }

    for (const one of all) {
      for (const id of Object.keys(one.share.revs())) {
        t.assert.strictEqual(sync(service, one, id), 0);
      }
    }
  };

  const text = "# The sweep\n";
  await ada.store.importFiles(
    [await fileNamed(t, "Sweep_report.md", text)],
    probe,
  );
  const [paper] = ada.store.read().papers;
  ada.store.act({
    type: "paper-share",
    id: paper.id,
    projectId: sweeps,
    on: true,
  });
  // A meeting of the second project is to read it.
  const plan = ada.store
    .act({type: "plan-meeting", projectId: sweeps, questionId: null})
    .plans.at(-1);
  ada.store.act({type: "plan-reading", id: plan.id, paperId: paper.id});
  t.assert.deepStrictEqual(
    [paperOf(ada, paper.id).projectId, paperOf(ada, paper.id).shares],
    [probe, [sweeps]],
  );
  everyone();

  // Both projects say it; each computer has it once.
  for (const id of [probe, sweeps]) {
    t.assert.ok(service.projects.get(id).docs.has(`paper/${paper.id}`));
  }

  t.assert.deepStrictEqual(
    all.map((one) => one.store.read().papers.map((each) => each.id)),
    [[paper.id], [paper.id], [paper.id]],
  );
  // For Sam it is the second project's; for Noor it is filed under one of
  // the two and shared in the other as well.
  t.assert.deepStrictEqual(
    [paperOf(sam, paper.id).projectId, paperOf(sam, paper.id).shares],
    [sweeps, []],
  );
  const hers = paperOf(noor, paper.id);
  t.assert.strictEqual(hers.shares.length, 1);
  t.assert.deepStrictEqual(
    [hers.projectId, ...hers.shares].toSorted(),
    [probe, sweeps].toSorted(),
  );
  t.assert.deepStrictEqual(
    [noor, sam].map((one) => {
      const {here, origin, title, by} = paperOf(one, paper.id);
      return [here, origin, title, by];
    }),
    [
      [false, "shared", "Sweep report", "Ada Park"],
      [false, "shared", "Sweep report", "Ada Park"],
    ],
  );
  // What the meeting is to read is that artifact on every computer.
  t.assert.deepStrictEqual(
    all.map((one) =>
      one.store
        .read()
        .plans.find((each) => each.id === plan.id)
        .reading.map((each) => [each.title, each.paperId]),
    ),
    [
      [["Sweep report", paper.id]],
      [["Sweep report", paper.id]],
      [["Sweep report", paper.id]],
    ],
  );
  // Noor's computer says of it to each project what Ada's says.
  for (const id of [probe, sweeps]) {
    t.assert.deepStrictEqual(
      sharedDocs(noor.store.read(), id).get(`paper/${paper.id}`),
      sharedDocs(ada.store.read(), id).get(`paper/${paper.id}`),
    );
  }

  // A change of its name by Sam, who has it through one project, is its
  // name in both.
  sam.store.act({
    type: "save-paper",
    id: paper.id,
    title: "Sweep report, checked",
    tags: [],
    projectId: sweeps,
  });
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => paperOf(one, paper.id).title),
    Array.from({length: 3}, () => "Sweep report, checked"),
  );
  for (const id of [probe, sweeps]) {
    t.assert.strictEqual(
      service.projects.get(id).docs.get(`paper/${paper.id}`).body.title,
      "Sweep report, checked",
    );
  }

  // Taken out of the second project by Ada: Sam has it no longer, and it
  // is off the meeting there; Noor has it still, in the first alone.
  ada.store.act({
    type: "paper-share",
    id: paper.id,
    projectId: sweeps,
    on: false,
  });
  everyone();
  t.assert.deepStrictEqual(sam.store.read().papers, []);
  t.assert.deepStrictEqual(
    [noor, ada].map((one) => paperProjects(paperOf(one, paper.id))),
    [[probe], [probe]],
  );
  t.assert.deepStrictEqual(
    all.map(
      (one) =>
        one.store.read().plans.find((each) => each.id === plan.id).reading,
    ),
    [[], [], []],
  );
  // Out of the first as well, it is Ada's alone.
  ada.store.act({
    type: "paper-share",
    id: paper.id,
    projectId: probe,
    on: false,
  });
  everyone();
  t.assert.deepStrictEqual(
    all.map((one) => one.store.read().papers.map((each) => each.projectId)),
    [[null], [], []],
  );
});

test("a project the service has no more for the person leaves their computer: its meetings, topics and answers go, their own artifacts stay", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const make = (title) =>
    ada.store
      .act({type: "create-project", title, description: ""})
      .projects.at(-1).id;
  const [probe, sweeps] = [make("Probe study"), make("Sweeps")];
  for (const id of [probe, sweeps]) {
    service.request(11, "POST", "/projects", {id});
    service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  }

  const both = () => {
    for (const one of [ada, noor, ada, noor]) {
      for (const id of [probe, sweeps]) {
        if (!(id in one.share.revs())) {
          one.share.begin(id);
        }

        sync(service, one, id);
      }
    }
  };

  // Ada's project: a topic, a meeting about it, and two artifacts, one of
  // which is shared in her other project as well.
  const ask = (one, text, projectId) =>
    one.store.act({type: "ask", text, detail: "", projectId}).questions.at(-1);
  const widths = ask(ada, "Every width?", probe);
  ask(ada, "Which sweep?", sweeps);
  ada.store.act({
    type: "plan-meeting",
    projectId: probe,
    questionId: widths.id,
  });
  ada.store.act({type: "plan-meeting", projectId: sweeps, questionId: null});
  await ada.store.importFiles(
    [
      await fileNamed(t, "Probe_notes.md", "# Probe notes\n"),
      await fileNamed(t, "Shared_twice.md", "# Shared twice\n"),
    ],
    probe,
  );
  const [notes, twice] = ada.store.read().papers;
  ada.store.act({
    type: "paper-share",
    id: twice.id,
    projectId: sweeps,
    on: true,
  });
  both();

  // Noor's part in it: an answer with a file of its own, an artifact of
  // hers put in the project, a to-do; she has fetched the files of Ada's
  // two artifacts. Beside the project she has a topic and an artifact in
  // no project.
  const attached = await fileNamed(t, "Answer_file.md", "# In the answer\n");
  const [ofAnswer] = (
    await noor.store.importFiles([attached], null, true)
  ).papers.slice(-1);
  noor.store.act({
    type: "answer",
    questionId: widths.id,
    text: "At three of them.",
    paperId: ofAnswer.id,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  const [mine] = (
    await noor.store.importFiles(
      [await fileNamed(t, "Noors_plot.md", "# Noor's plot\n")],
      probe,
    )
  ).papers.slice(-1);
  const [loose] = (
    await noor.store.importFiles(
      [await fileNamed(t, "Loose_notes.md", "# Loose\n")],
      null,
    )
  ).papers.slice(-1);
  ask(noor, "In no project?", null);
  noor.store.act({type: "add-task", projectId: probe, text: "Rerun the sweep"});
  const notesFile = await fetched(noor, notes.id, "# Probe notes\n");
  const twiceFile = await fetched(noor, twice.id, "# Shared twice\n");
  const answerFile = noor.store.paperFile(paperOf(noor, ofAnswer.id));
  both();
  t.assert.deepStrictEqual(
    noor.store
      .read()
      .papers.map((one) => [one.title, one.origin, one.ofAnswer]),
    [
      ["Probe notes", "shared", false],
      ["Shared twice", "shared", false],
      ["Answer file", "own", true],
      ["Noors plot", "own", false],
      ["Loose notes", "own", false],
    ],
  );
  const held = Object.fromEntries(sharedDocs(noor.store.read(), probe));
  t.assert.deepStrictEqual(
    Object.keys(held)
      .map((key) => key.split("/")[0])
      .toSorted(),
    [
      "answer",
      "paper",
      "paper",
      "paper",
      "person",
      "person",
      "plan",
      "project",
      "question",
    ],
  );

  // Ada takes Noor out of the first project. Noor's computer is told it
  // has no such project, and the project leaves it.
  service.request(11, "PUT", `/projects/${probe}/members/12`, {role: null});
  t.assert.strictEqual(sync(service, noor, probe), 404);
  const removed = path.join(noor.store.where(), "removed");
  // Twenty copies of projects that left earlier are there already.
  await fs.mkdir(removed);
  const earlier = Array.from(
    {length: 20},
    (_, at) =>
      `2020-01-${String(at + 1).padStart(2, "0")}T100000.000Z-${crypto.randomUUID()}.json`,
  );
  for (const name of earlier) {
    // eslint-disable-next-line no-await-in-loop
    await fs.writeFile(path.join(removed, name), "{}");
  }

  const before = noor.store.read();
  const after = noor.share.gone(probe);
  t.assert.deepStrictEqual(noor.store.read(), after);
  // The project, its meeting, its topic and the answer to it are gone,
  // and the answer's file with them; the other project is as it was.
  t.assert.deepStrictEqual(
    [
      after.projects.map((one) => one.title),
      after.plans.map((one) => one.projectId),
      after.questions.map((one) => one.text),
      after.answers,
    ],
    [["Sweeps"], [sweeps], ["Which sweep?", "In no project?"], []],
  );
  t.assert.deepStrictEqual(
    after.projects[0],
    before.projects.find((one) => one.id === sweeps),
  );
  // Of the artifacts: the one that came from the project and is in no
  // other is gone; the one that is in the other project too is filed
  // there; her own are hers still, the one that was in the project in none.
  t.assert.deepStrictEqual(
    after.papers.map((one) => [
      one.title,
      one.projectId,
      one.shares,
      one.origin,
      one.here,
    ]),
    [
      ["Shared twice", sweeps, [], "shared", true],
      ["Noors plot", null, [], "own", true],
      ["Loose notes", null, [], "own", true],
    ],
  );
  await t.assert.rejects(fs.access(notesFile), /ENOENT/v);
  await t.assert.rejects(fs.access(answerFile), /ENOENT/v);
  await fs.access(twiceFile);
  await fs.access(noor.store.paperPath(mine.id));
  await fs.access(noor.store.paperPath(loose.id));
  // Who she knows, and what else her library keeps, is untouched.
  t.assert.deepStrictEqual(
    [after.people, after.me, after.agents, after.events, after.schedule],
    [before.people, before.me, before.agents, before.events, before.schedule],
  );
  // Her computer follows the project no longer, and the other still.
  t.assert.deepStrictEqual(Object.keys(noor.share.revs()), [sweeps]);

  // What the project held was written beside the library first, as its
  // documents, and of such copies the newest twenty are kept.
  const copies = (await fs.readdir(removed)).toSorted();
  t.assert.strictEqual(copies.length, 20);
  t.assert.deepStrictEqual(copies.slice(0, 19), earlier.slice(1));
  t.assert.match(
    copies.at(-1),
    new RegExp(String.raw`^\d{4}-\d\d-\d\dT\d{6}\.\d{3}Z-${probe}\.json$`, "v"),
  );
  t.assert.deepStrictEqual(
    JSON.parse(await fs.readFile(path.join(removed, copies.at(-1)), "utf8")),
    held,
  );

  // Said again of a project that is gone, or of one that never was here,
  // nothing changes and nothing is written.
  t.assert.deepStrictEqual(noor.share.gone(probe), after);
  t.assert.deepStrictEqual(noor.share.gone(crypto.randomUUID()), after);
  t.assert.deepStrictEqual((await fs.readdir(removed)).toSorted(), copies);

  // Ada has all of it still, with Noor's artifact and answer as they
  // reached her; and Noor's computer does not bring the project back.
  both();
  t.assert.deepStrictEqual(
    noor.store.read().projects.map((one) => one.title),
    ["Sweeps"],
  );
  const hers = ada.store.read();
  t.assert.deepStrictEqual(
    [
      hers.projects.map((one) => one.title),
      hers.answers.map((one) => one.text),
      hers.papers.map((one) => [one.title, one.origin]),
      hers.projects[0].tasks.map((one) => one.text),
    ],
    [
      ["Probe study", "Sweeps"],
      ["At three of them."],
      [
        ["Probe notes", "own"],
        ["Shared twice", "own"],
        ["Noors plot", "shared"],
      ],
      ["Rerun the sweep"],
    ],
  );
});

test("the library's own place for agents does not leave the computer when the service has it no more", async (t) => {
  const ada = await computer(t, 11);
  const {store, share} = ada;
  store.act({type: "agents", see: true, act: true});
  const {space} = store.read().agents;
  store.act({type: "ask", text: "In no project?", detail: "", projectId: null});
  const [project] = store.act({
    type: "create-project",
    title: "Probe study",
    description: "",
  }).projects;
  share.begin(space);
  share.begin(project.id);
  const before = store.read();
  // Said of the place, nothing of the library goes, and no copy is written.
  t.assert.deepStrictEqual(share.gone(space), before);
  t.assert.deepStrictEqual(store.read(), before);
  t.assert.deepStrictEqual(store.read().agents, {
    see: true,
    act: true,
    approve: false,
    space,
    kept: [],
  });
  await t.assert.rejects(
    fs.access(path.join(store.where(), "removed")),
    /ENOENT/v,
  );
  // A project goes, and the place and what is in no project stay.
  const after = share.gone(project.id);
  t.assert.deepStrictEqual(after, {...before, projects: []});
  const copies = await fs.readdir(path.join(store.where(), "removed"));
  t.assert.strictEqual(copies.length, 1);
  t.assert.ok(copies[0].endsWith(`-${project.id}.json`));
});

test("a document of a kind this version of the app does not write is left on the service as it is", async (t) => {
  const {service, ada, noor, id, everyone, share} = await projectOfThree(t);
  share();
  // Something a later version keeps of a project, written by Sam's app.
  const later = {question: "Which width next?", votes: {64: 2, 128: 1}};
  const write = (project, user, kind, doc, body) =>
    service.request(user, "POST", `/projects/${project}/docs`, {
      changes: [{kind, id: doc, body, base: 0}],
    }).body.results[0].accepted;
  t.assert.ok(write(id, 13, "poll", "p1", later));
  const kept = (project, key) => {
    const {version, body} = service.projects.get(project).docs.get(key);
    return [version, body];
  };

  // Ada's and Noor's computers read it, keep nothing of it, and leave it.
  everyone();
  t.assert.deepStrictEqual(kept(id, "poll/p1"), [1, later]);
  // Nor is it taken away when something else of the project changes here
  // and is sent, or when the app is started again.
  ada.store.act({type: "add-task", projectId: id, text: "Rerun the sweep"});
  noor.store.act({
    type: "ask",
    text: "Every width?",
    detail: "",
    projectId: id,
  });
  everyone();
  t.assert.strictEqual(
    sync(service, {...ada, share: new SriShare(ada.store)}, id),
    0,
  );
  t.assert.deepStrictEqual(kept(id, "poll/p1"), [1, later]);
  t.assert.deepStrictEqual(
    noor.store.read().projects[0].tasks.map((one) => one.text),
    ["Rerun the sweep"],
  );

  // A document of a kind the app does write, which the library has not,
  // is still taken away: a topic deleted here is deleted there.
  const [topic] = noor.store.read().questions;
  t.assert.ok(service.projects.get(id).docs.get(`question/${topic.id}`).body);
  noor.store.act({type: "delete-question", id: topic.id});
  everyone();
  t.assert.strictEqual(
    service.projects.get(id).docs.get(`question/${topic.id}`).body,
    null,
  );
  t.assert.deepStrictEqual(kept(id, "poll/p1"), [1, later]);

  // The same in the library's own place for agents.
  ada.store.act({type: "agents", see: true, act: false});
  const {space} = ada.store.read().agents;
  service.request(11, "POST", "/projects", {id: space});
  ada.share.begin(space);
  t.assert.strictEqual(sync(service, ada, space), 0);
  t.assert.ok(write(space, 11, "widget", "w1", {shown: true}));
  t.assert.strictEqual(sync(service, ada, space), 0);
  t.assert.strictEqual(sync(service, ada, space), 0);
  t.assert.deepStrictEqual(kept(space, "widget/w1"), [1, {shown: true}]);
});

// Two computers change the same artifact at the same moment: one gives it
// another name, the other takes it out of the project. `first` is whose
// computer reaches the service first.
async function renamedAndTakenOut(t, {renames, removes, first}) {
  const {service, ada, noor, sam, all, id, everyone, share} =
    await projectOfThree(t);
  share();
  await ada.store.importFiles(
    [await fileNamed(t, "Sweep_report.md", "# The sweep\n")],
    id,
  );
  const [paper] = ada.store.read().papers;
  everyone();
  const who = {ada, noor};
  who[renames].store.act({
    type: "save-paper",
    id: paper.id,
    title: "Renamed",
    tags: [],
    projectId: id,
  });
  who[removes].store.act({
    type: "paper-share",
    id: paper.id,
    projectId: id,
    on: false,
  });
  sync(service, who[first], id);
  everyone();
  // What each computer says of the project's artifacts, and what the
  // service has: the same everywhere.
  const said = (one) =>
    [...sharedDocs(one.store.read(), id)].filter(([key]) =>
      key.startsWith("paper/"),
    );
  const kept = [...service.projects.get(id).docs]
    .filter(([key, doc]) => key.startsWith("paper/") && doc.body !== null)
    .map(([key, doc]) => [key, doc.body]);
  for (const one of all) {
    t.assert.deepStrictEqual(said(one), kept);
  }

  return {ada, noor, sam, all, id, paper, kept};
}

test("one renames an artifact while another takes it out of the project: every computer ends the same, whoever was first", async (t) => {
  // Noor takes out what Ada added and is renaming. Noor first: it is out
  // of the project, and Ada keeps her own under its new name.
  const one = await renamedAndTakenOut(t, {
    renames: "ada",
    removes: "noor",
    first: "noor",
  });
  t.assert.deepStrictEqual(one.kept, []);
  t.assert.deepStrictEqual(
    one.all.map(({store}) =>
      store.read().papers.map((each) => [each.title, each.projectId]),
    ),
    [[["Renamed", null]], [], []],
  );
  // Ada first: what was renamed elsewhere is not gone by being taken out
  // here; it is in the project under its new name, for everyone.
  const two = await renamedAndTakenOut(t, {
    renames: "ada",
    removes: "noor",
    first: "ada",
  });
  t.assert.deepStrictEqual(
    two.kept.map(([, body]) => body.title),
    ["Renamed"],
  );
  t.assert.deepStrictEqual(
    two.all.map(({store}) =>
      store
        .read()
        .papers.map((each) => [
          each.title,
          paperProjects(each),
          each.origin,
          each.here,
        ]),
    ),
    [
      [["Renamed", [two.id], "own", true]],
      [["Renamed", [two.id], "shared", false]],
      [["Renamed", [two.id], "shared", false]],
    ],
  );
  // Ada takes out her own, which Noor is renaming. Noor first: it is in
  // the project under its new name, Ada's own still.
  const three = await renamedAndTakenOut(t, {
    renames: "noor",
    removes: "ada",
    first: "noor",
  });
  t.assert.deepStrictEqual(
    three.all.map(({store}) =>
      store
        .read()
        .papers.map((each) => [
          each.title,
          paperProjects(each),
          each.origin,
          each.here,
        ]),
    ),
    [
      [["Renamed", [three.id], "own", true]],
      [["Renamed", [three.id], "shared", false]],
      [["Renamed", [three.id], "shared", false]],
    ],
  );
  await fs.access(three.ada.store.paperPath(three.paper.id));
  // Ada first: it is out of the project, and she keeps it as it was.
  const four = await renamedAndTakenOut(t, {
    renames: "noor",
    removes: "ada",
    first: "ada",
  });
  t.assert.deepStrictEqual(four.kept, []);
  t.assert.deepStrictEqual(
    four.all.map(({store}) =>
      store.read().papers.map((each) => [each.title, each.projectId]),
    ),
    [[["Sweep report", null]], [], []],
  );
});

// The person's own artifact, taken out of its project here and put back by
// what someone else changed at the same moment, is filed under the project
// again. It is then in that project once: `shares` are the further
// projects beside the one it is filed under, and its page lists them as
// "also shared in".
test("an artifact of the person's own that comes back into its project is filed under it, and in no further project", async (t) => {
  const {ada, id, paper} = await renamedAndTakenOut(t, {
    renames: "noor",
    removes: "ada",
    first: "noor",
  });
  const mine = paperOf(ada, paper.id);
  t.assert.deepStrictEqual([mine.projectId, mine.shares], [id, []]);
});

// An agent files an artifact through the library's own place on the
// service (`sri artifact set --project`), as the person does on the
// artifact's page. The same holds for both: an artifact is in a project
// once, and one that came from a project and is in none any more leaves the
// library, since nobody could fetch its file from then on.
test("an artifact an agent files under another project or under none is filed as the person would file it", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const {store, share} = ada;
  const make = (title) =>
    store.act({type: "create-project", title, description: ""}).projects.at(-1)
      .id;
  const [probe, sweeps] = [make("Probe study"), make("Sweeps")];
  // Her own artifact, filed under the first project and shared in the
  // second; and one that came from the first project, not fetched yet.
  await store.importFiles(
    [await fileNamed(t, "Sweep_report.md", "# The sweep\n")],
    probe,
  );
  const [mine] = store.read().papers;
  store.act({type: "paper-share", id: mine.id, projectId: sweeps, on: true});
  const theirs = crypto.randomUUID();
  store.change((draft) => {
    draft.papers.push({
      ...mine,
      id: theirs,
      title: "Noor's notes",
      fileName: `${theirs}.md`,
      projectId: probe,
      shares: [],
      by: "Noor Haddad",
      here: false,
      origin: "shared",
    });
  });
  store.act({type: "agents", see: true, act: true});
  const {space} = store.read().agents;
  service.request(11, "POST", "/projects", {id: space});
  share.begin(space);
  t.assert.strictEqual(sync(service, ada, space), 0);

  // The agent files the first under the second project, and the other
  // under none.
  const file = (id, projectId) => {
    const doc = service.projects.get(space).docs.get(`paper/${id}`);
    return service.request(
      11,
      "POST",
      `/projects/${space}/docs`,
      {
        changes: [
          {
            kind: "paper",
            id,
            base: doc.version,
            body: {...structuredClone(doc.body), projectId},
          },
        ],
      },
      "Claude in a test",
    ).body.results[0].accepted;
  };

  t.assert.ok(file(mine.id, sweeps));
  t.assert.ok(file(theirs, null));
  t.assert.strictEqual(sync(service, ada, space), 0);
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => [one.title, one.projectId, one.shares]),
    [["Sweep report", sweeps, []]],
  );
});
