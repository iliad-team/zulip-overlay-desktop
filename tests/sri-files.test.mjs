// The files of artifacts shared in projects (app/main/sri-files.ts), without
// a window: libraries in temporary folders on two "computers", small files
// that are really there, and the stand-in for the service, which keeps the
// files of a project as well as its documents.
import {Buffer} from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  fetchPaperFile,
  filesAsk,
  sendProjectFiles,
} from "../app/main/sri-files.ts";
import {SriShare} from "../app/main/sri-share.ts";
import {SriStore} from "../app/main/sri-store.ts";

import {FakeShareService} from "./share-service.mjs";

const zulip = [
  {zulipId: 11, name: "Ada Park", email: "ada@iliad.ac"},
  {zulipId: 12, name: "Noor Haddad", email: "user12@zulip.invalid"},
  {zulipId: 13, name: "Sam Okafor", email: "user13@zulip.invalid"},
];

// The largest file the service is said to take, in these tests.
const most = 1000;
const nothing = {sent: 0, left: 0, tooLarge: 0, problem: ""};
const sha256 = (bytes) =>
  crypto.createHash("sha256").update(bytes).digest("hex");

// A computer: a library whose person is the Zulip account `me`.
async function computer(t, me) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-files-test-"));
  t.after(async () => fs.rm(directory, {recursive: true, force: true}));
  const store = new SriStore(directory);
  store.act({type: "sync-people", me, people: zulip});
  return {me, store, share: new SriShare(store)};
}

// What the window does for a shared project's documents: asks what changed,
// hands the answer over, and sends what then differs here.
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

// Asks the stand-in as `user`, in the way the app asks the service about
// files. `asked` lists what was asked since it was last emptied, `hashes`
// the hashes a copy was asked by. `answer`, where given, may answer a
// request itself (a status, for a service that fails), and `seen` may change
// what the stand-in answered (for a service that says less).
function asking(service, user, {answer, seen} = {}) {
  const asked = [];
  const hashes = [];
  const ask = async (method, pathname, body) => {
    asked.push(`${method} ${pathname}`);
    if (pathname.endsWith("/copy")) {
      hashes.push(body.sha256);
    }

    const status = answer?.(method, pathname);
    if (status !== undefined) {
      return {status, json: {detail: "refused by the test"}};
    }

    const got = service.request(user, method, pathname, body);
    const said = {status: got.status, json: got.body, bytes: got.bytes};
    return seen?.(method, pathname, said) ?? said;
  };

  return {
    ask,
    asked,
    hashes,
    // What was asked since this was last called, and nothing of it after.
    since: () => asked.splice(0),
  };
}

// Ada's projects, on the service with Noor in each, and on both computers.
async function shared(
  t,
  titles = ["Probe study"],
  service = new FakeShareService(),
) {
  const ada = await computer(t, 11);
  const noor = await computer(t, 12);
  const ids = titles.map(
    (title) =>
      ada.store
        .act({type: "create-project", title, description: ""})
        .projects.at(-1).id,
  );
  for (const id of ids) {
    service.request(11, "POST", "/projects", {id});
    service.request(11, "PUT", `/projects/${id}/members/12`, {role: "member"});
  }

  // Every project's documents are brought up to date on both computers.
  const everyone = () => {
    for (const one of [ada, noor, ada, noor]) {
      for (const id of ids) {
        if (!(id in one.share.revs())) {
          one.share.begin(id);
        }

        sync(service, one, id);
      }
    }

    for (const one of [ada, noor]) {
      for (const id of ids) {
        t.assert.strictEqual(sync(service, one, id), 0);
      }
    }
  };

  everyone();
  return {service, ada, noor, ids, everyone};
}

// Adds a file that is really there to a library, in a project or in none,
// and gives the artifact it became.
async function add(t, {store}, projectId, name, bytes, ofAnswer = false) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "sri-files-from-"));
  t.after(async () => fs.rm(folder, {recursive: true, force: true}));
  const file = path.join(folder, name);
  await fs.writeFile(file, bytes);
  return (await store.importFiles([file], projectId, ofAnswer)).papers.at(-1);
}

// The files the service keeps for a project: what is in each, by its id.
const kept = (service, id) =>
  Object.fromEntries(
    [...(service.projects.get(id).files ?? [])].map(([file, {bytes}]) => [
      file,
      bytes.toString(),
    ]),
  );
const at = (id, file = "") =>
  `/projects/${id}/files${file === "" ? "" : `/${file}`}`;
const paperOf = ({store}, id) =>
  store.read().papers.find((one) => one.id === id);

