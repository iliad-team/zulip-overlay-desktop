// The first start of the app on a library from before projects were kept
// on the overlay service and before each Zulip account had a library of
// its own: the real page in a stand-in document (jsdom), the real store,
// accounts and sharing behind it, and a stand-in for the service. Nothing
// here needs the app, a window or a Zulip account.
import syncFs from "node:fs";
import fs from "node:fs/promises";
import {registerHooks} from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {setImmediate} from "node:timers/promises";

import {JSDOM} from "jsdom";

import {shareChangesAtOnce} from "../app/common/sri-share.ts";
import {emptyLibrary} from "../app/common/sri.ts";
import {SriAccounts} from "../app/main/sri-accounts.ts";
import {SriShare} from "../app/main/sri-share.ts";
import {SriStore} from "../app/main/sri-store.ts";

import {FakeShareService} from "./share-service.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "electron/renderer") {
      return {
        url: "data:text/javascript,export const webUtils = {getPathForFile: file => file.name};",
        shortCircuit: true,
      };
    }

    if (specifier.endsWith("/typed-ipc-renderer.ts")) {
      return {
        url: "data:text/javascript,export const ipcRenderer = {invoke: (...args) => globalThis.sriTestInvoke(...args), send() {}, on() {}};",
        shortCircuit: true,
      };
    }

    return nextResolve(specifier, context);
  },
});

const {mountSri} = await import("../app/renderer/js/pages/sri.ts");

// One topic of a library as release 0.3.6 kept it, and an answer to it.
const topicFrom036 = (projectId, text) => ({
  id: crypto.randomUUID(),
  text,
  detail: "",
  projectId,
  createdAt: new Date().toISOString(),
  askedBy: "",
  threads: [],
  sentTo: null,
  sentAt: null,
  askedOn: null,
  people: [],
  sample: false,
});
const answerFrom036 = (questionId, text) => ({
  id: crypto.randomUUID(),
  questionId,
  text,
  paperId: null,
  createdAt: new Date().toISOString(),
  title: "",
  from: "self",
  verdict: null,
  summary: "",
  answeredOn: null,
});

// The app's first start on a library from before: in the app's `sri`
// folder itself, no account told, nothing on the service, one project
// "From before" which `fill` adds to. The main process's side is as
// `registerSri` sets it up; Zulip says Ada (11) is signed in and hands on
// what is asked of the overlay service, and answers nothing else. With
// `mount: false` the page is started by the caller (`mount`); `changed`
// stands between the main process and the page for what is to be sent.
async function firstStart(
  t,
  fill,
  {mount: now = true, changed = (changes) => changes} = {},
) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-first-"));
  const dom = new JSDOM('<div id="content">Zulip stays here</div>', {
    url: "https://local.invalid",
  });
  t.after(async () => {
    dom.window.close();
    await fs.rm(directory, {recursive: true, force: true});
  });
  for (const name of [
    "document",
    "localStorage",
    "Element",
    "Node",
    "HTMLElement",
    "HTMLFormElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLSelectElement",
    "HTMLDetailsElement",
    "KeyboardEvent",
    "FocusEvent",
    "FormData",
  ]) {
    globalThis[name] = dom.window[name];
  }

  dom.window.Highlight = class {};
  dom.window.CSS = {highlights: new Map()};

  const base = path.join(directory, "sri");
  const store = new SriStore(base);
  store.act({type: "create-project", title: "From before", description: ""});
  const [project] = store.read().projects;
  store.change((draft) => {
    fill(draft, draft.projects[0]);
  });

  const accounts = new SriAccounts(base);
  store.use(accounts.directory());
  const share = new SriShare(store);
  const service = new FakeShareService();
  const sent = []; // Every request to the service, as the page wrote it
  globalThis.sriTestInvoke = async (channel, argument) => {
    switch (channel) {
      case "sri-account": {
        if (argument !== accounts.last()) {
          store.use(accounts.use(argument));
        }

        return argument !== null;
      }

      case "sri-read": {
        if (store.signedOut()) {
          return emptyLibrary();
        }

        store.seedSchedule();
        store.adoptAnswerFiles();
        return store.read();
      }

      case "sri-action": {
        return store.act(argument);
      }

      case "sri-share": {
        const done = {
          revs: () => ({}),
          begin: () => share.begin(argument.id),
          end: () => ({library: share.end(argument.id), changes: []}),
          pulled: () => share.pulled(argument.id, argument.answer),
          pushed: () =>
            share.pushed(argument.id, argument.sent, argument.answer),
        }[argument.step]();
        return {
          library: store.read(),
          ...done,
          changes: changed(done.changes ?? []),
          revs: share.revs(),
        };
      }

      case "sri-other-libraries": {
        return accounts.others();
      }

      case "sri-agent-requests": {
        return share.requests();
      }

      case "sri-meetings-waiting": {
        return {count: 0, ready: false};
      }

      default: {
        throw new Error(`Unexpected channel ${channel}`);
      }
    }
  };

  const mount = () => {
    mountSri(
      async () => false,
      async (origin, script) => {
        if (script.startsWith("(async function zulipMe")) {
          return {id: 11};
        }

        if (script.startsWith("(async function zulipPeople")) {
          return {
            me: 11,
            people: [{zulipId: 11, name: "Ada Park", email: "ada@iliad.ac"}],
          };
        }

        if (script.startsWith("(async function zulipService")) {
          const text = script.slice(script.lastIndexOf(")(") + 2, -1);
          const request = JSON.parse(text);
          sent.push({...request, text});
          return service.request(
            11,
            request.method,
            request.path,
            request.body ?? undefined,
          );
        }

        return undefined;
      },
    );
  };

  // Until nothing more is asked of the service.
  const settle = async () => {
    for (let quiet = 0, before = -1; quiet < 3;) {
      for (let turn = 0; turn < 50; turn++) {
        // eslint-disable-next-line no-await-in-loop
        await setImmediate();
      }

      quiet = service.asked.length === before ? quiet + 1 : 0;
      before = service.asked.length;
    }
  };

  if (now) {
    mount();
    await settle();
  }

  const kinds = () =>
    [...(service.projects.get(project.id)?.docs.keys() ?? [])].map(
      (key) => key.split("/")[0],
    );
  return {
    base,
    store,
    accounts,
    service,
    sent,
    project,
    mount,
    settle,
    status: () => dom.window.document.querySelector(".sri-status"),
    page: () => dom.window.document.querySelector("#sri"),
    there: (kind) => kinds().filter((one) => one === kind).length,
  };
}

