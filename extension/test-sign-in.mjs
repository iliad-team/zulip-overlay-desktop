// Checks how app/overlay/overlay.js signs in to the overlay service for the
// first time (F0), by running the whole overlay script in a stand-in page
// (jsdom) against stand-ins for Zulip and the overlay service. Nothing
// leaves this machine.
//
//   node extension/test-sign-in.mjs
//
// The page's timers are shortened, so the eight tries a second and a half
// apart and the minute before a sign-in is tried again pass in milliseconds.
// What it cannot show: that Zulip delivers the direct message to the bot,
// and how the notice looks.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {JSDOM} from "jsdom";

const here = path.dirname(new URL(import.meta.url).pathname);
const script = fs.readFileSync(
  // Another copy of the script can be named, to see what it does.
  process.env.OVERLAY_JS ?? path.join(here, "../app/overlay/overlay.js"),
  "utf8",
);

const ME = 7;
const BOT = 9;

// A page of the organization with nobody signed in to the service yet, and
// the overlay script started in it. `finish` says what the service answers
// to the n-th `POST /auth/finish` (from 1); `send` whether Zulip takes the
// n-th direct message to the bot.
async function page({finish, send = () => true}) {
  const dom = new JSDOM(
    `<body><input name="csrfmiddlewaretoken" value="csrf">
      <div id="help-menu"></div></body>`,
    {
      url: "https://alignment-theory.zulipchat.com/#narrow/channel/30-general",
      runScripts: "outside-only",
    },
  );
  const {window} = dom;
  const seen = {
    sent: [],
    deleted: 0,
    started: 0,
    finished: 0,
    notices: [], // Every notice shown, also one taken away since
    errors: [],
  };
  new window.MutationObserver((changes) => {
    for (const change of changes) {
      for (const $added of change.addedNodes) {
        if ($added.classList?.contains("zo-notice")) {
          seen.notices.push($added.textContent);
        }
      }
    }
  }).observe(window.document.body, {childList: true});
  window.addEventListener("unhandledrejection", (event) => {
    seen.errors.push(event.reason);
  });
  window.addEventListener("error", (event) => {
    seen.errors.push(event.error);
  });
  const realTimeout = window.setTimeout.bind(window);
  window.setTimeout = (run, delay, ...rest) =>
    realTimeout(run, Math.min(delay ?? 0, 2), ...rest);
  window.fetch = async (url, options = {}) => {
    const {pathname, searchParams} = new URL(url, window.location.href);
    if (pathname === "/json/users/me") {
      return {ok: true, json: async () => ({user_id: ME})};
    }

    if (pathname === "/json/messages" && options.method === "POST") {
      const taken = send(seen.sent.length + 1);
      seen.sent.push({
        to: JSON.parse(searchParams.get("to")),
        content: searchParams.get("content"),
        taken,
      });
      return taken
        ? {ok: true, json: async () => ({id: 500 + seen.sent.length})}
        : {ok: false, status: 502};
    }

    if (pathname.startsWith("/json/messages/") && options.method === "DELETE") {
      seen.deleted += 1;
      return {ok: true, json: async () => ({})};
    }

    return {ok: false, status: 400};
  };

  window.zulip_overlay = {
    updatesItself: true,
    async request(method, path_, body, token) {
      if (path_ === "/health") {
        return {
          status: 200,
          body: {extra_streams: [], latest_version: null},
        };
      }

      if (path_ === "/auth/start") {
        seen.started += 1;
        return {
          status: 200,
          body: {code: `zulip-overlay-login ${seen.started}`, bot_user_id: BOT},
        };
      }

      if (path_ === "/auth/finish") {
        seen.finished += 1;
        assert.equal(body.code, `zulip-overlay-login ${seen.started}`);
        return finish(seen.finished);
      }

      return token === "a-token"
        ? {status: 200, body: {}}
        : {status: 401, body: {detail: "unknown or expired token"}};
    },
  };
  window.eval(script);
  return {window, document: window.document, seen};
}

// Waits until `done` says so; the shortened timers make this milliseconds.
async function until(done, what) {
  for (let turn = 0; turn < 2000; turn++) {
    if (done()) {
      return;
    }

    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }

  assert.fail(`never happened: ${what}`);
}

const waiting = {
  status: 404,
  body: {detail: "the bot has not received the sign-in code yet"},
};
const signedIn = {status: 200, body: {user_id: ME, token: "a-token"}};
const noticeOf = (document) =>
  document.querySelector(".zo-notice")?.textContent ?? "";
const stateOf = (window) => window.__zulipOverlay.state;