test("the file of an artifact in a project on the service is sent there once, and not again", async (t) => {
  const {service, ada, noor, ids, everyone} = await shared(t);
  const [id] = ids;
  const text = "# The sweep\n\nWidths 16 to 4096.\n";
  const paper = await add(t, ada, id, "Sweep_report.md", text);
  // What is not shared with anyone: an artifact in no project, and the
  // file of an answer to a topic of the project.
  await add(t, ada, null, "Loose_notes.md", "# Loose\n");
  const topic = ada.store
    .act({type: "ask", text: "Every width?", detail: "", projectId: id})
    .questions.at(-1);
  const ofAnswer = await add(t, ada, null, "Answer.md", "# Answer\n", true);
  ada.store.act({
    type: "answer",
    questionId: topic.id,
    text: "Not yet.",
    paperId: ofAnswer.id,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  everyone();
  const {ask, since, hashes} = asking(service, 11);

  // The service is asked what it has of the project, then whether it has
  // these bytes already for the person, and then the bytes are sent.
  const before = ada.store.read();
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(id)}`,
    `POST ${at(id, paper.id)}/copy`,
    `PUT ${at(id, paper.id)}`,
  ]);
  t.assert.deepStrictEqual(hashes, [sha256(text)]);
  // It is kept there under the artifact's id, the same bytes.
  t.assert.deepStrictEqual(kept(service, id), {[paper.id]: text});
  t.assert.strictEqual(
    service.projects.get(id).files.get(paper.id).sha256,
    paper.sha256,
  );
  // Nothing of the library changed by it.
  t.assert.deepStrictEqual(ada.store.read(), before);

  // At the next bringing up to date, and after a restart, the service is
  // asked what it has and nothing is sent.
  for (const store of [ada.store, new SriStore(ada.store.where())]) {
    t.assert.deepStrictEqual(
      // eslint-disable-next-line no-await-in-loop
      await sendProjectFiles(store, ask, most),
      nothing,
    );
    t.assert.deepStrictEqual(since(), [`GET ${at(id)}`]);
  }

  // Noor's computer has the artifact listed and no file of it: it sends
  // nothing, and takes nothing away.
  t.assert.deepStrictEqual(
    [paperOf(noor, paper.id).here, paperOf(noor, paper.id).origin],
    [false, "shared"],
  );
  const hers = asking(service, 12);
  t.assert.deepStrictEqual(
    await sendProjectFiles(noor.store, hers.ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(hers.asked, [`GET ${at(id)}`]);
  t.assert.deepStrictEqual(kept(service, id), {[paper.id]: text});
});

test("a project that is not on the service is not asked about, and with no project nothing is asked at all", async (t) => {
  const service = new FakeShareService();
  const ada = await computer(t, 11);
  const {ask, asked} = asking(service, 11);
  // A library with nothing in it.
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most),
    nothing,
  );
  // A project that is not there yet, with an artifact in it; and one the
  // person was taken out of under an earlier version of the app.
  const make = (title) =>
    ada.store
      .act({type: "create-project", title, description: ""})
      .projects.at(-1).id;
  const [fresh, left] = [make("Not saved yet"), make("Left")];
  await add(t, ada, fresh, "Sweep_report.md", "# The sweep\n");
  await add(t, ada, left, "Old_notes.md", "# Old\n");
  ada.share.begin(left);
  ada.share.end(left);
  t.assert.deepStrictEqual(
    ada.store.read().projects.map((one) => [one.shared, one.left]),
    [
      [false, false],
      [false, true],
    ],
  );
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(asked, []);

  // Once the first is on the service, its file goes; the other's does not.
  service.request(11, "POST", "/projects", {id: fresh});
  ada.share.begin(fresh);
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.ok(asked.every((one) => one.includes(fresh)));
  t.assert.deepStrictEqual(Object.values(kept(service, fresh)), [
    "# The sweep\n",
  ]);
});

test("bytes the service has already for the person are not sent again: it is asked to copy them by their hash first", async (t) => {
  const {service, ada, ids, everyone} = await shared(t, [
    "Probe study",
    "Sweeps",
  ]);
  const [probe, sweeps] = ids;
  const text = "# The sweep\n";
  // An artifact shared in both projects, and in the first a second
  // artifact whose file is the same bytes.
  const paper = await add(t, ada, probe, "Sweep_report.md", text);
  ada.store.act({
    type: "paper-share",
    id: paper.id,
    projectId: sweeps,
    on: true,
  });
  const twin = await add(t, ada, probe, "The_same-again.md", text);
  everyone();
  const {ask, since, hashes} = asking(service, 11);

  // For the first project the service has no such bytes, and they are
  // sent; for everything after that it has them, and copies them.
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 3,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(probe)}`,
    `POST ${at(probe, paper.id)}/copy`,
    `PUT ${at(probe, paper.id)}`,
    `POST ${at(probe, twin.id)}/copy`,
    `GET ${at(sweeps)}`,
    `POST ${at(sweeps, paper.id)}/copy`,
  ]);
  t.assert.deepStrictEqual(
    hashes,
    Array.from({length: 3}, () => sha256(text)),
  );
  t.assert.deepStrictEqual(kept(service, probe), {
    [paper.id]: text,
    [twin.id]: text,
  });
  t.assert.deepStrictEqual(kept(service, sweeps), {[paper.id]: text});
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(since(), [`GET ${at(probe)}`, `GET ${at(sweeps)}`]);

  // An artifact whose file is on the service for one project is shared in
  // a second one later: for that one its bytes are copied, not sent.
  const later = await add(t, ada, sweeps, "Later_notes.md", "# Later\n");
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  since();
  ada.store.act({
    type: "paper-share",
    id: later.id,
    projectId: probe,
    on: true,
  });
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(probe)}`,
    `POST ${at(probe, later.id)}/copy`,
    `GET ${at(sweeps)}`,
  ]);
  t.assert.strictEqual(kept(service, probe)[later.id], "# Later\n");

  // The same bytes in a project the person is not in are not theirs to
  // have copied: for those the service says no, and the bytes are sent.
  const elsewhere = crypto.randomUUID();
  service.request(13, "POST", "/projects", {id: elsewhere});
  service.request(13, "PUT", at(elsewhere, "sams"), Buffer.from("# Sam's\n"));
  const same = await add(t, ada, probe, "Sams_too.md", "# Sam's\n");
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(probe)}`,
    `POST ${at(probe, same.id)}/copy`,
    `PUT ${at(probe, same.id)}`,
    `GET ${at(sweeps)}`,
  ]);
});