test("a library from before, with a project of hundreds of topics, is moved to whoever signs in and put on the service whole", async (t) => {
  // One project with 300 topics, each answered: more documents than the
  // service takes at once.
  const {base, store, sent, there} = await firstStart(t, (draft, project) => {
    for (let at = 0; at < 300; at++) {
      const topic = topicFrom036(project.id, `Topic ${at}`);
      draft.questions.push(topic);
      draft.answers.push(answerFrom036(topic.id, "An answer"));
    }
  });

  // The library is Ada's now, with everything in it.
  t.assert.strictEqual(store.where(), path.join(base, "accounts", "11"));
  t.assert.deepStrictEqual((await fs.readdir(base)).toSorted(), [
    "account.json",
    "accounts",
  ]);
  const library = store.read();
  t.assert.strictEqual(library.questions.length, 300);
  t.assert.strictEqual(library.answers.length, 300);
  t.assert.deepStrictEqual(
    library.projects.map((one) => [one.title, one.shared]),
    [["From before", true]],
  );
  // And the project is on the service whole: itself, its topics and their
  // answers and the person in it, in requests none of which carried more
  // than the service takes.
  t.assert.deepStrictEqual(
    [there("project"), there("question"), there("answer"), there("person")],
    [1, 300, 300, 1],
  );
  const sizes = sent
    .filter((one) => one.path.endsWith("/docs"))
    .map((one) => one.body.changes.length);
  t.assert.ok(sizes.length >= 2);
  t.assert.ok(sizes.every((size) => size <= shareChangesAtOnce));
});

test("a library from before that cannot be moved is shown where it is, the person is told why, and nothing is sent until it is moved", async (t) => {
  t.mock.timers.enable({apis: ["setInterval"]});
  const {base, store, service, mount, settle, status, page, there} =
    await firstStart(
      t,
      (draft, project) => {
        draft.questions.push(topicFrom036(project.id, "A topic from before"));
      },
      {mount: false},
    );
  // A file of the library is open in another program: its folder cannot
  // be moved (Windows).
  await fs.mkdir(path.join(base, "papers"));
  await fs.writeFile(path.join(base, "papers", "held.pdf"), "held");
  const real = syncFs.renameSync;
  const held = t.mock.method(syncFs, "renameSync", (from, to) => {
    if (from === path.join(base, "papers")) {
      throw new Error(`EPERM: operation not permitted, rename '${from}'`);
    }

    real(from, to);
  });
  mount();
  await settle();
  page().hidden = false;
  t.mock.timers.tick(15_000);
  await settle();

  // The library is read where it still is and shown, with the reason in
  // words; it is whole there, and nothing went to the service.
  t.assert.strictEqual(store.where(), base);
  t.assert.deepStrictEqual((await fs.readdir(base)).toSorted(), [
    "accounts",
    "library.json",
    "papers",
  ]);
  t.assert.match(page().textContent, /From before/v);
  t.assert.match(
    status().textContent,
    /could not be moved to your Zulip account's folder yet \(EPERM.*Nothing of it is lost.*Close other programs/v,
  );
  t.assert.ok(status().classList.contains("sri-error"));
  t.assert.strictEqual(service.asked.length, 0);

  // The other program lets go: at the next look the library is moved, the
  // page says so, and the project goes to the service.
  held.mock.restore();
  t.mock.timers.tick(15_000);
  await settle();
  t.assert.strictEqual(store.where(), path.join(base, "accounts", "11"));
  t.assert.deepStrictEqual((await fs.readdir(base)).toSorted(), [
    "account.json",
    "accounts",
  ]);
  t.assert.doesNotMatch(status().textContent, /could not be moved/v);
  t.assert.match(page().textContent, /From before/v);
  t.assert.deepStrictEqual([there("project"), there("question")], [1, 1]);
});

