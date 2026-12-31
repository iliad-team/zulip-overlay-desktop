// For the tests of the tool for agents (sri-cli): an agent at a command
// line and a person's own computer, both against the stand-in for the
// service. The tool is run from its sources, as `run(words, world)`.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {shareRound} from "../app/common/sri-round.ts";
import {SriShare} from "../app/main/sri-share.ts";
import {SriStore} from "../app/main/sri-store.ts";
import {run} from "../sri-cli/src/main.ts";

import {FakeShareService} from "./share-service.mjs";

export const zulip = [
  {user_id: 11, name: "Ada Park"},
  {user_id: 12, name: "Noor Haddad"},
  {user_id: 13, name: "Sam Okafor"},
  {user_id: 14, name: "Sam Whitlock"},
];
export const agentName = "Claude in a test";

// An agent at a command line, signed in as the Zulip account `me`, and the
// service it talks to. `sri(...words)` runs one command.
export async function agent(
  t,
  {me = 11, service = new FakeShareService()} = {},
) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "sri-cli-test-"));
  t.after(async () => fs.rm(home, {recursive: true, force: true}));
  await fs.writeFile(
    path.join(home, "session.json"),
    JSON.stringify({
      service: "https://service.invalid",
      token: "t",
      user_id: me,
      agent: agentName,
    }),
  );
  const world = {
    home,
    environ: {},
    before: undefined, // Called before each request, to act as someone else.
    async sleep() {},
    async request(method, address, body) {
      await world.before?.(method, address, body);
      if (address === "/people") {
        return {status: 200, body: {people: zulip}};
      }

      if (address === "/auth/me") {
        return {status: 200, body: {user_id: me, agent: agentName}};
      }

      return service.request(me, method, address, body, agentName);
    },
  };
  const sri = async (...words) => run(words, world);
  // The same, where it has to work: gives what was printed.
  const ok = async (...words) => {
    const done = await sri(...words);
    assert.equal(done.code, 0, `sri ${words.join(" ")}: ${done.stderr}`);
    return done.stdout;
  };

  const json = async (...words) => JSON.parse(await ok(...words, "--json"));
  // One action, its fields as an object.
  const act = async (type, fields = {}) =>
    json("act", type, "--file", await file(fields));
  let files = 0;
  const file = async (value) => {
    const name = path.join(home, `in-${++files}.json`);
    await fs.writeFile(name, JSON.stringify(value));
    return name;
  };

  return {service, world, sri, ok, json, act, file, me, home};
}

// A person's own computer: the app's store and its side of the round with
// the service, as the window runs it. `sync()` is one bringing up to date
// and gives the library as it then is.
export async function computer(t, service, me = 11) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-app-test-"));
  t.after(async () => fs.rm(directory, {recursive: true, force: true}));
  const store = new SriStore(directory);
  const share = new SriShare(store);
  store.act({
    type: "sync-people",
    me,
    people: zulip.map((one) => ({
      zulipId: one.user_id,
      name: one.name,
      email: "",
    })),
  });
  const ask = async (method, address, body) =>
    service.request(me, method, address, body);
  const sync = async () => {
    // The library's own place is made by the window, where the person lets
    // agents see everything (`keepForAgents`).
    const {see, space} = store.read().agents;
    if (see && space !== null) {
      ask("POST", "/projects", {id: space});
    }

    const {problem} = await shareRound(
      ask,
      async (step) => share.step(step),
      (answer) => `the service answered ${answer.status}`,
      "no account",
    );
    assert.equal(problem, "");
    return store.read();
  };

  return {store, share, sync, directory};
}

// Everything the service keeps, as one text: what differs after a change
// is what reached the service.
export const kept = (service) =>
  JSON.stringify(
    [...service.projects].map(([id, project]) => [
      id,
      [...project.members],
      [...project.docs].map(([key, doc]) => [key, doc.version]),
    ]),
  );