test("a service that cannot copy a file by its hash is sent the bytes for every project", async (t) => {
  const {service, ada, ids, everyone} = await shared(
    t,
    ["Probe study", "Sweeps"],
    new FakeShareService({copy: false}),
  );
  const [probe, sweeps] = ids;
  const text = "# The sweep\n";
  const paper = await add(t, ada, probe, "Sweep_report.md", text);
  ada.store.act({
    type: "paper-share",
    id: paper.id,
    projectId: sweeps,
    on: true,
  });
  everyone();
  const {ask, since} = asking(service, 11);
  // It knows no such thing to ask (404, as for any address it has not).
  t.assert.deepStrictEqual(
    service.request(11, "POST", `${at(probe, paper.id)}/copy`, {
      sha256: paper.sha256,
    }),
    {status: 404, body: {detail: "Not Found"}},
  );
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 2,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(probe)}`,
    `POST ${at(probe, paper.id)}/copy`,
    `PUT ${at(probe, paper.id)}`,
    `GET ${at(sweeps)}`,
    `POST ${at(sweeps, paper.id)}/copy`,
    `PUT ${at(sweeps, paper.id)}`,
  ]);
  t.assert.deepStrictEqual(
    [kept(service, probe), kept(service, sweeps)],
    [{[paper.id]: text}, {[paper.id]: text}],
  );
  // And once, as with any service.
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(since(), [`GET ${at(probe)}`, `GET ${at(sweeps)}`]);
});

test("a file whose hash is not the one the service has is sent again; where the service says no hash, one of another size is", async (t) => {
  const {service, ada, ids} = await shared(t);
  const [id] = ids;
  const paper = await add(t, ada, id, "Sweep_report.md", "# The sweep\n");
  const {ask, since} = asking(service, 11);
  await sendProjectFiles(ada.store, ask, most);
  since();

  // The library's copy is another file now, and the artifact says its hash.
  const changed = "# The sweep, run again\n";
  await fs.writeFile(ada.store.paperPath(paper.id), changed);
  ada.store.notePaper(paper.id, {
    sha256: sha256(changed),
    size: changed.length,
  });
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(id)}`,
    `POST ${at(id, paper.id)}/copy`,
    `PUT ${at(id, paper.id)}`,
  ]);
  t.assert.deepStrictEqual(kept(service, id), {[paper.id]: changed});
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most),
    nothing,
  );

  // A service that lists its files without their hashes: a file of the
  // same size is taken to be the same, one of another size is sent.
  const older = asking(service, 11, {
    seen: (method, pathname, said) =>
      method === "GET" && pathname === at(id)
        ? {
            ...said,
            json: {
              files: said.json.files.map(({sha256: _, ...file}) => file),
            },
          }
        : said,
  });
  const sameSize = "# The sweep, run twice\n";
  t.assert.strictEqual(sameSize.length, changed.length);
  await fs.writeFile(ada.store.paperPath(paper.id), sameSize);
  ada.store.notePaper(paper.id, {sha256: sha256(sameSize)});
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, older.ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(older.since(), [`GET ${at(id)}`]);
  const longer = "# The sweep, run three times\n";
  await fs.writeFile(ada.store.paperPath(paper.id), longer);
  ada.store.notePaper(paper.id, {sha256: sha256(longer), size: longer.length});
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, older.ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.deepStrictEqual(kept(service, id), {[paper.id]: longer});
});