test("half characters that an earlier version left in a library do not go to the service", async (t) => {
  // As 0.3.6 cut a topic made from a long Zulip message: by units, here
  // inside an emoji; and notes that end in half of one.
  const half = `${"x".repeat(499)}\u{1F9E0}`.slice(0, 500);
  const {store, service, sent, project, there} = await firstStart(
    t,
    (draft, one) => {
      one.notes = "Half of one \uD83E";
      const topic = topicFrom036(one.id, half);
      draft.questions.push(topic);
      draft.answers.push(answerFrom036(topic.id, `\uDDE0 the other half`));
    },
  );
  // Written as JSON a half character is an escape, a whole one is itself.
  const halves = (text) => /\\ud[89a-f][\da-f]{2}/iv.test(text);
  t.assert.deepStrictEqual(
    [there("project"), there("question"), there("answer")],
    [1, 1, 1],
  );
  t.assert.ok(sent.some((one) => one.path.endsWith("/docs")));
  t.assert.deepStrictEqual(
    sent.filter((one) => halves(one.text)).map((one) => one.path),
    [],
  );
  const docs = service.projects.get(project.id).docs;
  t.assert.strictEqual(halves(JSON.stringify([...docs.values()])), false);
  // In their place is the mark for a character that could not be read, on
  // the service as in the library, so the two agree.
  const kept = store.read();
  t.assert.strictEqual(kept.projects[0].notes, "Half of one �");
  t.assert.strictEqual(
    kept.questions.find((one) => one.projectId === project.id).text,
    `${"x".repeat(499)}�`,
  );
  t.assert.strictEqual(
    docs.get(`project/${project.id}`).body.notes,
    "Half of one �",
  );
});

test("whatever the page is handed to send, no half character goes to the service", async (t) => {
  // The main process hands the page a topic whose text ends in half an
  // emoji, as if something had cut it there after the library was read.
  const {sent, service, project, there} = await firstStart(
    t,
    (draft, one) => {
      draft.questions.push(topicFrom036(one.id, "A topic"));
    },
    {
      changed: (changes) =>
        changes.map((change) =>
          change.kind === "question"
            ? {...change, body: {...change.body, text: "A topic \uD83E"}}
            : change,
        ),
    },
  );
  t.assert.strictEqual(there("question"), 1);
  t.assert.deepStrictEqual(
    sent
      .filter((one) => /\\ud[89a-f][\da-f]{2}/iv.test(one.text))
      .map((one) => one.path),
    [],
  );
  const [topic] = [...service.projects.get(project.id).docs]
    .filter(([key]) => key.startsWith("question/"))
    .map(([, doc]) => doc.body.text);
  t.assert.strictEqual(topic, "A topic \uFFFD");
});

test("a document too long for the service is named to the person, and the rest of its project is saved there", async (t) => {
  // Notes of 60,000 characters in a script other than Latin: 360,000
  // bytes as the service counts them, where it takes 300,000.
  const {store, sent, project, there, status, page} = await firstStart(
    t,
    (draft, one) => {
      one.notes = "笔".repeat(60_000);
      const topic = topicFrom036(one.id, "A topic from before");
      draft.questions.push(topic);
      draft.answers.push(answerFrom036(topic.id, "An answer"));
    },
  );
  // Everything but the project's own document is there.
  t.assert.deepStrictEqual(
    [there("project"), there("question"), there("answer"), there("person")],
    [0, 1, 1, 1],
  );
  // The person is told which, how long, and what to do.
  t.assert.match(
    status().textContent,
    /Not saved on Iliad's server: in From before, its notes and to-dos together are too long for Iliad's server \(36\d,\d{3} bytes as it counts them; at most 300,000\).*Shorten it, or split it/v,
  );
  t.assert.ok(status().classList.contains("sri-error"));
  // It is not sent again and again while it stays as long.
  const withIt = sent.filter(
    (one) =>
      one.path.endsWith("/docs") &&
      one.body.changes.some((change) => change.kind === "project"),
  );
  t.assert.strictEqual(withIt.length, 1);
  t.assert.strictEqual(store.read().projects[0].notes.length, 60_000);
  t.assert.ok(page() !== null && project.id !== "");
});
