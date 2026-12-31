#!/usr/bin/env node
// A stand-in for the one part of Muse's compose API that drafts what
// follows from a meeting (development.md, "The follow-up of a meeting"),
// for trying the app's side without Muse: it answers like the real one is
// meant to, with cards made up from the request itself, not by a model.
//
//   node tools/muse-follow-up-stand-in.mjs [port]      (8393 unless given)
//   ZULIP_OVERLAY_MUSE=http://127.0.0.1:8393 pnpm start
//
// It listens on this computer only, checks no sign-in and keeps nothing.

import http from "node:http";
import process from "node:process";

const port = Number(process.argv[2] ?? 8393);
const requests = new Map();

// What a model would propose, made from the request alone: something
// agreed on the first question of the agenda, a to-do for the first two
// people, an answer to the last question, a meeting a week on and a
// summary. `source` quotes the first lines of the notes.
function cards(request) {
  const lines = String(request.notes ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const quote = (at) =>
    (lines[at % Math.max(lines.length, 1)] ?? "").slice(0, 200);
  const {agenda = [], people: inIt = []} = request.meeting ?? {};
  const people = request.people ?? [];
  const day = new Date(`${request.today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 7);
  return [
    ...agenda.slice(0, 1).map((item) => ({
      kind: "outcome",
      question: item.id,
      text: `Agreed as the notes say: ${quote(0)}`,
      source: quote(0),
    })),
    ...people.slice(0, 2).map((name, at) => ({
      kind: "todo",
      text: `Follow up on: ${quote(at + 1)}`.slice(0, 200),
      owner: name,
      source: quote(at + 1),
    })),
    ...agenda.slice(-1).map((item) => ({
      kind: "answer",
      question: item.id,
      text: `The meeting's answer, in the notes' words: ${quote(2)}`,
      source: quote(2),
    })),
    {
      kind: "meeting",
      title: `Follow-up: ${request.meeting?.title ?? "meeting"}`,
      date: day.toISOString().slice(0, 10),
      time: request.meeting?.time ?? "15:00",
      questions: agenda.map((item) => item.id),
      people: inIt.slice(0, 4),
      source: quote(3),
    },
    {
      kind: "post",
      text: `**After the meeting** (${request.meeting?.title ?? ""})\n${lines
        .slice(0, 4)
        .map((line) => `- ${line}`)
        .join("\n")}`,
      source: "",
    },
  ];
}

http
  .createServer((request, response) => {
    const send = (status, body) => {
      response.writeHead(status, {"Content-Type": "application/json"});
      response.end(JSON.stringify(body));
    };

    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      const {pathname} = new URL(request.url ?? "/", "http://stand-in");
      if (request.method === "POST" && pathname === "/follow-up") {
        let asked;
        try {
          asked = JSON.parse(text);
        } catch {
          send(422, {detail: "the request is not JSON"});
          return;
        }

        if (asked.version !== 1 || typeof asked.notes !== "string") {
          send(422, {detail: "not a follow-up request of version 1"});
          return;
        }

        const id = `stand-in-${requests.size + 1}`;
        requests.set(id, {asked, looks: 0});
        console.log(
          `follow-up ${id}: ${asked.notes.length} characters of notes`,
        );
        send(202, {id, status: "queued"});
        return;
      }

      const found = /^\/requests\/([\w\-]+)$/v.exec(pathname);
      const kept = found ? requests.get(found[1]) : undefined;
      if (request.method === "GET" && kept) {
        kept.looks += 1;
        // Running at the first look, done at the second.
        send(
          200,
          kept.looks < 2
            ? {status: "running"}
            : {status: "done", cards: cards(kept.asked)},
        );
        return;
      }

      send(404, {detail: "the stand-in only drafts follow-ups"});
    });
  })
  .listen(port, "127.0.0.1", () => {
    console.log(`Stand-in for Muse's follow-up on http://127.0.0.1:${port}`);
  });