test("a file larger than the service takes is counted and not sent; at most four files go at a time, and the rest are counted as left", async (t) => {
  const {service, ada, ids} = await shared(t, ["Probe study", "Sweeps"]);
  const [probe, sweeps] = ids;
  const {ask, since, asked} = asking(service, 11);
  // One file of exactly the size the service takes, and one a byte over.
  const full = await add(t, ada, probe, "Full.md", "x".repeat(most));
  const over = await add(t, ada, probe, "Over.md", "y".repeat(most + 1));
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
    tooLarge: 1,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(probe)}`,
    `POST ${at(probe, full.id)}/copy`,
    `PUT ${at(probe, full.id)}`,
    `GET ${at(sweeps)}`,
  ]);
  t.assert.deepStrictEqual(Object.keys(kept(service, probe)), [full.id]);
  // It is counted each time, for as long as it is too large; a service
  // that takes more is sent it.
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    tooLarge: 1,
  });
  t.assert.ok(asked.every((one) => !one.includes(over.id)));
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most + 1), {
    ...nothing,
    sent: 1,
  });
  t.assert.strictEqual(kept(service, probe)[over.id].length, most + 1);
  since();

  // Seven more files, three in the first project and four in the second:
  // four go now, three are left; then those three; then none.
  const more = [];
  for (const [number, project] of [
    probe,
    probe,
    probe,
    sweeps,
    sweeps,
    sweeps,
    sweeps,
  ].entries()) {
    more.push(
      // eslint-disable-next-line no-await-in-loop
      await add(t, ada, project, `Run_${number}.md`, `# Run ${number}\n`),
    );
  }

  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 4,
    left: 3,
  });
  t.assert.deepStrictEqual(
    since().filter((one) => one.startsWith("PUT")),
    more.slice(0, 4).map((one) => `PUT ${at(one.projectId, one.id)}`),
  );
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 3,
  });
  t.assert.deepStrictEqual(
    since().filter((one) => one.startsWith("PUT")),
    more.slice(4).map((one) => `PUT ${at(one.projectId, one.id)}`),
  );
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(
    Object.values(kept(service, sweeps)),
    [3, 4, 5, 6].map((number) => `# Run ${number}\n`),
  );
});

