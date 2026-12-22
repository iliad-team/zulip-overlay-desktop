// Shared projects, without a window: two libraries on two "computers", each
// with its own record of what it last saw, and a stand-in for the service
// between them.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {merge3, mergeText, sharedDocs} from "../app/common/sri-share.ts";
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

  // Taken out of the project, Noor keeps what she has, as a project of her
  // own that is shared no longer.
  service.request(11, "PUT", `/projects/${id}/members/12`, {role: null});
  t.assert.strictEqual(sync(service, noor, id), 404);
  const kept = noor.share.end(id);
  t.assert.deepStrictEqual(
    kept.projects.map((one) => [one.title, one.shared]),
    [["Probe study", false]],
  );
  t.assert.deepStrictEqual(noor.share.revs(), {});
  // What she changes now goes nowhere.
  step(noor.store, "Only hers");
  t.assert.deepStrictEqual(
    ada.store.read().projects[0].tasks.map((task) => task.text),
    ["Ada's step", "Noor's step"],
  );
});
