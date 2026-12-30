// The first start of the app on a library from before projects were kept
// on the overlay service and before each Zulip account had a library of
// its own: the real page in a stand-in document (jsdom), the real store,
// accounts and sharing behind it, and a stand-in for the service. Nothing
// here needs the app, a window or a Zulip account.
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

test("a library from before, with a project of hundreds of topics, is moved to whoever signs in and put on the service whole", async (t) => {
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

  // The library as an earlier release left it: in the app's `sri` folder
  // itself, no account told, nothing on the service. One project with 300
  // topics, each answered: more documents than the service takes at once.
  const base = path.join(directory, "sri");
  const store = new SriStore(base);
  store.act({type: "create-project", title: "From before", description: ""});
  const [project] = store.read().projects;
  store.change((draft) => {
    const now = new Date().toISOString();
    for (let at = 0; at < 300; at++) {
      const id = crypto.randomUUID();
      draft.questions.push({
        id,
        text: `Topic ${at}`,
        detail: "",
        projectId: project.id,
        createdAt: now,
        askedBy: "",
        threads: [],
        sentTo: null,
        sentAt: null,
        askedOn: null,
        people: [],
        sample: false,
      });
      draft.answers.push({
        id: crypto.randomUUID(),
        questionId: id,
        text: "An answer",
        paperId: null,
        createdAt: now,
        title: "",
        from: "self",
        verdict: null,
        summary: "",
        answeredOn: null,
      });
    }
  });

  // The main process's side, as `registerSri` sets it up.
  const accounts = new SriAccounts(base);
  store.use(accounts.directory());
  const share = new SriShare(store);
  const service = new FakeShareService();
  const sizes = []; // How many changes each request to the service carried
  globalThis.sriTestInvoke = async (channel, argument) => {
    switch (channel) {
      case "sri-account": {
        if (argument !== accounts.last()) {
          store.use(accounts.use(argument));
        }

        return argument !== null;
      }

      case "sri-read": {
        return store.signedOut() ? emptyLibrary() : store.seedSchedule();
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
          changes: [],
          ...done,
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

  // Zulip says Ada (11) is signed in, and hands on what is asked of the
  // overlay service; it answers nothing else.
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
        const request = JSON.parse(
          script.slice(script.lastIndexOf(")(") + 2, -1),
        );
        if (request.path.endsWith("/docs")) {
          sizes.push(request.body.changes.length);
        }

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
  // Until nothing more is asked of the service.
  for (let quiet = 0, before = -1; quiet < 3;) {
    for (let turn = 0; turn < 50; turn++) {
      // eslint-disable-next-line no-await-in-loop
      await setImmediate();
    }

    quiet = service.asked.length === before ? quiet + 1 : 0;
    before = service.asked.length;
  }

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
  const there = [...service.projects.get(project.id).docs.keys()].map(
    (key) => key.split("/")[0],
  );
  const count = (kind) => there.filter((one) => one === kind).length;
  t.assert.deepStrictEqual(
    [count("project"), count("question"), count("answer"), count("person")],
    [1, 300, 300, 1],
  );
  t.assert.ok(sizes.length >= 2);
  t.assert.ok(sizes.every((size) => size <= shareChangesAtOnce));
});