test("the hash of an artifact from before hashes were kept is worked out when its file is first sent, and noted", async (t) => {
  const {service, ada, noor, ids, everyone} = await shared(t);
  const [id] = ids;
  const text = "# From before\n";
  const paper = await add(t, ada, id, "Old_notes.md", text);
  const gone = await add(t, ada, id, "Gone.md", "# Gone\n");
  // As a library from before says them: no hash. The file of the second
  // is not on the computer any more.
  for (const one of [paper, gone]) {
    ada.store.notePaper(one.id, {sha256: ""});
  }

  await fs.rm(ada.store.paperPath(gone.id));
  everyone();
  t.assert.strictEqual(paperOf(noor, paper.id).sha256, "");
  const {ask, since, hashes} = asking(service, 11);
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(id)}`,
    `POST ${at(id, paper.id)}/copy`,
    `PUT ${at(id, paper.id)}`,
  ]);
  t.assert.deepStrictEqual(hashes, [sha256(text)]);
  t.assert.deepStrictEqual(
    [paperOf(ada, paper.id).sha256, paperOf(ada, gone.id).sha256],
    [sha256(text), ""],
  );
  // Everything else of the artifact is as it was.
  t.assert.deepStrictEqual(paperOf(ada, paper.id), {
    ...paper,
    sha256: sha256(text),
  });
  // The project's people are told the hash with the next bringing up to
  // date, and Noor's library has it.
  everyone();
  t.assert.strictEqual(paperOf(noor, paper.id).sha256, sha256(text));
  t.assert.strictEqual(
    service.projects.get(id).docs.get(`paper/${paper.id}`).body.sha256,
    sha256(text),
  );
});

test("a file on the service that is no artifact's of the project is left for an hour, and then taken away", async (t) => {
  const {service, ada, noor, ids, everyone} = await shared(t);
  const [id] = ids;
  const paper = await add(t, ada, id, "Sweep_report.md", "# The sweep\n");
  const large = await add(t, ada, id, "Large.md", "z".repeat(most + 1));
  everyone();
  const {ask, since} = asking(service, 11);
  await sendProjectFiles(ada.store, ask, most);
  // Someone's app sent the file of an artifact this computer has not heard
  // of yet, a moment ago; and another file was left there two hours ago.
  const [fresh, old] = [crypto.randomUUID(), crypto.randomUUID()];
  service.request(12, "PUT", at(id, fresh), Buffer.from("fresh"));
  service.request(12, "PUT", at(id, old), Buffer.from("old"));
  const files = () => service.projects.get(id).files;
  const now = Date.now() / 1000;
  files().get(old).updated = now - 7200;
  // The files of the project's artifacts are old as well, the one that is
  // too large to send among them (put there by a service that took it).
  service.request(11, "PUT", at(id, large.id), Buffer.from("there already"));
  files().get(paper.id).updated = now - 7200;
  files().get(large.id).updated = now - 7200;
  since();

  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    tooLarge: 1,
  });
  t.assert.deepStrictEqual(since(), [`GET ${at(id)}`, `DELETE ${at(id, old)}`]);
  t.assert.deepStrictEqual(
    Object.keys(kept(service, id)).toSorted(),
    [paper.id, large.id, fresh].toSorted(),
  );
  // Noor's computer, which has the artifacts listed and no file of them,
  // takes none of their files away either.
  const hers = asking(service, 12);
  await sendProjectFiles(noor.store, hers.ask, most);
  t.assert.deepStrictEqual(hers.asked, [`GET ${at(id)}`]);

  // Just short of an hour old it stays; older than an hour it goes.
  files().get(fresh).updated = Date.now() / 1000 - 3590;
  await sendProjectFiles(ada.store, ask, most);
  t.assert.ok(files().has(fresh));
  files().get(fresh).updated = Date.now() / 1000 - 3601;
  since();
  await sendProjectFiles(ada.store, ask, most);
  t.assert.deepStrictEqual(since(), [
    `GET ${at(id)}`,
    `DELETE ${at(id, fresh)}`,
  ]);
  t.assert.deepStrictEqual(
    Object.keys(kept(service, id)).toSorted(),
    [paper.id, large.id].toSorted(),
  );

  // The file of an artifact that was taken out of the project is such a
  // file from then on.
  ada.store.act({type: "paper-share", id: paper.id, projectId: id, on: false});
  await sendProjectFiles(ada.store, ask, most);
  t.assert.deepStrictEqual(Object.keys(kept(service, id)), [large.id]);

  // A service that does not say how old its files are has none taken away.
  service.request(12, "PUT", at(id, old), Buffer.from("old"));
  files().get(old).updated = now - 7200;
  const older = asking(service, 11, {
    seen: (method, pathname, said) =>
      method === "GET" && pathname === at(id)
        ? {
            ...said,
            json: {files: said.json.files.map(({updated: _, ...file}) => file)},
          }
        : said,
  });
  await sendProjectFiles(ada.store, older.ask, most);
  t.assert.deepStrictEqual(older.asked, [`GET ${at(id)}`]);
  t.assert.ok(files().has(old));
});

test("a service that does not list a project's files, or does not take a file, is said, and everything else goes on", async (t) => {
  const {service, ada, ids} = await shared(t, [
    "Probe study",
    "Sweeps",
    "Writing",
  ]);
  const [probe, sweeps, writing] = ids;
  const first = await add(t, ada, probe, "First.md", "# First\n");
  const second = await add(t, ada, probe, "Second.md", "# Second\n");
  const other = await add(t, ada, sweeps, "Other.md", "# Other\n");
  const before = ada.store.read();

  // The list of the first project fails: that is said, none of its files
  // is tried, and the second project's file goes all the same.
  let failing = (method, pathname) =>
    method === "GET" && pathname === at(probe) ? 500 : undefined;
  const {ask, since} = asking(service, 11, {
    answer: (method, pathname) => failing(method, pathname),
  });
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
    problem: "the service's files (500)",
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(probe)}`,
    `GET ${at(sweeps)}`,
    `POST ${at(sweeps, other.id)}/copy`,
    `PUT ${at(sweeps, other.id)}`,
    `GET ${at(writing)}`,
  ]);
  t.assert.deepStrictEqual(kept(service, sweeps), {[other.id]: "# Other\n"});
  t.assert.deepStrictEqual(kept(service, probe), {});

  // Of a project with no artifact in it, a list that fails is no problem
  // to speak of; a list that is no list is one where there are artifacts.
  failing = (method, pathname) =>
    method === "GET" && pathname === at(writing) ? 503 : undefined;
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 2,
  });
  since();
  const garbled = asking(service, 11, {
    seen: (method, pathname, said) =>
      pathname === at(sweeps) ? {...said, json: {files: "many"}} : said,
  });
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, garbled.ask, most),
    {...nothing, problem: "the service's files (200)"},
  );

  // A file that is not taken: that is said, the other project's file goes
  // all the same, and a stray file of the project is still taken away.
  const third = await add(t, ada, probe, "Third.md", "# Third\n");
  const fourth = await add(t, ada, sweeps, "Fourth.md", "# Fourth\n");
  const stray = crypto.randomUUID();
  service.request(11, "PUT", at(probe, stray), Buffer.from("stray"));
  service.projects.get(probe).files.get(stray).updated -= 7200;
  failing = (method, pathname) =>
    method === "PUT" && pathname === at(probe, third.id) ? 413 : undefined;
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
    problem: "a file was not taken (413)",
  });
  t.assert.deepStrictEqual(since(), [
    `GET ${at(probe)}`,
    `POST ${at(probe, third.id)}/copy`,
    `PUT ${at(probe, third.id)}`,
    `DELETE ${at(probe, stray)}`,
    `GET ${at(sweeps)}`,
    `POST ${at(sweeps, fourth.id)}/copy`,
    `PUT ${at(sweeps, fourth.id)}`,
    `GET ${at(writing)}`,
  ]);
  t.assert.deepStrictEqual(
    Object.keys(kept(service, probe)).toSorted(),
    [first.id, second.id].toSorted(),
  );
  // Nothing of the library is changed by any of it but the artifacts added.
  t.assert.deepStrictEqual(
    {...ada.store.read(), papers: ada.store.read().papers.slice(0, 3)},
    before,
  );
  // The next time the service takes it, it is there.
  failing = () => undefined;
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  t.assert.strictEqual(kept(service, probe)[third.id], "# Third\n");
});