const tests = {
  async "a first sign-in sends one direct message to the bot and takes it away again"() {
    const {window, document, seen} = await page({
      finish: (n) => (n < 3 ? waiting : signedIn),
    });
    await until(() => stateOf(window).token === "a-token", "signed in");
    assert.deepEqual(seen.sent, [
      {to: [BOT], content: "zulip-overlay-login 1", taken: true},
    ]);
    assert.equal(seen.finished, 3);
    await until(() => seen.deleted === 1, "the code deleted");
    assert.equal(window.localStorage.getItem(`zo-token-${ME}`), "a-token");
    assert.equal(noticeOf(document), "");
    assert.deepEqual(seen.errors, []);
  },

  async "the bot does not get the code within eight tries: said, and tried again a minute later with a new code"() {
    const {window, document, seen} = await page({
      // The first code never arrives; the second does at once.
      finish: (n) => (n <= 8 ? waiting : signedIn),
    });
    await until(() => stateOf(window).token === "a-token", "signed in");
    assert.equal(seen.finished, 9);
    assert.equal(seen.notices.length, 1);
    assert.match(seen.notices[0], /its bot did not receive the code/);
    assert.match(seen.notices[0], /trying again in a minute/);
    assert.deepEqual(
      seen.sent.map((one) => one.content),
      ["zulip-overlay-login 1", "zulip-overlay-login 2"],
    );
    assert.equal(stateOf(window).signInFailed, false);
    assert.equal(stateOf(window).signInRetries, 0);
    assert.equal(noticeOf(document), "");
    assert.equal(document.body.classList.contains("zo-service-down"), false);
    assert.deepEqual(seen.errors, []);
  },

  async "the service fails while Zulip does not answer its bot (500): tried again, not taken for a refusal"() {
    const {window, document, seen} = await page({
      // The app's relay puts an answer that is not JSON in these words.
      finish: (n) =>
        n === 1
          ? {status: 500, body: {detail: "the overlay service failed (500)"}}
          : signedIn,
    });
    await until(() => stateOf(window).token === "a-token", "signed in");
    assert.equal(seen.notices.length, 1);
    assert.match(
      seen.notices[0],
      /the overlay service failed \(500\); trying again in a minute/,
    );
    assert.equal(seen.sent.length, 2);
    assert.equal(noticeOf(document), "");
    assert.deepEqual(seen.errors, []);
  },

  async "a failure the service puts in words (503) is said in those words and tried again"() {
    const {window, seen} = await page({
      finish: (n) =>
        n === 1
          ? {status: 503, body: {detail: "Zulip did not answer the bot"}}
          : signedIn,
    });
    await until(() => stateOf(window).token === "a-token", "signed in");
    assert.equal(seen.notices.length, 1);
    assert.match(seen.notices[0], /Zulip did not answer the bot; trying again/);
    assert.deepEqual(seen.errors, []);
  },

  async "Zulip does not take the direct message (502): tried again"() {
    const {window, document, seen} = await page({
      send: (n) => n > 1,
      finish: () => signedIn,
    });
    await until(() => stateOf(window).token === "a-token", "signed in");
    assert.deepEqual(
      seen.sent.map((one) => one.taken),
      [false, true],
    );
    assert.match(seen.notices.at(-1), /could not send the sign-in code/);
    assert.match(seen.notices.at(-1), /trying again in a minute/);
    assert.equal(noticeOf(document), "");
    assert.deepEqual(seen.errors, []);
  },

  async "a refusal in words (403) is said once and not tried again"() {
    const {window, document, seen} = await page({
      finish: () => ({
        status: 403,
        body: {detail: "you are not on the overlay's list of users"},
      }),
    });
    await until(() => noticeOf(document) !== "", "a notice");
    // Long enough for a retry to have come, had one been set.
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    assert.match(noticeOf(document), /you are not on the overlay's list/);
    assert.doesNotMatch(noticeOf(document), /trying again/);
    assert.equal(seen.sent.length, 1);
    assert.equal(stateOf(window).signInFailed, true);
    assert.equal(stateOf(window).token, undefined);
    assert.deepEqual(seen.errors, []);
  },

  async "the code never arrives: five more tries a minute apart, then it stops and says how to start again"() {
    const {window, document, seen} = await page({finish: () => waiting});
    await until(
      () => /reloaded or the app is restarted/.test(noticeOf(document)),
      "the last notice",
    );
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    // The first sign-in and five more: six direct messages, no more.
    assert.equal(seen.sent.length, 6);
    assert.equal(seen.finished, 48);
    assert.equal(stateOf(window).signInFailed, true);
    assert.deepEqual(seen.errors, []);
  },
};

// A failed check throws and stops the run with its message.
for (const [name, run] of Object.entries(tests)) {
  // eslint-disable-next-line no-await-in-loop
  await run();
  console.log(`ok   ${name}`);
}

console.log(
  `${Object.keys(tests).length} of ${Object.keys(tests).length} passed`,
);
process.exit(0);