test("the file of an artifact someone else shared is fetched and written to the library, and the artifact says that it is here", async (t) => {
  const {service, ada, noor, ids, everyone} = await shared(t);
  const [id] = ids;
  const text = "# The sweep\n\nWidths 16 to 4096.\n";
  const paper = await add(t, ada, id, "Sweep_report.md", text);
  // As an earlier version left it: its hash not known yet.
  ada.store.notePaper(paper.id, {sha256: ""});
  everyone();
  const {ask, since} = asking(service, 12);
  const where = noor.store.paperFile(paperOf(noor, paper.id));
  t.assert.strictEqual(
    where,
    path.join(noor.store.where(), "papers", `${paper.id}.md`),
  );
  const said =
    "Its file is not on Iliad's server yet. It is sent from the computer of whoever added it, while the app is open there.";

  // Before Ada's app has sent it, the service has no such file: that is
  // said, nothing is written, and the artifact is still not here.
  const before = noor.store.read();
  await t.assert.rejects(fetchPaperFile(noor.store, ask, paper.id), {
    name: "Error",
    message: said,
  });
  t.assert.deepStrictEqual(since(), [`GET ${at(id, paper.id)}`]);
  t.assert.deepStrictEqual(noor.store.read(), before);
  await t.assert.rejects(fs.access(where), /ENOENT/v);
  // A service that fails otherwise is said with what it answered.
  const failing = asking(service, 12, {answer: () => 502});
  await t.assert.rejects(fetchPaperFile(noor.store, failing.ask, paper.id), {
    message: "Its file could not be fetched (502).",
  });
  // What is no artifact of the library is not asked for.
  await t.assert.rejects(fetchPaperFile(noor.store, ask, crypto.randomUUID()), {
    message: "Artifact not found.",
  });
  t.assert.deepStrictEqual(since(), []);

  // Sent from Ada's computer, it is fetched: written where the library
  // keeps its files, and the artifact says that it is here, how large it
  // is and what its hash is.
  await sendProjectFiles(ada.store, asking(service, 11).ask, most);
  const after = await fetchPaperFile(noor.store, ask, paper.id);
  t.assert.deepStrictEqual(since(), [`GET ${at(id, paper.id)}`]);
  t.assert.strictEqual(await fs.readFile(where, "utf8"), text);
  t.assert.deepStrictEqual(noor.store.read(), after);
  t.assert.deepStrictEqual(paperOf(noor, paper.id), {
    ...before.papers[0],
    here: true,
    size: text.length,
    sha256: sha256(text),
  });
  t.assert.strictEqual(paperOf(noor, paper.id).origin, "shared");
  // Nothing is left beside it, and it opens as any artifact's file does.
  t.assert.deepStrictEqual(
    await fs.readdir(path.join(noor.store.where(), "papers")),
    [`${paper.id}.md`],
  );
  t.assert.strictEqual(noor.store.paperPath(paper.id), where);
  t.assert.match(noor.store.viewUrl(paper.id), /^file:\/\/.*\.md$/v);

  // Asked again, the file is there: the library is handed back as it is,
  // and the service is not asked.
  t.assert.deepStrictEqual(
    await fetchPaperFile(noor.store, ask, paper.id),
    after,
  );
  // On the computer of whoever added it, the same.
  const hers = ada.store.read();
  t.assert.deepStrictEqual(
    await fetchPaperFile(ada.store, asking(service, 11).ask, paper.id),
    hers,
  );
  // A file that is there for an artifact that does not say so yet (the app
  // was closed between the two): it says so now, without asking.
  noor.store.notePaper(paper.id, {here: false});
  const noted = await fetchPaperFile(noor.store, ask, paper.id);
  t.assert.strictEqual(
    noted.papers.find((one) => one.id === paper.id).here,
    true,
  );
  t.assert.deepStrictEqual(noor.store.read(), noted);
  t.assert.deepStrictEqual(since(), []);
});

test("the file of an artifact that is in several projects is asked for in each, until one has it", async (t) => {
  const {service, ada, noor, ids, everyone} = await shared(t, [
    "Probe study",
    "Sweeps",
    "Writing",
  ]);
  const text = "# The sweep\n";
  const paper = await add(t, ada, ids[0], "Sweep_report.md", text);
  for (const projectId of ids.slice(1)) {
    ada.store.act({type: "paper-share", id: paper.id, projectId, on: true});
  }

  everyone();
  // Noor has it once, in all three; only the last has its file so far.
  const hers = paperOf(noor, paper.id);
  t.assert.deepStrictEqual(
    [hers.projectId, hers.shares],
    [ids[0], ids.slice(1)],
  );
  service.request(11, "PUT", at(ids[2], paper.id), Buffer.from(text));
  const {ask, asked} = asking(service, 12);
  await fetchPaperFile(noor.store, ask, paper.id);
  t.assert.deepStrictEqual(
    asked,
    ids.map((id) => `GET ${at(id, paper.id)}`),
  );
  t.assert.strictEqual(
    await fs.readFile(noor.store.paperPath(paper.id), "utf8"),
    text,
  );
  t.assert.strictEqual(paperOf(noor, paper.id).here, true);

  // In none of them: each is asked, and it is said that it is not there.
  const other = await add(t, ada, ids[0], "Other.md", "# Other\n");
  ada.store.act({
    type: "paper-share",
    id: other.id,
    projectId: ids[1],
    on: true,
  });
  everyone();
  asked.length = 0;
  await t.assert.rejects(
    fetchPaperFile(noor.store, ask, other.id),
    /^Error: Its file is not on Iliad's server yet\. /v,
  );
  t.assert.deepStrictEqual(asked, [
    `GET ${at(ids[0], other.id)}`,
    `GET ${at(ids[1], other.id)}`,
  ]);
  t.assert.strictEqual(paperOf(noor, other.id).here, false);
});

test("from one computer to another: an artifact is shared, its file sent, its document applied, its file fetched, and the bytes are the same", async (t) => {
  const {service, ada, noor, ids, everyone} = await shared(t);
  const [id] = ids;
  // A file that is no text: every byte there is, twice.
  const bytes = Buffer.from(
    Array.from({length: 512}, (_, number) => number % 256),
  );
  // Ada adds it in no project, then shares it in the project.
  const paper = await add(t, ada, null, "Figure_1.png", bytes);
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, asking(service, 11).ask, most),
    nothing,
  );
  ada.store.act({type: "paper-share", id: paper.id, projectId: id, on: true});
  t.assert.strictEqual(sync(service, ada, id), 0);
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, asking(service, 11).ask, most),
    {...nothing, sent: 1},
  );

  // Noor's computer is brought up to date: the artifact is listed, with
  // what Ada's says of it, and its file is on the service.
  t.assert.deepStrictEqual(noor.store.read().papers, []);
  t.assert.strictEqual(sync(service, noor, id), 0);
  t.assert.deepStrictEqual(noor.store.read().papers, [
    {...paper, projectId: id, here: false, origin: "shared"},
  ]);
  const hers = asking(service, 12);
  t.assert.deepStrictEqual(
    await sendProjectFiles(noor.store, hers.ask, most),
    nothing,
  );
  // She opens it: fetched, it is the same bytes, under the same hash.
  await fetchPaperFile(noor.store, hers.ask, paper.id);
  const fetched = await fs.readFile(noor.store.paperPath(paper.id));
  t.assert.ok(fetched.equals(bytes));
  t.assert.ok(fetched.equals(await fs.readFile(ada.store.paperPath(paper.id))));
  t.assert.deepStrictEqual(noor.store.read().papers, [
    {...paper, projectId: id, here: true, origin: "shared"},
  ]);
  t.assert.strictEqual(paper.sha256, sha256(bytes));

  // Having it changes nothing for anyone else: nothing of the project is
  // left to send from either computer, and no file goes anywhere again.
  hers.since();
  everyone();
  t.assert.deepStrictEqual(
    await sendProjectFiles(noor.store, hers.ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(hers.since(), [`GET ${at(id)}`]);
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, asking(service, 11).ask, most),
    nothing,
  );
  t.assert.deepStrictEqual(paperOf(ada, paper.id), {...paper, projectId: id});

  // Ada takes it out of the project: it leaves Noor's library, and the
  // file she fetched her computer; Ada's own is where it was.
  const copy = noor.store.paperPath(paper.id);
  ada.store.act({type: "paper-share", id: paper.id, projectId: id, on: false});
  everyone();
  t.assert.deepStrictEqual(noor.store.read().papers, []);
  await t.assert.rejects(fs.access(copy), /ENOENT/v);
  t.assert.ok((await fs.readFile(ada.store.paperPath(paper.id))).equals(bytes));
});

// The stand-in behind a real address, for `filesAsk`: what the app's own
// asking makes of the service's answers. `seen` lists the requests as they
// arrived.
async function served(t, service, user) {
  const seen = [];
  const server = http.createServer(async (request, response) => {
    const pieces = [];
    for await (const piece of request) {
      pieces.push(piece);
    }

    const raw = Buffer.concat(pieces);
    const type = request.headers["content-type"] ?? "";
    seen.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      type,
      bytes: raw.length,
    });
    const got = service.request(
      user,
      request.method,
      request.url,
      raw.length === 0
        ? undefined
        : type.includes("json")
          ? JSON.parse(raw.toString())
          : raw,
    );
    if (got.bytes) {
      response.writeHead(got.status, {
        "Content-Type": "application/octet-stream",
      });
      response.end(got.bytes);
    } else {
      response.writeHead(got.status, {"Content-Type": "application/json"});
      response.end(JSON.stringify(got.body));
    }
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.close();
  });
  return {base: `http://127.0.0.1:${server.address().port}`, seen};
}

test("the service is asked over HTTP as whoever is signed in: what is JSON comes back as that, a file as its bytes", async (t) => {
  const {service, ada, noor, ids, everyone} = await shared(t);
  const [id] = ids;
  const bytes = Buffer.from([0, 255, 10, 13, 0x7b, 0x7d, 128, 200]);
  const paper = await add(t, ada, id, "Figure_1.png", bytes);
  // A file that is JSON itself is still a file.
  const data = await add(t, ada, id, "Runs.json", '{"runs": [1, 2, 3]}');
  everyone();
  const mine = await served(t, service, 11);
  const ask = filesAsk(mine.base, "ada's token");

  // The list is JSON, with a status; so is what a copy and a file sent
  // are answered with, and a refusal.
  t.assert.deepStrictEqual(await ask("GET", at(id)), {
    status: 200,
    json: {files: []},
  });
  const copied = await ask("POST", `${at(id, paper.id)}/copy`, {
    sha256: paper.sha256,
  });
  t.assert.deepStrictEqual(
    [copied.status, copied.json],
    [404, {detail: "no file with this hash in a project of yours"}],
  );
  t.assert.deepStrictEqual(await ask("PUT", at(id, paper.id), bytes), {
    status: 200,
    json: {id: paper.id, size: bytes.length},
  });
  t.assert.ok(service.projects.get(id).files.get(paper.id).bytes.equals(bytes));
  t.assert.deepStrictEqual(await ask("GET", at(id, crypto.randomUUID())), {
    status: 404,
    json: {detail: "no such file in this project"},
  });
  // Every request says who asks, and what kind of thing it carries.
  t.assert.deepStrictEqual(
    mine.seen.map((one) => [
      one.method,
      one.authorization,
      one.type,
      one.bytes,
    ]),
    [
      ["GET", "Bearer ada's token", "", 0],
      ["POST", "Bearer ada's token", "application/json", 77],
      ["PUT", "Bearer ada's token", "application/octet-stream", 8],
      ["GET", "Bearer ada's token", "", 0],
    ],
  );
  // A file comes back as its bytes, with a status and nothing else.
  const got = await ask("GET", at(id, paper.id));
  t.assert.deepStrictEqual(Object.keys(got).toSorted(), ["bytes", "status"]);
  t.assert.ok(got.status === 200 && got.bytes.equals(bytes));

  // The whole of it over HTTP: Ada's app sends what is left, Noor's
  // fetches both files, and each is what Ada has.
  t.assert.deepStrictEqual(await sendProjectFiles(ada.store, ask, most), {
    ...nothing,
    sent: 1,
  });
  const hers = filesAsk((await served(t, service, 12)).base, "noor's token");
  for (const one of [paper, data]) {
    // eslint-disable-next-line no-await-in-loop
    await fetchPaperFile(noor.store, hers, one.id);
    t.assert.ok(
      // eslint-disable-next-line no-await-in-loop
      (await fs.readFile(noor.store.paperPath(one.id))).equals(
        // eslint-disable-next-line no-await-in-loop
        await fs.readFile(ada.store.paperPath(one.id)),
      ),
      one.title,
    );
    t.assert.deepStrictEqual(
      [paperOf(noor, one.id).here, paperOf(noor, one.id).sha256],
      [true, one.sha256],
    );
  }

  // Someone who is not in the project is told there is no such thing.
  const sams = filesAsk((await served(t, service, 13)).base, "sam's token");
  t.assert.strictEqual((await sams("GET", at(id, paper.id))).status, 404);
  t.assert.strictEqual((await sams("GET", at(id))).status, 404);
});

test("with what was settled remembered, the service is asked about a project again only when what is here changed, or after ten minutes", async (t) => {
  const {service, ada, ids, everyone} = await shared(t);
  const [id] = ids;
  const paper = await add(t, ada, id, "Sweep_report.md", "# The sweep\n");
  everyone();
  const {ask, since} = asking(service, 11);
  const settled = new Map();
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most, settled),
    {...nothing, sent: 1},
  );
  t.assert.strictEqual(since().length, 3);
  // Nothing changed here: nothing is asked, however often.
  for (let again = 0; again < 3; again++) {
    t.assert.deepStrictEqual(
      // eslint-disable-next-line no-await-in-loop
      await sendProjectFiles(ada.store, ask, most, settled),
      nothing,
    );
  }

  t.assert.deepStrictEqual(since(), []);
  // One more artifact in the project: asked again, and only it is sent.
  const second = await add(t, ada, id, "Notes.md", "# Notes\n");
  everyone();
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most, settled),
    {...nothing, sent: 1},
  );
  t.assert.deepStrictEqual(since(), [
    `GET ${at(id)}`,
    `POST ${at(id, second.id)}/copy`,
    `PUT ${at(id, second.id)}`,
  ]);
  // Too large a file is said each time, asked or not.
  const large = await add(t, ada, id, "Large.md", "x".repeat(most + 1));
  everyone();
  for (let again = 0; again < 2; again++) {
    t.assert.deepStrictEqual(
      // eslint-disable-next-line no-await-in-loop
      await sendProjectFiles(ada.store, ask, most, settled),
      {...nothing, tooLarge: 1},
    );
  }

  t.assert.deepStrictEqual(since(), [`GET ${at(id)}`]);
  t.assert.deepStrictEqual(
    Object.keys(kept(service, id)).toSorted(),
    [paper.id, second.id].toSorted(),
  );
  t.assert.ok(!(large.id in kept(service, id)));
  // Ten minutes on it is asked again, which is when strays are looked for.
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  t.mock.timers.tick(11 * 60_000);
  t.assert.deepStrictEqual(
    await sendProjectFiles(ada.store, ask, most, settled),
    {...nothing, tooLarge: 1},
  );
  t.assert.deepStrictEqual(since(), [`GET ${at(id)}`]);
  // A round that could not finish is not remembered as settled.
  t.mock.timers.reset();
  const failing = asking(service, 11, {
    answer: (method) => (method === "PUT" ? 500 : undefined),
  });
  await add(t, ada, id, "More.md", "# More\n");
  everyone();
  const unsettled = new Map();
  t.assert.match(
    (await sendProjectFiles(ada.store, failing.ask, most, unsettled)).problem,
    /a file was not taken \(500\)/v,
  );
  t.assert.strictEqual(unsettled.size, 0);
});
