// Drives the SRI page in a stand-in document (jsdom) against a real store in
// a temporary directory. Electron's renderer modules are replaced by small
// stand-ins; nothing here needs the app, a window or a Zulip account.
import fs from "node:fs/promises";
import {registerHooks} from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {setImmediate, setTimeout as wait} from "node:timers/promises";

import {JSDOM} from "jsdom";

import {followPost, museSignInRefused} from "../app/common/sri-follow.ts";
import {
  addDays,
  emptyLibrary,
  localZone,
  paperProjects,
  planName,
  planTemplate,
  seriesOf,
  sriOneManager,
  toDay,
  zonePlace,
  zonedMoment,
} from "../app/common/sri.ts";
import {
  cancelPlanEvent,
  cancelSeriesEvent,
  sendPlanEvent,
  sendSeriesEvent,
} from "../app/main/sri-plan-events.ts";
import {SriAccounts} from "../app/main/sri-accounts.ts";
import {fetchPaperFile, sendProjectFiles} from "../app/main/sri-files.ts";
import {SriShare} from "../app/main/sri-share.ts";
import {SriStore} from "../app/main/sri-store.ts";

import {run as runSri} from "../sri-cli/src/main.ts";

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
        url: "data:text/javascript,export const ipcRenderer = {invoke: (...args) => globalThis.sriTestInvoke(...args), send: (...args) => globalThis.sriTestSend(...args), on: (...args) => globalThis.sriTestOn(...args)};",
        shortCircuit: true,
      };
    }

    return nextResolve(specifier, context);
  },
});

const {SriWorkspace, mountSri} =
  await import("../app/renderer/js/pages/sri.ts");
const {foldSections, foldedAtFirst, followSources, panels, projectColor} =
  await import("../app/renderer/js/pages/sri-views.ts");
const {
  zulipChannelMembers,
  zulipChannelPeople,
  zulipColors,
  zulipCreateChannel,
  zulipDirect,
  zulipMuse,
  zulipPeople,
  zulipPost,
  zulipSchedule,
  zulipScheduled,
  zulipScript,
  zulipTopics,
  zulipUnschedule,
  zulipUpload,
} = await import("../app/renderer/js/pages/sri-zulip.ts");

// What the page does by itself every quarter of a minute is run by a timer
// that no test waits for. The timer is caught as the page sets it, so that
// a test can let a quarter minute pass by hand. The tests run for about as
// long as a minute of that timer's is: a test that counts what the page
// does in one holds the timer still meanwhile, so that only the quarter
// minutes it lets pass by hand are any.
const quarterMinutes = [];
let quarterMinutesHeld = false;
const setIntervalOfNode = globalThis.setInterval;
globalThis.setInterval = (run, every, ...rest) => {
  if (every === 15_000) {
    quarterMinutes.push(run);
    return setIntervalOfNode(
      (...handed) => {
        if (!quarterMinutesHeld) {
          run(...handed);
        }
      },
      every,
      ...rest,
    );
  }

  return setIntervalOfNode(run, every, ...rest);
};

// One page, one library; each test below carries on from the one before.
const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sri-ui-test-"));
const dom = new JSDOM('<div id="content">Zulip stays here</div>', {
  url: "https://local.invalid",
});
const {document} = dom.window;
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

// What jsdom leaves out.
dom.window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};

dom.window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
  this.dispatchEvent(new dom.window.Event("close"));
};

dom.window.Element.prototype.scrollIntoView = () => undefined;

// Highlights laid over the page: kept here as the ranges they are made of.
dom.window.Highlight = class {
  priority = 0;

  constructor(...ranges) {
    this.ranges = ranges;
  }
};

dom.window.CSS = {highlights: new Map()};

const store = new SriStore(path.join(directory, "library"));
const share = new SriShare(store);
// Whose library it is, as the main process keeps it; and what it was told.
const accounts = new SriAccounts(path.join(directory, "library"));
const accountsTold = [];
// A sprint and an event of the person's own, for the bar to count down to:
// a new library has neither.
store.act({
  type: "save-sprint",
  sprint: {
    label: "the sprint",
    start: toDay(addDays(new Date(), -5)),
    end: toDay(addDays(new Date(), 23)),
  },
});
store.act({
  type: "save-event",
  id: null,
  label: "Group retreat",
  date: toDay(addDays(new Date(), 10)),
  end: toDay(addDays(new Date(), 12)),
  place: "",
  detail: "",
});
const paper = path.join(directory, "Attention_notes.md");
await fs.writeFile(paper, "# Attention\nResearch notes.");
// What SRI asked to have run in the Zulip page, and what comes back for
// it: nothing, as when no Zulip page is open, until a test says otherwise.
const zulipAsked = [];
let zulipSays = () => undefined;
// What the overlay service answers when SRI asks it something through the
// Zulip page: nothing, as with no Zulip page open, until a test says.
let serviceSays = () => undefined;
// Who Zulip says is signed in: nothing, as with no Zulip page open, until a
// test says.
let meSays = () => undefined;
// What Muse's compose API answers when SRI asks it something through the
// Zulip page, and what it was asked: nothing, as with no Zulip page open,
// until a test says.
const museAsked = [];
let museSays = () => undefined;
// Google Calendar as the main process would reach it: what it was asked,
// and why it refuses, if it does.
const calendarAsked = [];
const calendarEvents = []; // When each was, and in which zone
const calendarTexts = []; // What each says below its name
const calendarTold = []; // Whom Google was to tell of each: "all" or "none"
// The events that repeat, by id: the rule of each and when it starts.
const calendarSeries = new Map();
let calendarRefuses = "";
// What is in the person's own Google Calendar in the weeks ahead, as the
// main process lists it for making meetings of: nothing, until a test says.
// And how often that was read, which asks nothing of anyone.
const calendarUpcoming = [];
let calendarRead = 0;
const calendar = {
  account: async () => "ada@iliad.ac",
  async saveEvent(event, tell = "all") {
    if (calendarRefuses !== "") {
      throw new Error(calendarRefuses);
    }

    calendarAsked.push(["save", event.id, event.title, event.attendees]);
    calendarEvents.push({start: event.start.toISOString(), zone: event.zone});
    calendarTexts.push(event.description);
    calendarTold.push(tell);
    // A new event is "event1", or "series1" if it repeats; one that is
    // changed stays the event it is.
    const id =
      event.id ?? (event.recurrence === undefined ? "event1" : "series1");
    if (event.id === null && event.recurrence !== undefined) {
      calendarSeries.set(id, {rule: event.recurrence[0], start: event.start});
    }

    return {
      id,
      url: `https://calendar.google.com/event?eid=${id}`,
      meet: event.id === null ? "https://meet.google.com/abc-defg-hij" : "",
    };
  },
  // The occurrences of an event that repeats: one every so many weeks from
  // its start, as many as its rule says, each on its day in `zone`.
  async instances(id, zone) {
    if (calendarRefuses !== "") {
      throw new Error(calendarRefuses);
    }

    calendarAsked.push(["instances", id]);
    const {rule, start} = calendarSeries.get(id);
    const every = Number(/INTERVAL=(?<weeks>\d+)/v.exec(rule).groups.weeks);
    const count = Number(/COUNT=(?<times>\d+)/v.exec(rule).groups.times);
    return Array.from({length: count}, (_, at) => ({
      id: `${id}_${at + 1}`,
      url: `https://calendar.google.com/event?eid=${id}_${at + 1}`,
      meet: "https://meet.google.com/abc-defg-hij",
      slot: new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(start.getTime() + at * every * 7 * 86_400_000)),
    }));
  },
  async cancelEvent(id, tell = "all") {
    if (calendarRefuses !== "") {
      throw new Error(calendarRefuses);
    }

    calendarAsked.push(["cancel", id]);
    calendarTold.push(tell);
  },
};
// Every change the page asked the main process to make to the library, as
// it was sent.
const actionsSent = [];
// The steps of bringing up to date that the page asked the main process
// for, each with the project (or the library's own place) it was about.
const shareSteps = [];
// What the main process was asked to do with a meeting's event: the meeting
// and what ("send", "cancel", "send-series", "cancel-series").
const planEventAsked = [];
// Whether a dialog stood open on the page each time that was asked.
const planEventBehindDialog = [];
// What the main process was asked to do with the files of shared artifacts:
// "send" with the sign-in and the largest file the service takes, "fetch"
// with the sign-in and the artifact. And what it then asked of the service.
const filesAsked = [];
// The status the service answers a request for a file with, where a test
// has it refuse; undefined: it answers as it does.
let filesRefused;
const filesAsk = async (method, pathname, body) => {
  if (filesRefused !== undefined) {
    return {status: filesRefused};
  }

  // (The stand-in for the service is made further down.)
  const answer = overlay.request(11, method, pathname, body);
  return {status: answer.status, json: answer.body, bytes: answer.bytes};
};

const opened = [];
const openedLinks = []; // Pages elsewhere SRI asked the browser to open
const shownThreads = []; // Conversations SRI asked the window to show
const copied = []; // Text sent to the clipboard
// The meetings as the main process would report them: kept on this
// computer, with Google connected or not.
const meetingsAsked = [];
let googleConnected = false;
// Whether the sign-in to Google may use the calendar, as the main process
// says it: nothing (which is taken as yes) until a test says otherwise.
let calendarSays;
// What else meetings need, as the main process would find it, and what
// Codex is found to be when it is looked for again.
const meetingsSetup = {client: "own", codex: "ready"};
let codexAfterCheck = "ready";
// Whether the person picks the Google client file when asked for it.
let clientPicked = true;
let waitingReady = true; // What the overview is told
const heard = {}; // What the page listens for from the main process
// Three meetings as they would be listed, and the notes of the first.
const unknown = {value: null, by: null, reason: ""};
const meetingList = [
  {
    id: "records/a/transcripts/1",
    title: "Features of tree tensor networks",
    start: "2026-11-04T14:00:00Z",
    status: "prepared",
    participants: ["Ada", "Noor"],
    research: {value: true, by: "model", reason: "Mostly results."},
    problem: "",
  },
  {
    id: "records/b/transcripts/2",
    title: "Budget for the retreat",
    start: "2026-11-03T10:00:00Z",
    status: "prepared",
    participants: ["Ada"],
    research: unknown,
    problem: "",
  },
  {
    id: "records/c/transcripts/3",
    title: "An older call",
    start: "2026-10-01T10:00:00Z",
    status: "published",
    participants: [],
    research: unknown,
    problem: "",
  },
];
const meetingNotes = {
  id: "records/a/transcripts/1",
  summary: [
    "> **Draft — awaiting review.**",
    "",
    "# Features",
    "",
    "**Decisions**",
    "- Test the second feature.",
    "  - with **whitened** inputs",
    "",
    // A table, spaced unevenly as models and people write them.
    "| Owner | Task | Due |",
    "|:--|---|--:|",
    "| Ada   | Rerun the **sweep** |  |",
    String.raw`| Noor | a \| b | Friday |`,
    "",
    "## Open",
    "An unbalanced ** mark stays as it is.",
  ].join("\n"),
  digest: "d1",
  shared: true,
  draft: true,
  approved: false,
  approvable: true,
  reason: "",
  reviewer: "Ada Park",
  locked: false,
  censored: [
    {
      id: 1,
      quote: "the offer",
      category: "hiring",
      whole: false,
      removed: true,
    },
  ],
  driveUrl: null,
  sriUrl: null,
  artifactId: null,
  longer: false,
  brief: null,
  briefStale: false,
  briefing: false,
  briefEdited: false,
};
// What was said in it, as said and as shared.
const said = [
  "# Features of tree tensor networks",
  "",
  "- Date: 2026-11-04 14:00 UTC",
  "",
  "**Ada** [0:00:05]: We should talk about the offer before the sweep.",
  "",
  "**Noor** [0:00:19]: The second feature looks real, and Sam agrees.",
  "",
].join("\n");
const meetingCalls = [];
let longNotes = ""; // A meeting's notes as they were before being shortened
// Where a transcript is saved; null as when no file was picked.
let savedTo = "/home/ada/Downloads/2026-11-04 Features.md";
const readerAsked = []; // What an artifact's own page was asked to find
// The artifacts whose files were asked for, to be put in Zulip.
const paperDataAsked = [];
// What was said, without what is censored.
const sharedTranscript = () => {
  let shown = said;
  for (const flag of meetingNotes.censored) {
    if (flag.removed) {
      shown = shown.replaceAll(flag.quote, () => `[removed: ${flag.category}]`);
    }
  }

  return shown;
};

// Every change to the notes gives them a new version.
const changedNotes = (changes) => {
  Object.assign(meetingNotes, changes, {
    digest: `d${Number(meetingNotes.digest.slice(1)) + 1}`,
  });
  return structuredClone(meetingNotes);
};

Object.defineProperties(globalThis, {
  sriTestOn: {
    value(channel, listener) {
      heard[channel] = listener;
    },
  },
  sriTestSend: {
    value(channel, text) {
      if (channel === "copy-text") {
        copied.push(text);
      }
    },
  },
  sriTestInvoke: {
    async value(channel, argument, ...rest) {
      const [projectId] = rest;
      switch (channel) {
        case "sri-read": {
          return store.signedOut() ? emptyLibrary() : store.seedSchedule();
        }

        case "sri-action": {
          actionsSent.push(argument);
          return store.act(argument);
        }

        case "sri-import": {
          return store.importFiles([paper], projectId, rest[1] ?? false);
        }

        case "sri-open": {
          opened.push(argument);
          return store.markOpened(argument);
        }

        case "sri-view": {
          return store.viewUrl(argument) ?? null;
        }

        case "sri-open-link": {
          openedLinks.push(argument);
          return undefined;
        }

        case "sri-meetings-open": {
          meetingsAsked.push(argument);
          switch (argument) {
            // One sign-in: the file is asked for where the app has none,
            // and the person picks it or does not.
            case "sign-in": {
              if (meetingsSetup.client === "missing" && !clientPicked) {
                break;
              }

              if (meetingsSetup.client === "missing") {
                meetingsSetup.client = "own";
              }

              googleConnected = true;
              // Signed in to once more, Google is asked for the calendar
              // too, and gives it.
              if (calendarSays === false) {
                calendarSays = true;
              }

              break;
            }

            case "connect": {
              googleConnected = true;
              break;
            }

            case "disconnect": {
              googleConnected = false;
              break;
            }

            case "client": {
              meetingsSetup.client = "own";
              break;
            }

            case "codex": {
              meetingsSetup.codex = codexAfterCheck;
              break;
            }

            default: {
              break;
            }
          }

          return {
            state: "ready",
            connected: googleConnected,
            ...(calendarSays !== undefined && {calendar: calendarSays}),
            account: googleConnected ? "ada@iliad.ac" : "",
            meetings: structuredClone(meetingList),
            problem: "",
            setup: {...meetingsSetup},
          };
        }

        case "sri-meeting-notes": {
          meetingCalls.push(["notes", argument]);
          if (argument !== meetingNotes.id) {
            throw new Error("Meeting not found.");
          }

          return structuredClone(meetingNotes);
        }

        case "sri-meeting-download": {
          const [what] = rest;
          meetingCalls.push(["download", argument, what]);
          return savedTo;
        }

        case "sri-meeting-rewrite": {
          const [digest] = rest;
          meetingCalls.push(["rewrite", argument, digest]);
          if (digest !== meetingNotes.digest) {
            throw new Error("This version changed. Open the meeting again.");
          }

          if (!meetingNotes.longer) {
            longNotes = meetingNotes.summary;
          }

          return changedNotes({
            summary:
              "# Features of tree tensor networks\n\n## In short\n\nWritten again from the transcript, in full sentences.\n\n## Discussion\n\n- **Plots** were shown and talked through.\n",
            approved: false,
            longer: true,
          });
        }

        case "sri-meeting-search": {
          meetingCalls.push(["search", argument]);
          return argument.includes("nothing")
            ? []
            : [
                {
                  id: "records/a/transcripts/1",
                  side: "transcript",
                  find: "sweep",
                  line: "Ada [0:00:05]: We should talk about the offer before the sweep.",
                  counts: {brief: 0, notes: 1, transcript: 2},
                },
                {
                  id: "records/c/transcripts/3",
                  side: "brief",
                  find: "sweep",
                  line: "",
                  counts: {brief: 0, notes: 0, transcript: 0},
                },
              ];
        }

        case "sri-meeting-transcript": {
          meetingCalls.push(["transcript", argument]);
          return {
            id: argument,
            original: said,
            shared: sharedTranscript(),
          };
        }

        case "sri-meeting-save": {
          const [digest, summary] = rest;
          meetingCalls.push(["save", argument, digest, summary]);
          if (digest !== meetingNotes.digest) {
            throw new Error("This version changed. Open the meeting again.");
          }

          return changedNotes({summary: `${summary}\n`, approved: false});
        }

        case "sri-meeting-brief-save": {
          const [brief] = rest;
          meetingCalls.push(["brief-save", argument, brief]);
          Object.assign(meetingNotes, {brief, briefEdited: true});
          return structuredClone(meetingNotes);
        }

        case "sri-meeting-brief": {
          meetingCalls.push(["brief", argument]);
          meetingNotes.briefing = true;
          return structuredClone(meetingNotes);
        }

        case "sri-meeting-shorten": {
          const [digest, back] = rest;
          meetingCalls.push(["shorten", argument, digest, back]);
          if (digest !== meetingNotes.digest) {
            throw new Error("This version changed. Open the meeting again.");
          }

          if (back) {
            return changedNotes({summary: longNotes, longer: false});
          }

          longNotes = meetingNotes.summary;
          return changedNotes({
            summary:
              "# Features of tree tensor networks\n\n## In short\n\nThe second feature is tested.\n\n## Discussion\n\n- **Plots** were shown.\n",
            approved: false,
            longer: true,
          });
        }

        case "sri-meeting-censor": {
          const [digest, change] = rest;
          meetingCalls.push(["censor", argument, digest, change]);
          if (digest !== meetingNotes.digest) {
            throw new Error("This version changed. Open the meeting again.");
          }

          return changedNotes({
            draft: false,
            approved: false,
            censored:
              "quote" in change
                ? [
                    ...meetingNotes.censored,
                    {
                      id: meetingNotes.censored.length + 1,
                      quote: change.quote,
                      category: "other-sensitive",
                      whole: false,
                      removed: true,
                    },
                  ]
                : meetingNotes.censored.map((flag) =>
                    flag.id === change.flag
                      ? {...flag, removed: change.removed}
                      : flag,
                  ),
          });
        }

        case "sri-meeting-approve": {
          const [digest, reviewer] = rest;
          meetingCalls.push(["approve", argument, digest, reviewer]);
          return changedNotes({draft: false, approved: true, reviewer});
        }

        case "sri-meeting-publish": {
          const [digest, to] = rest;
          meetingCalls.push(["publish", argument, digest, to]);
          meetingList.find((meeting) => meeting.id === argument).status =
            "published";
          return changedNotes(
            to === "drive"
              ? {
                  locked: true,
                  driveUrl: "https://docs.google.com/document/d/abc/edit",
                }
              : {
                  locked: true,
                  artifactId: store.addDocument(
                    "Features of tree tensor networks, 2026-11-04",
                    "# Features\n",
                    "meeting",
                  ),
                },
          );
        }

        case "sri-reader-find": {
          readerAsked.push([argument, ...rest]);
          return undefined;
        }

        case "sri-meeting-retry": {
          meetingCalls.push(["retry", argument]);
          Object.assign(
            meetingList.find((meeting) => meeting.id === argument),
            {status: "preparing", problem: ""},
          );
          return structuredClone(meetingList);
        }

        case "sri-meeting-research": {
          const [research] = rest;
          meetingCalls.push(["research", argument, research]);
          meetingList.find((meeting) => meeting.id === argument).research =
            research === null
              ? unknown
              : {value: research, by: "person", reason: ""};
          return structuredClone(meetingList);
        }

        case "sri-meeting-status": {
          const [status] = rest;
          meetingCalls.push(["status", argument, status]);
          meetingList.find((meeting) => meeting.id === argument).status =
            status;
          return structuredClone(meetingList);
        }

        case "sri-other-libraries": {
          return store.signedOut() ? [] : accounts.others();
        }

        case "sri-adopt-library": {
          accounts.adopt(argument);
          store.use(accounts.directory());
          return store.read();
        }

        case "sri-account": {
          accountsTold.push(argument);
          store.use(accounts.use(argument));
          return argument !== null;
        }

        case "sri-share": {
          if (argument.step !== "revs") {
            shareSteps.push([argument.step, argument.id]);
          }

          const done = {
            revs: () => ({revs: share.revs()}),
            begin: () => share.begin(argument.id),
            end: () => ({library: share.end(argument.id), changes: []}),
            gone: () => ({library: share.gone(argument.id), changes: []}),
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

        // The main process's part in files, stood in for: nothing is sent,
        // and a file an agent put on the service is one written here.
        case "sri-files-mirror": {
          return {sent: 0, left: 0, tooLarge: 0, problem: ""};
        }

        // The files of the artifacts that are shared in projects, as the
        // main process sends and fetches them (app/main/sri-files.ts): to
        // and from the stand-in for the overlay service, as Ada.
        case "sri-project-files": {
          const [most] = rest;
          filesAsked.push(["send", argument, most]);
          return sendProjectFiles(store, filesAsk, most);
        }

        case "sri-paper-fetch": {
          const [id] = rest;
          // (With what the page says while the file is fetched.)
          filesAsked.push([
            "fetch",
            argument,
            id,
            document.querySelector(".sri-status").textContent,
          ]);
          return fetchPaperFile(store, filesAsk, id);
        }

        case "sri-file-add": {
          const [file] = rest;
          const arrived = path.join(directory, file.fileName);
          await fs.writeFile(arrived, "# From an agent\n");
          const before = new Set(store.read().papers.map((one) => one.id));
          const library = await store.importFiles(
            [arrived],
            file.projectId,
            file.ofAnswer,
          );
          return {
            library,
            paper: library.papers.find((one) => !before.has(one.id)).id,
          };
        }

        case "sri-agent-requests": {
          if (argument !== undefined) {
            share.answer(argument.id, argument.request);
          }

          return share.requests();
        }

        // An artifact's file, for putting it in Zulip: as the main process
        // hands it over, unless it is larger than was asked for.
        case "sri-paper-data": {
          const [most] = rest;
          paperDataAsked.push(argument);
          const found = store
            .read()
            .papers.find((one) => one.id === argument && !one.ofAnswer);
          if (!found || found.size > most) {
            return undefined;
          }

          const body = await fs.readFile(store.paperPath(found.id));
          return {name: found.fileName, data: body.toString("base64")};
        }

        // One meeting's event, or for a meeting of a series the one event
        // that repeats, as the main process sends and cancels them.
        case "sri-plan-event": {
          const [what] = rest;
          const zone = "Europe/Amsterdam";
          planEventAsked.push([argument, what]);
          planEventBehindDialog.push(document.querySelector("dialog") !== null);
          switch (what) {
            case "send": {
              return sendPlanEvent(store, calendar, argument, zone);
            }

            case "send-series": {
              return sendSeriesEvent(store, calendar, argument, zone);
            }

            case "cancel-series": {
              return cancelSeriesEvent(store, calendar, argument);
            }

            default: {
              return cancelPlanEvent(store, calendar, argument);
            }
          }
        }

        case "sri-meetings-waiting": {
          return {count: 3, ready: waitingReady};
        }

        // The events with a time that are in the person's calendar, those
        // that repeat one occurrence at a time; or why Google does not say.
        case "sri-calendar-upcoming": {
          calendarRead += 1;
          if (calendarRefuses !== "") {
            throw new Error(calendarRefuses);
          }

          return structuredClone(calendarUpcoming);
        }

        default: {
          throw new Error("Unexpected channel");
        }
      }
    },
  },
});

const flush = async () => {
  for (let turn = 0; turn < 6; turn++) {
    // eslint-disable-next-line no-await-in-loop
    await setImmediate();
  }
};

// An import copies files, which takes longer than a few turns of the loop.
const imported = async (count) => {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (store.read().papers.length >= count) {
      break;
    }

    // eslint-disable-next-line no-await-in-loop
    await wait(10);
  }

  await flush();
};

// Something that takes longer than a few turns of the loop, such as a file
// being read: waited for until it has come about.
const until = async (happened) => {
  for (let attempt = 0; attempt < 400 && !happened(); attempt++) {
    // eslint-disable-next-line no-await-in-loop
    await wait(5);
  }

  await flush();
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const text = (selector) => $(selector).textContent.replaceAll(/\s+/gv, " ");
// When a to-do was set to where it stands, as its history says it: "today
// at 03:04 PM". Of the to-do with these words: each time it was set, the
// last first, as the history lists them.
const setAt = (iso) =>
  `today at ${new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  })}`.replaceAll(/\s+/gv, " ");
const setTimes = (words) =>
  store
    .read()
    .projects.flatMap((one) => one.tasks)
    .find((step) => step.text === words && step.history.length > 0)
    .history.toReversed()
    .map((entry) => setAt(entry.at));
// A colour as the stand-in document gives it back from a style: "#4f8de4"
// is read there as "rgb(79, 141, 228)".
const asStyled = (color) => {
  const probe = document.createElement("span");
  probe.style.background = color;
  return probe.style.background;
};

// The colour a mark of a project (its dot, or the edge of its card) has.
const colorOf = (mark, property = "background") => mark.style[property];

const click = async (target) => {
  (typeof target === "string" ? $(target) : target).click();
  await flush();
};

const fill = (selector, value) => {
  const input = $(selector);
  input.value = value;
  input.dispatchEvent(new dom.window.Event("input", {bubbles: true}));
};

const submit = async (selector) => {
  $(selector).dispatchEvent(
    new dom.window.Event("submit", {bubbles: true, cancelable: true}),
  );
  await flush();
};

// A box whose value was changed and then left.
const change = async (selector, value) => {
  const box = $(selector);
  box.value = value;
  box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
};

// The New project dialog, opened. Left as it is, it goes on to lay out the
// project's sprint meetings once the project is made: the tests that are
// not about that untick it.
const newProject = async (opener = '[data-act="new-project"]') => {
  await click(opener);
  $('dialog [name="planSprint"]').checked = false;
};

// In the New project dialog. Who is in the project besides the person, as
// the pills say it; someone typed into the box for a name, which takes a
// name that is among those offered as chosen; a topic typed and added with
// its "+"; and the rows of the topics, each with its words, whether a
// thread is to be made for it (undefined where it has one already) and the
// thread it has.
const peopleChosen = () =>
  $$("dialog [data-people] [data-name]").map((pill) => pill.dataset.name);
const namesOffered = () =>
  $$("#sri-new-project-people option").map((option) => option.value);
const typePerson = (name) => {
  fill("dialog [data-person-input]", name);
};

const addTopic = async (words) => {
  fill("dialog [data-topic-input]", words);
  await click("dialog [data-topic-add]");
};

const topicRows = () => $$("dialog [data-topics] [data-topic]");
const topicsLaid = () =>
  topicRows().map((row) => [
    row.querySelector("[data-topic-text]").value,
    row.querySelector("[data-topic-create]")?.checked,
    row.querySelector("[data-pick-topic]")?.value || row.dataset.thread,
  ]);

// Where the organization of these tests is in Zulip, and what Zulip says of
// the person's channels there (`zulipColors`): each by its number and its
// name, which is what a dialog offers a channel to be chosen from.
const zulipHome = "https://alignment-theory.zulipchat.com";
const channelsSaid = (names, more = {}) => ({
  colors: [],
  names,
  origin: zulipHome,
  ...more,
});

// Where a project is discussed and kept is said on its page once the round
// "!" in its head is pressed, and until it is pressed again, on whichever
// project's page is open: pressed here if it is not as asked for.
const showInfo = async (shown = true) => {
  const button = $('[data-act="project-info"]');
  if ((button.getAttribute("aria-pressed") === "true") !== shown) {
    await click(button);
  }
};

// What a box to choose from offers, as it stands: what is offered outside
// any group by its value and its words, and each group by its label with
// what is offered in it.
const offeredBy = (select) =>
  [...select.children].map((one) =>
    one.tagName === "OPTGROUP"
      ? [
          one.label,
          [...one.children].map((option) => [
            option.value,
            option.textContent.replaceAll(/\s+/gv, " ").trim(),
          ]),
        ]
      : [one.value, one.textContent.replaceAll(/\s+/gv, " ").trim()],
  );

// A meeting is deleted from its page: "Delete…" asks first, in a dialog,
// which is said yes to with what is chosen in it. Left as it stands, the
// meeting alone goes and nothing in Google Calendar is touched.
const deletePlan = async (chosen = {}, opener = '[data-act="delete-plan"]') => {
  await click(opener);
  for (const [name, value] of Object.entries(chosen)) {
    if (name === "calendar") {
      $(`dialog [name="calendar"][value="${value}"]`).checked = true;
    } else {
      $(`dialog [name="${name}"]`).value = value;
    }
  }

  await submit("dialog form");
  await flush();
};

// On the Meetings page, the list of the meetings that were held and have a
// transcript: it stands under its own heading, after what is coming up and
// before what is past, which are lists of the same kind.
const held = ".sri-held-head ~ ul.sri-rows:not(.sri-plans)";

// A script that was handed to the Zulip page: which function of
// sri-zulip.ts it is, and what that was handed.
const zulipRuns = {
  zulipChannelMembers,
  zulipChannelPeople,
  zulipColors,
  zulipCreateChannel,
  zulipDirect,
  zulipPeople,
  zulipPost,
  zulipSchedule,
  zulipScheduled,
  zulipTopics,
  zulipUnschedule,
  zulipUpload,
};
const ran = (script) => {
  for (const [name, run] of Object.entries(zulipRuns)) {
    const head = `(${run.toString()})(`;
    if (script.startsWith(head)) {
      return {name, argument: JSON.parse(script.slice(head.length, -1))};
    }
  }

  return {name: undefined, argument: undefined};
};

// Those of one kind among what was asked of the Zulip page, from `since`
// on: where each was run, and what it was handed.
const zulipRan = (name, since = 0) =>
  zulipAsked
    .slice(since)
    .filter(([, script]) => ran(script).name === name)
    .map(([origin, script]) => [origin, ran(script).argument]);

// What the overview's line "Also waiting" leads to, part by part.
const alsoWaiting = () =>
  $$(".sri-also .sri-link").map((link) => [
    link.textContent.replaceAll(/\s+/gv, " ").trim(),
    link.dataset.go,
  ]);

// The parts of it that the library gives rise to: the artifacts nobody has
// said the kind of, and the questions neither sent nor answered.
const alsoOfLibrary = () => {
  const {papers, questions, answers} = store.read();
  const unmarked = papers.filter(
    (one) => !one.ofAnswer && one.kind === null,
  ).length;
  const open = questions.filter(
    (one) =>
      one.sentTo === null &&
      answers.every((answer) => answer.questionId !== one.id),
  ).length;
  return [
    ...(unmarked === 0
      ? []
      : [
          [
            `${unmarked} ${unmarked === 1 ? "artifact" : "artifacts"} to mark as self-made or context`,
            "papers",
          ],
        ]),
    ...(open === 0
      ? []
      : [
          [
            `${open} ${open === 1 ? "topic" : "topics"} not sent yet`,
            "questions",
          ],
        ]),
  ];
};

const key = (selector, name) => {
  $(selector).dispatchEvent(
    new dom.window.KeyboardEvent("keydown", {key: name, bubbles: true}),
  );
};

test.after(async () => {
  dom.window.close();
  await fs.rm(directory, {recursive: true, force: true});
});

test("the bar counts down to the event and the sprint, over Zulip too", async (t) => {
  mountSri(
    async (url) => {
      shownThreads.push(url);
      return url.startsWith("https://alignment-theory.zulipchat.com/");
    },
    async (origin, script) => {
      // What is asked of the overlay service goes to its stand-in, if a
      // test has put one there; everything else is asked of Zulip.
      if (script.startsWith("(async function zulipService")) {
        return serviceSays(
          JSON.parse(script.slice(script.lastIndexOf(")(") + 2, -1)),
        );
      }

      // Who is signed in to Zulip is asked at every look.
      if (script.startsWith("(async function zulipMe")) {
        return meSays();
      }

      // What is asked of Muse goes to its stand-in, which answers as the
      // overlay's relay to Muse would: {status, body}.
      const toMuse = `(${zulipMuse.toString()})(`;
      if (script.startsWith(toMuse)) {
        const request = JSON.parse(script.slice(toMuse.length, -1));
        museAsked.push(request);
        return museSays(request);
      }

      zulipAsked.push([origin, script]);
      return zulipSays(script);
    },
  );
  await flush();
  t.assert.strictEqual(text(".app-notice-text"), " Group retreat in 10 days ");
  t.assert.strictEqual(
    text(".app-sprint-text"),
    "23 days (3 weeks and 2 days) left until the end of the sprint",
  );
  t.assert.match($(".app-sprint-fill").getAttribute("style"), /width: 18%/v);
  t.assert.strictEqual($("#sri").hidden, true);
  t.assert.strictEqual($("#content").hasAttribute("inert"), false);
});

test("Central Command opens over Zulip on an overview of what there is to do", async (t) => {
  // The side is called Central Command where its name is read.
  t.assert.strictEqual(
    text('[data-workspace="sri"]').trim(),
    "Central Command",
  );
  await click('[data-workspace="sri"]');
  t.assert.strictEqual($("#sri").hidden, false);
  t.assert.strictEqual(
    $("#sri").getAttribute("aria-label"),
    "Central Command: the research workspace",
  );
  // Zulip keeps its place in the page; it is only made inert.
  t.assert.strictEqual($("#content").hasAttribute("inert"), true);
  t.assert.strictEqual($("#content").hidden, false);
  // The column of panels: topics and their answers are one panel, events
  // are with the meetings, and nothing above them names the page. The box
  // that switched the look is no longer in the column.
  t.assert.deepStrictEqual(
    $$(".sri-nav-label").map((label) => label.textContent),
    ["Overview", "Meetings", "Projects", "Topics", "Artifacts", "Agents"],
  );
  t.assert.strictEqual($('.sri-nav-item[data-go="events"]'), null);
  t.assert.strictEqual($(".sri-skin-box"), null);
  t.assert.strictEqual($(".sri-rail .sri-skin"), null);
  t.assert.strictEqual(text(".sri-rail-head"), "");
  t.assert.strictEqual(text(".sri-title"), "Overview");
  // The overview is what the person has to do, the meetings ahead and the
  // projects. In a library with nothing in it yet, each part says so.
  t.assert.deepStrictEqual(
    $$(".sri-heading").map((heading) => heading.textContent),
    ["Your to-dos", "Upcoming meetings", "Projects"],
  );
  t.assert.strictEqual($(".sri-tile"), null);
  t.assert.strictEqual($(".sri-main .sri-button"), null);
  t.assert.strictEqual(text(".sri-todos .sri-count"), "0 open");
  t.assert.match(
    text(".sri-todos .sri-empty"),
    /Nothing to do\. A to-do of a project that is yours, or nobody's yet, shows up here\./v,
  );
  // What else waits is one line under the to-dos, each part a way there.
  t.assert.strictEqual(
    text(".sri-also"),
    " Also waiting: 3 meetings to look at ",
  );
  t.assert.deepStrictEqual(
    $$(".sri-main [data-go]").map((line) =>
      line.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["3 meetings to look at"],
  );
  // What is ahead: the event, and the way to plan a meeting.
  t.assert.strictEqual($$(".sri-ahead .sri-row").length, 1);
  t.assert.match(
    text(".sri-ahead .sri-event-row"),
    /Group retreat in 10 days/v,
  );
  t.assert.strictEqual(
    text('.sri-ahead .sri-section-head [data-act="new-plan"]'),
    " Plan a (recurring) meeting ",
  );
  t.assert.match(text(".sri-by-project .sri-empty"), /No projects yet\./v);
  t.assert.strictEqual(
    text('.sri-by-project [data-act="new-project"]'),
    "New project",
  );
  t.assert.strictEqual($(".sri-project-card"), null);
  t.assert.strictEqual(document.activeElement, $(".sri-command-input"));
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.strictEqual(text(".sri-title"), "Artifacts");
  t.assert.strictEqual(
    $('.sri-nav-item[data-go="papers"]').getAttribute("aria-current"),
    "page",
  );
});

test("an event of the calendar is made a meeting of in a project: with no project yet, that is said", async (t) => {
  t.after(() => {
    calendarUpcoming.length = 0;
  });
  // Something is in the calendar, and there is no project for a meeting to
  // be in.
  const start = new Date(Date.now() + 3 * 86_400_000);
  calendarUpcoming.push({
    id: "early1",
    master: "",
    title: "Too early",
    start: start.toISOString(),
    end: new Date(start.getTime() + 1_800_000).toISOString(),
    zone: "UTC",
    url: "",
    meet: "",
    organiser: "ada@iliad.ac",
    mine: true,
    attendees: [],
  });
  t.assert.deepStrictEqual(store.read().projects, []);
  await click('.sri-nav-item[data-go="meetings"]');
  const read = calendarRead;
  await click('.sri-planned [data-act="link-event"]');
  await flush();
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.strictEqual(
    text(".sri-status"),
    "A meeting lives in a project: make the project first.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(store.read().plans, []);
});

test("a project keeps to-dos and saves notes as they are typed", async (t) => {
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Attention study");
  fill('dialog [name="description"]', "What should we read next?");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  // Its name has its colour before it: with no Zulip channel, one of the
  // app's own, the same wherever the project is named.
  t.assert.strictEqual(text(".sri-title"), " Attention study ");
  const [made] = store.read().projects;
  const color = asStyled(projectColor({channelColors: new Map()}, made));
  t.assert.match(color, /^rgb\(\d+, \d+, \d+\)$/v);
  t.assert.strictEqual(colorOf($(".sri-title .sri-dot")), color);
  // Nothing says yet who it is with, and it is not on Iliad's server.
  t.assert.deepStrictEqual(
    [made.shared, made.left, made.channelPeople],
    [false, false, []],
  );

  // A to-do is added in the project the form names, of no meeting, and
  // ticked where it stands. (The form asks whose it is, among the
  // project's people and the person themself; nobody is known here yet,
  // and these are added as nobody's, as those from before it asked are.)
  t.assert.strictEqual($('[data-form="add-step"]').dataset.project, made.id);
  t.assert.strictEqual($('[data-form="add-step"]').dataset.plan, undefined);
  fill(".sri-step-input", "Read the appendix");
  await submit('[data-form="add-step"]');
  t.assert.strictEqual($(".sri-step-input").value, "");
  t.assert.strictEqual(document.activeElement, $(".sri-step-input"));
  fill(".sri-step-input", "Write the summary");
  await submit('[data-form="add-step"]');
  const box = $(".sri-step-box");
  box.checked = true;
  box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  // Ticked, it stands as done; the other is open, and neither has a day.
  const unsaid = {ownerId: null, planId: null, due: null};
  t.assert.deepStrictEqual(
    store
      .read()
      .projects[0].tasks.map(({id: _, history: _history, ...task}) => task),
    [
      {text: "Read the appendix", done: true, ...unsaid, status: "done"},
      {text: "Write the summary", done: false, ...unsaid, status: "open"},
    ],
  );
  // That it was ticked is kept with when it was; nobody is known here yet
  // to have done it, and it was on no meeting's page.
  t.assert.deepStrictEqual(
    store
      .read()
      .projects[0].tasks.map((task) =>
        task.history.map(({at: _, ...set}) => set),
      ),
    [[{by: "", status: "done", planId: null, text: "", due: null}], []],
  );
  t.assert.deepStrictEqual(
    $$(".sri-step-box").map((one) => one.checked),
    [true, false],
  );
  // Each says where it stands and the day it is to be done by, which can
  // be changed there, and what was set of it under it.
  t.assert.deepStrictEqual(
    $$(".sri-step").map((step) => [
      step.dataset.status,
      step.querySelector(".sri-step-status").value,
      step.querySelector(".sri-step-due").value,
      step
        .querySelector(".sri-step-history")
        ?.textContent.replaceAll(/\s+/gv, " ")
        .trim(),
    ]),
    [
      [
        "done",
        "done",
        "",
        `1 change of where it stands Done, ${setAt(
          store
            .read()
            .projects.flatMap((one) => one.tasks)
            .find((step) => step.history.length === 1).history[0].at,
        )}`,
      ],
      ["open", "open", "", undefined],
    ],
  );
  t.assert.deepStrictEqual(
    [...$(".sri-step-status").options].map((option) => [
      option.value,
      option.textContent.trim(),
    ]),
    [
      ["open", "Open"],
      ["done", "Done"],
      ["risk", "At risk"],
      ["renegotiated", "Renegotiated"],
    ],
  );
  // Whose a step is, is chosen beside it; nobody is known here yet.
  t.assert.deepStrictEqual(
    $$(".sri-step").map((step) =>
      [...step.querySelector(".sri-step-owner").options].map((option) =>
        option.textContent.trim(),
      ),
    ),
    [["Unclaimed"], ["Unclaimed"]],
  );
  t.assert.strictEqual($(".sri-step .sri-step-plan"), null);

  // Notes are text until clicked, then a box to type in. They go to the
  // store on their own, a moment after typing stops, and a step ticked in
  // the meantime does not undo them.
  t.assert.strictEqual($(".sri-notes"), null);
  await click(".sri-notes-view");
  t.assert.strictEqual(document.activeElement, $(".sri-notes"));
  fill(".sri-notes", "  Keep the leading spaces.\nAnd this line.");
  t.assert.strictEqual(store.read().projects[0].notes, "");
  await click('[data-act="delete-step"]');
  t.assert.strictEqual(
    store.read().projects[0].notes,
    "  Keep the leading spaces.\nAnd this line.",
  );
  t.assert.strictEqual(store.read().projects[0].tasks.length, 1);
  fill(".sri-notes", "Typed, then left alone.");
  await wait(800);
  await flush();
  t.assert.strictEqual(
    store.read().projects[0].notes,
    "Typed, then left alone.",
  );
  t.assert.strictEqual(text(".sri-notes-state"), "Saved");

  // Leaving the page at once still saves what was typed.
  fill(".sri-notes", "Typed, then gone.");
  await click('.sri-nav-item[data-go="home"]');
  t.assert.strictEqual(store.read().projects[0].notes, "Typed, then gone.");
});

test("artifacts are uploaded into a project, changed on their own page and removed on a second click", async (t) => {
  await click('.sri-nav-item[data-go="projects"]');
  await click('[data-act="show-project"]');
  t.assert.strictEqual(text(".sri-notes-view"), " Typed, then gone. ");
  await click('[data-act="upload"]');
  await imported(1);
  const project = store.read().projects[0].id;
  t.assert.strictEqual(store.read().papers[0].projectId, project);
  t.assert.match(text(".sri-status"), /1 artifact added/v);

  // An artifact has a page of its own, which says what it is before the
  // file is opened: nothing is loaded yet.
  await click('[data-act="open-paper"]');
  t.assert.strictEqual($(".sri-reader"), null);
  t.assert.strictEqual($(".sri-title-input").value, "Attention notes");
  t.assert.match(
    text(".sri-lede"),
    /MD · 1 KB · added today · not opened yet/v,
  );
  t.assert.strictEqual($('[data-change="paper-project"]').value, project);
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    $$(".sri-heading").map((heading) => heading.textContent),
    ["Description", "Details"],
  );

  // Its description is typed into where it is read, and saved on leaving.
  t.assert.match(text(".sri-description"), /No description yet/v);
  await click(".sri-description");
  t.assert.strictEqual(document.activeElement, $("[data-description]"));
  fill("[data-description]", "Notes on attention.\nKept for the appendix.");
  $("[data-description]").dispatchEvent(
    new dom.window.FocusEvent("focusout", {bubbles: true}),
  );
  await flush();
  t.assert.strictEqual($("[data-description]"), null);
  t.assert.strictEqual(
    store.read().papers[0].description,
    "Notes on attention.\nKept for the appendix.",
  );
  t.assert.match(text(".sri-description"), /Kept for the appendix/v);

  // Its name and tags are changed where they stand. The page is left as it
  // is, so the box clicked into next keeps the caret.
  const tags = $('[data-change="paper-tags"]');
  await change(".sri-title-input", '<img src=x onerror="bad()">');
  await change('[data-change="paper-tags"]', "attention, to read, attention");
  t.assert.strictEqual($("#sri img"), null);
  t.assert.strictEqual($('[data-change="paper-tags"]'), tags);
  t.assert.strictEqual(text(".sri-status"), "Saved.");
  t.assert.strictEqual(
    store.read().papers[0].title,
    '<img src=x onerror="bad()">',
  );
  t.assert.deepStrictEqual(store.read().papers[0].tags, [
    "attention",
    "to read",
  ]);
  // The description stays when something else is changed.
  t.assert.match(store.read().papers[0].description, /^Notes on attention/v);
  // A name cannot be emptied.
  await change(".sri-title-input", " ");
  t.assert.strictEqual(
    $(".sri-title-input").value,
    '<img src=x onerror="bad()">',
  );
  // Taken out of its project and put back.
  await change('[data-change="paper-project"]', "");
  t.assert.strictEqual(store.read().papers[0].projectId, null);
  await change('[data-change="paper-project"]', project);
  t.assert.strictEqual(store.read().papers[0].projectId, project);

  // Open shows a kind the app can show, here, on a page of its own. There
  // is a way out to the system's own program, and a way back.
  await click('[data-act="read-paper"]');
  t.assert.match($(".sri-reader").getAttribute("src"), /^file:.*\.md$/v);
  t.assert.strictEqual(
    text(".sri-reader-title"),
    '<img src=x onerror="bad()">',
  );
  t.assert.strictEqual($("#sri img"), null);
  t.assert.deepStrictEqual(opened, []);
  await click('[data-act="open-outside"]');
  t.assert.deepStrictEqual(opened, [store.read().papers[0].id]);
  // Back leads to the artifact's page, and from there to the project.
  await click('[data-act="back"]');
  t.assert.strictEqual($(".sri-reader"), null);
  t.assert.strictEqual(
    $(".sri-title-input").value,
    '<img src=x onerror="bad()">',
  );
  await click('[data-act="back"]');
  t.assert.strictEqual(text(".sri-title"), " Attention study ");
  t.assert.match(text(".sri-file-row"), /MD <img .* attention ?to read/v);
  t.assert.strictEqual($("#sri img"), null);

  // Among all artifacts, one of a project stands under the project's name,
  // which has the project's colour before it; its own tags are all it
  // carries, since nobody is known here yet to have added it, and it is to
  // be read before no meeting.
  await click('.sri-nav-item[data-go="papers"]');
  const fileGroups = () =>
    $$(".sri-file-group").map((group) => [
      group.dataset.project,
      group.querySelector(".sri-heading").textContent.trim(),
      group.querySelector(".sri-count").textContent,
      group.querySelectorAll(".sri-file-row").length,
    ]);
  t.assert.deepStrictEqual(fileGroups(), [
    [project, "Attention study", "1", 1],
  ]);
  t.assert.deepStrictEqual(
    $$(".sri-file-row .sri-tag").map((tag) => [
      tag.textContent.trim(),
      tag.className,
    ]),
    [
      ["attention", "sri-tag"],
      ["to read", "sri-tag"],
    ],
  );
  t.assert.strictEqual(
    colorOf($(".sri-file-group .sri-heading .sri-dot")),
    asStyled(
      projectColor({channelColors: new Map()}, store.read().projects[0]),
    ),
  );
  t.assert.strictEqual(store.read().papers[0].by, "");
  t.assert.strictEqual($(".sri-tag-by"), null);
  t.assert.strictEqual($(".sri-file-meeting"), null);

  // Removing is on the artifact's page too, and asks once more.
  await click('[data-act="upload"]');
  await imported(2);
  t.assert.strictEqual(store.read().papers.length, 2);
  t.assert.strictEqual($$(".sri-file-row").length, 2);
  // The one added here is of no project: it stands after the project's,
  // under a heading of its own, which has no colour.
  t.assert.deepStrictEqual(fileGroups(), [
    [project, "Attention study", "1", 1],
    ["none", "In no project", "1", 1],
  ]);
  t.assert.strictEqual(
    $('.sri-file-group[data-project="none"] .sri-heading .sri-dot'),
    null,
  );
  await click('.sri-file-group[data-project="none"] [data-act="open-paper"]');
  t.assert.strictEqual($(".sri-title-input").value, "Attention notes");
  const remove = $('[data-act="delete-paper"]');
  await click(remove);
  t.assert.strictEqual(remove.textContent, "Really remove?");
  t.assert.strictEqual(store.read().papers.length, 2);
  await click(remove);
  t.assert.strictEqual(store.read().papers.length, 1);
  t.assert.strictEqual(text(".sri-title"), "Artifacts");
});

test("a Zulip link in a project's notes is a reference that opens the thread", async (t) => {
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/639233-Data-Attribution/topic/SGD.20susceptibility/with/637474298";
  await click('.sri-nav-item[data-go="projects"]');
  await click('[data-act="show-project"]');
  await click('[data-act="edit-notes"]');
  fill(".sri-notes", `With others.\n\n${thread}`);
  // Leaving the box saves the notes and shows them as text, links live.
  $(".sri-notes").dispatchEvent(
    new dom.window.FocusEvent("focusout", {bubbles: true}),
  );
  await flush();
  t.assert.strictEqual($(".sri-notes"), null);
  t.assert.strictEqual(
    store.read().projects[0].notes,
    `With others.\n\n${thread}`,
  );
  const link = $(".sri-notes-view [data-act=open-thread]");
  t.assert.strictEqual(
    link.textContent.trim(),
    "Data Attribution › SGD susceptibility",
  );
  // A click on the link follows it; it does not start editing.
  await click(link);
  t.assert.deepStrictEqual(shownThreads, [thread]);
  t.assert.strictEqual($("#sri").hidden, true);
  shownThreads.length = 0;
  await click('[data-workspace="sri"]');
  t.assert.strictEqual($(".sri-notes"), null);
});

test("a topic opens to its statement, and has a page with its answer in blocks", async (t) => {
  await click('.sri-nav-item[data-go="questions"]');
  // The box a new topic is typed into takes 240 characters and no more.
  t.assert.strictEqual($(".sri-ask-input").maxLength, 240);
  fill(".sri-ask-input", "Is attention all you need?");
  await submit('[data-form="ask"]');
  fill(".sri-ask-input", "What comes after transformers?");
  await submit('[data-form="ask"]');
  t.assert.strictEqual(store.read().questions.length, 2);
  t.assert.strictEqual(
    text('.sri-nav-item[data-go="questions"] .sri-nav-count'),
    "2",
  );
  // In the list a question holds its statement and a way on, nothing more.
  t.assert.strictEqual($(".sri-question textarea"), null);
  t.assert.strictEqual($(".sri-question form"), null);
  t.assert.match(text(".sri-question-body"), /No statement yet\. Details/v);

  // One list holds every question, answered or not, newest first; each
  // leads to its page.
  t.assert.strictEqual(text(".sri-title"), "Topics");
  t.assert.strictEqual($('.sri-nav-item[data-go="answers"]'), null);
  t.assert.strictEqual(
    $('.sri-segment[aria-pressed="true"]').dataset.id,
    "all",
  );
  const waiting = $$('.sri-question [data-act="show-question"]');
  t.assert.strictEqual(waiting.length, 2);
  await click(waiting[1]);
  t.assert.strictEqual(text(".sri-title"), "Is attention all you need?");
  t.assert.strictEqual(text(".sri-block-label"), "Statement");
  t.assert.strictEqual($(".sri-answer-card"), null);

  // An answer is posted from the page, in a dialog.
  await click('[data-act="write-answer"]');
  t.assert.strictEqual($('dialog [name="from"]').value, "self");
  fill('dialog [name="text"]', "For translation, nearly.");
  // An answer has a file of its own, attached here. It is no artifact:
  // nothing is chosen from Artifacts, and nothing is added to them.
  t.assert.strictEqual($("dialog select[name=paperId]"), null);
  t.assert.strictEqual(text(".sri-attach-name"), "No file");
  t.assert.strictEqual($("[data-detach]").hidden, true);
  const artifacts = text('.sri-nav-item[data-go="papers"] .sri-nav-count');
  await click("dialog [data-attach]");
  await imported(2);
  await flush();
  t.assert.strictEqual(text(".sri-attach-name"), "Attention notes");
  t.assert.strictEqual($("[data-detach]").hidden, false);
  const attached = store.read().papers.at(-1);
  t.assert.strictEqual(attached.ofAnswer, true);
  t.assert.strictEqual($('dialog [name="paperId"]').value, attached.id);
  await submit("dialog form");
  t.assert.deepStrictEqual(
    store.read().answers.map((answer) => [answer.text, answer.paperId]),
    [["For translation, nearly.", attached.id]],
  );
  t.assert.strictEqual(
    text('.sri-nav-item[data-go="papers"] .sri-nav-count'),
    artifacts,
  );
  t.assert.match(text(".sri-answer-card"), /Written here · today/v);
  t.assert.doesNotMatch(text(".sri-answer-card"), /unverified/v);
  // What a person wrote is not marked as a model's.
  t.assert.strictEqual($(".sri-answer-card").dataset.written, "person");
  t.assert.strictEqual($(".sri-origin"), null);

  // Its file is read here, straight from the question's page, and Back
  // returns to the question.
  t.assert.match(text(".sri-file"), /Read the file MD, 1 KB/v);
  await click(".sri-file");
  t.assert.match($(".sri-reader").getAttribute("src"), /^file:/v);
  t.assert.strictEqual(text(".sri-reader-title"), "Attention notes");
  await click('[data-act="back"]');
  t.assert.strictEqual($(".sri-reader"), null);
  t.assert.strictEqual(text(".sri-title"), "Is attention all you need?");

  // Key points become blocks of their own, named by their labels.
  await click('[data-act="edit-answer"]');
  fill('dialog [name="text"]', "For translation, yes.");
  $('dialog [name="from"]').value = "swarm";
  $('dialog [name="verdict"]').value = "letter";
  fill('dialog [name="summary"]', "Covered: translation.\nNot a labelled line");
  await submit("dialog form");
  const answer = store.read().answers[0];
  t.assert.deepStrictEqual(
    [answer.text, answer.from, answer.verdict],
    ["For translation, yes.", "swarm", "letter"],
  );
  // A topic is a conversation in Zulip: where it has none yet, its page
  // says so and offers to open one.
  t.assert.deepStrictEqual(
    $$(".sri-block-label").map((label) => label.textContent),
    [
      "Statement",
      "Zulip threads",
      "Working on it",
      "Meetings",
      "Covered",
      "Note",
      "Abstract",
    ],
  );
  t.assert.strictEqual(
    $('[data-act="topic-thread"]')
      .closest(".sri-block")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim(),
    "Zulip threads None yet. Open one in its project's channel",
  );
  t.assert.strictEqual(
    $('[data-act="topic-thread"]').dataset.id,
    store.read().questions[0].id,
  );
  t.assert.match(
    text(".sri-answer-card .sri-verdict"),
    /Solved according to the letter, spirit unclear/v,
  );
  t.assert.match(text(".sri-answer-card"), /Our swarm · today · unverified/v);
  t.assert.match(text(".sri-file"), /Read the paper MD, 1 KB/v);
  // A model's answer is marked as a whole, and says so in the same tone.
  t.assert.strictEqual($(".sri-answer-card").dataset.written, "model");
  t.assert.strictEqual(
    text(".sri-answer-card .sri-origin"),
    "unverified model output",
  );

  // Back leads to the list, where the question now says who answered, in
  // the tone of a model's writing, and shows the verdict.
  await click('[data-act="back"]');
  t.assert.strictEqual(text(".sri-title"), "Topics");
  const answered = $$(".sri-question").at(-1);
  t.assert.match(answered.textContent, /Is attention all you need\?/v);
  t.assert.strictEqual(
    answered.querySelector(".sri-origin").textContent,
    "Our swarm",
  );
  t.assert.match(
    answered
      .querySelector(".sri-row-meta")
      .textContent.replaceAll(/\s+/gv, " "),
    /^Answered by Our swarm today · asked today/v,
  );
  t.assert.match(
    answered.querySelector(".sri-verdict").textContent,
    /letter, spirit unclear/v,
  );
  t.assert.strictEqual($(".sri-tally"), null);

  // Among the answered, the counts by verdict choose what is listed, and
  // a line says what a model's answer is worth.
  await click('.sri-segment[data-id="answered"]');
  t.assert.strictEqual($$(".sri-question").length, 1);
  t.assert.match(text(".sri-question-body"), /Details and answer/v);
  t.assert.match(text(".sri-unverified"), /unverified model output/v);
  t.assert.match(text('.sri-tally-item[data-id="letter"]'), /^ 1 Solved/v);
  await click('.sri-tally-item[data-id="partial"]');
  t.assert.strictEqual($(".sri-question"), null);
  t.assert.match(text(".sri-empty"), /No answer has this verdict/v);
  await click('.sri-tally-item[data-id="all"]');
  t.assert.notStrictEqual($(".sri-question .sri-verdict"), null);

  // Artifacts knows nothing of answers: the answer's file is not
  // listed there, and no artifact's page speaks of an answer.
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.deepStrictEqual(
    $$(".sri-file-row .sri-row-title").map((title) => title.textContent),
    ['<img src=x onerror="bad()">'],
  );
  t.assert.doesNotMatch(text(".sri-main"), /answer/iv);
  await click('[data-act="open-paper"]');
  t.assert.deepStrictEqual(
    $$(".sri-heading").map((heading) => heading.textContent),
    ["Description", "Details"],
  );
  t.assert.doesNotMatch(text(".sri-main"), /answer/iv);

  // The file is taken off its answer in the answer's dialog, and is gone
  // with that; closing the dialog without saving changes nothing.
  await click('.sri-nav-item[data-go="questions"]');
  await click('.sri-segment[data-id="answered"]');
  await click('.sri-question [data-act="show-question"]');
  await click('[data-act="edit-answer"]');
  t.assert.strictEqual(text(".sri-attach-name"), "Attention notes");
  await click("dialog [data-detach]");
  t.assert.strictEqual(text(".sri-attach-name"), "No file");
  await click("dialog [data-cancel]");
  t.assert.strictEqual(store.read().answers[0].paperId, attached.id);
  await click('[data-act="edit-answer"]');
  await click("dialog [data-detach]");
  await submit("dialog form");
  t.assert.strictEqual(store.read().answers[0].paperId, null);
  t.assert.strictEqual($(".sri-file"), null);
  t.assert.deepStrictEqual(
    store.read().papers.map((one) => one.title),
    ['<img src=x onerror="bad()">'],
  );
  await click('.sri-nav-item[data-go="questions"]');
  await click('.sri-segment[data-id="all"]');
});

test("a topic points at its Zulip thread and goes out in a bundle", async (t) => {
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/637443-Bits-of-Selection/topic/The.20Golden.20Path.20is.20a.20Straight.20Line/near/633744768";
  const label = "Bits of Selection › The Golden Path is a Straight Line";
  await click('.sri-nav-item[data-go="questions"]');
  await click('.sri-segment[data-id="open"]');
  t.assert.strictEqual(
    text(".sri-question-text"),
    "What comes after transformers?",
  );
  await click('.sri-question [data-act="show-question"]');
  await click('[data-act="edit-question"]');
  fill('dialog [name="detail"]', "Posed so that an answer can be checked.");
  fill('dialog [name="askedBy"]', "Ada");
  fill('dialog [name="threads"]', "not a link");
  await submit("dialog form");
  t.assert.match(text(".sri-dialog-error"), /must be a link/v);
  fill('dialog [name="threads"]', thread);
  await submit("dialog form");
  t.assert.deepStrictEqual(store.read().questions[1].threads, [thread]);
  t.assert.match(text(".sri-lede"), /Not sent yet · asked by Ada/v);
  t.assert.deepStrictEqual(
    $$(".sri-block-label").map((item) => item.textContent),
    ["Statement", "Zulip threads", "Working on it", "Meetings"],
  );

  // The link opens on the Zulip side, where the conversation is.
  const link = $('[data-act="open-thread"]');
  t.assert.strictEqual(link.textContent.trim(), label);
  await click(link);
  t.assert.deepStrictEqual(shownThreads, [thread]);
  t.assert.strictEqual($("#sri").hidden, true);
  await click('[data-workspace="sri"]');

  await click('[data-act="back"]');
  await click('[data-act="bundle"]');
  t.assert.strictEqual($$('dialog [name="question"]').length, 1);
  $('dialog [name="to"]').value = "swarm";
  await click("dialog .sri-copy");
  t.assert.strictEqual(
    copied.at(-1),
    [
      "# Topics for Our swarm (1)",
      "## 1. What comes after transformers?",
      "Posed so that an answer can be checked.",
      "Asked by: Ada",
      `Zulip: ${label} (${thread})`,
    ].join("\n\n"),
  );
  await submit("dialog form");
  t.assert.strictEqual(store.read().questions[1].sentTo, "swarm");
  // Sent questions leave Open and wait under Sent.
  t.assert.strictEqual(
    $('.sri-segment[aria-pressed="true"]').dataset.id,
    "sent",
  );
  t.assert.match(
    text(".sri-question .sri-row-meta"),
    /Sent to Our swarm today/v,
  );
  // An answer to it is taken, unless said otherwise, to be the swarm's.
  await click('.sri-question [data-act="show-question"]');
  await click('[data-act="write-answer"]');
  t.assert.strictEqual($('dialog [name="from"]').value, "swarm");
  await click("dialog [data-cancel]");
  await click('[data-act="unsend-question"]');
  t.assert.strictEqual(store.read().questions[1].sentTo, null);
});

test("the command line finds things, runs commands and makes new ones", async (t) => {
  await click('.sri-nav-item[data-go="home"]');
  // Titles and tags are searched; a title is shown as text, never as markup.
  fill(".sri-command-input", "attention");
  t.assert.deepStrictEqual(
    $$(".sri-result-title").map((title) => title.textContent),
    [
      '<img src=x onerror="bad()">',
      "Attention study",
      "Is attention all you need?",
      "Ask “attention”",
      "New project “attention”",
    ],
  );
  t.assert.strictEqual($(".sri-results img"), null);
  key(".sri-command-input", "ArrowDown");
  t.assert.strictEqual(document.activeElement, $(".sri-result"));
  key(".sri-results", "ArrowDown");
  t.assert.strictEqual(document.activeElement, $$(".sri-result")[1]);
  key(".sri-results", "Escape");
  t.assert.strictEqual($(".sri-results").hidden, true);
  t.assert.strictEqual(document.activeElement, $(".sri-command-input"));

  // A topic is offered as that, and so are the ways to open one and to
  // bundle those that are open.
  const offered = () =>
    $$(".sri-result").map((result) =>
      result.textContent.replaceAll(/\s+/gv, " ").trim(),
    );
  fill(".sri-command-input", "attention all");
  t.assert.strictEqual(offered()[0], "Is attention all you need? Topic");
  fill(".sri-command-input", "topic");
  t.assert.deepStrictEqual(offered(), [
    "Topics Go to",
    "Open a topic Go to Topics",
    "Bundle open topics Send to Anthropic or our swarm",
    // What a thing is, is searched as well: every topic is found.
    "Is attention all you need? Topic",
    "What comes after transformers? Topic",
    "Ask “topic” New topic",
    "New project “topic” Create",
  ]);

  // Enter runs the first match.
  fill(".sri-command-input", "projects");
  key(".sri-command-input", "Enter");
  await flush();
  t.assert.strictEqual(text(".sri-title"), "Projects");
  t.assert.strictEqual($(".sri-command-input").value, "");

  fill(".sri-command-input", "why is the sky blue?");
  await click($$(".sri-result").at(-2));
  t.assert.strictEqual(
    store.read().questions.at(-1).text,
    "why is the sky blue?",
  );
  t.assert.strictEqual(text(".sri-title"), "Topics");

  // A new topic is at most 240 characters: asked from the command line
  // with more, it is the first 240 of them (less the space they end on).
  const topics = store.read().questions.length;
  const wordy = "sky ".repeat(75);
  t.assert.strictEqual(wordy.length, 300);
  fill(".sri-command-input", wordy);
  await click($$(".sri-result").at(-2));
  t.assert.strictEqual(store.read().questions.length, topics + 1);
  t.assert.strictEqual(
    store.read().questions.at(-1).text,
    "sky ".repeat(60).trim(),
  );
  // Cut through a character that is written as two, such as an emoji, the
  // half that is left is no text: it is left out, and the topic is kept.
  fill(".sri-command-input", `${"a".repeat(239)}😀 and more`);
  await click($$(".sri-result").at(-2));
  t.assert.strictEqual(store.read().questions.length, topics + 2);
  t.assert.strictEqual(store.read().questions.at(-1).text, "a".repeat(239));
  t.assert.strictEqual(text(".sri-status"), "Topic added.");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  // (Neither is one of the topics the tests after this one go by.)
  for (const {id} of store.read().questions.slice(topics)) {
    store.act({type: "delete-question", id});
  }

  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await click('.sri-nav-item[data-go="questions"]');
  t.assert.strictEqual(store.read().questions.length, topics);
});

test("a command switches to the command panel look, which is remembered", async (t) => {
  t.assert.strictEqual(document.body.classList.contains("sri-console"), false);
  // No box for it stands in the column any more: the command line has it.
  t.assert.strictEqual($(".sri-skin-box"), null);
  const offered = () =>
    $$(".sri-result").map((result) =>
      result.textContent.replaceAll(/\s+/gv, " ").trim(),
    );
  fill(".sri-command-input", "command panel");
  t.assert.strictEqual(offered()[0], "Command panel style Turn on");
  await click(".sri-result");
  t.assert.strictEqual(document.body.classList.contains("sri-console"), true);
  t.assert.strictEqual(dom.window.localStorage.getItem("sri-console"), "1");
  // The same page, only dressed differently.
  t.assert.strictEqual(text(".sri-title"), "Topics");
  fill(".sri-command-input", "command panel");
  t.assert.strictEqual(offered()[0], "Command panel style Turn off");
  key(".sri-command-input", "Enter");
  await flush();
  t.assert.strictEqual(document.body.classList.contains("sri-console"), false);
  t.assert.strictEqual(dom.window.localStorage.getItem("sri-console"), "0");
  t.assert.strictEqual($(".sri-command-input").value, "");
});

test("the sprint is edited from the bar", async (t) => {
  await click(".app-sprint");
  t.assert.strictEqual($('dialog [name="sprintLabel"]').value, "the sprint");
  fill('dialog [name="sprintLabel"]', "Sprint 14");
  fill('dialog [name="sprintEnd"]', "2000-01-01");
  await submit("dialog form");
  t.assert.match(text(".sri-dialog-error"), /end on or after/v);
  fill('dialog [name="sprintEnd"]', store.read().schedule.sprint.end);
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".app-sprint-text"),
    "23 days (3 weeks and 2 days) left until the end of Sprint 14",
  );
});

test("an event has a page with what is known about it, reached from the bar and from Meetings", async (t) => {
  // The notice in the bar leads to the event, from the Zulip side too.
  await click('[data-workspace="zulip"]');
  await click(".app-notice-text");
  t.assert.strictEqual($("#sri").hidden, false);
  t.assert.strictEqual(text(".sri-title"), "Group retreat");
  t.assert.strictEqual(text(".sri-lede").trim(), "In 10 days");
  // Events are with the meetings: that is the panel an event's page is of.
  t.assert.strictEqual(
    $('.sri-nav-item[data-go="meetings"]').getAttribute("aria-current"),
    "page",
  );
  t.assert.deepStrictEqual(
    $$(".sri-block-label").map((label) => label.textContent),
    ["When", "Where"],
  );
  t.assert.match(text(".sri-blocks"), / – .*Not said yet/v);

  // Its details are typed into where they are read, and saved on leaving.
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/12-retreat/topic/Travel/near/7";
  t.assert.match(text(".sri-notes-view"), /No details yet/v);
  await click(".sri-notes-view");
  t.assert.strictEqual(document.activeElement, $("[data-event-detail]"));
  fill("[data-event-detail]", `Bring boots.\n\n${thread}`);
  $("[data-event-detail]").dispatchEvent(
    new dom.window.FocusEvent("focusout", {bubbles: true}),
  );
  await flush();
  t.assert.strictEqual($("[data-event-detail]"), null);
  t.assert.strictEqual(
    store.read().events[0].detail,
    `Bring boots.\n\n${thread}`,
  );
  t.assert.strictEqual(
    text(".sri-notes-view [data-act=open-thread]"),
    " retreat › Travel ",
  );

  // Its name, days and place are changed in a dialog; the details stay.
  await click('[data-act="edit-event"]');
  t.assert.strictEqual($('dialog [name="label"]').value, "Group retreat");
  const start = $('dialog [name="date"]').value;
  fill('dialog [name="label"]', "Demo day");
  fill('dialog [name="place"]', "The lake house");
  fill('dialog [name="end"]', "2000-01-01");
  await submit("dialog form");
  t.assert.match(text(".sri-dialog-error"), /end on or after/v);
  fill('dialog [name="end"]', "");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(text(".sri-title"), "Demo day");
  t.assert.match(text(".sri-blocks"), /The lake house/v);
  t.assert.deepStrictEqual(
    store.read().events.map((event) => ({...event, id: ""})),
    [
      {
        id: "",
        label: "Demo day",
        date: start,
        end: null,
        place: "The lake house",
        detail: `Bring boots.\n\n${thread}`,
        dismissed: false,
      },
    ],
  );
  t.assert.strictEqual(text(".app-notice-text"), " Demo day in 10 days ");

  // The Meetings page lists what is coming up, nearest first, and adds to
  // it: under "Coming up", above the sprint.
  await click('.sri-nav-item[data-go="meetings"]');
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.match(
    text(".sri-lede"),
    /^ ?What is planned and coming up, and the meetings that were held: a research meeting's notes are censored before they are saved or added to SRI; any other meeting stays as your private notes\. ?$/v,
  );
  t.assert.strictEqual(text(".sri-planned .sri-heading"), "Coming up");
  t.assert.deepStrictEqual(
    $$(".sri-planned .sri-head-links .sri-link").map((link) => [
      link.textContent.trim(),
      link.dataset.act,
    ]),
    [
      ["Plan a (recurring) meeting", "new-plan"],
      ["From Google Calendar…", "link-event"],
      ["New event", "new-event"],
    ],
  );
  t.assert.strictEqual($$(".sri-planned ul.sri-rows.sri-plans > li").length, 1);
  t.assert.match(
    text(".sri-planned .sri-event-row"),
    /Demo day in 10 days · The lake house/v,
  );
  // The sprint the bar counts down to is on this page too, with the events
  // that fall in it marked along it.
  t.assert.strictEqual(
    $(".sri-planned").nextElementSibling,
    $("section.sri-sprint"),
  );
  t.assert.strictEqual(
    text(".sri-sprint .sri-timeline-text"),
    "23 days (3 weeks and 2 days) left until the end of Sprint 14",
  );
  t.assert.match(
    $(".sri-sprint .sri-timeline-fill").getAttribute("style"),
    /width: 18%/v,
  );
  t.assert.match($(".sri-sprint .sri-timeline-mark").title, /^Demo day, /v);
  t.assert.strictEqual(text('.sri-sprint [data-act="sprint"]'), "Edit");
  // Nothing is past yet. An event that is over is at the foot of the page,
  // under "Past", and no longer among what is coming up.
  t.assert.strictEqual($(".sri-past"), null);
  const over = store
    .act({
      type: "save-event",
      id: null,
      label: "Last week's talk",
      date: toDay(addDays(new Date(), -7)),
      end: null,
      place: "",
      detail: "",
    })
    .events.at(-1);
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.strictEqual(text(".sri-past .sri-heading"), "Past");
  t.assert.strictEqual(text(".sri-past .sri-count"), "1");
  t.assert.deepStrictEqual(
    $$(".sri-past ul.sri-rows.sri-plans .sri-row-title").map(
      (title) => title.textContent,
    ),
    ["Last week's talk"],
  );
  t.assert.strictEqual($$(".sri-planned .sri-plans > li").length, 1);
  t.assert.strictEqual($(".sri-main").lastElementChild, $("section.sri-past"));
  store.act({type: "delete-event", id: over.id});
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  t.assert.strictEqual($(".sri-past"), null);
  await click('.sri-planned [data-act="new-event"]');
  fill('dialog [name="label"]', "Reading week");
  fill('dialog [name="date"]', toDay(addDays(new Date(), 3)));
  fill('dialog [name="end"]', toDay(addDays(new Date(), 5)));
  await submit("dialog form");
  t.assert.strictEqual(text(".sri-title"), "Reading week");
  t.assert.strictEqual(text(".app-notice-text"), " Reading week in 3 days ");
  await click('[data-act="back"]');
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.deepStrictEqual(
    $$(".sri-planned .sri-event-row .sri-row-title").map(
      (title) => title.textContent,
    ),
    ["Reading week", "Demo day"],
  );
  // On the overview they are what is ahead, in the same order.
  await click('.sri-nav-item[data-go="home"]');
  t.assert.deepStrictEqual(
    $$(".sri-ahead .sri-event-row .sri-row-title").map(
      (title) => title.textContent,
    ),
    ["Reading week", "Demo day"],
  );
  // The command line finds an event by its name.
  fill(".sri-command-input", "demo");
  t.assert.deepStrictEqual(
    $$(".sri-result").map((result) =>
      result.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["Demo day Event", "Ask “demo” New topic", "New project “demo” Create"],
  );
  await click(".sri-result");
  t.assert.strictEqual(text(".sri-title"), "Demo day");

  // A notice that is closed makes way for the next event's.
  await click(".app-notice-close");
  t.assert.strictEqual(text(".app-notice-text"), " Demo day in 10 days ");
  await click(".app-notice-close");
  t.assert.strictEqual($(".app-notice"), null);
  t.assert.deepStrictEqual(
    store.read().events.map((event) => event.dismissed),
    [true, true],
  );
  t.assert.notStrictEqual($(".app-sprint"), null);

  // An event is deleted from its page, on a second click.
  const remove = $('[data-act="delete-event"]');
  await click(remove);
  t.assert.strictEqual(remove.textContent, "Really delete?");
  await click(remove);
  // Deleted, the way leads to the Meetings page, where the other one is.
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.strictEqual(text(".sri-status"), "Event deleted.");
  t.assert.deepStrictEqual(
    store.read().events.map((event) => event.label),
    ["Reading week"],
  );
  t.assert.deepStrictEqual(
    $$(".sri-planned .sri-event-row .sri-row-title").map(
      (title) => title.textContent,
    ),
    ["Reading week"],
  );
  await click('.sri-nav-item[data-go="home"]');
});

test("where Events is still asked for, it is the Meetings page", async (t) => {
  // Nothing in the page leads to "events" any more; something that still
  // does (a link drawn by an older part of the page) lands on Meetings.
  t.after(async () => {
    await click('.sri-nav-item[data-go="home"]');
  });
  await click('.sri-nav-item[data-go="home"]');
  t.assert.strictEqual($('.sri-main [data-go="events"]'), null);
  const events = document.createElement("button");
  events.dataset.go = "events";
  $(".sri-main").append(events);
  await click(events);
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.strictEqual(
    $('.sri-nav-item[data-go="meetings"]').getAttribute("aria-current"),
    "page",
  );
  t.assert.notStrictEqual($(".sri-planned"), null);
});

test("with no sprint set, or once it is over, the month is the sprint", async (t) => {
  // The person's own sprint is taken away, as leaving its name empty does.
  const {sprint} = store.read().schedule;
  t.after(async () => {
    store.act({type: "save-sprint", sprint});
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
  });
  const now = new Date();
  const month = now.toLocaleDateString("en", {month: "long"});
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const left = last.getDate() - now.getDate();
  const counted = (text) => {
    if (left === 0) {
      t.assert.strictEqual(text, `Last day of the ${month} sprint`);
      return;
    }

    const weeks = Math.floor(left / 7);
    const rest = left % 7;
    const days = (count) => `${count} ${count === 1 ? "day" : "days"}`;
    const inWeeks =
      left < 7
        ? ""
        : ` (${weeks} ${weeks === 1 ? "week" : "weeks"}${
            rest === 0 ? "" : ` and ${days(rest)}`
          })`;
    t.assert.strictEqual(
      text,
      `${days(left)}${inWeeks} left until the end of the ${month} sprint`,
    );
  };

  await click(".app-sprint");
  fill('dialog [name="sprintLabel"]', "");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(store.read().schedule.sprint, null);
  // The bar still counts down: to the end of the month.
  t.assert.notStrictEqual($(".app-sprint"), null);
  counted(text(".app-sprint-text"));
  // And so does the Meetings page, which never says that no sprint is set.
  await click('.sri-nav-item[data-go="meetings"]');
  counted(text(".sri-sprint .sri-timeline-text"));
  t.assert.doesNotMatch(text(".sri-sprint"), /No sprint is set/v);
  t.assert.deepStrictEqual(
    $$(".sri-sprint .sri-timeline-ends span").map((end) => end.textContent),
    [new Date(now.getFullYear(), now.getMonth(), 1), last].map((day) =>
      day.toLocaleDateString(undefined, {month: "short", day: "numeric"}),
    ),
  );

  // A sprint of the person's own that is over gives way to the month too.
  store.act({
    type: "save-sprint",
    sprint: {
      label: "Sprint 13",
      start: toDay(addDays(now, -40)),
      end: toDay(addDays(now, -33)),
    },
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  counted(text(".app-sprint-text"));
  await click('.sri-nav-item[data-go="home"]');
});

test("meetings are listed, and Google is connected from the list", async (t) => {
  // The count of meetings still waiting is beside the panel's name.
  t.assert.strictEqual(
    text('.sri-nav-item[data-go="meetings"] .sri-nav-count'),
    "3",
  );
  const askedBefore = meetingsAsked.length;
  await click('.sri-nav-item[data-go="meetings"]');
  t.assert.deepStrictEqual(meetingsAsked.slice(askedBefore), ["list"]);
  // The meetings are a plain list of the app's own: those still to do first.
  // It has a heading of its own, between what is coming up and the sign-in.
  t.assert.strictEqual($("webview"), null);
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-heading").map((heading) => heading.textContent),
    ["Coming up", "Sprint", "Google", "Held, with a transcript"],
  );
  t.assert.deepStrictEqual(
    $$(`${held} .sri-row-title`).map((title) => title.textContent),
    ["Features of tree tensor networks", "Budget for the retreat"],
  );
  t.assert.match(
    text(`${held} .sri-row-meta`),
    /^4 Nov 2026 · Ada, Noor · Ready to review$/v,
  );
  // What the model proposed is shown as a suggestion, not a decision.
  t.assert.strictEqual(
    text(`${held} .sri-meeting-kind`),
    "Research · suggested",
  );
  await click('.sri-segment[data-id="all"]');
  t.assert.strictEqual($$(`${held} .sri-row`).length, 3);
  await click('.sri-segment[data-id="waiting"]');

  // Meetings already here are listed without Google. Until someone is
  // signed in, one button stands above them, and nothing else: this copy
  // of the app has the file that describes it to Google, and Codex is
  // there.
  t.assert.match(text(".sri-setup"), /One sign-in is all it takes/v);
  t.assert.strictEqual(
    text(".sri-setup .sri-button").trim(),
    "Sign in with Google",
  );
  t.assert.strictEqual($(".sri-google-client"), null);
  t.assert.strictEqual($(".sri-codex-note"), null);
  t.assert.strictEqual($(".sri-detail-foot"), null);
  await click('[data-act="google-sign-in"]');
  t.assert.strictEqual(meetingsAsked.at(-1), "sign-in");
  // Signed in, the button gives way to a line that says as whom, and new
  // meetings can be looked for at once.
  t.assert.strictEqual($(".sri-setup"), null);
  t.assert.match(
    text(".sri-detail-foot"),
    /Signed in to Google as ada@iliad\.ac: planned meetings go into its calendar/v,
  );
  await click('[data-act="meetings"][data-id="check"]');
  t.assert.strictEqual(meetingsAsked.at(-1), "check");
  t.assert.strictEqual(
    text('[data-act="meetings"][data-id="check"]').trim(),
    "Look now",
  );
});

const calls = (kind) => meetingCalls.filter(([name]) => name === kind);

test("a meeting is marked research or not, in the list or on its page", async (t) => {
  // One the model had no view on is asked about in the list itself.
  const budget = $$(`${held} .sri-row`)[1];
  t.assert.match(budget.textContent, /Research\?/v);
  budget.querySelector('[data-act="meeting-private"]').click();
  await flush();
  t.assert.deepStrictEqual(calls("research").at(-1), [
    "research",
    "records/b/transcripts/2",
    false,
  ]);
  t.assert.strictEqual(
    $$(`${held} .sri-row`)[1].querySelector(".sri-meeting-kind").textContent,
    "Private",
  );
  t.assert.match(text(".sri-status"), /kept as your private notes/v);

  // A private meeting is not censored and is never offered for saving.
  await click($$('.sri-rows [data-act="show-meeting"]')[1]);
  t.assert.strictEqual(text(".sri-title"), "Budget for the retreat");
  // What either kind means is said when its choice is pointed at; the
  // page itself is the notes and little else.
  t.assert.match(
    $('.sri-meeting-choice [data-act="meeting-private"]').title,
    /Nothing of it is shared/v,
  );
  t.assert.strictEqual(
    $('.sri-meeting-choice [aria-pressed="true"]').textContent.trim(),
    "Not research",
  );
  t.assert.strictEqual($(".sri-block-label"), null);
  t.assert.deepStrictEqual(
    $$(".sri-meeting-foot .sri-button").map((button) =>
      button.textContent.trim(),
    ),
    ["Done, keep private", "Skip"],
  );
  t.assert.strictEqual($(".sri-approve"), null);
  t.assert.strictEqual($('[data-act="meeting-drive"]'), null);
  t.assert.doesNotMatch(text(".sri-main"), /Censored in the shared version/v);
  // Choosing again what was chosen takes the choice back.
  await click('.sri-meeting-choice [data-act="meeting-private"]');
  t.assert.deepStrictEqual(calls("research").at(-1), [
    "research",
    "records/b/transcripts/2",
    null,
  ]);
  t.assert.match(text(".sri-meeting-choice"), /Say which it is/v);
  await click('.sri-meeting-choice [data-act="meeting-private"]');
  await click('[data-act="meeting-done"]');
  t.assert.deepStrictEqual(meetingCalls.at(-1), [
    "status",
    "records/b/transcripts/2",
    "done",
  ]);
  // Done with, it leaves the list of what is still to do.
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.deepStrictEqual(
    $$(`${held} .sri-row-title`).map((title) => title.textContent),
    ["Features of tree tensor networks"],
  );
});

// Typing cannot be done in a stand-in document, so a line's text is changed
// and the page told, as the window would tell it.
const typeInto = (line, words) => {
  line.textContent = words;
  line.dispatchEvent(new dom.window.Event("input", {bubbles: true}));
};

const leaveNotes = async () => {
  $("[data-summary]").dispatchEvent(
    new dom.window.FocusEvent("focusout", {bubbles: true}),
  );
  await flush();
};

const saves = () => meetingCalls.filter(([kind]) => kind === "save");

test("a meeting opens on its notes in brief: one line a point", async (t) => {
  await click('.sri-rows [data-act="show-meeting"]');
  t.assert.strictEqual(text(".sri-title"), "Features of tree tensor networks");
  t.assert.deepStrictEqual(
    $$('[data-act="meeting-tab"]').map((side) => [
      side.textContent.trim(),
      side.getAttribute("aria-pressed"),
    ]),
    [
      ["Brief", "true"],
      ["Notes", "false"],
      ["Transcript", "false"],
    ],
  );
  // Nothing is typed into here, and the notes' title and what they say
  // about themselves are left out.
  t.assert.strictEqual($("[data-summary]"), null);
  t.assert.strictEqual($(".sri-main [contenteditable]"), null);
  t.assert.doesNotMatch(text(".sri-brief"), /Draft — awaiting|Features/v);
  // Every point is one line; a row of a table is who and what.
  t.assert.deepStrictEqual(
    $$(".sri-brief-point").map((point) =>
      [...point.children].map((piece) => piece.textContent),
    ),
    [
      ["Decisions"],
      ["Test the second feature."],
      ["with whitened inputs"],
      ["Ada", "Rerun the sweep", ""],
      ["Noor", "a | b", "Friday"],
      ["An unbalanced ** mark stays as it is."],
    ],
  );
  t.assert.deepStrictEqual(
    $$(".sri-brief-heading").map((heading) => heading.textContent.trim()),
    ["Open"],
  );
  // A point that is cut off at the end of its line is shown whole when
  // clicked, and cut off again by another click.
  const [, point] = $$(".sri-brief-point");
  t.assert.strictEqual(point.title, "Test the second feature.");
  await click(point);
  t.assert.strictEqual(point.classList.contains("sri-open"), true);
  await click(point);
  t.assert.strictEqual(point.classList.contains("sri-open"), false);
  // What is censored, and what there is to do, are below it as on the
  // other sides.
  t.assert.match(
    text(".sri-censored > summary"),
    /Censored in the shared version · 1 passage/v,
  );
  t.assert.notStrictEqual($(".sri-meeting-foot .sri-approve"), null);
  await click('[data-act="back"]');
});

test("the brief the model wrote is a few words a point, with the notes one click under it", async (t) => {
  const before = meetingNotes.summary;
  meetingNotes.summary = [
    "# Features of tree tensor networks",
    "",
    "## Decisions",
    "",
    "- Test the first feature.",
    "- Test the second feature on three seeds before anything else.",
    "",
    "## Action items",
    "",
    "| Owner | Task |",
    "|---|---|",
    "| Ada | Rerun the sweep with whitened inputs |",
    "",
    "## Discussion",
    "",
    "- Ada said that an odd mark was left as it was **written**.",
  ].join("\n");
  // Until the model has written one, the page says that it is being
  // written, or offers to have it written.
  await click('.sri-rows [data-act="show-meeting"]');
  t.assert.strictEqual(text(".sri-brief-note").trim(), "Write a shorter brief");
  await click('[data-act="meeting-brief"]');
  t.assert.deepStrictEqual(calls("brief").at(-1), [
    "brief",
    "records/a/transcripts/1",
  ]);
  t.assert.match(text(".sri-brief-note"), /A shorter brief is being written/v);
  t.assert.strictEqual($('[data-act="meeting-brief"]'), null);

  // It arrives by itself, and takes the place of the notes cut down.
  Object.assign(meetingNotes, {
    briefing: false,
    brief: {
      inShort: "The second feature is tested next.",
      decisions: [{text: "Test the second feature", from: 2}],
      actions: [{owner: "Ada", task: "Rerun the sweep", due: "", from: 1}],
      questions: [],
      discussion: [
        {topic: "An odd mark", gist: "left as written", from: 1},
        {topic: "Of no one point", gist: "drawn from several", from: 0},
      ],
    },
  });
  heard["sri-meetings-changed"]();
  await flush();
  t.assert.strictEqual($(".sri-brief-note"), null);
  // The brief can be saved to a file, as it stands.
  await click('[data-act="meeting-download"]');
  t.assert.deepStrictEqual(calls("download").at(-1).slice(2), ["brief"]);
  t.assert.match(text(".sri-status"), /^Saved as /v);
  // A part without points is on the page, but not shown.
  t.assert.deepStrictEqual(
    $$(".sri-brief-part:not(.sri-brief-none) > .sri-brief-heading").map(
      (heading) => heading.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["Decisions 1 Add", "Action items 1 Add", "Discussion 2 Add"],
  );
  // What the meeting came to stands apart, above the parts; and the
  // points that stand alone on their lines are numbered.
  t.assert.strictEqual(
    text(".sri-brief > .sri-brief-gist").trim(),
    "The second feature is tested next.",
  );
  t.assert.deepStrictEqual(
    $$(".sri-brief-points").map((list) =>
      list.classList.contains("sri-brief-numbered"),
    ),
    [true, false, true, false],
  );
  const points = () =>
    $$(".sri-brief-point").map((point) =>
      [...point.children]
        .filter((piece) => "field" in piece.dataset)
        .map((piece) => piece.textContent),
    );
  t.assert.deepStrictEqual(points(), [
    ["Test the second feature"],
    ["Ada", "Rerun the sweep", ""],
    ["An odd mark", "left as written"],
    ["Of no one point", "drawn from several"],
  ]);
  // A click shows the point of the notes it was taken from; one that is
  // taken from no one point has nothing to show.
  const [decision, action, odd, several] = $$(".sri-brief-point");
  t.assert.deepStrictEqual(
    [decision, action, odd].map(
      (point) => point.querySelector(".sri-brief-full").textContent,
    ),
    [
      "Test the second feature on three seeds before anything else.",
      "Ada · Rerun the sweep with whitened inputs",
      "Ada said that an odd mark was left as it was written.",
    ],
  );
  await click(odd.querySelector("[data-more]"));
  t.assert.strictEqual(odd.classList.contains("sri-open"), true);
  await click(odd.querySelector("[data-more]"));
  t.assert.strictEqual(odd.classList.contains("sri-open"), false);
  t.assert.strictEqual(several.querySelector(".sri-brief-full"), null);
  t.assert.strictEqual(several.querySelector("[data-more]"), null);

  // Every piece of the brief is typed into where it stands, and kept when
  // it is left: no box opens, and there is nothing to press.
  t.assert.ok(
    $$(".sri-brief [data-field]").every(
      (piece) => piece.getAttribute("contenteditable") === "plaintext-only",
    ),
  );
  t.assert.strictEqual($$(".sri-brief [data-field]").length, 9);
  const leave = async (piece) => {
    piece.dispatchEvent(new dom.window.FocusEvent("focusout", {bubbles: true}));
    await flush();
  };

  const briefSaves = () => calls("brief-save");
  // Going in and out without a change sends nothing.
  await leave(decision.querySelector("[data-field]"));
  t.assert.deepStrictEqual(briefSaves(), []);
  decision.querySelector("[data-field]").textContent =
    "Test the second   feature first";
  await leave(decision.querySelector("[data-field]"));
  t.assert.strictEqual(briefSaves().length, 1);
  t.assert.deepStrictEqual(briefSaves()[0][2].decisions, [
    {text: "Test the second feature first", from: 2},
  ]);
  t.assert.strictEqual(text(".sri-status"), "Brief saved.");
  // What is left as it was is kept as it was.
  t.assert.deepStrictEqual(briefSaves()[0][2].discussion, [
    {topic: "An odd mark", gist: "left as written", from: 1},
    {topic: "Of no one point", gist: "drawn from several", from: 0},
  ]);
  // Enter starts a point under the one the caret is in; typed into, it is
  // a point of its own, taken from no point of the notes.
  const pressed = (piece, name) => {
    const event = new dom.window.KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true,
    });
    piece.dispatchEvent(event);
    return event.defaultPrevented;
  };

  // (The page was drawn afresh with what was kept, the caret having left.)
  const first = () => $('[data-part="decisions"] [data-field]');
  t.assert.strictEqual(first().textContent, "Test the second feature first");
  t.assert.strictEqual(pressed(first(), "Enter"), true);
  const added = $$('[data-part="decisions"] .sri-brief-point')[1];
  t.assert.strictEqual(added.classList.contains("sri-brief-fresh"), true);
  t.assert.deepStrictEqual(
    [
      added.dataset.from,
      added.querySelector("[data-more]"),
      added.querySelector("[data-field]").textContent,
    ],
    ["0", null, ""],
  );
  t.assert.strictEqual(
    document.activeElement,
    added.querySelector("[data-field]"),
  );
  added.querySelector("[data-field]").textContent = "Write it up after";
  await leave(added.querySelector("[data-field]"));
  t.assert.deepStrictEqual(briefSaves().at(-1)[2].decisions, [
    {text: "Test the second feature first", from: 2},
    {text: "Write it up after", from: 0},
  ]);
  // A point emptied of its words is gone; Backspace in an empty point
  // takes it away at once.
  added.querySelector("[data-field]").textContent = "";
  t.assert.strictEqual(
    pressed(added.querySelector("[data-field]"), "Backspace"),
    true,
  );
  t.assert.strictEqual(added.isConnected, false);
  await leave(first());
  t.assert.deepStrictEqual(briefSaves().at(-1)[2].decisions, [
    {text: "Test the second feature first", from: 2},
  ]);
  // Nothing has to be known about keys. The word at the end of a part's
  // heading adds a point at its end, with the caret in it.
  await click('[data-part="decisions"] [data-add]');
  const put = $$('[data-part="decisions"] .sri-brief-point').at(-1);
  t.assert.strictEqual(put.classList.contains("sri-brief-fresh"), true);
  t.assert.strictEqual(
    document.activeElement,
    put.querySelector("[data-field]"),
  );
  put.querySelector("[data-field]").textContent = "Plots from the rerun";
  // The caret leaves for the page itself, as on a click on empty space:
  // the brief is kept and drawn afresh, and the heading counts the point.
  $(".sri-main").focus();
  await leave(put.querySelector("[data-field]"));
  t.assert.deepStrictEqual(briefSaves().at(-1)[2].decisions, [
    {text: "Test the second feature first", from: 2},
    {text: "Plots from the rerun", from: 0},
  ]);
  t.assert.match(
    $('[data-part="decisions"] .sri-brief-heading').textContent,
    /Decisions\s+2\s/v,
  );
  // The mark at the end of a point takes it away, and that is kept.
  const kept = $$('[data-part="decisions"] .sri-brief-point').at(-1);
  t.assert.strictEqual(
    kept.querySelector("[data-field]").textContent,
    "Plots from the rerun",
  );
  await click(kept.querySelector("[data-drop]"));
  t.assert.strictEqual(kept.isConnected, false);
  t.assert.deepStrictEqual(briefSaves().at(-1)[2].decisions, [
    {text: "Test the second feature first", from: 2},
  ]);
  t.assert.ok(
    $$(".sri-brief-terse .sri-brief-point").every(
      (point) => point.querySelector("[data-drop]") !== null,
    ),
  );
  // A part without points is not shown. It is named under the brief, and
  // a click there starts its first point.
  const questions = () => $('[data-part="questions"]');
  const shown = () => !questions().classList.contains("sri-brief-none");
  t.assert.strictEqual(shown(), false);
  t.assert.deepStrictEqual(
    $$(".sri-brief-adds [data-add]").map((one) => one.textContent.trim()),
    ["Open question"],
  );
  await click('.sri-brief-adds [data-add="questions"]');
  t.assert.strictEqual(shown(), true);
  const asked = questions().querySelector(
    ":scope .sri-brief-point [data-field]",
  );
  t.assert.strictEqual(document.activeElement, asked);
  // Left without words, the part is put away again and nothing is sent.
  const sent = briefSaves().length;
  await leave(asked);
  t.assert.strictEqual(shown(), false);
  t.assert.strictEqual(briefSaves().length, sent);
  await click('.sri-brief-adds [data-add="questions"]');
  const again = $$('[data-part="questions"] [data-field]').at(-1);
  again.textContent = "Does it hold at another width?";
  await leave(again);
  t.assert.strictEqual(shown(), true);
  t.assert.deepStrictEqual(briefSaves().at(-1)[2].questions, [
    {text: "Does it hold at another width?", from: 0},
  ]);
  await click(again.closest(".sri-brief-point").querySelector("[data-drop]"));
  t.assert.deepStrictEqual(briefSaves().at(-1)[2].questions, []);
  t.assert.strictEqual(shown(), false);
  // A discussion point may be typed without its topic: it is kept.
  const topic = () =>
    $('[data-part="discussion"] .sri-brief-point [data-field="topic"]');
  topic().textContent = "";
  await leave(topic());
  t.assert.deepStrictEqual(briefSaves().at(-1)[2].discussion[0], {
    topic: "",
    gist: "left as written",
    from: 1,
  });
  topic().textContent = "An odd mark";
  await leave(topic());
  t.assert.strictEqual(
    briefSaves().at(-1)[2].discussion[0].topic,
    "An odd mark",
  );
  // What the meeting came to is typed into as well; Enter ends the typing.
  const gist = $(".sri-brief-gist");
  gist.textContent = "The second feature comes first.";
  t.assert.strictEqual(pressed(gist, "Enter"), true);
  await leave(gist);
  t.assert.strictEqual(
    briefSaves().at(-1)[2].inShort,
    "The second feature comes first.",
  );
  // A brief that was changed is the person's: the page says so, and asks
  // before the model writes another in its place. (The page is not drawn
  // afresh while the caret is in the brief.)
  document.activeElement.blur();
  heard["sri-meetings-changed"]();
  await flush();
  t.assert.match(text(".sri-brief-note"), /You changed this brief/v);
  t.assert.strictEqual(
    $('[data-act="meeting-brief"]').dataset.confirm,
    "Your changes go. Write it anew?",
  );
  meetingNotes.briefEdited = false;

  // A brief of earlier notes says so, and can be written anew.
  meetingNotes.briefStale = true;
  heard["sri-meetings-changed"]();
  await flush();
  t.assert.match(
    text(".sri-brief-note"),
    /Written from an earlier version of the notes · Write it anew/v,
  );
  await click('[data-act="meeting-brief"]');
  t.assert.match(text(".sri-brief-note"), /Being written anew/v);
  Object.assign(meetingNotes, {
    summary: before,
    brief: null,
    briefStale: false,
    briefing: false,
    briefEdited: false,
  });
  await click('[data-act="back"]');
});

test("a meeting's notes are typed into where they are read", async (t) => {
  await click('.sri-rows [data-act="show-meeting"]');
  await click('[data-act="meeting-tab"][data-id="notes"]');
  t.assert.strictEqual(text(".sri-title"), "Features of tree tensor networks");
  t.assert.match(
    text(".sri-meeting-choice"),
    /Suggested by the model: Mostly results\./v,
  );
  t.assert.match(
    $('.sri-meeting-choice [data-act="meeting-research"]').title,
    /only that version can be saved or added to SRI/v,
  );
  // Markdown is shown as headings and bold words, not as its marks.
  t.assert.deepStrictEqual(
    $$(".sri-md-heading").map((heading) => heading.textContent),
    ["Features", "Open"],
  );
  t.assert.deepStrictEqual(
    $$(".sri-summary-view strong").map((bold) => bold.textContent),
    ["Draft — awaiting review.", "Decisions", "whitened", "sweep"],
  );
  // What the notes say about themselves is set small, but stays in them.
  t.assert.deepStrictEqual(
    $$(".sri-md-label").map((line) => line.textContent),
    ["Draft — awaiting review."],
  );
  t.assert.doesNotMatch(text(".sri-summary-view"), /[#>]/v);
  // A table is rows of cells, not rows of bars.
  t.assert.deepStrictEqual(
    $$(".sri-md-row").map((row) =>
      [...row.children].map((cell) => cell.textContent),
    ),
    [
      ["Owner", "Task", "Due"],
      ["Ada", "Rerun the sweep", ""],
      ["Noor", "a | b", "Friday"],
    ],
  );
  t.assert.strictEqual($$(".sri-md-head").length, 1);
  t.assert.doesNotMatch(text(".sri-summary-view"), /---|\| Owner/v);
  // The notes stand without a label of their own, and are not yet
  // approved: the foot of the page offers that.
  t.assert.strictEqual($(".sri-block-label"), null);
  t.assert.strictEqual(text(".sri-notes-where"), "");
  t.assert.notStrictEqual($(".sri-meeting-foot .sri-approve"), null);
  // A research meeting says in one line what its shared version leaves
  // out; the line opens into the passages, and stays open when one of
  // them is changed.
  t.assert.strictEqual(
    text(".sri-censored > summary").trim(),
    "Censored in the shared version · 1 passage",
  );
  t.assert.strictEqual($(".sri-censored").open, false);
  t.assert.match(text(".sri-censored"), /hiring “the offer”/v);
  t.assert.strictEqual($("webview"), null);

  // The notes themselves are what is typed into: no box, no Save.
  const notes = $("[data-summary]");
  t.assert.strictEqual(notes.getAttribute("contenteditable"), "plaintext-only");
  t.assert.strictEqual($(".sri-main textarea"), null);
  t.assert.strictEqual($('[data-act="save-summary"]'), null);
  // Going in and out without a change sends nothing: what is shown reads
  // back as exactly the Markdown it came from.
  notes.dispatchEvent(new dom.window.Event("input", {bubbles: true}));
  await leaveNotes();
  t.assert.deepStrictEqual(saves(), []);

  // A change is saved on leaving, as Markdown, naming the version it follows.
  const before = meetingNotes.summary;
  typeInto(
    $$(".sri-md-line").find((line) => line.textContent.startsWith("- Test")),
    "- Test the second feature, then the third.",
  );
  t.assert.deepStrictEqual(saves(), []);
  await leaveNotes();
  t.assert.deepStrictEqual(saves(), [
    [
      "save",
      "records/a/transcripts/1",
      "d1",
      before.replace("second feature.", "second feature, then the third."),
    ],
  ]);
  t.assert.strictEqual(text(".sri-notes-saved"), "Saved");
  t.assert.match(text(".sri-summary-view"), /then the third\./v);

  // Left alone for a moment, typing saves itself; the next version is named.
  typeInto($$(".sri-md-line").at(-1), "## Next steps");
  await wait(1100);
  await flush();
  t.assert.strictEqual(saves().length, 2);
  t.assert.strictEqual(saves()[1][2], "d2");
  t.assert.match(saves()[1][3], /\n## Next steps$/v);
  // Marks typed as text show as what they mean once the notes are left.
  t.assert.strictEqual($$(".sri-md-heading").length, 2);
  await leaveNotes();
  t.assert.deepStrictEqual(
    $$(".sri-md-heading").map((heading) => heading.textContent),
    ["Features", "Open", "Next steps"],
  );
  t.assert.strictEqual(saves().length, 2);

  // What is typed survives the page being drawn for another reason.
  typeInto($$(".sri-md-heading").at(-1), "Typed and not yet saved");
  await click('.sri-meeting-choice [data-act="meeting-research"]');
  t.assert.match(text(".sri-summary-view"), /Typed and not yet saved/v);
  await leaveNotes();
  t.assert.strictEqual(saves().length, 3);
  t.assert.match(saves()[2][3], /\n## Typed and not yet saved$/v);

  // A cell is typed into like a line. Only the row that changed is written
  // anew; the others, and the rule under the first, stay as they were.
  const cellOf = (words) =>
    $$(".sri-md-cell").find((cell) => cell.textContent === words);
  const press = (cell, name, shiftKey = false) => {
    document.getSelection().collapse(cell, 0);
    cell.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", {
        key: name,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  };

  typeInto(cellOf("Friday"), "Monday");
  await leaveNotes();
  t.assert.strictEqual(saves().length, 4);
  t.assert.deepStrictEqual(
    saves()[3][3]
      .split("\n")
      .filter((line) => line.startsWith("|")),
    [
      "| Owner | Task | Due |",
      "|:--|---|--:|",
      "| Ada   | Rerun the **sweep** |  |",
      String.raw`| Noor | a \| b | Monday |`,
    ],
  );

  // Enter in a cell starts a row under it; Tab goes from cell to cell.
  press(cellOf("Ada"), "Enter");
  t.assert.strictEqual($$(".sri-md-row").length, 4);
  const [first, second, ...others] = $$(".sri-md-row")[2].children;
  t.assert.strictEqual(others.length, 1);
  t.assert.strictEqual(document.getSelection().anchorNode, first);
  press(first, "Tab");
  t.assert.strictEqual(document.getSelection().anchorNode, second);
  press(second, "Tab", true);
  t.assert.strictEqual(document.getSelection().anchorNode, first);
  typeInto(first, "Sam");
  typeInto(second, "Book the rooms");
  await leaveNotes();
  t.assert.strictEqual(saves().length, 5);
  t.assert.deepStrictEqual(
    saves()[4][3]
      .split("\n")
      .filter((line) => line.startsWith("|")),
    [
      "| Owner | Task | Due |",
      "|:--|---|--:|",
      "| Ada   | Rerun the **sweep** |  |",
      "| Sam | Book the rooms |  |",
      String.raw`| Noor | a \| b | Monday |`,
    ],
  );
  // Tab after the last cell starts a row too; left empty, it is not kept.
  press(cellOf("Monday"), "Tab");
  t.assert.strictEqual($$(".sri-md-row").length, 5);
  await leaveNotes();
  t.assert.strictEqual(saves().length, 5);
  t.assert.strictEqual($$(".sri-md-row").length, 4);

  // Emptied notes are not saved over what was there.
  $("[data-summary]").replaceChildren();
  $("[data-summary]").dispatchEvent(
    new dom.window.Event("input", {bubbles: true}),
  );
  await leaveNotes();
  t.assert.strictEqual(saves().length, 5);
  t.assert.match(text(".sri-notes-saved"), /cannot be empty/v);
});

test("a research meeting is censored, approved and saved on its own page", async (t) => {
  // The last test left the notes emptied on the page; what is saved shows.
  await click('[data-act="back"]');
  await click('.sri-rows [data-act="show-meeting"]');
  await click('[data-act="meeting-tab"][data-id="notes"]');
  const id = "records/a/transcripts/1";
  t.assert.strictEqual($('[data-act="meeting-drive"]'), null);

  // A passage the model would censor can be kept after all, and removed again.
  $(".sri-censored").open = true;
  $(".sri-censored").dispatchEvent(new dom.window.Event("toggle"));
  await click('[data-act="censor-keep"]');
  t.assert.strictEqual($(".sri-censored").open, true);
  t.assert.deepStrictEqual(calls("censor").at(-1), [
    "censor",
    id,
    "d6",
    {flag: 1, removed: false},
  ]);
  t.assert.match(
    text(".sri-main"),
    /Censored in the shared version · 0 passages/v,
  );
  t.assert.strictEqual($(".sri-censored li").dataset.removed, "false");
  t.assert.match(text(".sri-status"), /Kept after all/v);
  await click('[data-act="censor-remove"]');
  t.assert.deepStrictEqual(calls("censor").at(-1)[3], {flag: 1, removed: true});

  // What was said is on the same page: as shared, with a mark where a
  // passage was taken out, or as said.
  await click('[data-act="meeting-tab"][data-id="transcript"]');
  t.assert.deepStrictEqual(meetingCalls.at(-1), ["transcript", id]);
  t.assert.deepStrictEqual(
    $$(".sri-turn-who").map((who) => who.textContent),
    ["Ada", "Noor"],
  );
  t.assert.strictEqual(text(".sri-removed"), "removed: hiring");
  t.assert.doesNotMatch(text(".sri-transcript"), /the offer/v);
  t.assert.match(text(".sri-block-bar"), /As shared/v);
  // The transcript can be saved to a file, as it is shown.
  await click('[data-act="meeting-download"]');
  t.assert.deepStrictEqual(calls("download").at(-1), [
    "download",
    id,
    "transcript-shared",
  ]);
  t.assert.strictEqual(text(".sri-status"), "Saved as 2026-11-04 Features.md.");
  await click('[data-act="transcript-version"][data-id="original"]');
  t.assert.match(text(".sri-transcript"), /talk about the offer before/v);
  t.assert.strictEqual($(".sri-censor-selection"), null);
  t.assert.match(text(".sri-block-bar"), /never leaves this computer/v);
  // No file picked, nothing said.
  savedTo = null;
  $(".sri-status").textContent = "";
  await click('[data-act="meeting-download"]');
  t.assert.deepStrictEqual(calls("download").at(-1), [
    "download",
    id,
    "transcript",
  ]);
  t.assert.strictEqual(text(".sri-status"), "");
  savedTo = "/home/ada/Downloads/2026-11-04 Features.md";
  await click('[data-act="transcript-version"][data-id="shared"]');

  // Words selected in the shared transcript can be censored too.
  const censor = $(".sri-censor-selection");
  t.assert.strictEqual(censor.disabled, true);
  const words = $$(".sri-turn-said")[1].firstChild;
  const range = document.createRange();
  range.setStart(words, words.textContent.indexOf("Sam"));
  range.setEnd(words, words.textContent.indexOf("Sam") + "Sam agrees".length);
  document.getSelection().removeAllRanges();
  document.getSelection().addRange(range);
  document.dispatchEvent(new dom.window.Event("selectionchange"));
  t.assert.strictEqual(censor.disabled, false);
  await click(censor);
  t.assert.deepStrictEqual(calls("censor").at(-1)[3], {quote: "Sam agrees"});
  t.assert.deepStrictEqual(
    $$(".sri-removed").map((mark) => mark.textContent),
    ["removed: hiring", "removed: other-sensitive"],
  );
  t.assert.match(
    text(".sri-status"),
    /Check that the notes do not mention it/v,
  );

  // Approval is of exactly the version shown, under a name; only then can
  // it be saved anywhere.
  await click('[data-act="meeting-tab"][data-id="notes"]');
  t.assert.strictEqual($('.sri-approve [name="text"]').value, "Ada Park");
  await submit(".sri-approve");
  t.assert.deepStrictEqual(calls("approve"), [
    ["approve", id, meetingCalls.at(-1)[2], "Ada Park"],
  ]);
  t.assert.strictEqual($(".sri-approve"), null);
  t.assert.strictEqual(text(".sri-notes-where"), "Approved by Ada Park");
  t.assert.match(text(".sri-status"), /Nothing has been saved anywhere yet/v);

  await click('[data-act="meeting-drive"]');
  t.assert.strictEqual(calls("publish").at(-1)[3], "drive");
  t.assert.strictEqual(
    $('[data-act="open-thread"]').dataset.id,
    "https://docs.google.com/document/d/abc/edit",
  );
  t.assert.strictEqual($('[data-act="meeting-drive"]'), null);
  // Saved, what it censors can no longer change.
  t.assert.strictEqual($('[data-act="censor-keep"]'), null);
  t.assert.match(text(".sri-main"), /can no longer change/v);

  const papers = store.read().papers.length;
  await click('[data-act="meeting-sri"]');
  t.assert.strictEqual(calls("publish").at(-1)[3], "sri");
  t.assert.strictEqual(store.read().papers.length, papers + 1);
  t.assert.strictEqual(
    text('.sri-nav-item[data-go="papers"] .sri-nav-count'),
    String(papers + 1),
  );
  // The artifact opens from the meeting, and Back returns to the meeting.
  await click('.sri-meeting-foot [data-act="open-paper"]');
  t.assert.strictEqual(
    $(".sri-title-input").value,
    "Features of tree tensor networks, 2026-11-04",
  );
  await click('[data-act="back"]');
  t.assert.strictEqual(text(".sri-title"), "Features of tree tensor networks");
});

test("a meeting fetched or prepared in the background shows by itself", async (t) => {
  await click('.sri-nav-item[data-go="meetings"]');
  t.assert.deepStrictEqual(
    $$(`${held} .sri-row-title`).map((title) => title.textContent),
    [],
  );
  // A new one arrives while its preparation is failing.
  meetingList.unshift({
    id: "records/d/transcripts/4",
    title: "Planning call",
    start: "2026-11-05T09:00:00Z",
    status: "preparation_failed",
    participants: ["Noor"],
    research: unknown,
    problem: "Codex did not complete.",
  });
  heard["sri-meetings-changed"]();
  await flush();
  t.assert.deepStrictEqual(
    $$(`${held} .sri-row-title`).map((title) => title.textContent),
    ["Planning call"],
  );
  t.assert.match(text(`${held} .sri-row-meta`), /Could not be prepared/v);

  // Its page says why, and it can be tried again.
  await click('.sri-rows [data-act="show-meeting"]');
  t.assert.match(text(".sri-problem"), /Codex did not complete\./v);
  await click('[data-act="meeting-retry"]');
  t.assert.deepStrictEqual(meetingCalls.at(-1), [
    "retry",
    "records/d/transcripts/4",
  ]);
  t.assert.strictEqual($(".sri-problem"), null);
  t.assert.match(text(".sri-lede"), /Being prepared/v);
  await click('.sri-nav-item[data-go="home"]');
});

// A key pressed with Ctrl or Command held, wherever the caret is.
const shortcut = (name, held) => {
  const pressed = new dom.window.KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...held,
  });
  (document.activeElement ?? document.body).dispatchEvent(pressed);
  return pressed;
};

// The words under a highlight, match by match.
const marked = (name) =>
  (dom.window.CSS.highlights.get(name)?.ranges ?? []).map((range) =>
    range.toString(),
  );

test("words are found on the page that is open, without changing it", async (t) => {
  await click('.sri-nav-item[data-go="meetings"]');
  await click('.sri-segment[data-id="all"]');
  await click(
    $$(`${held} .sri-row-main`).find((row) =>
      row.textContent.includes("Features of tree"),
    ),
  );
  await click('[data-act="meeting-tab"][data-id="notes"]');
  const notes = $("[data-summary]").cloneNode(true);
  const saved = saves().length;
  t.assert.strictEqual($(".sri-find").hidden, true);

  // Ctrl+F, or Command+F, opens a small bar with the caret in it.
  t.assert.strictEqual(shortcut("f", {ctrlKey: true}).defaultPrevented, true);
  t.assert.strictEqual($(".sri-find").hidden, false);
  t.assert.strictEqual(document.activeElement, $(".sri-find-input"));

  // Every match is marked, whatever its case, and counted.
  fill(".sri-find-input", "FEATURE");
  const shown = text(".sri-main").toLowerCase().split("feature").length - 1;
  t.assert.ok(shown >= 3);
  t.assert.strictEqual(text(".sri-find-count"), `1 of ${shown}`);
  t.assert.deepStrictEqual(
    marked("sri-find").map((words) => words.toLowerCase()),
    Array.from({length: shown}, () => "feature"),
  );
  t.assert.strictEqual(marked("sri-find-current").length, 1);
  // A match runs across a bold word, and blank space is one space.
  fill(".sri-find-input", "rerun the   sweep");
  t.assert.deepStrictEqual(marked("sri-find"), ["Rerun the sweep"]);
  fill(".sri-find-input", "features of TREE");
  t.assert.deepStrictEqual(marked("sri-find"), ["Features of tree"]);
  // Marking changes nothing on the page: the notes stand as they stood.
  t.assert.strictEqual($("[data-summary]").isEqualNode(notes), true);
  t.assert.strictEqual(saves().length, saved);

  // Enter goes to the next match, Shift+Enter back, round and round.
  fill(".sri-find-input", "the");
  const count = () => text(".sri-find-count");
  const [, total] = count().split(" of ", 2);
  t.assert.ok(Number(total) > 2);
  key(".sri-find-input", "Enter");
  t.assert.strictEqual(count(), `2 of ${total}`);
  shortcut("Enter", {shiftKey: true});
  shortcut("Enter", {shiftKey: true});
  t.assert.strictEqual(count(), `${total} of ${total}`);
  t.assert.strictEqual(shortcut("g", {metaKey: true}).defaultPrevented, true);
  t.assert.strictEqual(count(), `1 of ${total}`);
  shortcut("g", {metaKey: true, shiftKey: true});
  t.assert.strictEqual(count(), `${total} of ${total}`);

  // Words that are not there say so, and nothing stays marked.
  fill(".sri-find-input", "looks real");
  t.assert.strictEqual(count(), "No matches");
  t.assert.strictEqual(dom.window.CSS.highlights.has("sri-find"), false);
  // The page is drawn anew under the bar: the same words are found in it.
  await click('[data-act="meeting-tab"][data-id="transcript"]');
  t.assert.strictEqual(count(), "1 of 1");
  t.assert.deepStrictEqual(marked("sri-find"), ["looks real"]);

  // Esc closes the bar and takes the marks away.
  key(".sri-find-input", "Escape");
  t.assert.strictEqual($(".sri-find").hidden, true);
  t.assert.strictEqual(dom.window.CSS.highlights.size, 0);
  // Without the bar, the key for the next match is left alone.
  t.assert.strictEqual(shortcut("g", {metaKey: true}).defaultPrevented, false);

  // An artifact is read in a page of its own, which does the finding.
  await click('.sri-nav-item[data-go="papers"]');
  await click(
    $$('[data-act="open-paper"]').find((row) =>
      row.textContent.includes("Features of tree"),
    ),
  );
  await click('[data-act="read-paper"]');
  const reader = $("webview.sri-reader");
  shortcut("f", {metaKey: true});
  fill(".sri-find-input", "tensor");
  t.assert.deepStrictEqual(readerAsked, [
    ["looks real", "new"],
    ["tensor", "new"],
  ]);
  heard["sri-found"]({}, 5, 2);
  t.assert.strictEqual(count(), "2 of 5");
  t.assert.strictEqual(document.activeElement, $(".sri-find-input"));
  key(".sri-find-input", "Enter");
  t.assert.deepStrictEqual(readerAsked.at(-1), ["tensor", "next"]);
  // The same keys pressed inside the artifact's page come from the main
  // process.
  heard["sri-find"]({}, "previous");
  t.assert.deepStrictEqual(readerAsked.at(-1), ["tensor", "previous"]);
  heard["sri-found"]({}, 0, 0);
  t.assert.strictEqual(count(), "No matches");
  key(".sri-find-input", "Escape");
  t.assert.deepStrictEqual(readerAsked.at(-1), ["", "stop"]);
  // The page that shows a PDF cannot find words, and the bar says so.
  reader.setAttribute("src", "file:///library/papers/one.pdf");
  heard["sri-find"]({}, "open");
  t.assert.strictEqual($(".sri-find").hidden, false);
  t.assert.strictEqual(count(), "Cannot search a PDF here");
  t.assert.strictEqual(readerAsked.length, 5);
});

test("meetings are searched for words, and one found opens where they are", async (t) => {
  key(".sri-find-input", "Escape");
  await click('.sri-nav-item[data-go="meetings"]');
  const pressed = () =>
    $$(".sri-segment").map((one) => one.getAttribute("aria-pressed"));
  // Typed words are searched for once typing pauses, among all meetings.
  $("[data-search]").focus();
  fill("[data-search]", "Sweep");
  t.assert.strictEqual(calls("search").length, 0);
  await wait(250);
  await flush();
  t.assert.deepStrictEqual(calls("search"), [["search", "Sweep"]]);
  t.assert.deepStrictEqual(
    $$(`${held} .sri-row-title`).map((title) => title.textContent),
    ["Features of tree tensor networks", "An older call"],
  );
  t.assert.strictEqual(
    text(".sri-hits-count").trim(),
    "2 meetings mention “Sweep”",
  );
  t.assert.deepStrictEqual(pressed(), ["false", "false"]);
  // Each says where the words are, with a line they are in marked.
  t.assert.strictEqual(text(".sri-hit-where"), "Notes 1 · Transcript 2");
  t.assert.strictEqual(
    text(".sri-hit"),
    "Ada [0:00:05]: We should talk about the offer before the sweep.",
  );
  t.assert.deepStrictEqual(
    $$(".sri-hit-mark").map((one) => one.textContent),
    ["sweep"],
  );
  // The list was drawn again under the caret, which stayed in the box.
  t.assert.strictEqual(document.activeElement, $("[data-search]"));
  t.assert.strictEqual($("[data-search]").value, "Sweep");

  // A meeting found opens on the side its words are on, the transcript as
  // said, with the find bar marking them.
  await click($$(`${held} .sri-row-main`)[0]);
  await flush();
  t.assert.strictEqual(
    $('[data-act="meeting-tab"][data-id="transcript"]').getAttribute(
      "aria-pressed",
    ),
    "true",
  );
  t.assert.match(text(".sri-block-label").trim(), /^As said/v);
  t.assert.strictEqual($(".sri-find").hidden, false);
  t.assert.strictEqual($(".sri-find-input").value, "sweep");
  t.assert.deepStrictEqual(marked("sri-find"), ["sweep"]);
  key(".sri-find-input", "Escape");
  // Back at the list, the search is as it was.
  await click('[data-act="back"]');
  t.assert.strictEqual($("[data-search]").value, "Sweep");
  t.assert.strictEqual($$(`${held} .sri-row`).length, 2);

  // Words no meeting holds say so.
  fill("[data-search]", "nothing like it");
  await wait(250);
  await flush();
  t.assert.strictEqual(
    text(".sri-empty").trim(),
    "No meeting mentions “nothing like it”.",
  );
  // Escape empties the search: the meetings are listed as before.
  key("[data-search]", "Escape");
  await flush();
  t.assert.strictEqual($("[data-search]").value, "");
  t.assert.strictEqual($(".sri-hits-count"), null);
  t.assert.deepStrictEqual(pressed(), ["false", "true"]);
  // Choosing which meetings to list ends a search too.
  fill("[data-search]", "sweep");
  await click('.sri-segment[data-id="waiting"]');
  t.assert.strictEqual($("[data-search]").value, "");
  t.assert.deepStrictEqual(pressed(), ["true", "false"]);
  await wait(250);
  await flush();
  t.assert.strictEqual($(".sri-hits-count"), null);

  // Enter opens the first meeting found, without waiting for the pause.
  const asked = calls("search").length;
  fill("[data-search]", "sweep");
  key("[data-search]", "Enter");
  await flush();
  t.assert.strictEqual(calls("search").length, asked + 1);
  t.assert.strictEqual(text(".sri-title"), "Features of tree tensor networks");
  key(".sri-find-input", "Escape");
  await click('.sri-nav-item[data-go="meetings"]');
  fill("[data-search]", "");
  await flush();
  t.assert.strictEqual($(".sri-hits-count"), null);
});

test("someone new signs in to Google with one button, and Codex is not part of it", async (t) => {
  // Nothing is in place: no client description, no Google, no Codex.
  meetingsSetup.client = "missing";
  meetingsSetup.codex = "missing";
  googleConnected = false;
  waitingReady = false;
  await click('.sri-nav-item[data-go="home"]');
  heard["sri-meetings-changed"]();
  await flush();
  // The overview says so, first in the line of what else waits for the
  // person: before the meetings to look at and what the library holds.
  t.assert.ok(alsoOfLibrary().length > 0);
  t.assert.deepStrictEqual(alsoWaiting(), [
    [
      "sign in with Google, for your calendar and the notes of your meetings",
      "meetings",
    ],
    ["3 meetings to look at", "meetings"],
    ...alsoOfLibrary(),
  ]);
  t.assert.match(
    text(".sri-also"),
    /^ Also waiting: sign in with Google, .* your meetings · 3 meetings to look at · /v,
  );
  const row = $('.sri-also [data-go="meetings"]');
  await click(row);
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  // One button. This copy of the app has no file that describes it to
  // Google, so a line says that the button asks for it first.
  t.assert.deepStrictEqual(
    $$(".sri-setup .sri-button").map((button) => button.textContent.trim()),
    ["Sign in with Google"],
  );
  t.assert.match(
    text(".sri-google-client"),
    /first asks for the file google-client\.json, once/v,
  );
  // Asked for the file, the person picks none: nothing has happened.
  clientPicked = false;
  await click('[data-act="google-sign-in"]');
  t.assert.strictEqual(meetingsAsked.at(-1), "sign-in");
  t.assert.notStrictEqual($(".sri-setup"), null);

  // Codex is no step of signing in: it stands apart, as what notes from
  // transcripts need, and says that the calendar does not need it.
  t.assert.match(
    text(".sri-codex-note"),
    /npm install -g @openai\/codex.+codex login/sv,
  );
  t.assert.match(
    text(".sri-codex-note"),
    /The calendar and planned meetings do not need it/v,
  );
  codexAfterCheck = "signed-out";
  await click('[data-act="meetings"][data-id="codex"]');
  t.assert.match(text(".sri-codex-note"), /installed but not signed in/v);
  await click('[data-act="meetings"][data-id="codex-page"]');
  t.assert.strictEqual(meetingsAsked.at(-1), "codex-page");

  // The file picked, the same click signs in. Signed in without Codex,
  // the person is signed in all the same, and the note about Codex stays.
  clientPicked = true;
  await click('[data-act="google-sign-in"]');
  t.assert.strictEqual($(".sri-setup"), null);
  t.assert.match(
    text(".sri-detail-foot"),
    /Signed in to Google as ada@iliad\.ac/v,
  );
  t.assert.notStrictEqual($(".sri-codex-note"), null);
  codexAfterCheck = "ready";
  await click('[data-act="meetings"][data-id="codex"]');
  t.assert.strictEqual($(".sri-codex-note"), null);
  waitingReady = true;
  heard["sri-meetings-changed"]();
  await flush();
  await click('.sri-nav-item[data-go="home"]');
  // Signed in, the overview no longer asks for it.
  t.assert.deepStrictEqual(alsoWaiting(), [
    ["3 meetings to look at", "meetings"],
    ...alsoOfLibrary(),
  ]);
  await click('.sri-nav-item[data-go="meetings"]');
});

test("artifacts are listed by project, and each says whether it is self-made or context, once one has said which", async (t) => {
  key(".sri-find-input", "Escape");
  await click('.sri-nav-item[data-go="papers"]');
  // The names under a project ("none" for those of no project), newest
  // first; null if nothing is listed under it.
  const group = (projectId) =>
    $(`.sri-file-group[data-project="${projectId}"]`) &&
    $$(`.sri-file-group[data-project="${projectId}"] .sri-row-title`).map(
      (title) => title.textContent,
    );
  const row = (title) =>
    $$(".sri-rows .sri-row").find(
      (one) => one.querySelector(".sri-row-title").textContent === title,
    );
  const kindOf = (title) =>
    store.read().papers.find((one) => one.title === title).kind;
  // What an artifact's line says it is: its kind, or the question which.
  const says = (title) =>
    row(title).querySelector(".sri-file-ask")
      ? "Self-made or context?"
      : row(title).querySelector(".sri-file-note").textContent.trim();
  const project = store
    .read()
    .projects.find((one) => one.title === "Attention study").id;
  // A meeting's notes were written here: self-made from the start, and of
  // no project. The one of the project stands under the project, before it.
  const notes = "Features of tree tensor networks, 2026-11-04";
  t.assert.deepStrictEqual(
    $$(".sri-file-group").map((one) => one.dataset.project),
    [project, "none"],
  );
  t.assert.strictEqual($(".sri-file-group[data-kind]"), null);
  t.assert.deepStrictEqual(group("none"), [notes]);
  t.assert.deepStrictEqual(group(project), ['<img src=x onerror="bad()">']);
  t.assert.strictEqual(says(notes), "Self-made");
  t.assert.match(
    text('.sri-file-group[data-project="none"] .sri-section-head'),
    /^ In no project 1 $/v,
  );
  t.assert.match(
    text(`.sri-file-group[data-project="${project}"] .sri-section-head`),
    /^ Attention study 1 $/v,
  );
  // The gray column says the kind, now that the heading says the project.
  t.assert.deepStrictEqual(
    $$(".sri-file-head span").map((name) => name.textContent),
    ["", "Name", "Kind", "Size", "Added"],
  );

  // An upload is neither until one says, which its line asks.
  const before = store.read().papers.length;
  await click('[data-act="upload"]');
  await imported(before + 1);
  const uploaded = "Attention notes";
  t.assert.deepStrictEqual(group("none"), [uploaded, notes]);
  t.assert.match(
    text('.sri-file-group[data-project="none"] .sri-section-head'),
    /^ In no project 2 $/v,
  );
  t.assert.deepStrictEqual(
    [uploaded, '<img src=x onerror="bad()">', notes].map((title) =>
      says(title),
    ),
    ["Self-made or context?", "Self-made or context?", "Self-made"],
  );
  t.assert.strictEqual(
    row(notes).querySelector('[data-act="paper-own"]'),
    null,
  );
  await click(row(uploaded).querySelector('[data-act="paper-context"]'));
  // It stays where it stood, and says what it is.
  t.assert.deepStrictEqual(group("none"), [uploaded, notes]);
  t.assert.strictEqual(says(uploaded), "Context");
  t.assert.strictEqual(text(".sri-status"), "Marked as context.");
  t.assert.strictEqual(kindOf(uploaded), "context");
  await click(
    row('<img src=x onerror="bad()">').querySelector('[data-act="paper-own"]'),
  );
  // With every one said, nothing is left to ask about.
  t.assert.strictEqual($(".sri-file-ask"), null);
  t.assert.strictEqual($('.sri-main [data-act="paper-own"]'), null);
  t.assert.deepStrictEqual(group(project), ['<img src=x onerror="bad()">']);
  t.assert.strictEqual(says('<img src=x onerror="bad()">'), "Self-made");

  // On the artifact's page it is changed, or taken back by saying the same
  // again, without the page being drawn afresh.
  await click(row(uploaded).querySelector('[data-act="open-paper"]'));
  const titleBox = $(".sri-title-input");
  const pressed = () =>
    $$(".sri-facts .sri-segment")
      .filter((segment) => segment.getAttribute("aria-pressed") === "true")
      .map((segment) => segment.textContent.trim());
  t.assert.deepStrictEqual(pressed(), ["Context"]);
  await click('.sri-facts [data-act="paper-own"]');
  t.assert.strictEqual(kindOf(uploaded), "own");
  t.assert.deepStrictEqual(pressed(), ["Self-made"]);
  await click('.sri-facts [data-act="paper-own"]');
  t.assert.strictEqual(kindOf(uploaded), null);
  t.assert.deepStrictEqual(pressed(), []);
  t.assert.strictEqual(text(".sri-status"), "No longer marked.");
  t.assert.strictEqual($(".sri-title-input"), titleBox);
  await click('[data-act="back"]');
  t.assert.deepStrictEqual(group("none"), [uploaded, notes]);
  t.assert.strictEqual(says(uploaded), "Self-made or context?");
  t.assert.strictEqual($$(".sri-file-ask").length, 1);

  // In a project the artifacts are one list, which says the kind of each.
  await click('.sri-nav-item[data-go="projects"]');
  await click('[data-act="show-project"]');
  t.assert.deepStrictEqual(
    $$(".sri-file-head span").map((name) => name.textContent),
    ["", "Name", "Kind", "Size", "Added"],
  );
  t.assert.strictEqual(text(".sri-file-note"), "Self-made");
});

test("a Zulip message arrives as a topic to look over, in Muse's words where it has any", async (t) => {
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/30/topic/plans/near/100";
  const own = {
    draft: "100-1",
    text: "Why does the probe fail on seed 3? We tried two widths.",
    detail: "Why does the **probe** fail on seed 3?\n\nWe tried two widths.",
    thread,
    askedBy: "Bob",
    muse: "asked",
  };
  const value = (name) => $(`dialog [name="${name}"]`).value;
  // It is picked on the Zulip side; SRI comes up with it.
  await click('[data-workspace="zulip"]');
  t.assert.strictEqual($("#sri").hidden, true);
  const questions = store.read().questions.length;
  heard["sri-draft-question"]({}, own);
  await flush();
  t.assert.strictEqual($("#sri").hidden, false);
  t.assert.strictEqual(
    $('.sri-nav-item[data-go="questions"]').getAttribute("aria-current"),
    "page",
  );
  t.assert.strictEqual(text(".sri-dialog-title"), "Topic from a Zulip message");
  t.assert.strictEqual(value("text"), own.text);
  t.assert.strictEqual(value("detail"), own.detail);
  t.assert.strictEqual(value("thread"), thread);
  t.assert.strictEqual($('dialog [name="thread"]').readOnly, true);
  t.assert.strictEqual(value("askedBy"), "Bob");
  // Which project the topic is to be in is asked in those words.
  t.assert.match(
    $('dialog [name="projectId"]')
      .closest("label")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim(),
    /^In which project No project( |$)/v,
  );
  t.assert.match(text(".sri-draft-note"), /Muse is phrasing them as a topic/v);
  // Nothing is added until the person says so.
  t.assert.strictEqual(store.read().questions.length, questions);

  // Muse's wording replaces what was left as it came, and nothing else.
  fill('dialog [name="text"]', "Why does the probe fail on seed 3?");
  heard["sri-draft-question"](
    {},
    {
      ...own,
      text: "What makes the probe fail on one seed?",
      detail: "Known: it fails only on seed 3.\nTried: two widths.",
      askedBy: "Bob, phrased by Muse",
      muse: "done",
    },
  );
  await flush();
  t.assert.strictEqual(value("text"), "Why does the probe fail on seed 3?");
  t.assert.strictEqual(
    value("detail"),
    "Known: it fails only on seed 3.\nTried: two widths.",
  );
  t.assert.strictEqual(value("askedBy"), "Bob, phrased by Muse");
  t.assert.match(text(".sri-draft-note"), /^Phrased by Muse from the message/v);
  // Wording for some other message's question changes nothing here.
  heard["sri-draft-question"](
    {},
    {...own, draft: "999-1", detail: "Not this one.", muse: "done"},
  );
  await flush();
  t.assert.match(value("detail"), /^Known: it fails only on seed 3/v);

  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  const added = store.read().questions.at(-1);
  t.assert.strictEqual(store.read().questions.length, questions + 1);
  t.assert.deepStrictEqual(
    {
      text: added.text,
      detail: added.detail,
      askedBy: added.askedBy,
      threads: added.threads,
    },
    {
      text: "Why does the probe fail on seed 3?",
      detail: "Known: it fails only on seed 3.\nTried: two widths.",
      askedBy: "Bob, phrased by Muse",
      threads: [thread],
    },
  );
  t.assert.strictEqual(text(".sri-status"), "Topic added.");
  t.assert.ok(
    $$(".sri-main .sri-row-title, .sri-main .sri-question-title").some(
      (title) =>
        title.textContent.includes("Why does the probe fail on seed 3?"),
    ) || text(".sri-main").includes("Why does the probe fail on seed 3?"),
  );
  // Its wording arriving after the dialog is gone opens nothing.
  heard["sri-draft-question"]({}, {...own, muse: "done"});
  await flush();
  t.assert.strictEqual($("dialog"), null);

  // Without Muse, or when Muse gives nothing, the dialog says whose words
  // these are.
  heard["sri-draft-question"]({}, {...own, draft: "101-1", muse: "none"});
  await flush();
  t.assert.match(
    text(".sri-draft-note"),
    /^These are the message's own words\. Shape/v,
  );
  heard["sri-draft-question"]({}, {...own, draft: "102-1", muse: "asked"});
  await flush();
  heard["sri-draft-question"]({}, {...own, draft: "102-1", muse: "failed"});
  await flush();
  t.assert.match(text(".sri-draft-note"), /^Muse gave no wording/v);
  t.assert.strictEqual(value("text"), own.text);
  await click("dialog [data-cancel]");
  t.assert.strictEqual(store.read().questions.length, questions + 1);
});

test("long notes are folded down to what matters, part by part", async (t) => {
  // Notes as the model writes them: a title, lines that say what the page
  // says already, and the four parts.
  const long = [
    "> **Draft — awaiting human review. Proposed redactions have not been approved.**",
    "",
    "# Features of tree tensor networks",
    "",
    "- Date: 2026-11-04 14:00 UTC",
    "- **Participants:** Ada, Noor",
    "",
    "## Decisions",
    "",
    "- Test the second feature.",
    "",
    "## Action items",
    "",
    "| Owner | Task |",
    "|---|---|",
    "| Ada | Rerun the sweep |",
    "| Noor | Write it up |",
    "",
    "## Open questions",
    "",
    "- Does it survive a different seed?",
    "- And a different width?",
    "",
    "## Discussion",
    "",
    "- Ada showed the plots.",
    "",
    "AI-written draft from a provisionally redacted transcript. Awaiting review.",
  ].join("\n");
  meetingNotes.summary = long;
  await click('.sri-nav-item[data-go="meetings"]');
  await click('[data-act="meeting-filter"][data-id="all"]');
  await click(
    $$('.sri-rows [data-act="show-meeting"]').find((row) =>
      row.textContent.includes("Features of tree tensor networks"),
    ),
  );
  // In brief, the long tail is a heading and a count until it is opened,
  // and the lines under the title are not shown at all.
  t.assert.deepStrictEqual(
    $$(".sri-brief-heading").map((heading) =>
      heading.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["Decisions", "Action items", "Open questions 2", "Discussion 1"],
  );
  t.assert.deepStrictEqual(
    $$("details.sri-brief-part").map((part) => part.open),
    [false, false],
  );
  t.assert.doesNotMatch(text(".sri-brief"), /Date:|Participants|AI-written/v);
  t.assert.deepStrictEqual(
    $$("section.sri-brief-part .sri-brief-point").map((point) =>
      [...point.children].map((piece) => piece.textContent),
    ),
    [
      ["Test the second feature."],
      ["Ada", "Rerun the sweep", ""],
      ["Noor", "Write it up", ""],
    ],
  );
  await click('[data-act="meeting-tab"][data-id="notes"]');
  const headings = () => $$("[data-summary] > .sri-md-heading");
  const folded = () =>
    headings()
      .filter((heading) => heading.dataset.folded === "true")
      .map((heading) => heading.textContent);
  const hidden = () =>
    $$("[data-summary] > .sri-md-folded")
      .map((line) => line.textContent)
      .filter(Boolean);

  // Left to themselves, what the page says already and the long tail are
  // out of sight, and each part says how many lines it holds.
  const fresh = $("[data-summary]").cloneNode(true);
  foldSections(fresh, foldedAtFirst);
  t.assert.deepStrictEqual(
    [...fresh.querySelectorAll(".sri-md-heading")].map((heading) => [
      heading.textContent,
      heading.dataset.folded,
      heading.dataset.count,
    ]),
    [
      ["Features of tree tensor networks", "true", "2"],
      ["Decisions", "false", "1"],
      ["Action items", "false", "2"],
      ["Open questions", "true", "2"],
      ["Discussion", "true", "2"],
    ],
  );
  t.assert.deepStrictEqual(
    [...fresh.querySelectorAll(".sri-md-folded")]
      .map((line) => line.textContent)
      .filter(Boolean),
    [
      "- Date: 2026-11-04 14:00 UTC",
      "- Participants: Ada, Noor",
      "- Does it survive a different seed?",
      "- And a different width?",
      "- Ada showed the plots.",
      "AI-written draft from a provisionally redacted transcript. Awaiting review.",
    ],
  );
  // A title with more under it than such lines is left open.
  const [, date] = fresh.querySelectorAll(".sri-md-bullet");
  date.textContent = "The call about the second feature.";
  foldSections(fresh, foldedAtFirst);
  t.assert.strictEqual(
    fresh.querySelector(".sri-md-heading").dataset.folded,
    "false",
  );

  // On the page, a part is as the person left it: the lines under this
  // title were unfolded when words were looked for in these notes earlier.
  t.assert.deepStrictEqual(folded(), ["Open questions", "Discussion"]);
  t.assert.strictEqual(
    $(".sri-md-table").classList.contains("sri-md-folded"),
    false,
  );

  // The mark beside a heading unfolds its part, and folds another.
  const mark = (name) =>
    headings()
      .find((heading) => heading.textContent === name)
      .querySelector("[data-fold]");
  await click(mark("Open questions"));
  await click(mark("Decisions"));
  t.assert.deepStrictEqual(folded(), ["Decisions", "Discussion"]);
  t.assert.strictEqual(hidden().includes("- And a different width?"), false);
  t.assert.strictEqual(hidden().includes("- Test the second feature."), true);

  // Nothing is taken out of the notes: typing into a line saves all of
  // them, folded parts too, and they are folded the same when drawn anew.
  const sent = saves().length;
  typeInto(
    $$(".sri-md-line").find((line) => line.textContent.startsWith("- Does it")),
    "- Does it survive another seed?",
  );
  await leaveNotes();
  t.assert.strictEqual(saves().length, sent + 1);
  t.assert.strictEqual(
    saves().at(-1)[3],
    long.replace("a different seed?", "another seed?"),
  );
  t.assert.deepStrictEqual(folded(), ["Decisions", "Discussion"]);

  // The model can write the notes again, shorter; the notes as they were
  // are kept and can be put back.
  t.assert.strictEqual(text('[data-act="meeting-shorten"]').trim(), "Shorten");
  t.assert.match(
    $('[data-act="meeting-shorten"]').title,
    /given the notes only, never the transcript/v,
  );
  await click('[data-act="meeting-shorten"]');
  t.assert.deepStrictEqual(
    calls("shorten").at(-1).slice(1, 4).toSpliced(1, 1),
    ["records/a/transcripts/1", false],
  );
  t.assert.match(text(".sri-status"), /Shortened\. The notes as they were/v);
  t.assert.deepStrictEqual(
    headings().map((heading) => heading.textContent),
    ["Features of tree tensor networks", "In short", "Discussion"],
  );
  t.assert.strictEqual(
    text('[data-act="meeting-longer"]').trim(),
    "Put the earlier notes back",
  );
  await click('[data-act="meeting-longer"]');
  t.assert.strictEqual(calls("shorten").at(-1)[3], true);
  t.assert.match(text(".sri-status"), /The earlier notes are back/v);
  t.assert.match(text(".sri-summary-view"), /survive another seed/v);
  t.assert.strictEqual($('[data-act="meeting-longer"]'), null);
  t.assert.notStrictEqual($('[data-act="meeting-shorten"]'), null);

  // The notes can be saved to a file as they stand: what was just typed
  // is kept first, so that it is in the file.
  typeInto(
    $$(".sri-md-line").find((line) => line.textContent.startsWith("- Does it")),
    "- Does it survive another seed, and a third?",
  );
  const typed = saves().length;
  await click('[data-act="meeting-download"]');
  t.assert.strictEqual(saves().length, typed + 1);
  t.assert.deepStrictEqual(calls("download").at(-1).slice(2), ["notes"]);
  const order = meetingCalls.map(([name]) => name);
  t.assert.ok(order.lastIndexOf("save") < order.lastIndexOf("download"));

  // Or it writes them again from the transcript; the notes as they were
  // are kept and can be put back just the same.
  t.assert.strictEqual(
    text('[data-act="meeting-rewrite"]').trim(),
    "Write again",
  );
  t.assert.match(
    $('[data-act="meeting-rewrite"]').title,
    /again from the transcript/v,
  );
  await click('[data-act="meeting-rewrite"]');
  t.assert.deepStrictEqual(calls("rewrite").at(-1).slice(0, 2), [
    "rewrite",
    "records/a/transcripts/1",
  ]);
  t.assert.match(
    text(".sri-status"),
    /Written again\. The notes as they were/v,
  );
  t.assert.match(text(".sri-summary-view"), /in full sentences/v);
  await click('[data-act="meeting-longer"]');
  t.assert.match(text(".sri-summary-view"), /survive another seed/v);

  // Finding words unfolds everything, so that they are found wherever
  // they are.
  shortcut("f", {metaKey: true});
  t.assert.deepStrictEqual(folded(), []);
  t.assert.deepStrictEqual(hidden(), []);
  key(".sri-find-input", "Escape");
});

test("in the notes Enter starts a point and Backspace takes one away", async (t) => {
  const given = [
    "# Features of tree tensor networks",
    "",
    "## Decisions",
    "",
    "- First point.",
    "- Second **point**.",
    "",
    "Closing line.",
  ];
  meetingNotes.summary = given.join("\n");
  await click('.sri-nav-item[data-go="meetings"]');
  await click('[data-act="meeting-filter"][data-id="all"]');
  await click(
    $$('.sri-rows [data-act="show-meeting"]').find((row) =>
      row.textContent.includes("Features of tree tensor networks"),
    ),
  );
  await click('[data-act="meeting-tab"][data-id="notes"]');
  const lines = () =>
    $$("[data-summary] > .sri-md-line").map((line) => line.textContent);
  const line = (words) =>
    $$("[data-summary] > .sri-md-line").find(
      (one) => one.textContent === words,
    );
  const caret = (node, offset) => {
    document.getSelection().collapse(node, offset);
  };

  const press = (name) => {
    const event = new dom.window.KeyboardEvent("keydown", {
      key: name,
      bubbles: true,
      cancelable: true,
    });
    $("[data-summary]").dispatchEvent(event);
    return event.defaultPrevented;
  };

  const where = () => {
    const {anchorNode, anchorOffset} = document.getSelection();
    return [
      (anchorNode.nodeType === 3
        ? anchorNode.parentElement
        : anchorNode
      ).closest(".sri-md-line").textContent,
      anchorOffset,
    ];
  };

  t.assert.deepStrictEqual(lines(), [
    "",
    "",
    "- First point.",
    "- Second point.",
    "",
    "Closing line.",
  ]);

  // Enter at the end of a point starts a point under it, with the caret
  // after its mark.
  const first = line("- First point.");
  caret(first.firstChild, first.textContent.length);
  t.assert.strictEqual(press("Enter"), true);
  t.assert.deepStrictEqual(lines().slice(2, 5), [
    "- First point.",
    "- ",
    "- Second point.",
  ]);
  t.assert.deepStrictEqual(where(), ["- ", 2]);
  t.assert.strictEqual(line("- ").classList.contains("sri-md-bullet"), true);
  // What is typed into it is a point of the notes like any other.
  typeInto(line("- "), "- Added point.");
  await leaveNotes();
  t.assert.strictEqual(
    saves().at(-1)[3],
    [...given.slice(0, 5), "- Added point.", ...given.slice(5)].join("\n"),
  );

  // Enter within a point cuts it in two; bold words stay bold.
  await click('[data-act="meeting-tab"][data-id="notes"]');
  const second = line("- Second point.");
  caret(second.firstChild, "- Second ".length);
  t.assert.strictEqual(press("Enter"), true);
  t.assert.deepStrictEqual(lines().slice(4, 6), ["- Second ", "- point."]);
  t.assert.strictEqual(
    line("- point.").querySelector("strong").textContent,
    "point",
  );

  // Enter in a point without words ends the list: the point becomes an
  // empty line. Backspace in a point without words takes it away, and the
  // caret goes to the end of the line before.
  const last = line("- point.");
  caret(last.lastChild, last.lastChild.textContent.length);
  press("Enter");
  t.assert.deepStrictEqual(where(), ["- ", 2]);
  const count = lines().length;
  t.assert.strictEqual(press("Enter"), true);
  t.assert.strictEqual(lines().length, count);
  t.assert.deepStrictEqual(where(), ["", 0]);
  caret(last.lastChild, last.lastChild.textContent.length);
  press("Enter");
  t.assert.strictEqual(lines().length, count + 1);
  t.assert.strictEqual(press("Backspace"), true);
  t.assert.strictEqual(lines().length, count);
  t.assert.strictEqual(where()[0], "- point.");

  // Backspace at the start of a line joins it to the line before; an
  // empty line before it simply goes.
  const closing = line("Closing line.");
  const empties = () => lines().filter((words) => words === "").length;
  const before = empties();
  caret(closing.firstChild, 0);
  t.assert.strictEqual(press("Backspace"), true);
  t.assert.strictEqual(empties(), before - 1);
  // Within a line Backspace is left to do what it always does.
  caret(closing.firstChild, 3);
  t.assert.strictEqual(press("Backspace"), false);
  // And a heading stays a line of its own. Enter at its start puts an
  // empty line above it and leaves it whole, with the mark that folds.
  const heading = $$("[data-summary] > .sri-md-heading")[1];
  caret(heading.lastChild, 0);
  t.assert.strictEqual(press("Backspace"), true);
  t.assert.strictEqual(heading.isConnected, true);
  const above = heading.previousElementSibling;
  t.assert.strictEqual(press("Enter"), true);
  t.assert.notStrictEqual(heading.previousElementSibling, above);
  t.assert.strictEqual(heading.previousElementSibling.textContent, "");
  t.assert.strictEqual(heading.textContent, "Decisions");
  t.assert.notStrictEqual(heading.querySelector("[data-fold]"), null);
  await leaveNotes();
  t.assert.match(saves().at(-1)[3], /- Second \n- \*\*point\*\*\.\n/v);
});

test("what is typed into a one-line box stays while the page is drawn afresh", async (t) => {
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Kept drafts");
  await submit("dialog form");
  t.assert.strictEqual(text(".sri-title"), " Kept drafts ");
  const {id} = store.read().projects.at(-1);
  const steps = () =>
    store
      .read()
      .projects.find((project) => project.id === id)
      .tasks.map((task) => task.text);

  // Half a next step is typed, then the notes are clicked into, which
  // draws the page afresh: the half step is still there.
  fill(".sri-step-input", "Half a st");
  await click(".sri-notes-view");
  t.assert.strictEqual(document.activeElement, $(".sri-notes"));
  t.assert.strictEqual($(".sri-step-input").value, "Half a st");

  // Typed on from the notes: the notes are saved and shown as text behind
  // the typing, which keeps the box, what is in it and the caret.
  fill(".sri-notes", "A note.");
  const notes = $(".sri-notes");
  $(".sri-step-input").focus();
  $(".sri-step-input").setSelectionRange(4, 4);
  notes.dispatchEvent(
    new dom.window.FocusEvent("focusout", {
      bubbles: true,
      relatedTarget: $(".sri-step-input"),
    }),
  );
  await flush();
  t.assert.strictEqual($(".sri-notes"), null);
  t.assert.strictEqual($(".sri-step-input").value, "Half a st");
  t.assert.strictEqual(document.activeElement, $(".sri-step-input"));
  t.assert.strictEqual($(".sri-step-input").selectionStart, 4);

  // A question typed beside it is kept as well, each box its own; so are
  // both on the way to Zulip and back, and to another page and back.
  fill(".sri-ask-input", "Half a quest");
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await click('.sri-nav-item[data-go="home"]');
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${id}"]`);
  t.assert.strictEqual($(".sri-step-input").value, "Half a st");
  t.assert.strictEqual($(".sri-ask-input").value, "Half a quest");
  // Another project's boxes are that project's.
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Another");
  await submit("dialog form");
  t.assert.strictEqual($(".sri-step-input").value, "");
  await click('[data-act="delete-project"]');
  await click('[data-act="delete-project"]');
  await click(`[data-act="show-project"][data-id="${id}"]`);

  // Added, a step leaves its box empty for the next; the question typed
  // beside it stays.
  fill(".sri-step-input", "Half a step, finished");
  await submit('[data-form="add-step"]');
  t.assert.deepStrictEqual(steps(), ["Half a step, finished"]);
  t.assert.strictEqual($(".sri-step-input").value, "");
  t.assert.strictEqual($(".sri-ask-input").value, "Half a quest");
  await click('.sri-nav-item[data-go="home"]');
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${id}"]`);
  t.assert.strictEqual($(".sri-step-input").value, "");
  fill(".sri-ask-input", "");
});

test("topics are narrowed to projects and to people, and say who works on them", async (t) => {
  const project = store
    .read()
    .projects.find((one) => one.title === "Kept drafts");
  await click('.sri-nav-item[data-go="questions"]');
  await click('.sri-segment[data-id="all"]');
  const listed = () =>
    $$(".sri-question-text").map((title) => title.textContent);
  const chip = (act, name) =>
    $$(`.sri-chip[data-act="${act}"]`).find((one) =>
      one.textContent.trim().startsWith(name),
    );
  const pressed = (act) =>
    $$(`.sri-chip[data-act="${act}"][aria-pressed="true"]`).map((one) =>
      one.textContent.replaceAll(/\s+/gv, " ").trim(),
    );
  const everything = listed();
  t.assert.deepStrictEqual(pressed("in-project"), ["All"]);

  // With the list narrowed to one project, a question posed is posed in
  // that project.
  await click(chip("in-project", "Kept drafts"));
  t.assert.deepStrictEqual(listed(), []);
  t.assert.match(text(".sri-empty"), /No topic is in the projects/v);
  t.assert.strictEqual(
    $(".sri-ask-input").placeholder,
    "Open a topic in Kept drafts",
  );
  fill(".sri-ask-input", "Are drafts kept?");
  await submit('[data-form="ask"]');
  t.assert.strictEqual(store.read().questions.at(-1).projectId, project.id);
  t.assert.deepStrictEqual(listed(), ["Are drafts kept?"]);
  t.assert.match(
    text(".sri-question .sri-row-meta"),
    /asked today · Kept drafts$/v,
  );
  // The counts beside Open, Sent and Answered are of what is listed.
  t.assert.match(text('.sri-segment[data-id="all"]'), /All 1/v);

  // Several can be chosen at once; "All" lets them go.
  await click(chip("in-project", "No project"));
  t.assert.strictEqual(pressed("in-project").length, 2);
  t.assert.deepStrictEqual(
    listed(),
    store
      .read()
      .questions.filter(
        (one) => one.projectId === null || one.projectId === project.id,
      )
      .map((one) => one.text)
      .toReversed(),
  );
  await click(chip("in-project", "All"));
  t.assert.deepStrictEqual(listed(), ["Are drafts kept?", ...everything]);
  // Nobody works on any question yet, so there are no people to choose.
  t.assert.strictEqual(chip("of-person", "All"), undefined);

  // Who works on a question is said on its page, a name at a time. Names
  // known already are offered: here those of who was in the meetings.
  await click('.sri-question [data-act="show-question"]');
  t.assert.strictEqual(text(".sri-title"), "Are drafts kept?");
  t.assert.strictEqual(
    $(".sri-person-input").placeholder,
    "Nobody yet. Add a name",
  );
  t.assert.ok(
    $$("#sri-people-known option")
      .map((option) => option.value)
      .includes("Noor"),
  );
  fill(".sri-person-input", "Noor");
  await submit('[data-form="add-person"]');
  t.assert.strictEqual($(".sri-person-input").value, "");
  t.assert.strictEqual(document.activeElement, $(".sri-person-input"));
  fill(".sri-person-input", "Ada Park");
  await submit('[data-form="add-person"]');
  t.assert.deepStrictEqual(store.read().questions.at(-1).people, [
    "Noor",
    "Ada Park",
  ]);
  t.assert.deepStrictEqual(
    $$(".sri-people-edit .sri-person").map((one) =>
      one.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["Noor ×", "Ada Park ×"],
  );
  // A name on the question is not offered for it again.
  t.assert.ok(
    !$$("#sri-people-known option")
      .map((option) => option.value)
      .includes("Noor"),
  );
  await click('[data-act="drop-person"][data-id="Noor"]');
  t.assert.deepStrictEqual(store.read().questions.at(-1).people, ["Ada Park"]);

  // In the list the question shows them, and the list is narrowed to a
  // person's questions as it is to a project's.
  await click('[data-act="back"]');
  t.assert.strictEqual(
    $(".sri-question .sri-people").textContent.trim(),
    "Ada Park",
  );
  await click(chip("of-person", "Ada Park"));
  t.assert.deepStrictEqual(listed(), ["Are drafts kept?"]);
  await click(chip("of-person", "All"));
  t.assert.strictEqual(listed().length, everything.length + 1);

  // A project that is deleted while chosen narrows nothing any more.
  await click(chip("in-project", "Kept drafts"));
  store.act({type: "delete-project", id: project.id});
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await click('.sri-nav-item[data-go="questions"]');
  t.assert.strictEqual(listed().length, everything.length + 1);
});

test("a topic and an answer name their day, and the examples name none", async (t) => {
  const day = (back) => toDay(addDays(new Date(), -back));
  // The examples a new library starts with: nobody knows when they were
  // asked or answered, so they say that they are examples and name no day.
  const before = store.read().questions.length;
  store.seedSamples();
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await click('.sri-nav-item[data-go="questions"]');
  await click('.sri-segment[data-id="all"]');
  const metas = () =>
    $$(".sri-question .sri-row-meta").map((meta) =>
      meta.textContent.replaceAll(/\s+/gv, " ").trim(),
    );
  t.assert.strictEqual(metas().length, before + 3);
  t.assert.deepStrictEqual(metas().slice(0, 3), [
    "Example · Answered by Anthropic · asked by Claude",
    "Example · Answered by Anthropic · asked by Muse (bot)",
    "Example · Answered by Anthropic · asked by Muse (bot)",
  ]);
  await click('.sri-question [data-act="show-question"]');
  t.assert.match(
    text(".sri-answer-card .sri-row-meta"),
    /^ ?Anthropic · unverified model output/v,
  );
  // Nor are they among what was touched last.
  await click('.sri-nav-item[data-go="home"]');
  t.assert.doesNotMatch(text(".sri-main"), /Goal-directed search/v);

  // A question is asked on the day it is written down, until another day
  // is said: its dialog has the day to change.
  await click('.sri-nav-item[data-go="questions"]');
  const mine = $$(".sri-question").find((one) =>
    one.textContent.includes("Are drafts kept?"),
  );
  await click(mine.querySelector('[data-act="show-question"]'));
  t.assert.match(text(".sri-lede"), /Not sent yet · asked today/v);
  await click('[data-act="edit-question"]');
  t.assert.strictEqual($('dialog [name="askedOn"]').value, day(0));
  fill('dialog [name="askedOn"]', day(12));
  await submit("dialog form");
  t.assert.strictEqual(
    store.read().questions.find((one) => one.text === "Are drafts kept?")
      .askedOn,
    day(12),
  );
  t.assert.match(text(".sri-lede"), /Not sent yet · asked 12 days ago/v);

  // An answer is taken to be given the day it is posted, and may say
  // another day.
  await click('[data-act="write-answer"]');
  t.assert.strictEqual($('dialog [name="answeredOn"]').value, day(0));
  fill('dialog [name="text"]', "They are.");
  fill('dialog [name="answeredOn"]', day(3));
  await submit("dialog form");
  t.assert.strictEqual(store.read().answers.at(-1).answeredOn, day(3));
  t.assert.match(
    text(".sri-answer-card .sri-row-meta"),
    /Written here · 3 days ago/v,
  );
  t.assert.match(
    text(".sri-lede"),
    /^Answered here 3 days ago · asked 12 days ago/v,
  );
  await click('[data-act="edit-answer"]');
  t.assert.strictEqual($('dialog [name="answeredOn"]').value, day(3));
  await click("dialog [data-cancel]");

  // A question made from a Zulip message is asked the day the message was
  // posted.
  heard["sri-draft-question"](
    {},
    {
      draft: "200-1",
      text: "Was this asked a month ago?",
      detail: "",
      thread:
        "https://alignment-theory.zulipchat.com/#narrow/channel/30/topic/plans/near/200",
      askedBy: "Bob",
      muse: "none",
      askedOn: day(40),
    },
  );
  await flush();
  t.assert.strictEqual($('dialog [name="askedOn"]').value, day(40));
  await submit("dialog form");
  t.assert.strictEqual(store.read().questions.at(-1).askedOn, day(40));
  t.assert.doesNotMatch(metas()[0], /asked by Bob today/v);
  t.assert.match(metas()[0], /^Not sent yet · asked by Bob \S/v);
});

test("a project has people, who are the organization's Zulip accounts", async (t) => {
  // What is run in the Zulip page: it asks Zulip for the accounts and for
  // who is signed in, and leaves out bots and accounts no longer active.
  const asked = [];
  /* eslint-disable camelcase -- Zulip's names */
  const answers = new Map([
    [
      "/json/users",
      {
        members: [
          {user_id: 11, full_name: "Ada Park", delivery_email: "ada@iliad.ac"},
          {
            user_id: 12,
            full_name: "Noor Haddad",
            email: "user12@zulip.invalid",
          },
          {user_id: 13, full_name: "Muse", is_bot: true},
          {user_id: 14, full_name: "Gone", is_active: false},
        ],
      },
    ],
    ["/json/users/me", {user_id: 11}],
  ]);
  /* eslint-enable camelcase */
  const fetched = t.mock.method(globalThis, "fetch", async (address) => {
    asked.push(address);
    return {ok: true, json: async () => answers.get(address)};
  });
  const accounts = await zulipPeople();
  t.assert.deepStrictEqual(asked, ["/json/users", "/json/users/me"]);
  t.assert.deepStrictEqual(accounts, {
    me: 11,
    people: [
      {zulipId: 11, name: "Ada Park", email: "ada@iliad.ac"},
      {zulipId: 12, name: "Noor Haddad", email: "user12@zulip.invalid"},
    ],
  });
  // Signed out, Zulip refuses, and nothing comes of it.
  fetched.mock.mockImplementation(async () => ({
    ok: false,
    json: async () => ({}),
  }));
  t.assert.strictEqual(await zulipPeople(), null);
  t.assert.match(zulipScript(zulipPeople), /^\(async function zulipPeople/v);

  // With a Zulip page open, SRI asks it when it is next looked at, in the
  // first organization there is, and knows the accounts from then on.
  // (Asked for the person's channels, it says one: "probe study".)
  zulipSays = (script) =>
    ran(script).name === "zulipColors"
      ? channelsSaid([[77, "probe study"]])
      : {
          ...accounts,
          people: [...accounts.people, {name: "No number"}],
        };
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  t.assert.deepStrictEqual(zulipAsked.at(-1), [
    undefined,
    zulipScript(zulipPeople),
  ]);
  const library = () => store.read();
  const named = (name) => library().people.find((one) => one.name === name);
  t.assert.deepStrictEqual(
    library().people.map((one) => [one.name, one.zulipId, one.google]),
    [
      ["Ada Park", 11, "ada@iliad.ac"],
      ["Noor Haddad", 12, ""],
    ],
  );
  t.assert.strictEqual(library().me, named("Ada Park").id);
  // It is not asked again at every look; the colours of the channels are.
  const times = zulipRan("zulipPeople").length;
  const looks = zulipRan("zulipColors").length;
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  t.assert.strictEqual(zulipRan("zulipPeople").length, times);
  t.assert.strictEqual(zulipRan("zulipColors").length, looks + 1);
  t.assert.deepStrictEqual(zulipRan("zulipColors").at(-1), [undefined, null]);

  // Whoever makes a project is in it, as its manager. Its Zulip channel is
  // chosen among the person's channels, by name: no link is pasted, and
  // nothing but what is offered can be chosen.
  const channel =
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study";
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Probe study");
  t.assert.strictEqual($('dialog [name="channel"]').tagName, "SELECT");
  t.assert.deepStrictEqual(offeredBy($('dialog [name="channel"]')), [
    ["", "No Zulip channel"],
    ["make", "Make a new private channel, named after the project"],
    ["Public channels", [[channel, "probe study"]]],
  ]);
  t.assert.strictEqual($('dialog [name="channel"]').value, "");
  await change('dialog [name="channel"]', "the probe channel");
  t.assert.strictEqual($('dialog [name="channel"]').value, "");
  await change('dialog [name="channel"]', channel);
  await submit("dialog form");
  const project = () =>
    library().projects.find((one) => one.title === "Probe study");
  t.assert.strictEqual(project().channel, channel);
  // Where it is discussed is said once the round "!" in its head is
  // pressed: the channel by its name, which opens on the Zulip side.
  t.assert.strictEqual($(".sri-project-channel"), null);
  await click('[data-act="project-info"]');
  t.assert.strictEqual(
    text(".sri-project-info .sri-project-channel"),
    " probe study ",
  );
  await click(".sri-project-channel [data-act='open-thread']");
  t.assert.strictEqual(shownThreads.at(-1), channel);
  await click('[data-workspace="sri"]');
  await click('[data-act="project-info"]');
  t.assert.strictEqual($(".sri-project-info"), null);
  const members = () =>
    $$(".sri-member").map((row) => [
      row
        .querySelector(".sri-member-name")
        .textContent.replaceAll(/\s+/gv, " ")
        .trim(),
      row.querySelector(".sri-member-role").value,
      row.querySelector(".sri-member-google").value,
    ]);
  t.assert.deepStrictEqual(members(), [
    ["Ada Park (you)", "manager", "ada@iliad.ac"],
  ]);

  // Someone is added by name, the accounts not yet in it being offered;
  // a name Zulip does not know is a person all the same.
  t.assert.deepStrictEqual(
    $$("#sri-directory option").map((option) => option.value),
    ["Noor Haddad"],
  );
  fill(".sri-member-input", "noor haddad");
  await submit('[data-form="add-member"]');
  fill(".sri-member-input", "Sam Visitor");
  await submit('[data-form="add-member"]');
  t.assert.strictEqual($(".sri-member-input").value, "");
  t.assert.deepStrictEqual(members(), [
    ["Ada Park (you)", "manager", "ada@iliad.ac"],
    ["Noor Haddad", "member", ""],
    ["Sam Visitor not on Zulip", "member", ""],
  ]);
  t.assert.deepStrictEqual(
    project().members.map((one) => [one.role, one.as]),
    [
      ["owner", ""],
      ["member", ""],
      ["member", ""],
    ],
  );
  // Added twice, someone is in it once.
  fill(".sri-member-input", "Noor Haddad");
  await submit('[data-form="add-member"]');
  t.assert.strictEqual(project().members.length, 3);

  // A Google account is linked where the person stands, and what they are
  // in the project is changed there too; the page is not drawn afresh.
  const row = (name) =>
    $$(".sri-member").find((one) => one.textContent.includes(name));
  const box = row("Noor").querySelector(".sri-member-google");
  box.value = "not an address";
  box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.strictEqual(box.getAttribute("aria-invalid"), "true");
  t.assert.strictEqual(named("Noor Haddad").google, "");
  box.value = " Noor@Iliad.ac ";
  box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.strictEqual(named("Noor Haddad").google, "noor@iliad.ac");
  t.assert.strictEqual(box.isConnected, true);
  t.assert.strictEqual(text(".sri-status"), "Saved.");
  // A project has one manager. Someone else is appointed where they stand,
  // and whoever was before is a member from then on: in a project that is
  // not on Iliad's server the library does that, and the service is asked
  // nothing.
  const roles = () => project().members.map((one) => [one.role, one.as]);
  const seats = () => members().map(([, seat]) => seat);
  const serviceAsked = [];
  serviceSays = (request) => {
    serviceAsked.push(request);
    return undefined;
  };

  t.after(() => {
    serviceSays = () => undefined;
  });
  t.assert.strictEqual(project().shared, false);
  const role = row("Noor").querySelector(".sri-member-role");
  role.value = "manager";
  role.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.deepStrictEqual(roles(), [
    ["member", ""],
    ["owner", ""],
    ["member", ""],
  ]);
  t.assert.deepStrictEqual(seats(), ["member", "manager", "member"]);
  // The manager cannot be made anything else where they stand: the box is
  // put back, the page says how a manager is changed, and nothing is.
  for (const seat of ["member", "lead", "observer"]) {
    const own = row("Noor").querySelector(".sri-member-role");
    own.value = seat;
    own.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    // eslint-disable-next-line no-await-in-loop
    await flush();
    t.assert.strictEqual(text(".sri-status"), sriOneManager);
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      true,
    );
    t.assert.deepStrictEqual(roles(), [
      ["member", ""],
      ["owner", ""],
      ["member", ""],
    ]);
    t.assert.deepStrictEqual(seats(), ["member", "manager", "member"]);
  }

  t.assert.strictEqual(
    sriOneManager,
    "A project always has one manager. To change who that is, appoint another person as its manager: whoever was before is then a member.",
  );
  // Appointed again, Ada is the manager and Noor a member.
  const back = row("Ada").querySelector(".sri-member-role");
  back.value = "manager";
  back.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.deepStrictEqual(roles(), [
    ["owner", ""],
    ["member", ""],
    ["member", ""],
  ]);
  t.assert.deepStrictEqual(seats(), ["manager", "member", "member"]);
  t.assert.deepStrictEqual(
    serviceAsked.filter((request) => request.path.includes("/members/")),
    [],
  );
  await click(row("Sam").querySelector('[data-act="drop-member"]'));
  t.assert.deepStrictEqual(
    members().map(([name]) => name),
    ["Ada Park (you)", "Noor Haddad"],
  );
  // Out of the project, someone is still known, and offered again.
  t.assert.notStrictEqual(named("Sam Visitor"), undefined);
  // Until the project is on Iliad's server the list is this computer's; the
  // same people are to be in the project's Zulip channel.
  t.assert.strictEqual(
    text(".sri-members-note"),
    " Names are the organization's Zulip accounts. The project is not on Iliad's server yet; once it is, everyone in it has it. The same people are in probe study: whoever a manager puts in one is put in the other, and whoever is taken out of one is taken out of the other. ",
  );
  // A project without a channel says nothing of one. (It is listed after
  // those that have one.)
  await click('.sri-nav-item[data-go="projects"]');
  await click(
    `[data-act="show-project"][data-id="${store.read().projects[0].id}"]`,
  );
  t.assert.strictEqual(store.read().projects[0].channel, "");
  t.assert.match(
    text(".sri-members-note"),
    /once it is, everyone in it has it\. $/v,
  );
  // Whose a to-do is, is chosen among the project's people and the person
  // themself, now that Zulip has said who that is: where it is added, which
  // asks whose it is, and beside it afterwards. (This one is added as
  // nobody's, as those from before the page asked are.)
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${project().id}"]`);
  t.assert.deepStrictEqual(
    [...$('[data-form="add-step"] [name="owner"]').options].map((option) => [
      option.value,
      option.textContent.trim(),
    ]),
    [
      ["", "Whose?"],
      [named("Ada Park").id, "Ada Park"],
      [named("Noor Haddad").id, "Noor Haddad"],
    ],
  );
  fill(".sri-step-input", "Ask for the widths");
  await submit('[data-form="add-step"]');
  const owner = $(".sri-step .sri-step-owner");
  t.assert.deepStrictEqual(
    [...owner.options].map((option) => [
      option.textContent.trim(),
      option.selected,
    ]),
    [
      ["Unclaimed", true],
      ["Ada Park", false],
      ["Noor Haddad", false],
    ],
  );
  await change(".sri-step .sri-step-owner", named("Noor Haddad").id);
  t.assert.deepStrictEqual(
    project().tasks.map(({id, ...task}) => task),
    [
      {
        text: "Ask for the widths",
        done: false,
        ownerId: named("Noor Haddad").id,
        planId: null,
        due: null,
        status: "open",
        // Whose it is, is no change of where it stands.
        history: [],
      },
    ],
  );
  t.assert.strictEqual(
    $(".sri-step .sri-step-owner").selectedOptions[0].textContent.trim(),
    "Noor Haddad",
  );
  // The day it is to be done by is said beside it, and taken away again by
  // emptying the box; a day that is past is marked as late.
  const soon = toDay(addDays(new Date(), 9));
  const past = toDay(addDays(new Date(), -2));
  t.assert.strictEqual($(".sri-step .sri-step-due").type, "date");
  await change(".sri-step .sri-step-due", soon);
  t.assert.strictEqual(project().tasks[0].due, soon);
  t.assert.deepStrictEqual(
    [
      $(".sri-step .sri-step-due").value,
      $(".sri-step .sri-step-due").classList.contains("sri-step-late"),
    ],
    [soon, false],
  );
  await change(".sri-step .sri-step-due", past);
  t.assert.strictEqual(project().tasks[0].due, past);
  t.assert.deepStrictEqual(
    [
      $(".sri-step .sri-step-due").value,
      $(".sri-step .sri-step-due").classList.contains("sri-step-late"),
      $(".sri-step .sri-step-due").title,
    ],
    [past, true, "It was due on this day"],
  );
  await change(".sri-step .sri-step-due", "");
  t.assert.strictEqual(project().tasks[0].due, null);
  await change(".sri-step .sri-step-due", soon);
  // A day is no change of where it stands either.
  t.assert.deepStrictEqual(project().tasks[0].history, []);
  t.assert.strictEqual($(".sri-step-history"), null);
  // Where it stands is chosen beside it: who set it, and when, is kept
  // under it, the last first. On a project's page it is set at no meeting.
  await change(".sri-step-status", "risk");
  t.assert.deepStrictEqual(
    [project().tasks[0].status, project().tasks[0].done],
    ["risk", false],
  );
  t.assert.deepStrictEqual(
    project().tasks[0].history.map(({at: _, ...set}) => set),
    [{by: "Ada Park", status: "risk", planId: null, text: "", due: null}],
  );
  t.assert.deepStrictEqual(
    [$(".sri-step").dataset.status, $(".sri-step-status").value],
    ["risk", "risk"],
  );
  // Ticked, it is done, which the choice says too; unticked, it is open.
  const tick = async (checked) => {
    $(".sri-step-box").checked = checked;
    $(".sri-step-box").dispatchEvent(
      new dom.window.Event("change", {bubbles: true}),
    );
    await flush();
  };

  await tick(true);
  t.assert.deepStrictEqual(
    [project().tasks[0].status, $(".sri-step-status").value],
    ["done", "done"],
  );
  await tick(false);
  t.assert.deepStrictEqual(
    [project().tasks[0].status, $(".sri-step-status").value],
    ["open", "open"],
  );
  // Said to be done by the choice, it is ticked.
  await change(".sri-step-status", "done");
  t.assert.deepStrictEqual(
    [project().tasks[0].done, $(".sri-step-box").checked],
    [true, true],
  );
  await change(".sri-step-status", "open");
  t.assert.deepStrictEqual(
    [project().tasks[0].done, $(".sri-step-box").checked],
    [false, false],
  );
  t.assert.strictEqual(
    text(".sri-step-history summary").trim(),
    "5 changes of where it stands",
  );
  t.assert.deepStrictEqual(
    $$(".sri-step-history li").map((line) =>
      line.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    // Each says the day and the time of day it was set.
    ["Open", "Done", "Open", "Done", "At risk"].map(
      (stands, at) =>
        `${stands}, set by Ada Park, ${setAt(project().tasks[0].history.toReversed()[at].at)}`,
    ),
  );
  t.assert.strictEqual(project().tasks[0].due, soon);
  // Given back to nobody, and removed with the × beside it.
  await change(".sri-step .sri-step-owner", "");
  t.assert.strictEqual(project().tasks[0].ownerId, null);
  await click('.sri-step [data-act="delete-step"]');
  t.assert.deepStrictEqual(project().tasks, []);
  t.assert.strictEqual($(".sri-step"), null);
});

test("a project is shown in the colour of its Zulip channel, or in one of its own", async (t) => {
  // What is run in the Zulip page: the colour each channel has for whoever
  // is signed in, by the channel's number.
  /* eslint-disable camelcase -- Zulip's names */
  const fetched = t.mock.method(globalThis, "fetch", async (address) => ({
    ok: address === "/json/users/me/subscriptions",
    json: async () => ({
      subscriptions: [
        {stream_id: 77, color: "#a1b2c3", name: "probe study"},
        {stream_id: 5},
        {color: "#ffffff"},
      ],
    }),
  }));
  /* eslint-enable camelcase */
  // (The script is run in the Zulip page, whose address is the
  // organization's.)
  globalThis.location = {origin: zulipHome};
  t.after(() => {
    delete globalThis.location;
  });
  // It says no folder, where Zulip names none (an older one has none); and
  // what each channel that has a name is called, and where the organization
  // is, which is what a channel is chosen by and linked to with.
  t.assert.deepStrictEqual(await zulipColors(), {
    colors: [[77, "#a1b2c3"]],
    filed: [],
    folders: [],
    names: [[77, "probe study"]],
    origin: "https://alignment-theory.zulipchat.com",
    closed: [],
  });
  t.assert.deepStrictEqual(
    fetched.mock.calls.map((call) => call.arguments),
    [["/json/users/me/subscriptions"], ["/json/channel_folders"]],
  );
  fetched.mock.mockImplementation(async () => ({
    ok: false,
    json: async () => ({}),
  }));
  t.assert.strictEqual(await zulipColors(), null);
  fetched.mock.restore();

  // A project has the colour Zulip gives its channel; without a channel,
  // or where Zulip gives none or something that is no colour, one of the
  // app's own, which is the same for the same project wherever it is asked.
  const probe = store
    .read()
    .projects.find((one) => one.title === "Probe study");
  const [plain] = store.read().projects;
  t.assert.strictEqual(plain.channel, "");
  const colors = (...pairs) => ({channelColors: new Map(pairs)});
  const own = projectColor(colors(), probe);
  t.assert.match(own, /^#[\da-f]{6}$/v);
  t.assert.strictEqual(projectColor(colors([77, "#a1b2c3"]), probe), "#a1b2c3");
  t.assert.strictEqual(projectColor(colors([77, "#ABC"]), probe), "#ABC");
  t.assert.strictEqual(projectColor(colors([78, "#a1b2c3"]), probe), own);
  for (const bad of ["red", "#a1b2c3; background: url(x)", ""]) {
    t.assert.strictEqual(projectColor(colors([77, bad]), probe), own);
  }

  t.assert.strictEqual(
    projectColor(colors([77, "#a1b2c3"]), plain),
    projectColor(colors(), plain),
  );
  t.assert.strictEqual(
    projectColor(colors(), {...probe, title: "Renamed", channel: ""}),
    own,
  );

  // The Zulip page as the app finds it: it is asked when the side is
  // looked at, and the projects are drawn in what it says.
  zulipSays = (script) =>
    ran(script).name === "zulipColors"
      ? {colors: [[77, "#a1b2c3"]]}
      : undefined;
  t.after(() => {
    zulipSays = () => undefined;
  });
  const look = async () => {
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
    await flush();
  };

  const dotOf = (title) =>
    colorOf(
      $$(".sri-main .sri-row-main")
        .find((row) => row.textContent.includes(title))
        .querySelector(".sri-row-title > .sri-dot"),
    );
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.strictEqual(dotOf("Probe study"), asStyled(own));
  await look();
  t.assert.strictEqual(text(".sri-title"), "Projects");
  t.assert.strictEqual(dotOf("Probe study"), asStyled("#a1b2c3"));
  t.assert.strictEqual(
    dotOf("Attention study"),
    asStyled(projectColor(colors(), plain)),
  );
  // The same on the project's own page and on its card on the overview.
  await click(`[data-act="show-project"][data-id="${probe.id}"]`);
  t.assert.strictEqual(colorOf($(".sri-title .sri-dot")), asStyled("#a1b2c3"));
  await click('.sri-nav-item[data-go="home"]');
  const card = $$(".sri-project-card").find((one) =>
    one.textContent.includes("Probe study"),
  );
  t.assert.strictEqual(colorOf(card, "borderLeftColor"), asStyled("#a1b2c3"));

  // While Zulip cannot be asked the colours stay; once it says that the
  // channel has none for this person, the project has its own again.
  zulipSays = () => undefined;
  await look();
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.strictEqual(dotOf("Probe study"), asStyled("#a1b2c3"));
  zulipSays = (script) =>
    ran(script).name === "zulipColors" ? {colors: []} : undefined;
  await look();
  t.assert.strictEqual(dotOf("Probe study"), asStyled(own));
});

// Who is in the open planned meeting, as the names across its top.
const pills = () =>
  $$(".sri-plan-pills .sri-pill").map((pill) =>
    pill.textContent.replaceAll(/\s+/gv, " ").trim(),
  );

// The same in full, once "Add members" has opened it: each with what they
// are in the meeting as.
const planPeopleShown = () =>
  $$(".sri-plan-people .sri-member").map((row) => [
    row
      .querySelector(".sri-member-name")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim(),
    row.querySelector(".sri-plan-role")?.value,
  ]);

// A day as a list of meetings shows it.
const shortDay = (year, month, day) =>
  new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

test("a meeting is planned from a topic, in its project, and posted in the project's meetings thread", async (t) => {
  const library = () => store.read();
  const project = library().projects.find((one) => one.title === "Probe study");
  const plan = () => library().plans.at(-1);
  // Typed into a box of the page and left.
  const typed = async (box, value) => {
    box.value = value;
    box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await flush();
  };

  const boxOf = (name) => $(`.sri-plan-item [data-field="${name}"]`);

  // Two questions in the project, and one in none.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${project.id}"]`);
  t.assert.match(text(".sri-main"), /No meeting is planned in this project/v);
  for (const question of ["Every width?", "Is seed 3 special?"]) {
    fill(".sri-ask-input", question);
    // eslint-disable-next-line no-await-in-loop
    await submit('[data-form="ask"]');
  }

  // A question in no project cannot have a meeting planned about it yet,
  // and says how it can.
  const loose = library().questions.find((one) => one.projectId === null);
  await click('.sri-nav-item[data-go="questions"]');
  await click(
    `.sri-question [data-act="show-question"][data-id="${loose.id}"]`,
  );
  t.assert.match(text(".sri-question-meetings"), /give this topic a project/v);
  t.assert.strictEqual($('[data-act="plan-meeting"]'), null);

  // From a question of the project: one click plans a meeting with that
  // question on its list, named after it, and shows it.
  const [every, seed] = library().questions.filter(
    (one) => one.projectId === project.id,
  );
  await click('[data-act="back"]');
  await click(
    `.sri-question [data-act="show-question"][data-id="${every.id}"]`,
  );
  t.assert.match(
    text(".sri-question-meetings"),
    /No meeting about this topic yet/v,
  );
  await click('[data-act="plan-meeting"]');
  t.assert.strictEqual(text(".sri-title"), "Meeting on Every width?");
  t.assert.match(text(".sri-lede"), /Planned · No day yet · Probe study/v);
  // Its project is named in the project's colour.
  t.assert.strictEqual(
    colorOf($(".sri-lede .sri-dot")),
    asStyled(projectColor({channelColors: new Map()}, project)),
  );
  t.assert.strictEqual(
    $('.sri-nav-item[data-go="meetings"]').getAttribute("aria-current"),
    "page",
  );
  // The page is the agenda, what is to be done, what is to be read and the
  // calendar; who is in it is a line of names across the top.
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-heading").map((heading) => heading.textContent),
    ["Agenda", "To-dos", "To read beforehand", "Google Calendar"],
  );
  t.assert.strictEqual(text(".sri-plan-agenda .sri-count"), "1 topic");
  t.assert.deepStrictEqual(
    $$(".sri-plan-item-head").map((head) =>
      head.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["Every width? ×"],
  );
  t.assert.strictEqual(boxOf("outcome"), null);
  // Whoever plans a meeting is in it from the start, and can take
  // themselves out like anyone else: that, and everything else that
  // changes who is in it, is behind "Add members".
  t.assert.deepStrictEqual(plan().people, [{personId: library().me, role: ""}]);
  t.assert.deepStrictEqual(pills(), ["Ada Park (you)"]);
  t.assert.strictEqual($(".sri-plan-people"), null);
  t.assert.strictEqual($(".sri-plan-person-input"), null);
  t.assert.strictEqual($('[data-act="plan-drop-person"]'), null);
  const members = () => $(".sri-plan-pills .sri-plan-add-members");
  t.assert.deepStrictEqual(
    [
      members().textContent.trim(),
      members().dataset.act,
      members().getAttribute("aria-expanded"),
    ],
    ["Add members", "plan-people", "false"],
  );
  await click(members());
  t.assert.strictEqual(members().getAttribute("aria-expanded"), "true");
  t.assert.strictEqual(members().textContent.trim(), "Done");
  t.assert.strictEqual(
    $(".sri-plan-pills").nextElementSibling,
    $("section.sri-plan-people"),
  );
  t.assert.strictEqual(text(".sri-plan-people .sri-heading"), "People");
  t.assert.strictEqual(text(".sri-plan-people .sri-count"), "1");
  // The caret is where a name is typed.
  t.assert.strictEqual(document.activeElement, $(".sri-plan-person-input"));
  t.assert.match(
    text(".sri-plan-people .sri-member-name"),
    /^ ?Ada Park \(you\)/v,
  );
  await click('[data-act="plan-drop-person"]');
  t.assert.deepStrictEqual(plan().people, []);
  t.assert.deepStrictEqual(pills(), []);
  t.assert.match(
    text(".sri-plan-pills"),
    /^ ?Nobody is in this meeting yet\. Done ?$/v,
  );
  // The people stay open while they are changed.
  t.assert.notStrictEqual($(".sri-plan-people"), null);

  // What it is to bring on a topic is typed where it stands, in the one
  // box a topic of the agenda has, and kept when the box is left, without
  // the page being drawn afresh. Who owns that, what counts as success and
  // what is or was tried have no box any more; a meeting keeps them as
  // they were.
  t.assert.deepStrictEqual(
    $$(".sri-plan-item .sri-plan-field").map((field) => [
      field.firstChild.textContent.trim(),
      field.querySelector("textarea").dataset.field,
    ]),
    [
      [
        "Objectives and deliverables: what the meeting is to bring on it",
        "goal",
      ],
    ],
  );
  t.assert.strictEqual($(".sri-plan-item select"), null);
  t.assert.strictEqual($('[data-change="plan-owner"]'), null);
  const goal = boxOf("goal");
  await typed(goal, "Agree on the widths to rerun.");
  t.assert.strictEqual(goal.isConnected, true);
  const {questionId: _, ...kept} = plan().items[0];
  t.assert.deepStrictEqual(kept, {
    goal: "Agree on the widths to rerun.",
    ownerId: null,
    success: "",
    toTry: "",
    tried: "",
    outcome: "",
  });

  // Who is in the meeting is said by name, the project's people offered
  // first; anyone may be given a role. Whose the meeting itself is, is
  // asked among the same people: that is a box of its own, which the test
  // after this one is about.
  t.assert.deepStrictEqual(
    [...$(".sri-plan-owner-choice select").options].map((option) =>
      option.textContent.trim(),
    ),
    ["Nobody", "Ada Park", "Noor Haddad"],
  );
  const noor = library().people.find((one) => one.name === "Noor Haddad");
  t.assert.deepStrictEqual(
    $$("#sri-plan-directory option")
      .map((option) => option.value)
      .slice(0, 2),
    ["Ada Park", "Noor Haddad"],
  );
  fill(".sri-plan-person-input", "Noor Haddad");
  await submit('[data-form="plan-person"]');
  t.assert.deepStrictEqual(
    [plan().items[0].ownerId, plan().ownerId],
    [null, library().me],
  );
  t.assert.deepStrictEqual(planPeopleShown(), [["Noor Haddad", ""]]);
  t.assert.deepStrictEqual(pills(), ["Noor Haddad"]);
  t.assert.strictEqual(boxOf("goal").value, "Agree on the widths to rerun.");
  t.assert.deepStrictEqual(
    $$("#sri-plan-roles option").map((option) => option.value),
    ["Moderator", "Lead", "Audit"],
  );
  await typed($(".sri-plan-role"), "Lead");
  t.assert.deepStrictEqual(plan().people, [{personId: noor.id, role: "Lead"}]);
  // Others are added by name, the project's people offered first.
  t.assert.deepStrictEqual(
    $$("#sri-plan-directory option")
      .map((option) => option.value)
      .slice(0, 2),
    ["Ada Park", "Sam Visitor"],
  );
  fill(".sri-plan-person-input", "Ada Park");
  await submit('[data-form="plan-person"]');
  t.assert.deepStrictEqual(planPeopleShown(), [
    ["Noor Haddad", "Lead"],
    ["Ada Park (you)", ""],
  ]);
  fill(".sri-plan-person-input", "Sam Visitor");
  await submit('[data-form="plan-person"]');
  t.assert.match(
    planPeopleShown()[2][0],
    /^Sam Visitor no Google account linked$/v,
  );
  await click(
    $$(".sri-plan-people .sri-member")[2].querySelector(
      '[data-act="plan-drop-person"]',
    ),
  );
  t.assert.strictEqual(planPeopleShown().length, 2);
  // Across the top each is a name, with what they are there as.
  t.assert.deepStrictEqual(pills(), ["Noor Haddad Lead", "Ada Park (you)"]);
  t.assert.deepStrictEqual(
    $$(".sri-plan-pills .sri-pill-role").map((role) => role.textContent),
    ["Lead"],
  );
  // "Done" folds the people away again; the names stay.
  await click('.sri-plan-people .sri-section-head [data-act="plan-people"]');
  t.assert.strictEqual($(".sri-plan-people"), null);
  t.assert.strictEqual(members().textContent.trim(), "Add members");
  t.assert.deepStrictEqual(pills(), ["Noor Haddad Lead", "Ada Park (you)"]);

  // More questions of the project are added; only its own are offered.
  const adder = $('[data-change="plan-add-question"]');
  t.assert.deepStrictEqual(
    [...adder.options].map((option) => option.textContent.trim()),
    ["Add a topic of this project…", "Is seed 3 special?"],
  );
  await typed(adder, seed.id);
  t.assert.strictEqual($$(".sri-plan-item").length, 2);
  t.assert.strictEqual(text(".sri-plan-agenda .sri-count"), "2 topics");
  t.assert.strictEqual($('[data-change="plan-add-question"]'), null);
  await click($$('[data-act="plan-drop-question"]')[1]);
  t.assert.strictEqual($$(".sri-plan-item").length, 1);

  // Its day and time are said in its dialog.
  await click('[data-act="edit-plan"]');
  fill('dialog [name="title"]', "Widths");
  fill('dialog [name="time"]', "15:30");
  await submit("dialog form");
  t.assert.match(text(".sri-dialog-error"), /day as well as the time/v);
  fill('dialog [name="date"]', "2027-01-12");
  fill('dialog [name="minutes"]', "45");
  await submit("dialog form");
  t.assert.deepStrictEqual(
    [plan().title, plan().date, plan().time, plan().minutes],
    ["Widths", "2027-01-12", "15:30", 45],
  );
  t.assert.match(text(".sri-lede"), /Planned · .*2027.*, 15:30, 45 minutes/v);

  // The question, its project and the Meetings page all lead to it. In a
  // list it is its day and time, its name after its project's colour, who
  // leads it, and how much it holds.
  const listed = (row) => [
    row.querySelector(".sri-event-day").textContent.trim(),
    row.querySelector(".sri-row-title").textContent.trim(),
    row.querySelector(".sri-row-meta").textContent.trim(),
  ];
  const when = `${shortDay(2027, 1, 12)}, 15:30`;
  await click('.sri-plan-item [data-act="show-question"]');
  t.assert.match(text(".sri-question-meetings"), /Next: Widths.*2027.*15:30/v);
  await click('.sri-question-meetings [data-act="show-plan"]');
  t.assert.strictEqual(text(".sri-title"), "Widths");
  await click('.sri-lede [data-act="show-project"]');
  t.assert.strictEqual(
    $(".sri-plans [data-act='show-plan']").className,
    "sri-row-main sri-event-row",
  );
  t.assert.deepStrictEqual(listed($(".sri-plans [data-act='show-plan']")), [
    when,
    "Widths",
    "led by Noor Haddad · 1 topic · 2 people",
  ]);
  t.assert.strictEqual(
    colorOf($(".sri-plans .sri-row-title > .sri-dot")),
    asStyled(projectColor({channelColors: new Map()}, project)),
  );
  await click('.sri-nav-item[data-go="meetings"]');
  // Among what is coming up it says its project too, and stands with the
  // events in the order of their days.
  t.assert.deepStrictEqual(
    listed($(".sri-planned .sri-plans [data-act='show-plan']")),
    [when, "Widths", "Probe study · led by Noor Haddad · 1 topic · 2 people"],
  );
  t.assert.deepStrictEqual(
    $$(".sri-planned .sri-plans > li .sri-row-title").map((title) =>
      title.textContent.trim(),
    ),
    [
      ["Reading week", toDay(addDays(new Date(), 3))],
      ["Widths", "2027-01-12"],
    ]
      .toSorted(([, a], [, b]) => a.localeCompare(b))
      .map(([title]) => title),
  );
  t.assert.strictEqual($(".sri-past"), null);
  await click('.sri-planned [data-act="show-plan"]');
  // Opened again, its people are folded away.
  t.assert.strictEqual(text(".sri-title"), "Widths");
  t.assert.strictEqual($(".sri-plan-people"), null);

  // What is run in the Zulip page to post it: the message goes to the
  // channel's number under Zulip's own request token.
  const sent = [];
  const fetched = t.mock.method(
    globalThis,
    "fetch",
    async (address, options) => {
      sent.push([address, options.method, options.headers, [...options.body]]);
      return {ok: true, status: 200, json: async () => ({id: 555})};
    },
  );
  const token = document.createElement("input");
  token.name = "csrfmiddlewaretoken";
  token.value = "tok";
  document.body.append(token);
  const message = {channel: 77, topic: "2027-01-12 Widths", content: "Hello"};
  t.assert.deepStrictEqual(await zulipPost(message), {ok: true, id: 555});
  t.assert.deepStrictEqual(sent, [
    [
      "/json/messages",
      "POST",
      {"X-CSRFToken": "tok"},
      [
        ["type", "stream"],
        ["to", "77"],
        ["topic", "2027-01-12 Widths"],
        ["content", "Hello"],
      ],
    ],
  ]);
  fetched.mock.mockImplementation(async () => ({
    ok: false,
    status: 400,
    json: async () => ({msg: "Not authorized for this channel"}),
  }));
  t.assert.deepStrictEqual(await zulipPost(message), {
    ok: false,
    error: "Not authorized for this channel",
  });
  token.remove();
  t.assert.match((await zulipPost(message)).error, /Nobody is signed in/v);
  fetched.mock.restore();

  // Posted, the meeting is a message in the one conversation of the
  // project's channel that its meetings are posted in, and the page links
  // to it. The project names no such conversation yet (while its topics
  // and this meeting were made no Zulip page was open, so none was made
  // then): refused, or with no Zulip page open, none is made now either,
  // and nothing is noted as posted.
  const probe = () => library().projects.find((one) => one.id === project.id);
  t.assert.strictEqual(probe().meetings, "");
  t.assert.strictEqual(
    text('[data-act="plan-post"]').trim(),
    "Post in the project's meetings thread",
  );
  t.assert.strictEqual($(".sri-plan-thread"), null);
  zulipSays = () => undefined;
  await click('[data-act="plan-post"]');
  t.assert.match(text(".sri-status"), /No Zulip tab is open/v);
  zulipSays = () => ({ok: false, error: "Not authorized for this channel"});
  await click('[data-act="plan-post"]');
  t.assert.strictEqual(
    text(".sri-status"),
    "Not posted. Not authorized for this channel",
  );
  t.assert.deepStrictEqual([plan().thread, probe().meetings], ["", ""]);
  // Zulip takes it: the conversation is made first, named Meetings, with a
  // message that says what it is for; the meeting follows in it, under its
  // name, since the conversation holds every meeting of the project.
  const before = zulipRan("zulipPost").length;
  let posts = 554;
  zulipSays = () => ({ok: true, id: ++posts});
  await click('[data-act="plan-post"]');
  const posted = [
    "**Widths**",
    `**Planned:** 2027-01-12 15:30 ${zonePlace(localZone())} time, 45 minutes`,
    "**People:** Noor Haddad (Lead), Ada Park",
    "",
    "**1. Every width?**",
    "- **Objectives:** Agree on the widths to rerun.",
  ];
  t.assert.deepStrictEqual(zulipRan("zulipPost", 0).slice(before), [
    [
      "https://alignment-theory.zulipchat.com",
      {
        channel: 77,
        topic: "Meetings",
        content:
          "**The meetings of Probe study** are posted in this thread from Central Command: each as it is planned, and what it came to once it was held.",
      },
    ],
    [
      "https://alignment-theory.zulipchat.com",
      {channel: 77, topic: "Meetings", content: posted.join("\n")},
    ],
  ]);
  // Nothing is to be read before it yet: no file was put in Zulip.
  t.assert.deepStrictEqual(zulipRan("zulipUpload"), []);
  t.assert.deepStrictEqual(paperDataAsked, []);
  t.assert.strictEqual(
    probe().meetings,
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Meetings/near/555",
  );
  t.assert.strictEqual(
    plan().thread,
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Meetings/near/556",
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Posted in probe study › Meetings.",
  );
  t.assert.match(
    text(".sri-plan-thread"),
    /^ ?In the meetings thread: probe study › Meetings ?$/v,
  );

  // Held, each topic gets a box for what was agreed, and the topic says
  // when its last meeting was. Posted again, it goes to the same thread
  // whatever it is called by then, and no second thread is made.
  await click('[data-act="plan-held"]');
  t.assert.strictEqual(
    text(".sri-status"),
    "Marked as held. Each topic now has a box for what was agreed.",
  );
  t.assert.match(text(".sri-lede"), /^ ?Held · /v);
  t.assert.deepStrictEqual(
    $$(".sri-plan-item .sri-plan-field").map((field) => [
      field.firstChild.textContent.trim(),
      field.querySelector("textarea").dataset.field,
    ]),
    [
      [
        "Objectives and deliverables: what the meeting is to bring on it",
        "goal",
      ],
      ["What was agreed, and what happens next", "outcome"],
    ],
  );
  await typed(boxOf("outcome"), "Rerun 32, 64 and 128.");
  t.assert.strictEqual(plan().items[0].outcome, "Rerun 32, 64 and 128.");
  await click('[data-act="edit-plan"]');
  fill('dialog [name="title"]', "Widths, held");
  await submit("dialog form");
  await click('[data-act="plan-post"]');
  t.assert.strictEqual(zulipRan("zulipPost").length, before + 3);
  t.assert.strictEqual(zulipRan("zulipPost").at(-1)[1].topic, "Meetings");
  t.assert.match(
    zulipRan("zulipPost").at(-1)[1].content,
    /^\*\*Widths, held\*\*\n[\s\S]*\*\*Agreed:\*\* Rerun 32, 64 and 128\./v,
  );
  t.assert.match(plan().thread, /topic\/Meetings\/near\/557$/v);
  t.assert.match(probe().meetings, /topic\/Meetings\/near\/555$/v);
  await click('.sri-plan-item [data-act="show-question"]');
  t.assert.match(
    text(".sri-question-meetings"),
    /^ ?Last held: Widths, held.*15:30 Plan a meeting/v,
  );
  // Held, it is no longer among what is coming up on the Meetings page,
  // but among what is past, at the foot.
  await click('.sri-nav-item[data-go="meetings"]');
  t.assert.strictEqual($(".sri-planned [data-act='show-plan']"), null);
  t.assert.strictEqual(text(".sri-past .sri-heading"), "Past");
  t.assert.strictEqual(text(".sri-past .sri-count"), "1");
  t.assert.deepStrictEqual(
    listed($(".sri-past ul.sri-rows.sri-plans [data-act='show-plan']")),
    [
      when,
      "Widths, held",
      "Held · Probe study · led by Noor Haddad · 1 topic · 2 people",
    ],
  );
  t.assert.strictEqual($(".sri-main").lastElementChild, $("section.sri-past"));

  // A new meeting from the Meetings page says its project; it can be
  // deleted, which leads back.
  await click('.sri-planned [data-act="new-plan"]');
  t.assert.strictEqual(text(".sri-dialog-title"), "New meeting");
  $('dialog [name="projectId"]').value = project.id;
  await submit("dialog form");
  t.assert.strictEqual(text(".sri-title"), "Meeting");
  t.assert.match(text(".sri-main"), /about no topic yet/v);
  t.assert.strictEqual(text(".sri-plan-agenda .sri-count"), "0 topics");
  // Deleting asks first, in a dialog that names the meeting and says what
  // goes and what stays. This one is in no calendar and is one of no
  // series, so nothing is asked about either.
  const plans = library().plans.length;
  const remove = $('[data-act="delete-plan"]');
  t.assert.deepStrictEqual(
    [remove.textContent.trim(), remove.dataset.confirm],
    ["Delete…", undefined],
  );
  await click(remove);
  t.assert.strictEqual(library().plans.length, plans);
  t.assert.strictEqual(text(".sri-dialog-title"), "Delete meeting");
  t.assert.deepStrictEqual(
    $$("dialog .sri-dialog-note").map((note) =>
      note.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    [
      "Meeting is deleted for everyone in its project, and that cannot be undone. Its to-dos stay in the project.",
    ],
  );
  t.assert.deepStrictEqual(
    [
      $("dialog .sri-delete-calendar"),
      $('dialog [name="calendar"]'),
      $('dialog [name="scope"]'),
    ],
    [null, null, null],
  );
  t.assert.strictEqual(text('dialog [type="submit"]').trim(), "Delete");
  // Cancelled, nothing is deleted.
  await click("dialog [data-cancel]");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(library().plans.length, plans);
  t.assert.strictEqual(text(".sri-title"), "Meeting");
  const asked = [planEventAsked.length, calendarAsked.length];
  await deletePlan();
  t.assert.strictEqual(library().plans.length, plans - 1);
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.strictEqual(text(".sri-status"), "Meeting deleted.");
  t.assert.deepStrictEqual(
    [planEventAsked.length, calendarAsked.length],
    asked,
  );
  zulipSays = () => undefined;
});

test("a meeting is whoever planned it, which its page says; whose it is, is chosen in a box of its own, and the agenda has none for who owns a goal", async (t) => {
  const library = () => store.read();
  const every = library().questions.find((one) => one.text === "Every width?");
  const [ada, noor] = ["Ada Park", "Noor Haddad"].map((name) =>
    library().people.find((one) => one.name === name),
  );
  t.assert.strictEqual(library().me, ada.id);
  // A meeting of its own, about a question of the project, which is gone
  // again after this test, however it ends.
  await click('.sri-nav-item[data-go="questions"]');
  await click(
    `.sri-question [data-act="show-question"][data-id="${every.id}"]`,
  );
  await click('[data-act="plan-meeting"]');
  const {id} = library().plans.at(-1);
  const plan = () => library().plans.find((one) => one.id === id);
  t.after(async () => {
    store.act({type: "delete-plan", id});
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
    await click('.sri-nav-item[data-go="meetings"]');
  });
  t.assert.strictEqual(text(".sri-title"), "Meeting on Every width?");

  // It is the meeting of whoever planned it, which its page says after its
  // project.
  t.assert.strictEqual(plan().ownerId, ada.id);
  t.assert.strictEqual(text(".sri-plan-owner"), "Ada Park's meeting");
  t.assert.match(
    text(".sri-lede"),
    /Planned · No day yet · Probe study · Ada Park's meeting ?$/v,
  );
  // Whose it is is chosen among the project's people, under "Add members".
  t.assert.strictEqual($(".sri-plan-owner-choice"), null);
  await click(".sri-plan-add-members");
  const whose = () => $(".sri-plan-owner-choice select");
  const goalOwner = () => $('.sri-plan-item [data-change="plan-owner"]');
  t.assert.strictEqual(
    $(".sri-plan-owner-choice").closest("section"),
    $("section.sri-plan-people"),
  );
  t.assert.match(
    text(".sri-plan-owner-choice"),
    /^ ?Whose meeting it is: their app reminds people of the memo, and their agent reads the transcript /v,
  );
  t.assert.deepStrictEqual(
    [...whose().options].map((option) => [
      option.value,
      option.textContent.trim(),
    ]),
    [
      ["", "Nobody"],
      [ada.id, "Ada Park"],
      [noor.id, "Noor Haddad"],
    ],
  );
  // It is the one box that asks whose something is: the agenda has none
  // for who owns what the meeting is to bring on a topic.
  t.assert.deepStrictEqual([whose().value, goalOwner()], [ada.id, null]);
  t.assert.strictEqual(whose().dataset.change, "plan-whose");
  t.assert.deepStrictEqual(
    $$(".sri-plan-agenda select").map((box) => box.dataset.change),
    ["plan-add-question"],
  );

  // A goal's owner that a meeting has from before that box went is kept:
  // they are in the meeting, which its people say, and the meeting stays
  // whose it was.
  const look = async () => {
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
    await flush();
  };

  store.act({
    type: "plan-item",
    id,
    questionId: every.id,
    ownerId: noor.id,
  });
  await look();
  t.assert.strictEqual(text(".sri-title"), "Meeting on Every width?");
  t.assert.deepStrictEqual(
    [plan().items[0].ownerId, plan().ownerId],
    [noor.id, ada.id],
  );
  t.assert.deepStrictEqual(planPeopleShown(), [
    ["Ada Park (you)", ""],
    ["Noor Haddad owns a goal", ""],
  ]);
  t.assert.deepStrictEqual([whose().value, goalOwner()], [ada.id, null]);
  t.assert.strictEqual(text(".sri-plan-owner"), "Ada Park's meeting");

  // Given to someone else, the meeting is theirs and the goal's owner is
  // who it was; given to nobody, it says so.
  whose().value = noor.id;
  whose().dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.deepStrictEqual(
    [plan().ownerId, plan().items[0].ownerId],
    [noor.id, noor.id],
  );
  t.assert.strictEqual(text(".sri-plan-owner"), "Noor Haddad's meeting");
  t.assert.strictEqual(whose().value, noor.id);
  // What is typed into the topic's one box leaves the goal's owner alone.
  await change(
    '.sri-plan-item [data-field="goal"]',
    "The widths that are worth a rerun.",
  );
  t.assert.deepStrictEqual(
    [plan().items[0].goal, plan().items[0].ownerId, plan().ownerId],
    ["The widths that are worth a rerun.", noor.id, noor.id],
  );
  whose().value = "";
  whose().dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.strictEqual(plan().ownerId, null);
  t.assert.strictEqual(text(".sri-plan-owner"), "nobody's meeting yet");
  t.assert.strictEqual(whose().value, "");
  // The people stay open while this is changed.
  t.assert.notStrictEqual($(".sri-plan-people"), null);
  whose().value = ada.id;
  whose().dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.strictEqual(plan().ownerId, ada.id);
});

// What a plain meeting's page says where it has no to-do yet, as the test
// below finds it.
const plainToDosSaid = {said: undefined};

test("a meeting has what is to be done after it and what is to be read before it", async (t) => {
  const library = () => store.read();
  const project = () =>
    library().projects.find((one) => one.title === "Probe study");
  const named = (name) => library().people.find((one) => one.name === name);
  const [ada, noor] = [named("Ada Park"), named("Noor Haddad")];
  t.after(() => {
    zulipSays = () => undefined;
  });

  // A meeting about a question, with a day, led by Noor.
  const every = library().questions.find((one) => one.text === "Every width?");
  await click('.sri-nav-item[data-go="questions"]');
  await click(
    `.sri-question [data-act="show-question"][data-id="${every.id}"]`,
  );
  await click('[data-act="plan-meeting"]');
  const {id} = library().plans.at(-1);
  const plan = () => library().plans.find((one) => one.id === id);
  await click('[data-act="edit-plan"]');
  fill('dialog [name="title"]', "Widths, again");
  fill('dialog [name="date"]', "2027-01-19");
  fill('dialog [name="time"]', "10:00");
  await submit("dialog form");
  await click(".sri-plan-add-members");
  fill(".sri-plan-person-input", "Noor Haddad");
  await submit('[data-form="plan-person"]');
  await change(`.sri-plan-people .sri-plan-role[data-id="${noor.id}"]`, "Lead");
  await click(".sri-plan-add-members");
  t.assert.deepStrictEqual(pills(), ["Ada Park (you)", "Noor Haddad Lead"]);

  // What is to be done after it, and by whom: each is a next step of its
  // project that says which meeting it came out of. None has a day unless
  // one is said, and each is open until it is said to stand otherwise.
  const todos = () =>
    project().tasks.map(({id: _, history: _history, ...step}) => step);
  const open = {done: false, due: null, status: "open"};
  t.assert.strictEqual(text(".sri-plan-todos .sri-heading"), "To-dos");
  t.assert.strictEqual(text(".sri-plan-todos .sri-count"), "0 open");
  t.assert.match(
    text(".sri-plan-todos .sri-plans-none"),
    /What is to be done after this meeting, and by whom\. Each is a .* of Probe study and shows up on its owner's overview\./v,
  );
  // (What each is called there is held against what it should be called
  // in the test after this one, so that this one goes on either way.)
  plainToDosSaid.said = text(".sri-plan-todos .sri-plans-none");
  const form = () => $('.sri-plan-todos [data-form="add-step"]');
  t.assert.deepStrictEqual(
    [form().dataset.project, form().dataset.plan],
    [project().id, id],
  );
  fill(".sri-plan-todos .sri-step-input", "Rerun 32, 64 and 128");
  await submit('.sri-plan-todos [data-form="add-step"]');
  // A plain meeting of no series proposes no day for it.
  t.assert.strictEqual($('.sri-plan-todos [name="due"]').value, "");
  t.assert.deepStrictEqual(todos(), [
    {text: "Rerun 32, 64 and 128", ...open, ownerId: null, planId: id},
  ]);
  t.assert.deepStrictEqual(project().tasks[0].history, []);
  // The box is empty again with the caret in it, for the next one.
  t.assert.strictEqual($(".sri-plan-todos .sri-step-input").value, "");
  t.assert.strictEqual(
    document.activeElement,
    $(".sri-plan-todos .sri-step-input"),
  );
  for (const words of ["Write up the widths", "Ask Sam for the seeds"]) {
    fill(".sri-plan-todos .sri-step-input", words);
    // eslint-disable-next-line no-await-in-loop
    await submit('.sri-plan-todos [data-form="add-step"]');
  }

  t.assert.strictEqual(text(".sri-plan-todos .sri-count"), "3 open");
  t.assert.deepStrictEqual(
    $$(".sri-plan-todos .sri-step-text").map((step) => step.textContent),
    ["Rerun 32, 64 and 128", "Write up the widths", "Ask Sam for the seeds"],
  );
  // Whose each is, is chosen beside it, among the project's people.
  const owners = () => $$(".sri-plan-todos .sri-step .sri-step-owner");
  t.assert.deepStrictEqual(
    [...owners()[0].options].map((option) => option.textContent.trim()),
    ["Unclaimed", "Ada Park", "Noor Haddad"],
  );
  t.assert.strictEqual(owners()[0].dataset.change, "step-owner");
  const give = async (index, person) => {
    const box = owners()[index];
    box.value = person?.id ?? "";
    box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await flush();
  };

  await give(0, noor);
  await give(1, ada);
  t.assert.deepStrictEqual(
    todos().map((step) => step.ownerId),
    [noor.id, ada.id, null],
  );
  t.assert.deepStrictEqual(
    owners().map((box) => box.selectedOptions[0].textContent.trim()),
    ["Noor Haddad", "Ada Park", "Unclaimed"],
  );
  // One is ticked off where it stands, and one too many taken away.
  fill(".sri-plan-todos .sri-step-input", "One too many");
  await submit('.sri-plan-todos [data-form="add-step"]');
  await click($$('.sri-plan-todos [data-act="delete-step"]').at(-1));
  const box = $(".sri-plan-todos .sri-step-box");
  box.checked = true;
  box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.deepStrictEqual(todos(), [
    {
      text: "Rerun 32, 64 and 128",
      done: true,
      due: null,
      status: "done",
      ownerId: noor.id,
      planId: id,
    },
    {text: "Write up the widths", ...open, ownerId: ada.id, planId: id},
    {text: "Ask Sam for the seeds", ...open, ownerId: null, planId: id},
  ]);
  // Ticked on the meeting's page, it was set done at this meeting, by
  // whoever ticked it; whose each is, is no change of where it stands.
  t.assert.deepStrictEqual(
    project().tasks.map((step) => step.history.map(({at: _, ...set}) => set)),
    [
      [{by: "Ada Park", status: "done", planId: id, text: "", due: null}],
      [],
      [],
    ],
  );
  // The meeting is named with its day, since the meetings of a series
  // share a name.
  t.assert.match(
    text(".sri-plan-todos .sri-step-history").trim(),
    /^1 change of where it stands Done, set by Ada Park, today at [^,]+, in Widths, again of [A-Z][a-z]{2} \d{1,2}$/v,
  );
  t.assert.ok(
    text(".sri-plan-todos .sri-step-history").includes(
      `, ${setTimes("Rerun 32, 64 and 128")[0]}, in `,
    ),
  );
  t.assert.strictEqual(text(".sri-plan-todos .sri-count"), "2 open");

  // On the project's page they are among its to-dos, each with the meeting
  // it came out of, which leads back here; one added there came out of no
  // meeting, and is not one of the meeting's. The day offered for it is
  // that of the project's next meeting still to be held, which is this
  // one; with the box emptied, it has no day.
  await click('.sri-lede [data-act="show-project"]');
  t.assert.deepStrictEqual(
    $$(".sri-step .sri-step-plan").map((link) => [
      link.textContent.trim(),
      link.dataset.id,
    ]),
    [
      ["Widths, again", id],
      ["Widths, again", id],
      ["Widths, again", id],
    ],
  );
  // (The page's parts, in their order: who is in the project first, its
  // topics and to-dos, then its meetings on a line and in a list.)
  t.assert.deepStrictEqual(
    $$(".sri-main h2.sri-heading").map((heading) => heading.textContent),
    [
      "People",
      "Topics",
      "To-dos",
      "Timeline",
      "Meetings",
      "Artifacts",
      "Notes",
      "Relevant threads and pages",
    ],
  );
  t.assert.deepStrictEqual(
    [
      text('[data-form="add-step"] .sri-step-by').trim(),
      $('[data-form="add-step"] [name="due"]').value,
      $(".sri-step-input").placeholder,
    ],
    ["by the next meeting,", "2027-01-19", "Add a to-do"],
  );
  fill(".sri-step-input", "Tidy the notebook");
  fill('[data-form="add-step"] [name="due"]', "");
  await submit('[data-form="add-step"]');
  t.assert.deepStrictEqual(todos().at(-1), {
    text: "Tidy the notebook",
    ...open,
    ownerId: null,
    planId: null,
  });
  t.assert.strictEqual($$(".sri-step").length, 4);
  t.assert.strictEqual($$(".sri-step .sri-step-plan").length, 3);
  await click(".sri-step .sri-step-plan");
  t.assert.strictEqual(text(".sri-title"), "Widths, again");
  t.assert.strictEqual($$(".sri-plan-todos .sri-step").length, 3);

  // What is to be read before it: artifacts of the library, those of its
  // own project offered first, each once.
  const reading = () => plan().reading;
  const offered = () =>
    [...($('[data-change="plan-attach"]')?.options ?? [])].map((option) =>
      option.textContent.trim(),
    );
  const artifacts = library().papers.filter((one) => !one.ofAnswer);
  t.assert.ok(artifacts.length >= 2);
  t.assert.ok(artifacts.every((one) => one.projectId !== project().id));
  t.assert.strictEqual(text(".sri-plan-reading .sri-count"), "0");
  t.assert.match(
    text(".sri-plan-reading .sri-plans-none"),
    /Reports and other artifacts the people in the meeting should look at before it\./v,
  );
  t.assert.deepStrictEqual(offered(), [
    "Add one of your artifacts…",
    ...artifacts.map((one) => one.title),
  ]);
  const notes = artifacts.find((one) => one.title.startsWith("Features of"));
  await change('[data-change="plan-attach"]', notes.id);
  t.assert.deepStrictEqual(reading(), [
    {id: reading()[0].id, title: notes.title, paperId: notes.id, url: ""},
  ]);
  t.assert.strictEqual(text(".sri-plan-reading .sri-count"), "1");
  // What a meeting's people are to read is shared with them: it was of no
  // project, and is an artifact of the meeting's project from now on.
  const filed = (paper) => {
    const now = library().papers.find((one) => one.id === paper.id);
    return [now.projectId, now.shares];
  };

  t.assert.strictEqual(notes.projectId, null);
  t.assert.deepStrictEqual(filed(notes), [project().id, []]);
  const rows = () =>
    $$(".sri-plan-reading ul.sri-reading > li").map((row) =>
      row
        .querySelector(".sri-member-name")
        .textContent.replaceAll(/\s+/gv, " ")
        .trim(),
    );
  // Not posted yet, the page says that the others get it with the thread.
  t.assert.deepStrictEqual(rows(), [
    `${notes.title} on this computer; the others get it when the meeting is posted as a thread`,
  ]);
  // It is offered no more, and leads to the artifact's own page and back.
  t.assert.ok(!offered().includes(notes.title));
  t.assert.strictEqual(offered().length, artifacts.length);
  await click('.sri-reading [data-act="open-paper"]');
  t.assert.strictEqual($(".sri-title-input").value, notes.title);
  await click('[data-act="back"]');
  t.assert.strictEqual(text(".sri-title"), "Widths, again");

  // A file added from here becomes an artifact of the meeting's project,
  // and something to read before it.
  const before = library().papers.length;
  await click('.sri-plan-reading [data-act="plan-upload"]');
  await imported(before + 1);
  await flush();
  const added = library().papers.at(-1);
  t.assert.deepStrictEqual(
    [added.title, added.projectId, added.ofAnswer],
    ["Attention notes", project().id, false],
  );
  t.assert.deepStrictEqual(
    reading().map((one) => [one.title, one.paperId, one.url]),
    [
      [notes.title, notes.id, ""],
      ["Attention notes", added.id, ""],
    ],
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "1 artifact added, to read before the meeting.",
  );
  t.assert.strictEqual(rows().length, 2);

  // Among the artifacts, one of the project stands under the meeting of
  // the project it is to be read before, which is named with its day and
  // leads to the meeting: the one added here, and the one that was of no
  // project until it was put on the meeting.
  await click('.sri-nav-item[data-go="papers"]');
  const meetingOf = (paper) => {
    const above = $(`.sri-file-row[data-id="${paper.id}"]`).closest(
      "ul",
    ).previousElementSibling;
    return above.matches("h3.sri-file-meeting")
      ? above.textContent.replaceAll(/\s+/gv, " ").trim()
      : null;
  };

  t.assert.strictEqual(
    $(`.sri-file-row[data-id="${added.id}"]`).closest(".sri-file-group").dataset
      .project,
    project().id,
  );
  t.assert.strictEqual(
    meetingOf(added),
    `Widths, again of ${shortDay(2027, 1, 19)} to read before the meeting`,
  );
  t.assert.strictEqual(
    $(`.sri-file-row[data-id="${notes.id}"]`).closest(".sri-file-group").dataset
      .project,
    project().id,
  );
  t.assert.strictEqual(meetingOf(notes), meetingOf(added));
  t.assert.deepStrictEqual(
    $$(".sri-file-meeting [data-act='show-plan']").map(
      (link) => link.dataset.id,
    ),
    [id],
  );
  t.assert.strictEqual($(".sri-tag-meeting"), null);
  t.assert.strictEqual($(".sri-tag-project"), null);

  // Taken off the meeting, the artifact stays and is offered again: those
  // of the meeting's own project first, then the others.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${project().id}"]`);
  await click(`.sri-plans [data-act="show-plan"][data-id="${id}"]`);
  const drop = (paper) =>
    $(
      `.sri-reading [data-act="plan-drop-reading"][data-id="${
        reading().find((one) => one.paperId === paper.id).id
      }"]`,
    );
  t.assert.strictEqual(
    drop(added).title,
    "Take off this meeting; the artifact stays",
  );
  await click(drop(added));
  t.assert.deepStrictEqual(
    reading().map((one) => one.paperId),
    [notes.id],
  );
  t.assert.ok(library().papers.some((one) => one.id === added.id));
  t.assert.deepStrictEqual(
    [...$('[data-change="plan-attach"]').options].map((option) => option.value),
    [
      "",
      added.id,
      ...artifacts.filter((one) => one.id !== notes.id).map((one) => one.id),
    ],
  );
  await change('[data-change="plan-attach"]', added.id);
  await click(drop(notes));
  t.assert.deepStrictEqual(
    reading().map((one) => [one.title, one.paperId]),
    [["Attention notes", added.id]],
  );
  // Taken off the meeting, it stays an artifact of the meeting's project,
  // which it became when it was put on it: it stands there, of no meeting.
  t.assert.deepStrictEqual(filed(notes), [project().id, []]);
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.strictEqual(
    $(`.sri-file-row[data-id="${notes.id}"]`).closest(".sri-file-group").dataset
      .project,
    project().id,
  );
  t.assert.strictEqual(meetingOf(notes), "Of no meeting");
  t.assert.strictEqual(
    meetingOf(added),
    `Widths, again of ${shortDay(2027, 1, 19)} to read before the meeting`,
  );
  t.assert.deepStrictEqual(
    $$(".sri-file-meeting").map((heading) =>
      heading.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    [meetingOf(added), "Of no meeting"],
  );

  // What is run in the Zulip page to put a file there: the bytes go up
  // under Zulip's own request token, and where the file then is comes back
  // as a link to the organization.
  const sent = [];
  // The page's own address and its own kind of file, which the script uses.
  const fileOfNode = globalThis.File;
  globalThis.location = dom.window.location;
  globalThis.File = dom.window.File;
  t.after(() => {
    delete globalThis.location;
    globalThis.File = fileOfNode;
  });
  const fetched = t.mock.method(
    globalThis,
    "fetch",
    async (address, options) => {
      const file = options.body.get("file");
      sent.push([
        address,
        options.method,
        options.headers,
        file.name,
        Buffer.from(await file.arrayBuffer()).toString("utf8"),
      ]);
      return {
        ok: true,
        status: 200,
        json: async () => ({url: "/user_uploads/2/ab/Sweep.md"}),
      };
    },
  );
  const token = document.createElement("input");
  token.name = "csrfmiddlewaretoken";
  token.value = "tok";
  document.body.append(token);
  const file = {
    name: "Sweep.md",
    data: Buffer.from("# Sweep\nWidths é 32.").toString("base64"),
  };
  t.assert.deepStrictEqual(await zulipUpload(file), {
    ok: true,
    url: "https://local.invalid/user_uploads/2/ab/Sweep.md",
  });
  t.assert.deepStrictEqual(sent, [
    [
      "/json/user_uploads",
      "POST",
      {"X-CSRFToken": "tok"},
      "Sweep.md",
      "# Sweep\nWidths é 32.",
    ],
  ]);
  fetched.mock.mockImplementation(async () => ({
    ok: false,
    status: 413,
    json: async () => ({msg: "Uploaded file is larger than the allowed limit"}),
  }));
  t.assert.deepStrictEqual(await zulipUpload(file), {
    ok: false,
    error: "Uploaded file is larger than the allowed limit",
  });
  token.remove();
  t.assert.match((await zulipUpload(file)).error, /Nobody is signed in/v);
  fetched.mock.restore();

  // Posted, what is to be read is put in Zulip first. Where Zulip does not
  // take the file, the meeting is posted all the same: its message names
  // the file without a link, and the page says that it is on this computer
  // only.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${project().id}"]`);
  await click(`.sri-plans [data-act="show-plan"][data-id="${id}"]`);
  const uploads = () => zulipRan("zulipUpload");
  const posts = () => zulipRan("zulipPost");
  let upload = {ok: false, error: "Uploaded file is larger than the limit"};
  let posted = 700;
  zulipSays = (script) => {
    switch (ran(script).name) {
      case "zulipUpload": {
        return upload;
      }

      case "zulipPost": {
        posted += 1;
        return {ok: true, id: posted};
      }

      default: {
        return undefined;
      }
    }
  };

  const start = [
    "**Widths, again**",
    `**Planned:** 2027-01-19 10:00 ${zonePlace(localZone())} time, 60 minutes`,
    "**People:** Ada Park, Noor Haddad (Lead)",
    "",
    "**1. Every width?**",
    "",
    "**To read beforehand**",
  ];
  const toDo = [
    "",
    "**To do**",
    "- ✔ Rerun 32, 64 and 128 (Noor Haddad)",
    "- Write up the widths (Ada Park)",
    "- Ask Sam for the seeds",
  ];
  // (The file is read first, which takes a moment.)
  const post = async () => {
    const before = posts().length;
    await click('[data-act="plan-post"]');
    await until(
      () => posts().length > before && plan().thread.endsWith(`/${posted}`),
    );
  };

  const postsBefore = posts().length;
  await post();
  t.assert.deepStrictEqual(paperDataAsked, [added.id]);
  t.assert.deepStrictEqual(uploads(), [
    [
      "https://alignment-theory.zulipchat.com",
      {
        name: added.fileName,
        data: Buffer.from("# Attention\nResearch notes.").toString("base64"),
      },
    ],
  ]);
  // It goes into the project's meetings thread, which is there by now:
  // one message, and no second thread made for the meetings.
  t.assert.strictEqual(posts().length, postsBefore + 1);
  t.assert.deepStrictEqual(posts().at(-1), [
    "https://alignment-theory.zulipchat.com",
    {
      channel: 77,
      topic: "Meetings",
      content: [...start, "- Attention notes", ...toDo].join("\n"),
    },
  ]);
  t.assert.strictEqual(reading()[0].url, "");
  t.assert.match(
    text(".sri-status"),
    /^Posted in probe study › Meetings\. Not put in Zulip, so only on this computer: Attention notes\b/v,
  );
  t.assert.deepStrictEqual(rows(), [
    "Attention notes on this computer; post the meeting again and the others get it",
  ]);

  // Posted again once Zulip takes it, the file is there and the thread
  // links to it; the page says where it is for the others.
  const where =
    "https://alignment-theory.zulipchat.com/user_uploads/2/ab/Attention_notes.md";
  upload = {ok: true, url: where};
  await post();
  t.assert.deepStrictEqual(paperDataAsked, [added.id, added.id]);
  t.assert.strictEqual(uploads().length, 2);
  t.assert.deepStrictEqual(
    reading().map((one) => [one.title, one.paperId, one.url]),
    [["Attention notes", added.id, where]],
  );
  t.assert.strictEqual(
    posts().at(-1)[1].content,
    [...start, `- [Attention notes](${where})`, ...toDo].join("\n"),
  );
  t.assert.strictEqual(posts().at(-1)[1].topic, "Meetings");
  t.assert.strictEqual(
    text(".sri-status"),
    "Posted in probe study › Meetings.",
  );
  // The file itself is opened in Zulip, from the thread that links to it.
  t.assert.strictEqual(
    rows()[0],
    "Attention notes for the others: in probe study › Meetings",
  );
  t.assert.strictEqual(
    $(".sri-reading [data-act='open-thread']").dataset.id,
    plan().thread,
  );
  // Each file is put there once: posted a third time, nothing goes up.
  await post();
  t.assert.strictEqual(uploads().length, 2);
  t.assert.deepStrictEqual(paperDataAsked, [added.id, added.id]);
  t.assert.match(plan().thread, /topic\/Meetings\/near\/703$/v);
  t.assert.match(project().meetings, /topic\/Meetings\/near\/555$/v);

  // A meeting that has a thread of its own, from before its project had
  // one for its meetings, stays in it: posted again, it goes there.
  store.act({
    type: "plan-thread",
    id,
    thread:
      "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/2027-01-19.20Every.20width.3F/near/600",
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await post();
  t.assert.strictEqual(posts().length, postsBefore + 4);
  t.assert.strictEqual(posts().at(-1)[1].topic, "2027-01-19 Every width?");
  t.assert.match(posts().at(-1)[1].content, /^\*\*Widths, again\*\*\n/v);
  t.assert.match(
    plan().thread,
    /topic\/2027-01-19\.20Every\.20width\.3F\/near\/704$/v,
  );
  t.assert.match(project().meetings, /topic\/Meetings\/near\/555$/v);
});

test("a plain meeting calls what is to be done after it to-dos, as a checkpoint does, and next steps no more", (t) => {
  t.assert.strictEqual(
    plainToDosSaid.said,
    " What is to be done after this meeting, and by whom. Each is a to-do of Probe study and shows up on its owner's overview. ",
  );
});

test("the overview is the person's to-dos, the meetings ahead with their agendas, and each project", async (t) => {
  const library = () => store.read();
  const project = () =>
    library().projects.find((one) => one.title === "Probe study");
  const [plain] = library().projects;
  const named = (name) => library().people.find((one) => one.name === name);
  const plan = library().plans.find((one) => one.title === "Widths, again");
  // What was changed in the store behind the page shows at the next look.
  const look = async () => {
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
    await flush();
  };

  const act = async (action) => {
    store.act(action);
    await look();
  };

  // One more next step in the project, which is someone else's, and what
  // the meeting is to reach on its question.
  store.act({
    type: "add-task",
    projectId: project().id,
    text: "Check the seeds",
    ownerId: named("Noor Haddad").id,
  });
  store.act({
    type: "plan-item",
    id: plan.id,
    questionId: plan.items[0].questionId,
    goal: "Agree on the widths.\nAnd on who reruns them.",
  });
  await click('.sri-nav-item[data-go="home"]');
  await look();
  t.assert.strictEqual(text(".sri-title"), "Overview");
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-heading").map((heading) => heading.textContent),
    ["Your to-dos", "Upcoming meetings", "Projects"],
  );

  // The to-dos: the open next steps, across the projects, that are the
  // person's own, then those that are nobody's yet. Each says its project,
  // in the project's colour, the meeting it came out of, and whose it is.
  // What is done, and what is someone else's, is not among them.
  const todos = () =>
    $$(".sri-todos .sri-step").map((step) =>
      [
        ".sri-step-text",
        ".sri-project-mark",
        ".sri-step-plan",
        ".sri-step-whose",
      ].map(
        (part) =>
          step
            .querySelector(part)
            ?.textContent.replaceAll(/\s+/gv, " ")
            .trim() ?? "",
      ),
    );
  t.assert.deepStrictEqual(todos(), [
    ["Write up the widths", "Probe study", "Widths, again", "yours"],
    ["Write the summary", "Attention study", "", "nobody's yet"],
    ["Ask Sam for the seeds", "Probe study", "Widths, again", "nobody's yet"],
    ["Tidy the notebook", "Probe study", "", "nobody's yet"],
  ]);
  t.assert.strictEqual(text(".sri-todos .sri-count"), "4 open");
  t.assert.ok(
    project().tasks.some(
      (step) => step.done && step.text === "Rerun 32, 64 and 128",
    ),
  );
  t.assert.strictEqual(
    colorOf($(".sri-todos .sri-project-mark .sri-dot")),
    asStyled(projectColor({channelColors: new Map()}, project())),
  );
  // Here a step is ticked off and looked at, not given away or removed.
  t.assert.strictEqual($(".sri-todos .sri-step-owner"), null);
  t.assert.strictEqual($('.sri-todos [data-act="delete-step"]'), null);
  t.assert.deepStrictEqual(
    $$(".sri-todos .sri-step-box").map((box) => [
      box.dataset.change,
      box.checked,
    ]),
    Array.from({length: 4}, () => ["step", false]),
  );
  // The meeting it came out of is a way to that meeting.
  await click(".sri-todos .sri-step-plan");
  t.assert.strictEqual(text(".sri-title"), "Widths, again");
  await click('[data-act="back"]');
  t.assert.strictEqual(text(".sri-title"), "Overview");

  // Ticked there, a step is done in its project and off the list.
  const seeds = project().tasks.find(
    (step) => step.text === "Ask Sam for the seeds",
  );
  const box = $(`.sri-todos .sri-step-box[data-id="${seeds.id}"]`);
  box.checked = true;
  box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  // It stands as done, set by the person, at no meeting: the overview is
  // no meeting's page.
  const ticked = project().tasks.find((step) => step.id === seeds.id);
  t.assert.deepStrictEqual(ticked, {
    ...seeds,
    done: true,
    status: "done",
    history: [
      {
        at: ticked.history[0].at,
        by: "Ada Park",
        status: "done",
        planId: null,
        text: "",
        due: null,
      },
    ],
  });
  t.assert.deepStrictEqual(
    todos().map(([words]) => words),
    ["Write up the widths", "Write the summary", "Tidy the notebook"],
  );
  t.assert.strictEqual(text(".sri-todos .sri-count"), "3 open");

  // Beside whose it is, a step says the day it is to be done by, that the
  // day is past once it is, and that it is at risk or was renegotiated;
  // what is open and has no day says neither. Nothing of it is changed
  // here but the tick.
  const whose = () =>
    Object.fromEntries(todos().map((row) => [row[0], row[3]]));
  const soon = addDays(new Date(), 6);
  const past = addDays(new Date(), -3);
  const later = addDays(new Date(), 13);
  const dayOf = (date) =>
    shortDay(date.getFullYear(), date.getMonth() + 1, date.getDate());
  const add = {type: "add-task", projectId: project().id};
  store.act({
    ...add,
    text: "Send the plots",
    ownerId: named("Ada Park").id,
    due: toDay(soon),
  });
  store.act({...add, text: "Book the room", due: toDay(past)});
  const [plots, room] = project().tasks.slice(-2);
  await look();
  t.assert.strictEqual(text(".sri-todos .sri-count"), "5 open");
  t.assert.deepStrictEqual(whose(), {
    "Write up the widths": "yours",
    "Send the plots": `yours · due ${dayOf(soon)}`,
    "Write the summary": "nobody's yet",
    "Tidy the notebook": "nobody's yet",
    "Book the room": `nobody's yet · was due ${dayOf(past)}`,
  });
  t.assert.strictEqual($(".sri-todos .sri-step-flag"), null);
  const set = {type: "set-task", projectId: project().id};
  await act({...set, id: plots.id, status: "risk"});
  t.assert.strictEqual(
    whose()["Send the plots"],
    `yours · due ${dayOf(soon)} · at risk`,
  );
  t.assert.deepStrictEqual(
    $$(".sri-todos .sri-step-flag").map((flag) => flag.textContent),
    ["at risk"],
  );
  t.assert.strictEqual(
    $(".sri-todos .sri-step-flag").closest(".sri-step").dataset.status,
    "risk",
  );
  await act({
    ...set,
    id: plots.id,
    status: "renegotiated",
    text: "Send the plots of width 64",
    due: toDay(later),
  });
  t.assert.strictEqual(
    whose()["Send the plots of width 64"],
    `yours · due ${dayOf(later)} · renegotiated`,
  );
  await act({...set, id: room.id, status: "risk"});
  t.assert.strictEqual(
    whose()["Book the room"],
    `nobody's yet · was due ${dayOf(past)} · at risk`,
  );
  t.assert.strictEqual($(".sri-todos .sri-step-due"), null);
  t.assert.strictEqual($(".sri-todos .sri-step-status"), null);
  t.assert.strictEqual($(".sri-todos .sri-step-history"), null);
  // The project's card says the same of its first steps. A day alone is
  // no change of where a step stands, and is taken away as it was given.
  const widths = project().tasks.find(
    (step) => step.text === "Write up the widths",
  );
  await act({...set, id: widths.id, due: toDay(soon)});
  t.assert.deepStrictEqual(
    $$(".sri-project-card .sri-step").map((step) =>
      step
        .querySelector(".sri-step-whose")
        .textContent.replaceAll(/\s+/gv, " ")
        .trim(),
    ),
    [
      "nobody's yet",
      `yours · due ${dayOf(soon)}`,
      "nobody's yet",
      "Noor Haddad",
    ],
  );
  await act({...set, id: widths.id, due: null});
  t.assert.deepStrictEqual(
    project().tasks.find((step) => step.id === widths.id),
    widths,
  );
  for (const {id} of [plots, room]) {
    store.act({type: "delete-task", projectId: project().id, id});
  }

  await look();
  t.assert.strictEqual(text(".sri-todos .sri-count"), "3 open");

  // Under them, in one line, what else waits, each part a way there.
  t.assert.deepStrictEqual(alsoWaiting(), [
    ["3 meetings to look at", "meetings"],
    ...alsoOfLibrary(),
  ]);
  t.assert.match(
    text(".sri-also"),
    /^ Also waiting: 3 meetings to look at · \d+ artifacts? to mark as self-made or context · \d+ topics? not sent yet $/v,
  );
  t.assert.strictEqual($(".sri-todos").lastElementChild, $(".sri-also"));

  // No more than twelve are listed; how many more there are is said.
  const extra = [];
  for (let count = 1; count <= 11; count++) {
    extra.push(
      store
        .act({type: "add-task", projectId: plain.id, text: `Extra ${count}`})
        .projects[0].tasks.at(-1).id,
    );
  }

  await look();
  t.assert.strictEqual(text(".sri-todos .sri-count"), "14 open");
  t.assert.strictEqual($$(".sri-todos .sri-step").length, 12);
  t.assert.strictEqual(todos()[0][0], "Write up the widths");
  t.assert.match(
    text(".sri-todos"),
    / And 2 more, in their projects below\. /v,
  );
  // A project's card has its first three open steps, and counts the rest.
  const cardOf = (title) =>
    $$(".sri-project-card").find(
      (card) =>
        card.querySelector(".sri-project-card-title").textContent.trim() ===
        title,
    );
  const lines = (card) =>
    [...card.querySelectorAll(".sri-project-card-line")].map((line) =>
      line.textContent.replaceAll(/\s+/gv, " ").trim(),
    );
  const steps = (card) =>
    [...card.querySelectorAll(".sri-step")].map((step) => [
      step.querySelector(".sri-step-text").textContent,
      step.querySelector(".sri-step-whose").textContent,
    ]);
  t.assert.deepStrictEqual(steps(cardOf("Attention study")), [
    ["Write the summary", "nobody's yet"],
    ["Extra 1", "nobody's yet"],
    ["Extra 2", "nobody's yet"],
  ]);
  t.assert.deepStrictEqual(lines(cardOf("Attention study")), [
    "No meeting planned.",
    "No topics yet.",
    "And 9 more to-dos.",
  ]);
  for (const id of extra.slice(1)) {
    store.act({type: "delete-task", projectId: plain.id, id});
  }

  await look();
  t.assert.deepStrictEqual(lines(cardOf("Attention study")).slice(2), []);
  t.assert.strictEqual($$(".sri-todos .sri-step").length, 4);
  t.assert.doesNotMatch(text(".sri-todos"), /more, in their projects/v);
  await act({type: "delete-task", projectId: plain.id, id: extra[0]});

  // What is ahead: the planned meetings that were not held yet and the
  // events to come, in the order of their days. A planned meeting says
  // when it is, what it is called, its project, who leads it and how many
  // are in it; under that its agenda, each question with the first line of
  // what the meeting is to reach on it; and what is to be read beforehand.
  t.assert.strictEqual(
    text('.sri-ahead .sri-section-head [data-act="new-plan"]'),
    " Plan a (recurring) meeting ",
  );
  t.assert.deepStrictEqual(
    $$(".sri-ahead .sri-rows > li").map((row) => [
      row.querySelector(".sri-row-title").textContent.trim(),
      row.classList.contains("sri-plan-card"),
    ]),
    [
      ["Reading week", false, toDay(addDays(new Date(), 3))],
      ["Widths, again", true, "2027-01-19"],
    ]
      .toSorted(([, , a], [, , b]) => a.localeCompare(b))
      .map(([title, card]) => [title, card]),
  );
  // (A meeting that was held is not ahead.)
  t.assert.ok(library().plans.some((one) => one.held));
  t.assert.strictEqual($$(".sri-ahead .sri-plan-card").length, 1);
  const card = $(".sri-ahead .sri-plan-card");
  const part = (selector) =>
    card.querySelector(selector).textContent.replaceAll(/\s+/gv, " ").trim();
  t.assert.match(part(".sri-event-day"), /2027.*, 10:00$/v);
  t.assert.strictEqual(part(".sri-row-title"), "Widths, again");
  t.assert.strictEqual(
    part(".sri-plan-card-head + .sri-row-meta"),
    "Probe study · led by Noor Haddad · 2 people",
  );
  t.assert.deepStrictEqual(
    [...card.querySelectorAll(".sri-agenda-item")].map((item) =>
      item.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["1. Every width? Agree on the widths."],
  );
  t.assert.strictEqual(
    part(".sri-row-meta.sri-agenda"),
    "To read beforehand: Attention notes",
  );
  // A meeting of a type says so after its project, and the parts its type
  // gives its agenda stand before its questions, each with the minutes it
  // is given, numbered on. Made a plain meeting again, it is as it was.
  const widthsAgain = () => library().plans.find((one) => one.id === plan.id);
  const asPlanned = widthsAgain();
  const retyped = {
    type: "save-plan",
    id: plan.id,
    title: asPlanned.title,
    date: asPlanned.date,
    time: asPlanned.time,
    minutes: asPlanned.minutes,
  };
  await act({...retyped, planType: "checkpoint"});
  await act({
    type: "plan-part",
    id: plan.id,
    partId: widthsAgain().parts[1].id,
    minutes: null,
  });
  const typedCard = () => $(".sri-ahead .sri-plan-card");
  t.assert.strictEqual(
    typedCard()
      .querySelector(".sri-plan-card-head + .sri-row-meta")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim(),
    "Probe study · Checkpoint · led by Noor Haddad · 2 people",
  );
  t.assert.deepStrictEqual(
    [...typedCard().querySelectorAll(".sri-agenda-item")].map((item) =>
      item.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    [
      "1. To-do check 10 min",
      "2. Blockers and key updates",
      "3. Next week's to-dos 10 min",
      "4. Every width? Agree on the widths.",
    ],
  );
  await act({...retyped, planType: "plain"});
  t.assert.deepStrictEqual(widthsAgain(), asPlanned);
  t.assert.deepStrictEqual(
    [
      ...$(".sri-ahead .sri-plan-card").querySelectorAll(".sri-agenda-item"),
    ].map((item) => item.textContent.replaceAll(/\s+/gv, " ").trim()),
    ["1. Every width? Agree on the widths."],
  );
  // It leads to the meeting's own page.
  await click(".sri-ahead .sri-plan-card .sri-row-main");
  t.assert.strictEqual(text(".sri-title"), "Widths, again");
  await click('[data-act="back"]');
  // A meeting about no question yet, led by nobody, says so in few words.
  store.act({type: "plan-meeting", projectId: plain.id, questionId: null});
  const bare = library().plans.at(-1);
  await look();
  const empty = $$(".sri-ahead .sri-plan-card").find((one) =>
    one.textContent.includes("Meeting"),
  );
  t.assert.deepStrictEqual(
    [...empty.querySelectorAll(".sri-event-day, .sri-agenda")].map((one) =>
      one.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    ["No day yet", "No topic on its agenda yet."],
  );
  t.assert.match(
    empty.querySelector(".sri-plan-card-head + .sri-row-meta").textContent,
    /Attention study .*1 person/sv,
  );
  // Without a day, it comes after everything that has one.
  t.assert.strictEqual($$(".sri-ahead .sri-rows > li").at(-1), empty);

  // No more than five are listed; the rest are a link away, on Meetings.
  const more = [];
  for (let count = 1; count <= 4; count++) {
    more.push(
      store
        .act({
          type: "save-event",
          id: null,
          label: `Talk ${count}`,
          date: toDay(addDays(new Date(), 20 + count)),
          end: null,
          place: "",
          detail: "",
        })
        .events.at(-1).id,
    );
  }

  await look();
  t.assert.strictEqual($$(".sri-ahead .sri-rows > li").length, 5);
  t.assert.deepStrictEqual(
    [
      text('.sri-ahead > [data-go="meetings"]').trim(),
      $('.sri-ahead > [data-go="meetings"]').dataset.go,
    ],
    ["All 7 on the Meetings page", "meetings"],
  );
  await click('.sri-ahead > [data-go="meetings"]');
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.strictEqual($$(".sri-planned .sri-plans > li").length, 7);
  for (const id of more) {
    store.act({type: "delete-event", id});
  }

  store.act({type: "delete-plan", id: bare.id});
  await click('.sri-nav-item[data-go="home"]');
  await look();
  t.assert.strictEqual($$(".sri-ahead .sri-rows > li").length, 2);
  t.assert.strictEqual($('.sri-ahead > [data-go="meetings"]'), null);
  // "New meeting" plans one from here.
  await click('.sri-ahead [data-act="new-plan"]');
  t.assert.strictEqual(text(".sri-dialog-title"), "New meeting");
  await click("dialog [data-cancel]");

  // Each project: its name, leading to it, with its colour down the side;
  // its next meeting; how its questions stand; and its open next steps.
  t.assert.deepStrictEqual(
    $$(".sri-by-project .sri-project-card").map((one) => [
      one.querySelector(".sri-project-card-title").textContent.trim(),
      one.querySelector(".sri-project-card-title").dataset.act,
      one.querySelector(".sri-project-card-title").dataset.id,
    ]),
    library().projects.map((one) => [one.title, "show-project", one.id]),
  );
  const probe = cardOf("Probe study");
  t.assert.strictEqual(
    colorOf(probe, "borderLeftColor"),
    asStyled(projectColor({channelColors: new Map()}, project())),
  );
  t.assert.strictEqual(
    colorOf(cardOf("Attention study"), "borderLeftColor"),
    asStyled(projectColor({channelColors: new Map()}, plain)),
  );
  t.assert.strictEqual(lines(probe).length, 2);
  t.assert.match(
    lines(probe)[0],
    /^Next meeting: Widths, again, .*2027.*, 10:00$/v,
  );
  t.assert.strictEqual(
    probe.querySelector(".sri-project-card-line [data-act='show-plan']").dataset
      .id,
    plan.id,
  );
  t.assert.strictEqual(
    lines(probe)[1],
    "2 open · 0 sent · 0 answered of 2 topics",
  );
  // Its open steps, whoever each is to be done by; what is done is left out.
  t.assert.deepStrictEqual(steps(probe), [
    ["Write up the widths", "yours"],
    ["Tidy the notebook", "nobody's yet"],
    ["Check the seeds", "Noor Haddad"],
  ]);
  t.assert.strictEqual($(".sri-by-project .sri-step-owner"), null);
  store.act({type: "add-task", projectId: project().id, text: "A fourth"});
  await look();
  t.assert.strictEqual(steps(cardOf("Probe study")).length, 3);
  t.assert.strictEqual(lines(cardOf("Probe study"))[2], "And 1 more to-do.");
  await act({
    type: "delete-task",
    projectId: project().id,
    id: project().tasks.at(-1).id,
  });
  // In a card too a step is ticked off; with none left open, it says so.
  const summary = cardOf("Attention study").querySelector(".sri-step-box");
  summary.checked = true;
  summary.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  t.assert.deepStrictEqual(
    library().projects[0].tasks.map((step) => [step.text, step.done]),
    [["Write the summary", true]],
  );
  t.assert.deepStrictEqual(lines(cardOf("Attention study")), [
    "No meeting planned.",
    "No topics yet.",
    "No to-do open.",
  ]);
  t.assert.deepStrictEqual(steps(cardOf("Attention study")), []);
  // A question that was sent, and one that was answered, are counted so.
  const [every, seed] = library().questions.filter(
    (one) => one.projectId === project().id,
  );
  store.act({type: "send-questions", ids: [every.id], to: "swarm"});
  store.act({
    type: "answer",
    questionId: seed.id,
    text: "It is.",
    paperId: null,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  await look();
  t.assert.strictEqual(
    lines(cardOf("Probe study"))[1],
    "0 open · 1 sent · 1 answered of 2 topics",
  );
  store.act({type: "send-questions", ids: [every.id], to: null});
  store.act({type: "delete-answer", id: library().answers.at(-1).id});
  await look();
  t.assert.strictEqual(
    lines(cardOf("Probe study"))[1],
    "2 open · 0 sent · 0 answered of 2 topics",
  );
  // The card's name leads to the project, and "New project" makes one.
  await click(cardOf("Probe study").querySelector(".sri-project-card-title"));
  t.assert.strictEqual(text(".sri-title"), " Probe study ");
  await click('.sri-nav-item[data-go="home"]');
  await click('.sri-by-project [data-act="new-project"]');
  t.assert.notStrictEqual($('dialog [name="title"]'), null);
  await click("dialog [data-cancel]");
});

test("on the overview, a meeting that nobody leads says its project and how many are in it", async (t) => {
  const [plain] = store.read().projects;
  store.act({type: "plan-meeting", projectId: plain.id, questionId: null});
  const {id} = store.read().plans.at(-1);
  t.after(async () => {
    store.act({type: "delete-plan", id});
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
    await flush();
  });
  await click('.sri-nav-item[data-go="home"]');
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  const card = $(`.sri-ahead .sri-plan-card [data-id="${id}"]`);
  // The parts are set apart by one mark each, with none for what is not
  // there to say.
  t.assert.strictEqual(
    card
      .querySelector(".sri-plan-card-head + .sri-row-meta")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim(),
    "Attention study · 1 person",
  );
});

test("a planned meeting is put in Google Calendar from its page, updated and cancelled there", async (t) => {
  const library = () => store.read();
  const project = library().projects.find((one) => one.title === "Probe study");
  const plan = () => library().plans.at(-1);
  const section = () => text(".sri-plan-calendar");
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${project.id}"]`);
  await click('.sri-section [data-act="plan-meeting"]');
  t.assert.strictEqual(text(".sri-title"), "Meeting");
  await click(".sri-plan-add-members");
  for (const name of ["Ada Park", "Noor Haddad", "Sam Visitor"]) {
    fill(".sri-plan-person-input", name);
    // eslint-disable-next-line no-await-in-loop
    await submit('[data-form="plan-person"]');
  }

  t.assert.deepStrictEqual(pills(), [
    "Ada Park (you)",
    "Noor Haddad",
    "Sam Visitor",
  ]);

  // Before it is there, the page says who would be invited: everyone in
  // the meeting with a Google account linked, and who would not be.
  t.assert.match(section(), /Not in the calendar\./v);
  t.assert.match(section(), /Invited: Ada Park, Noor Haddad\./v);
  t.assert.match(
    section(),
    /Not invited, because no Google account is linked to them: Sam Visitor\./v,
  );
  t.assert.match(section(), /It needs a day and a time first\./v);
  await click('[data-act="plan-event"]');
  t.assert.match(text(".sri-status"), /a day and a time first/v);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.deepStrictEqual(calendarAsked, []);

  await click('[data-act="edit-plan"]');
  fill('dialog [name="title"]', "Widths again");
  fill('dialog [name="date"]', "2027-02-02");
  fill('dialog [name="time"]', "11:00");
  await submit("dialog form");

  // Put there, it is an event with a Meet link; the page links to both.
  // In the calendar it is called by its project and its name, and what it
  // says there begins with its agenda.
  await click('[data-act="plan-event"]');
  t.assert.deepStrictEqual(calendarAsked.at(-1), [
    "save",
    null,
    "Probe study: Widths again",
    ["ada@iliad.ac", "noor@iliad.ac"],
  ]);
  t.assert.match(
    calendarTexts.at(-1),
    /^Probe study\nAgenda: no topic yet\.\n\nPlanned: 2027-02-02 11:00 /v,
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "In Google Calendar. Google tells those invited.",
  );
  t.assert.match(section(), /In your Google Calendar, last sent today\./v);
  t.assert.deepStrictEqual(
    $$(".sri-plan-calendar [data-act='open-thread']").map(
      (link) => link.dataset.id,
    ),
    [
      "https://calendar.google.com/event?eid=event1",
      "https://meet.google.com/abc-defg-hij",
    ],
  );
  t.assert.doesNotMatch(section(), /has changed since/v);

  // A change to who is in it shows as not yet sent, and updating the
  // invitation sends the same event again.
  await click(
    $$(".sri-plan-people .sri-member")
      .find((row) => row.textContent.includes("Noor"))
      .querySelector('[data-act="plan-drop-person"]'),
  );
  t.assert.match(section(), /Who is invited has changed since it was sent/v);
  t.assert.strictEqual(
    $('[data-act="plan-event"]').textContent.trim(),
    "Update the invitation",
  );
  // With a question on it and someone to moderate it, the event is brought
  // up to date under a name that says so.
  const question = library().questions.find(
    (one) => one.text === "Is seed 3 special?",
  );
  await change('[data-change="plan-add-question"]', question.id);
  await change(
    `.sri-plan-people .sri-plan-role[data-id="${library().me}"]`,
    "Moderator",
  );
  await click('[data-act="plan-event"]');
  t.assert.deepStrictEqual(calendarAsked.at(-1), [
    "save",
    "event1",
    "Probe study: Widths again: Is seed 3 special? · led by Ada Park",
    ["ada@iliad.ac"],
  ]);
  t.assert.match(
    calendarTexts.at(-1),
    /^Probe study · led by Ada Park\nAgenda:\n1\. Is seed 3 special\?\n\nPlanned: 2027-02-02 11:00 /v,
  );
  t.assert.doesNotMatch(section(), /has changed since/v);
  t.assert.strictEqual(
    plan().event.meet,
    "https://meet.google.com/abc-defg-hij",
  );

  // If Google cannot be asked, the page says why and nothing changes: the
  // meeting is not deleted while its event would be left behind.
  calendarRefuses =
    'This sign-in to Google is from before the app asked for your calendar. On the Meetings page, press "Allow the calendar too": Google asks once more, and you stay signed in.';
  await click('[data-act="plan-event"]');
  t.assert.match(
    text(".sri-status"),
    /On the Meetings page, press "Allow the calendar too"/v,
  );
  // Deleting a meeting that is in the calendar as an event of the person's
  // own asks whether the event goes too. It stays unless they say so; the
  // other choice says whom Google then writes to.
  const plans = library().plans.length;
  const squash = (one) => one.textContent.replaceAll(/\s+/gv, " ").trim();
  const choices = () =>
    $$('dialog .sri-delete-calendar [name="calendar"]').map((radio) => [
      radio.type,
      radio.value,
      radio.checked,
      squash(radio.closest("label")),
    ]);
  const keepSays =
    "Delete here only. Google Calendar is not touched: the event stays there as it is, and nobody is told.";
  await click('[data-act="delete-plan"]');
  t.assert.strictEqual(text(".sri-dialog-title"), "Delete meeting");
  t.assert.deepStrictEqual($$("dialog .sri-dialog-note").map(squash), [
    "Widths again is deleted for everyone in its project, and that cannot be undone. Its to-dos stay in the project.",
  ]);
  t.assert.strictEqual($('dialog [name="scope"]'), null);
  t.assert.strictEqual(
    squash($("dialog .sri-delete-calendar legend")),
    "It is in Google Calendar",
  );
  t.assert.deepStrictEqual(plan().event.invited, ["ada@iliad.ac"]);
  t.assert.deepStrictEqual(choices(), [
    ["radio", "keep", true, keepSays],
    [
      "radio",
      "delete",
      false,
      "Also delete the event from Google Calendar. Google emails the 1 person invited that it is cancelled.",
    ],
  ]);
  // Said to go too while Google cannot be asked, nothing changes: the
  // meeting is not deleted while its event would be left behind.
  const refused = calendarAsked.length;
  $('dialog [name="calendar"][value="delete"]').checked = true;
  await submit("dialog form");
  await flush();
  t.assert.strictEqual(library().plans.length, plans);
  t.assert.notStrictEqual(plan().event, null);
  t.assert.strictEqual(text(".sri-title"), "Widths again");
  t.assert.match(
    text(".sri-status"),
    /On the Meetings page, press "Allow the calendar too"/v,
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual(calendarAsked.length, refused);
  calendarRefuses = "";

  // The event alone is deleted from the calendar with a button of its own,
  // which says what it does and asks once more, saying whom Google writes
  // to; the meeting stays planned.
  const cancel = () => $('[data-act="plan-event-cancel"]');
  t.assert.deepStrictEqual(
    [squash(cancel()), cancel().dataset.confirm, cancel().title],
    [
      "Delete the calendar event",
      "Delete it there and email those invited?",
      "Deletes the event from your Google Calendar. Google emails everyone invited that it is cancelled. The meeting stays here.",
    ],
  );
  t.assert.strictEqual($('[data-act="plan-event-cancel-series"]'), null);
  await click(cancel());
  t.assert.notStrictEqual(plan().event, null);
  t.assert.strictEqual(
    squash(cancel()),
    "Delete it there and email those invited?",
  );
  await click(cancel());
  t.assert.deepStrictEqual(calendarAsked.at(-1), ["cancel", "event1"]);
  t.assert.strictEqual(plan().event, null);
  t.assert.match(section(), /Not in the calendar\./v);
  t.assert.match(text(".sri-status"), /The calendar event is cancelled/v);
  // In no calendar any more, deleting it would ask nothing about one.
  await click('[data-act="delete-plan"]');
  t.assert.strictEqual($("dialog .sri-delete-calendar"), null);
  await click("dialog [data-cancel]");

  // In the calendar again and deleted with its event: the event is
  // cancelled first, which Google tells those invited, and the page says so.
  await click('[data-act="plan-event"]');
  const asked = calendarAsked.length;
  await deletePlan({calendar: "delete"});
  t.assert.deepStrictEqual(calendarAsked.slice(asked), [["cancel", "event1"]]);
  t.assert.strictEqual(library().plans.length, plans - 1);
  t.assert.strictEqual(
    text(".sri-status"),
    "Meeting deleted. Its event is deleted from Google Calendar, and Google tells those invited.",
  );

  // Another, put in the calendar and deleted with the dialog left as it
  // stands: Google is asked nothing at all, not even through the main
  // process; the meeting goes and its event stays where it is.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${project.id}"]`);
  await click('.sri-section [data-act="plan-meeting"]');
  await click('[data-act="edit-plan"]');
  fill('dialog [name="title"]', "Widths once more");
  fill('dialog [name="date"]', "2027-02-09");
  fill('dialog [name="time"]', "11:00");
  await submit("dialog form");
  await click('[data-act="plan-event"]');
  t.assert.strictEqual(library().plans.length, plans);
  const {id: kept, event} = plan();
  t.assert.deepStrictEqual(
    [event.id, event.foreign, event.master],
    ["event1", false, ""],
  );
  const untouched = [calendarAsked.length, planEventAsked.length];
  await click('[data-act="delete-plan"]');
  t.assert.deepStrictEqual(
    choices().map(([, value, checked]) => [value, checked]),
    [
      ["keep", true],
      ["delete", false],
    ],
  );
  await submit("dialog form");
  await flush();
  t.assert.ok(library().plans.every((one) => one.id !== kept));
  t.assert.strictEqual(library().plans.length, plans - 1);
  t.assert.deepStrictEqual(
    [calendarAsked.length, planEventAsked.length],
    untouched,
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Meeting deleted. Google Calendar was not touched: the event stays there.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
});

test("Google is signed in to from a planned meeting's page, where the calendar needs it", async (t) => {
  const project = store
    .read()
    .projects.find((one) => one.title === "Probe study");
  // Nobody is signed in to Google.
  googleConnected = false;
  waitingReady = false;
  t.after(() => {
    googleConnected = true;
    waitingReady = true;
  });
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${project.id}"]`);
  await click('.sri-plans [data-act="show-plan"]');
  await flush();
  // In place of the button that puts the meeting in the calendar stands
  // the one that signs in, so nobody is sent to another page first.
  t.assert.match(
    text(".sri-plan-calendar"),
    /You are not signed in to Google yet/v,
  );
  t.assert.strictEqual(
    text(".sri-plan-calendar .sri-google-sign-in .sri-button").trim(),
    "Sign in with Google",
  );
  t.assert.strictEqual(
    $('[data-act="plan-event"]').closest(".sri-form-row").hidden,
    true,
  );

  // Signed in from here, the page stays and now offers the calendar.
  waitingReady = true;
  await click(".sri-plan-calendar [data-act='google-sign-in']");
  await flush();
  t.assert.strictEqual(meetingsAsked.at(-1), "sign-in");
  t.assert.strictEqual($(".sri-plan-calendar .sri-google-sign-in"), null);
  t.assert.strictEqual(
    $('[data-act="plan-event"]').closest(".sri-form-row").hidden,
    false,
  );
  t.assert.notStrictEqual($(".sri-plan-calendar"), null);
});

test("a meeting has a time zone, guests by email and the channel's people; a project gets a channel", async (t) => {
  const library = () => store.read();
  const project = () =>
    library().projects.find((one) => one.title === "Probe study");
  const plan = () => library().plans.at(-1);
  const typed = async (box, value) => {
    box.value = value;
    box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await flush();
  };

  // What is run in the Zulip page for a channel: who is in it, and making
  // one, private, with people in it.
  const asked = [];
  /* eslint-disable camelcase -- Zulip's names */
  const fetched = t.mock.method(
    globalThis,
    "fetch",
    async (address, options) => {
      asked.push([
        address,
        options?.method ?? "GET",
        [...(options?.body ?? [])],
      ]);
      // Zulip knows no channel named Fresh channel until one is made, and
      // has a public one named Reading group and a private one named
      // Staff room.
      const answers = {
        "/json/streams/77/members": {subscribers: [11, 12, 13]},
        "/json/users/me/subscriptions": {subscribed: {11: ["Fresh"]}},
        "/json/get_stream_id?stream=Fresh%20channel": asked.some(
          ([to, method]) =>
            method === "POST" && to === "/json/users/me/subscriptions",
        )
          ? {stream_id: 88}
          : null,
        "/json/get_stream_id?stream=reading%20group": {stream_id: 91},
        "/json/streams/91": {
          stream: {name: "Reading group", invite_only: false},
        },
        "/json/get_stream_id?stream=Staff%20room": {stream_id: 92},
        "/json/streams/92": {stream: {name: "Staff room", invite_only: true}},
      };
      const answer = answers[address] ?? null;
      return answer === null
        ? {ok: false, status: 400, json: async () => ({msg: "Refused"})}
        : {ok: true, status: 200, json: async () => answer};
    },
  );
  // The page's own address, which the script reads.
  globalThis.location = dom.window.location;
  t.after(() => {
    delete globalThis.location;
  });
  t.assert.deepStrictEqual(await zulipChannelMembers(77), {
    members: [11, 12, 13],
  });
  const token = document.createElement("input");
  token.name = "csrfmiddlewaretoken";
  token.value = "tok";
  document.body.append(token);
  const fresh = {
    name: "Fresh channel",
    description: "About it",
    members: [11, 12],
  };
  const channelMade = (filed) => ({
    ok: true,
    id: 88,
    origin: "https://local.invalid",
    existed: false,
    filed,
  });
  const subscribed = (...folder) => [
    "/json/users/me/subscriptions",
    "POST",
    [
      ["subscriptions", '[{"name":"Fresh channel","description":"About it"}]'],
      ["invite_only", "true"],
      ["announce", "false"],
      ...folder,
      ["principals", "[11,12]"],
    ],
  ];
  const requests = async (folder) => {
    asked.length = 0;
    const answer = await zulipCreateChannel({...fresh, folder});
    return [answer, asked.map(([address, method]) => `${method} ${address}`)];
  };

  // With no folder said, the channel is made in none. Which folders there
  // are is not asked here, and none is made: the person chose among those
  // there are before this was run.
  // Whether a channel of that name is there is asked before anything.
  t.assert.deepStrictEqual(await requests(null), [
    channelMade(false),
    [
      "GET /json/get_stream_id?stream=Fresh%20channel",
      "POST /json/users/me/subscriptions",
      "GET /json/get_stream_id?stream=Fresh%20channel",
    ],
  ]);
  t.assert.deepStrictEqual(asked.at(-2), subscribed());
  // With a folder said, by its number, the new channel goes into it.
  t.assert.deepStrictEqual(await requests(7), [
    channelMade(true),
    [
      "GET /json/get_stream_id?stream=Fresh%20channel",
      "POST /json/users/me/subscriptions",
      "GET /json/get_stream_id?stream=Fresh%20channel",
    ],
  ]);
  t.assert.deepStrictEqual(asked.at(-2), subscribed(["folder_id", "7"]));
  // A channel of that name is there already (Zulip takes names without
  // regard to capitals): asked to make it, Zulip would put the people in
  // that channel, public or not. So Zulip is not asked to: nobody is put
  // in anything, and which channel it is and whether everyone can read it
  // is said.
  const taken = async (name) => {
    asked.length = 0;
    const answer = await zulipCreateChannel({...fresh, name, folder: null});
    return [answer, asked.map(([address, method]) => `${method} ${address}`)];
  };

  t.assert.deepStrictEqual(await taken("reading group"), [
    {
      ok: false,
      error: "A channel of that name is there already.",
      taken: {name: "Reading group", open: true},
    },
    ["GET /json/get_stream_id?stream=reading%20group", "GET /json/streams/91"],
  ]);
  t.assert.deepStrictEqual(await taken("Staff room"), [
    {
      ok: false,
      error: "A channel of that name is there already.",
      taken: {name: "Staff room", open: false},
    },
    ["GET /json/get_stream_id?stream=Staff%20room", "GET /json/streams/92"],
  ]);
  /* eslint-enable camelcase */
  fetched.mock.mockImplementation(async () => ({
    ok: false,
    status: 400,
    json: async () => ({msg: "Insufficient permission"}),
  }));
  t.assert.deepStrictEqual(
    await zulipCreateChannel({
      name: "x",
      description: "",
      members: [],
      folder: 7,
    }),
    {
      ok: false,
      error: "Insufficient permission",
    },
  );
  t.assert.strictEqual(await zulipChannelMembers(77), null);
  token.remove();
  fetched.mock.restore();

  // The Zulip page as SRI finds it: Ada, Noor and Lena are in the
  // project's channel; the organization has two channel folders; and a
  // channel can be made, in the folder it is asked for in, or in none.
  zulipSays = (script) => {
    if (script.startsWith("(async function zulipChannelMembers")) {
      return {members: [11, 12, 13]};
    }

    if (script.startsWith("(async function zulipCreateChannel")) {
      return {
        ok: true,
        id: 88,
        origin: "https://alignment-theory.zulipchat.com",
        existed: false,
        filed: ran(script).argument.folder !== null,
      };
    }

    if (ran(script).name === "zulipColors") {
      return {
        colors: [],
        filed: [],
        folders: [
          [5, "Reading"],
          [7, "Projects"],
        ],
      };
    }

    return undefined;
  };

  t.after(() => {
    zulipSays = () => undefined;
  });
  store.act({
    type: "sync-people",
    me: 11,
    people: [{zulipId: 13, name: "Lena Brandt", email: ""}],
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');

  // "New meeting" can make the project it is to live in.
  await click('.sri-nav-item[data-go="meetings"]');
  await click('[data-act="new-plan"]');
  t.assert.strictEqual($("dialog [data-new-project]").hidden, true);
  await typed($('dialog [name="projectId"]'), "");
  t.assert.strictEqual($("dialog [data-new-project]").hidden, false);
  await submit("dialog form");
  t.assert.match(text(".sri-dialog-error"), /Name the project/v);
  fill('dialog [name="project"]', "Made for a meeting");
  fill('dialog [name="title"]', "Kick-off");
  await submit("dialog form");
  t.assert.strictEqual(text(".sri-title"), "Kick-off");
  const made = library().projects.at(-1);
  t.assert.deepStrictEqual(
    [made.title, plan().projectId],
    ["Made for a meeting", made.id],
  );
  await deletePlan();

  // A project without a channel offers to make one: private, named after
  // it, with its people; the project is then linked to it.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${made.id}"]`);
  t.assert.match(
    text(".sri-project-channel"),
    /No Zulip channel yet\. Create one for it/v,
  );
  // Which of the organization's channel folders it goes into is asked
  // first, none being the one offered ("Other", as Zulip lists those),
  // then the folders by name. Nothing is made until that is said.
  const channelsMade = zulipRan("zulipCreateChannel").length;
  await click('[data-act="create-channel"]');
  await flush();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "A Zulip channel for the project",
  );
  t.assert.match(
    text("dialog .sri-dialog-note"),
    /Makes a private channel named Made for a meeting, with the people of the project who have a Zulip account in it\./v,
  );
  t.assert.deepStrictEqual(
    [...$('dialog [name="folder"]').options].map((option) => [
      option.value,
      option.textContent.trim(),
      option.selected,
    ]),
    [
      ["", "Other (no folder)", true],
      ["7", "Projects", false],
      ["5", "Reading", false],
    ],
  );
  t.assert.strictEqual(text("dialog [type=submit]").trim(), "Make the channel");
  t.assert.strictEqual(zulipRan("zulipCreateChannel").length, channelsMade);
  // Given up, no channel is made, and the project has none.
  await click("dialog [data-cancel]");
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(zulipRan("zulipCreateChannel").length, channelsMade);
  t.assert.strictEqual(library().projects.at(-1).channel, "");
  t.assert.match(
    text(".sri-project-channel"),
    /No Zulip channel yet\. Create one for it/v,
  );
  // Zulip has a public channel of the project's name: none is made, the
  // project is linked to nothing, and the page says which channel is in
  // the way and that everyone can read it.
  const zulipHas = zulipSays;
  zulipSays = (script) =>
    script.startsWith("(async function zulipCreateChannel")
      ? {
          ok: false,
          error: "A channel of that name is there already.",
          taken: {name: "made for a meeting", open: true},
        }
      : zulipHas(script);
  await click('[data-act="create-channel"]');
  await flush();
  await submit("dialog form");
  await flush();
  zulipSays = zulipHas;
  t.assert.strictEqual(zulipRan("zulipCreateChannel").length, channelsMade + 1);
  t.assert.strictEqual(library().projects.at(-1).channel, "");
  t.assert.strictEqual(
    text(".sri-status"),
    "No channel made: a channel named made for a meeting is there already, and it is public: everyone in the organization can read it. Nobody was put in it and the project is not linked to it. Give the project another name (Edit), then make its channel.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  // With a folder chosen, the channel is asked for in it, by its number.
  await click('[data-act="create-channel"]');
  await flush();
  $('dialog [name="folder"]').value = "7";
  const colorsAsked = zulipRan("zulipColors").length;
  await submit("dialog form");
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(zulipRan("zulipCreateChannel").length, channelsMade + 2);
  t.assert.deepStrictEqual(zulipRan("zulipCreateChannel").at(-1)[1], {
    name: "Made for a meeting",
    description: "",
    members: [11],
    folder: 7,
  });
  t.assert.strictEqual(
    library().projects.at(-1).channel,
    "https://alignment-theory.zulipchat.com/#narrow/channel/88-Made-for-a-meeting",
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Made the private channel Made for a meeting, with 1 person in it, in the folder Projects.",
  );
  // The colour Zulip gives the new channel is asked for at once.
  t.assert.strictEqual(zulipRan("zulipColors").length, colorsAsked + 1);
  // The head says no more that it has none; what it is discussed in is
  // said behind the "!".
  t.assert.strictEqual($(".sri-project-channel"), null);
  await showInfo();
  t.assert.strictEqual(
    text(".sri-project-info .sri-project-channel"),
    " Made for a meeting ",
  );
  await showInfo(false);
  await click('[data-act="delete-project"]');
  await click('[data-act="delete-project"]');
  // A new project can have its channel made along with it, which is one
  // of the choices where its channel is chosen (here Zulip names no channel
  // of the person's, so it is that or none): the folder is asked once the
  // project is made. Left at what is offered, the channel is made in no
  // folder, and the page says where Zulip lists it.
  await newProject();
  t.assert.match(
    squashed($('dialog [name="channel"]').closest("label")),
    /^Its Zulip channel, where it is discussed /v,
  );
  t.assert.deepStrictEqual(offeredBy($('dialog [name="channel"]')), [
    ["", "No Zulip channel"],
    ["make", "Make a new private channel, named after the project"],
  ]);
  t.assert.strictEqual($('dialog [name="makeChannel"]'), null);
  fill('dialog [name="title"]', "With a channel");
  await change('dialog [name="channel"]', "make");
  await submit("dialog form");
  await wait(20);
  await flush();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "A Zulip channel for the project",
  );
  t.assert.strictEqual(library().projects.at(-1).title, "With a channel");
  t.assert.strictEqual(library().projects.at(-1).channel, "");
  t.assert.strictEqual($('dialog [name="folder"]').value, "");
  await submit("dialog form");
  await wait(20);
  await flush();
  t.assert.strictEqual(zulipRan("zulipCreateChannel").at(-1)[1].folder, null);
  t.assert.match(
    library().projects.at(-1).channel,
    /channel\/88-With-a-channel$/v,
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Made the private channel With a channel, with 1 person in it, in no folder: Zulip lists it under Other.",
  );
  // Its sprint was not to be planned, so nothing more is asked.
  t.assert.strictEqual($("dialog"), null);
  await click('[data-act="delete-project"]');
  await click('[data-act="delete-project"]');

  // A meeting in a project with a channel: whoever is in the channel and
  // not in the meeting yet is suggested, one at a time or all at once.
  await click(`[data-act="show-project"][data-id="${project().id}"]`);
  await click('.sri-section [data-act="plan-meeting"]');
  await flush();
  // While its people are folded away, the names across the top say how
  // many more the channel has.
  t.assert.strictEqual(
    text(".sri-plan-pills"),
    " Ada Park (you) Add members 2 more in probe study ",
  );
  t.assert.strictEqual($(".sri-plan-suggested"), null);
  await click(".sri-plan-add-members");
  t.assert.doesNotMatch(text(".sri-plan-pills"), /more in/v);
  // (Ada, who planned it, is in it already; out of it, she is suggested
  // like the others.)
  await click('[data-act="plan-drop-person"]');
  const suggested = () =>
    $$(".sri-plan-suggested .sri-chip").map((chip) => chip.textContent.trim());
  t.assert.match(text(".sri-plan-suggested"), /^ ?In probe study/v);
  t.assert.deepStrictEqual(suggested(), [
    "+ Ada Park",
    "+ Noor Haddad",
    "+ Lena Brandt",
  ]);
  await click(".sri-plan-suggested .sri-chip");
  t.assert.deepStrictEqual(suggested(), ["+ Noor Haddad", "+ Lena Brandt"]);
  await click('[data-act="plan-add-all"]');
  t.assert.strictEqual($(".sri-plan-suggested"), null);
  t.assert.strictEqual(plan().people.length, 3);
  t.assert.strictEqual(text(".sri-status"), "2 people added.");

  // Someone without a Zulip account is invited by address, to this
  // meeting alone: no person is made of them.
  const people = library().people.length;
  fill(".sri-plan-person-input", "Guest@Elsewhere.org");
  await submit('[data-form="plan-person"]');
  t.assert.deepStrictEqual(plan().guests, ["guest@elsewhere.org"]);
  t.assert.strictEqual(library().people.length, people);
  t.assert.match(
    text(".sri-plan-people .sri-guests"),
    /guest@elsewhere\.org invited by email, for this meeting only/v,
  );
  // Across the top a guest is an address, marked as one.
  t.assert.deepStrictEqual(
    $$(".sri-plan-pills .sri-pill.sri-pill-guest").map((pill) => [
      pill.textContent.trim(),
      pill.title,
    ]),
    [["guest@elsewhere.org", "Invited by email"]],
  );
  t.assert.strictEqual(pills().length, 4);
  t.assert.match(
    text(".sri-plan-calendar"),
    /Also invited, by email: guest@elsewhere\.org\./v,
  );

  // Its time is said in a time zone: this computer's unless another is
  // chosen, with those used in the project and a few others offered.
  await click('[data-act="edit-plan"]');
  t.assert.strictEqual($('dialog [name="zone"]').value, localZone());
  t.assert.ok(
    $$("#sri-zones option").some(
      (option) =>
        option.value === "America/Los_Angeles" &&
        /Bay Area/v.test(option.textContent),
    ),
  );
  fill('dialog [name="date"]', "2027-01-12");
  fill('dialog [name="time"]', "15:30");
  fill('dialog [name="zone"]', "Mars/Olympus");
  await submit("dialog form");
  t.assert.match(text(".sri-dialog-error"), /not a time zone/v);
  fill('dialog [name="zone"]', "America/Los_Angeles");
  await submit("dialog form");
  t.assert.deepStrictEqual(
    [plan().time, plan().zone],
    ["15:30", "America/Los_Angeles"],
  );
  if (localZone() !== "America/Los_Angeles") {
    t.assert.match(
      text(".sri-lede"),
      /15:30 Los Angeles time \(\d\d:\d\d(?: on \w+ \d+)? your time\)/v,
    );
  }

  // The calendar gets the moment that is, in that zone, and the guest
  // among those invited.
  await click('[data-act="plan-event"]');
  t.assert.deepStrictEqual(calendarAsked.at(-1)[3].toSorted(), [
    "ada@iliad.ac",
    "guest@elsewhere.org",
    "noor@iliad.ac",
  ]);
  t.assert.deepStrictEqual(calendarEvents.at(-1), {
    start: zonedMoment(
      "2027-01-12",
      "15:30",
      "America/Los_Angeles",
    ).toISOString(),
    zone: "America/Los_Angeles",
  });
  t.assert.strictEqual(calendarEvents.at(-1).start, "2027-01-12T23:30:00.000Z");
  await click('[data-act="plan-drop-guest"]');
  t.assert.deepStrictEqual(plan().guests, []);
  // The zone a project's meetings use is offered for its next one.
  await click('[data-act="edit-plan"]');
  t.assert.match(
    $$("#sri-zones option").find(
      (option) => option.value === "America/Los_Angeles",
    ).textContent,
    /used in this project/v,
  );
  await click("dialog [data-cancel]");
  // It goes with its event, as the dialog is told.
  await deletePlan({calendar: "delete"});
  t.assert.deepStrictEqual(calendarAsked.at(-1), ["cancel", "event1"]);

  // A question made from a message in the project's channel is filed
  // under that project, unless the person chooses otherwise.
  heard["sri-draft-question"](
    {},
    {
      draft: "300-1",
      text: "Asked in the project's channel",
      detail: "",
      thread:
        "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/plans/near/300",
      askedBy: "Bob",
      muse: "none",
      askedOn: null,
    },
  );
  await flush();
  t.assert.strictEqual($('dialog [name="projectId"]').value, project().id);
  await click("dialog [data-cancel]");
  heard["sri-draft-question"](
    {},
    {
      draft: "301-1",
      text: "Asked elsewhere",
      detail: "",
      thread:
        "https://alignment-theory.zulipchat.com/#narrow/channel/30-plans/topic/plans/near/301",
      askedBy: "Bob",
      muse: "none",
      askedOn: null,
    },
  );
  await flush();
  t.assert.strictEqual($('dialog [name="projectId"]').value, "");
  await click("dialog [data-cancel]");
});

test("a Zulip channel arrives as a project to look over, with the channel's people", async (t) => {
  const channel =
    "https://alignment-theory.zulipchat.com/#narrow/channel/91-reading-group";
  const before = store.read().projects.length;
  // It is picked on the Zulip side; SRI comes up with it.
  await click('[data-workspace="zulip"]');
  heard["sri-draft-project"](
    {},
    {
      title: "reading group",
      description: "What we read next",
      channel,
      // Ada and Noor are known here; 99 is nobody the library knows.
      members: [11, 12, 99],
    },
  );
  await flush();
  t.assert.strictEqual($("#sri").hidden, false);
  t.assert.strictEqual(
    text(".sri-dialog-title"),
    "Project from a Zulip channel",
  );
  t.assert.match(
    text(".sri-draft-note"),
    /From the channel reading group\. Nothing is made until you choose Create/v,
  );
  // (The channel is named in words: a link to it would be a button, which
  // in a dialog sends the dialog's form.)
  t.assert.deepStrictEqual(
    [text(".sri-draft-note .sri-channel-name"), $(".sri-draft-note button")],
    ["reading group", null],
  );
  t.assert.deepStrictEqual(
    ["title", "description", "channel"].map(
      (name) => $(`dialog [name="${name}"]`).value,
    ),
    ["reading group", "What we read next", channel],
  );
  // The channel is the one chosen where a project's channel is, by its
  // name, though Zulip has not said that it is one of the person's; a new
  // channel is not among the choices.
  t.assert.deepStrictEqual(offeredBy($('dialog [name="channel"]')), [
    ["", "No Zulip channel"],
    [channel, "reading group"],
  ]);
  // Nothing is made until the person says so.
  t.assert.strictEqual(store.read().projects.length, before);
  fill('dialog [name="title"]', "Reading group");
  // Like any new project it would go on to its sprint's meetings, which
  // this test is not about.
  t.assert.strictEqual($('dialog [name="planSprint"]').checked, true);
  $('dialog [name="planSprint"]').checked = false;
  await submit("dialog form");
  const made = store.read().projects.at(-1);
  t.assert.deepStrictEqual(
    [made.title, made.channel],
    ["Reading group", channel],
  );
  const names = made.members.map(
    (member) =>
      store.read().people.find((one) => one.id === member.personId).name,
  );
  t.assert.deepStrictEqual(names.toSorted(), ["Ada Park", "Noor Haddad"]);
  t.assert.strictEqual(text(".sri-title"), " Reading group ");

  // Picked again, the channel leads to the project it has.
  await click('.sri-nav-item[data-go="home"]');
  heard["sri-draft-project"](
    {},
    {title: "reading group", description: "", channel, members: []},
  );
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(text(".sri-title"), " Reading group ");
  t.assert.match(text(".sri-status"), /has a project already/v);
  await click('[data-act="delete-project"]');
  await click('[data-act="delete-project"]');
});

test("a project's page says where the project is kept, whichever way that is", (t) => {
  // The page as it is drawn for a project in each state: on the service or
  // not, taken out of it there or not, and whether the service has said
  // that it keeps projects (undefined: not asked yet). Where it is kept is
  // said once the round "!" in the page's head is pressed, which it is here
  // unless a test says that it is not.
  const library = structuredClone(store.read());
  const project = library.projects.find((one) => one.title === "Probe study");
  const drawn = (panel, changes, shareable, projectInfo = true) => {
    Object.assign(project, changes);
    const page = document.createElement("div");
    page.innerHTML = panels[panel]({
      library,
      projectId: project.id,
      filter: "all",
      inProjects: new Set(),
      ofPeople: new Set(),
      people: [],
      verdict: "all",
      expanded: new Set(),
      questionId: undefined,
      planId: undefined,
      channelMembers: undefined,
      planBusy: false,
      planPeopleOpen: false,
      channelColors: new Map(),
      channelFolders: new Map(),
      zulipChannels: [],
      projectInfo,
      helpOpen: false,
      timelinePlan: undefined,
      calendarMonth: undefined,
      otherLibraries: [],
      shareState: "Up to date at 10:15.",
      shareable,
      agents: {list: undefined, problem: "", log: []},
      reader: undefined,
      editingNotes: false,
      eventId: undefined,
      editingText: false,
      waiting: undefined,
      meetingsSetUp: undefined,
      googleClient: undefined,
      meetings: undefined,
      meetingFilter: "waiting",
      meetingQuery: "",
      meetingHits: undefined,
      meetingId: undefined,
      meetingTab: "brief",
      meetingNotes: undefined,
      meetingTranscript: undefined,
      transcriptOriginal: false,
      meetingBusy: "",
      meetingTyped: undefined,
      meetingSaved: "",
    }).html;
    return page;
  };

  // The line under the project's head, and what its link does.
  const line = (changes, shareable) => {
    const found = drawn("project", changes, shareable).querySelector(
      ".sri-project-info > .sri-share-line",
    );
    const link = found.querySelector("button");
    return [
      found.textContent.replaceAll(/\s+/gv, " ").trim(),
      link === null
        ? ""
        : `${link.dataset.act} ${link.dataset.id ?? ""}`.trim(),
    ];
  };

  // What the list of projects says beside its name.
  const mark = (changes) =>
    [
      ...drawn("projects", changes, true).querySelectorAll(
        `[data-id="${project.id}"] .sri-share-mark`,
      ),
    ].map((one) => [one.textContent, one.className]);
  const there = {shared: true, left: false};
  const waiting = {shared: false, left: false};
  const out = {shared: false, left: true};
  for (const shareable of [true, undefined]) {
    // On the service: with how up to date it is, and the way to bring it so.
    t.assert.deepStrictEqual(line(there, shareable), [
      "Saved on Iliad's server, for the people in it. Up to date at 10:15. Bring up to date",
      "sync-shared",
    ]);
    // Not there yet: it is put there by itself, and can be tried at once.
    t.assert.deepStrictEqual(line(waiting, shareable), [
      "Not on Iliad's server yet. Up to date at 10:15. Try now",
      "sync-shared",
    ]);
    // Out of it there under an earlier version of the app, which kept such
    // a project here (this one takes it away): put back only when asked.
    t.assert.deepStrictEqual(line(out, shareable), [
      "Not on Iliad's server: you were taken out of it there, or it was deleted there, under an earlier version of the app. Save it there again",
      `share-project ${project.id}`,
    ]);
  }

  // Where the service keeps no projects there is nothing to try or ask for.
  t.assert.deepStrictEqual(line(waiting, false), [
    "Not on Iliad's server yet: the service the app talks to does not keep projects. It is saved there by itself once it does.",
    "",
  ]);
  t.assert.deepStrictEqual(line(out, false), [
    "Not on Iliad's server: you were taken out of it there, or it was deleted there, under an earlier version of the app.",
    "",
  ]);
  // Until the "!" is pressed none of it is said, in any state; the button
  // says whether it is pressed.
  for (const state of [there, waiting, out]) {
    for (const shareable of [true, undefined, false]) {
      const page = drawn("project", state, shareable, false);
      t.assert.strictEqual(page.querySelector(".sri-share-line"), null);
      t.assert.strictEqual(page.querySelector(".sri-project-info"), null);
      t.assert.doesNotMatch(page.textContent, /Iliad's server, for|Try now/v);
      t.assert.deepStrictEqual(
        [
          page.querySelector('[data-act="project-info"]').textContent.trim(),
          page
            .querySelector('[data-act="project-info"]')
            .getAttribute("aria-pressed"),
          page.querySelector('[data-act="project-info"]').title,
        ],
        ["!", "false", "Where this project is discussed and kept"],
      );
    }
  }

  t.assert.strictEqual(
    drawn("project", there, true)
      .querySelector('[data-act="project-info"]')
      .getAttribute("aria-pressed"),
    "true",
  );
  // Nothing is said to be a project of this computer alone, in any state.
  for (const state of [there, waiting, out]) {
    for (const shareable of [true, undefined, false]) {
      t.assert.doesNotMatch(
        drawn("project", state, shareable).textContent,
        /on this computer only|Only on this computer/iv,
      );
    }
  }

  // The list marks a project that is not saved there, however that came
  // about, and no other.
  t.assert.deepStrictEqual(mark(there), []);
  for (const state of [waiting, out]) {
    t.assert.deepStrictEqual(mark(state), [
      ["Not saved yet", "sri-share-mark sri-share-not"],
    ]);
  }

  // What the page says of a project's people: on the server, that it has
  // one manager and how that is changed, and what an observer is; not there
  // yet, that everyone in it has it once it is.
  const note = (changes) =>
    drawn("project", changes, true)
      .querySelector(".sri-members-note")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim();
  t.assert.ok(
    note(there).startsWith(
      "Names are the organization's Zulip accounts. Everyone here has this project in their own Central Command and sees what the others change. A project has one manager, who puts people in and takes them out; to change who that is, appoint another person as manager, and whoever was before is a member. Anyone else can take themselves out. A project has one scientific lead; an observer reads it and changes nothing. The same people are in probe study:",
    ),
    note(there),
  );
  for (const state of [waiting, out]) {
    t.assert.ok(
      note(state).startsWith(
        "Names are the organization's Zulip accounts. The project is not on Iliad's server yet; once it is, everyone in it has it. The same people are in probe study:",
      ),
      note(state),
    );
  }

  // To an observer of it the project's page says so, in its head under
  // its name, whether or not the "!" is pressed; to its manager, a member
  // or its scientific lead it says nothing of the kind.
  const mine = project.members.find((one) => one.personId === library.me);
  const observerLine = (role, as, projectInfo = true) => {
    Object.assign(mine, {role, as});
    const found = drawn("project", there, true, projectInfo).querySelector(
      ".sri-observer-line",
    );
    return found === null
      ? null
      : [
          found.tagName,
          found.textContent.replaceAll(/\s+/gv, " ").trim(),
          found.parentElement.className,
          found.previousElementSibling.className,
        ];
  };

  for (const projectInfo of [true, false]) {
    t.assert.deepStrictEqual(observerLine("member", "observer", projectInfo), [
      "P",
      "You are an observer of this project: you read it, and change nothing in it.",
      "sri-head-text",
      "sri-title",
    ]);
  }

  for (const [role, as] of [
    ["owner", ""],
    ["member", ""],
    ["member", "lead"],
  ]) {
    t.assert.strictEqual(observerLine(role, as), null);
  }

  // Someone else being its observer says nothing to this person.
  const other = project.members.find((one) => one.personId !== library.me);
  Object.assign(other, {role: "member", as: "observer"});
  t.assert.strictEqual(observerLine("owner", ""), null);
});

// The overlay service, one and the same from here on, with this computer's
// person signed in to it as Ada (11).
const overlay = new FakeShareService();
const asAda = (request) =>
  overlay.request(11, request.method, request.path, request.body ?? undefined);
// What became of a project that is on the server and is someone else's to
// manage when the person left it here, in the test below: what the button
// said, what the service was asked, which steps the library took, what the
// page said and what is left of the project's topics; held against what
// it should be in the test after it.
const sharedDeleted = {
  button: undefined,
  asked: undefined,
  steps: undefined,
  said: undefined,
  topics: undefined,
};
// What became of a project that an earlier version of the app kept here
// after the person was taken out of it on the server, when they asked for
// it to be saved there again; held against what it should be likewise.
const leftAsked = {said: undefined, kept: undefined, topics: undefined};

test("a project is saved on Iliad's server by itself, for the people in it, and what one changes the others see", async (t) => {
  // Noor (12) acts from another computer.
  const service = overlay;
  t.after(() => {
    serviceSays = () => undefined;
  });
  const library = () => store.read();
  const project = () =>
    library().projects.find((one) => one.title.startsWith("Probe study"));
  const {id} = project();
  const noor = (method, address, body) =>
    service.request(12, method, address, body);
  const sync = async () => {
    await click('[data-act="sync-shared"]');
    await flush();
    await flush();
  };

  // Whether each is on the service, and whether it was and is no more.
  const state = (which) => {
    const one = library().projects.find((each) => each.id === which);
    return [one.shared, one.left];
  };

  // What the list of projects says beside each name.
  const marks = () =>
    $$(".sri-main .sri-row").map(
      (row) => row.querySelector(".sri-share-mark")?.textContent ?? "",
    );
  const made = () =>
    service.asked.filter(
      ([, method, address]) => method === "POST" && address === "/projects",
    ).length;

  // While the service is not reached, no project is saved yet: the list
  // says so beside each, and a project's page with the way to try again.
  // Nothing offers to "share" a project any more, and nothing calls one a
  // project of this computer alone: under the column of panels the page
  // says where projects are kept, which is the same whatever is in it.
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.ok(library().projects.length >= 2);
  t.assert.ok(library().projects.every((one) => !one.shared && !one.left));
  t.assert.deepStrictEqual(
    marks(),
    library().projects.map(() => "Not saved yet"),
  );
  t.assert.strictEqual(
    $(".sri-share-mark").className,
    "sri-share-mark sri-share-not",
  );
  t.assert.strictEqual(
    text(".sri-local"),
    "Projects are kept on Iliad's server",
  );
  // A copy of the app built to try a branch says nothing of itself in the
  // app bar any more.
  t.assert.strictEqual($(".app-test"), null);
  await click(`[data-act="show-project"][data-id="${id}"]`);
  // (Where a project is kept is said once the round "!" in its head is
  // pressed, which it is from here on, on every project's page.)
  t.assert.strictEqual($(".sri-share-line"), null);
  await showInfo();
  t.after(async () => {
    if ($('[data-act="project-info"]')) {
      await showInfo(false);
    }
  });
  t.assert.strictEqual(
    text(".sri-share-line"),
    " Not on Iliad's server yet. Not up to date: open the organization in the Zulip tab and sign in there. Try now ",
  );
  t.assert.strictEqual(
    $(".sri-share-line .sri-link").dataset.act,
    "sync-shared",
  );
  t.assert.strictEqual($('[data-act="share-project"]'), null);
  t.assert.match(
    text(".sri-members-note"),
    /The project is not on Iliad's server yet; once it is, everyone in it has it\./v,
  );
  t.assert.deepStrictEqual(service.asked, []);

  // The service is there. A project that is made now is put on it by
  // itself a moment later, with nothing clicked, and with it every project
  // that waited: each with the people in it.
  serviceSays = asAda;
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Saved by itself");
  await submit("dialog form");
  const fresh = library().projects.at(-1);
  t.assert.deepStrictEqual(
    [fresh.title, fresh.shared, fresh.left],
    ["Saved by itself", false, false],
  );
  t.assert.match(
    text(".sri-share-line"),
    /^ Not on Iliad's server yet\. .* Try now $/v,
  );
  t.assert.strictEqual(made(), 0);
  await wait(1300);
  await until(() => library().projects.every((one) => one.shared));
  await flush();
  t.assert.strictEqual(made(), library().projects.length);
  t.assert.deepStrictEqual(
    [...service.projects.keys()].toSorted(),
    library()
      .projects.map((one) => one.id)
      .toSorted(),
  );
  t.assert.ok(library().projects.every((one) => one.shared && !one.left));
  t.assert.deepStrictEqual(
    [...service.projects.get(fresh.id).members],
    [[11, "owner"]],
  );
  t.assert.deepStrictEqual(
    [...service.projects.get(id).members],
    [
      [11, "owner"],
      [12, "member"],
    ],
  );
  // Its page says where it is and how up to date, and the list marks none.
  t.assert.strictEqual(text(".sri-title"), " Saved by itself ");
  t.assert.match(
    text(".sri-share-line"),
    /^ Saved on Iliad's server, for the people in it\. Up to date at \d.* Bring up to date $/v,
  );
  t.assert.strictEqual(text(".sri-share-line .sri-share-mark"), "Saved");
  t.assert.strictEqual(
    $(".sri-share-line .sri-link").dataset.act,
    "sync-shared",
  );
  t.assert.strictEqual(
    text(".sri-local"),
    "Projects are kept on Iliad's server",
  );
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.deepStrictEqual(
    marks(),
    library().projects.map(() => ""),
  );
  // Brought up to date again, nothing is put there twice.
  await click(`[data-act="show-project"][data-id="${id}"]`);
  await sync();
  t.assert.strictEqual(made(), library().projects.length);

  // The service knows who is in it and has everything of it; the page says
  // what that means for the people in it, and for its Zulip channel.
  t.assert.strictEqual(
    text(".sri-members-note"),
    " Names are the organization's Zulip accounts. Everyone here has this project in their own Central Command and sees what the others change. A project has one manager, who puts people in and takes them out; to change who that is, appoint another person as manager, and whoever was before is a member. Anyone else can take themselves out. A project has one scientific lead; an observer reads it and changes nothing. The same people are in probe study: whoever a manager puts in one is put in the other, and whoever is taken out of one is taken out of the other. ",
  );
  const docs = () => noor("GET", `/projects/${id}`).body.docs;
  const kinds = docs().map((doc) => doc.kind);
  t.assert.ok(kinds.includes("project") && kinds.includes("question"));
  t.assert.ok(kinds.includes("plan") && kinds.includes("person"));

  // What is changed here reaches the service a moment later by itself.
  const before = project().tasks.map((task) => task.text);
  t.assert.ok(before.length > 0);
  fill(".sri-step-input", "Shared step");
  await submit('[data-form="add-step"]');
  await wait(1400);
  await flush();
  const shared = () => docs().find((doc) => doc.kind === "project");
  t.assert.deepStrictEqual(
    shared().body.tasks.map((task) => task.text),
    [...before, "Shared step"],
  );
  // Whose a step is, is said there by Zulip account, and the meeting it
  // came out of by the meeting; what is to be read before a meeting is its
  // name and where it is in Zulip, and which artifact it is where that
  // artifact is shared in the project: it is then the same one for everyone.
  const [first] = shared().body.tasks;
  t.assert.deepStrictEqual(
    [first.text, first.owner, "ownerId" in first],
    ["Rerun 32, 64 and 128", {z: 12, n: "Noor Haddad"}, false],
  );
  // Where a step stands, who set that and at which meeting, are there too.
  t.assert.deepStrictEqual(
    [first.done, first.status, first.history.map(({at: _, ...set}) => set)],
    [
      true,
      "done",
      [
        {
          by: "Ada Park",
          status: "done",
          planId: first.planId,
          text: "",
          due: null,
        },
      ],
    ],
  );
  t.assert.deepStrictEqual(shared().body.tasks.at(-1), {
    id: project().tasks.at(-1).id,
    text: "Shared step",
    done: false,
    planId: null,
    // Added on the project's page: due by the project's next meeting.
    due: "2027-01-19",
    status: "open",
    history: [],
    owner: null,
  });
  const meeting = docs().find(
    (doc) => doc.kind === "plan" && doc.id === first.planId,
  );
  t.assert.deepStrictEqual(
    meeting.body.reading.map((one) => Object.keys(one).toSorted()),
    [["id", "paper", "title", "url"]],
  );
  const read = library().papers.find(
    (one) => one.id === meeting.body.reading[0].paper,
  );
  t.assert.deepStrictEqual(
    [read.title, read.projectId, read.ofAnswer],
    ["Attention notes", id, false],
  );
  // The artifacts of the project are there too, each as what is said of it
  // and nothing more: where it is filed, whether its file is on this
  // computer and when it was opened here are this computer's own.
  const artifacts = library().papers.filter(
    (one) => !one.ofAnswer && one.projectId === id,
  );
  t.assert.ok(artifacts.length >= 2);
  t.assert.deepStrictEqual(
    docs()
      .filter((doc) => doc.kind === "paper")
      .map((doc) => doc.id)
      .toSorted(),
    artifacts.map((one) => one.id).toSorted(),
  );
  const said = docs().find(
    (doc) => doc.kind === "paper" && doc.id === read.id,
  ).body;
  t.assert.deepStrictEqual(said, {
    title: read.title,
    fileName: read.fileName,
    size: read.size,
    tags: read.tags,
    kind: read.kind,
    description: read.description,
    by: read.by,
    sha256: read.sha256,
    createdAt: read.createdAt,
  });
  t.assert.match(said.sha256, /^[\da-f]{64}$/v);
  t.assert.deepStrictEqual(
    meeting.body.reading.map((one) => [one.title, one.url]),
    [
      [
        "Attention notes",
        "https://alignment-theory.zulipchat.com/user_uploads/2/ab/Attention_notes.md",
      ],
    ],
  );

  // What Noor changes on her computer shows here when the project is next
  // brought up to date: a new name, and a step beside the one added here.
  const hers = shared();
  noor("POST", `/projects/${id}/docs`, {
    changes: [
      {
        kind: "project",
        id,
        base: hers.version,
        body: {
          ...hers.body,
          title: "Probe study, shared",
          tasks: [
            ...hers.body.tasks,
            // It is Ada's to do, says Noor.
            {
              id: crypto.randomUUID(),
              text: "Noor's step",
              done: false,
              planId: null,
              owner: {z: 11, n: "Ada Park"},
            },
          ],
        },
      },
    ],
  });
  await sync();
  t.assert.strictEqual(text(".sri-title"), " Probe study, shared ");
  t.assert.deepStrictEqual(
    $$(".sri-step-text").map((step) => step.textContent),
    [...before, "Shared step", "Noor's step"],
  );
  // The step is this library's own person's: here, that is "you".
  t.assert.strictEqual(project().tasks.at(-1).ownerId, library().me);
  t.assert.strictEqual(
    $$(".sri-step .sri-step-owner")
      .at(-1)
      .selectedOptions[0].textContent.trim(),
    "Ada Park",
  );

  // While a box is being typed into, the page is not drawn afresh under
  // it; what arrived shows once the box is left.
  await click(".sri-notes-view");
  fill(".sri-notes", "Typing while Noor renames it.");
  const again = shared();
  noor("POST", `/projects/${id}/docs`, {
    changes: [
      {
        kind: "project",
        id,
        base: again.version,
        body: {...again.body, title: "Probe study, renamed"},
      },
    ],
  });
  // The notes are saved a moment after typing stops, and sent a moment
  // after that; Noor's change comes back with the same round.
  await wait(2300);
  await flush();
  await flush();
  t.assert.strictEqual(project().title, "Probe study, renamed");
  t.assert.strictEqual(text(".sri-title"), " Probe study, shared ");
  t.assert.strictEqual(document.activeElement, $(".sri-notes"));
  $(".sri-notes").dispatchEvent(
    new dom.window.FocusEvent("focusout", {bubbles: true}),
  );
  $(".sri-notes").blur();
  await wait(1700);
  await flush();
  t.assert.strictEqual(text(".sri-title"), " Probe study, renamed ");
  // Both are kept: Noor's name for it and the notes typed here.
  t.assert.strictEqual(shared().body.notes, "Typing while Noor renames it.");
  t.assert.strictEqual(shared().body.title, "Probe study, renamed");

  // The notes themselves, typed into here while someone else (or an agent
  // working for someone) adds to them: neither is written over. First,
  // theirs is on the service before what was typed here is saved.
  const theirNotes = (change) => {
    const now = shared();
    noor("POST", `/projects/${id}/docs`, {
      changes: [
        {
          kind: "project",
          id,
          base: now.version,
          body: {...now.body, notes: change(now.body.notes)},
        },
      ],
    });
  };

  await click(".sri-notes-view");
  fill(
    ".sri-notes",
    "Typing while Noor renames it.\nA second line, typed here.",
  );
  $(".sri-notes").setSelectionRange(40, 40);
  theirNotes((notes) => `Noor's first line.\n${notes}\nNoor's last line.`);
  await wait(2300);
  await flush();
  await flush();
  const both =
    "Noor's first line.\nTyping while Noor renames it.\nNoor's last line.\nA second line, typed here.";
  t.assert.strictEqual(shared().body.notes, both);
  // The box being typed into has her lines too, with the caret where it
  // was in the text typed here, which her two lines now stand before.
  t.assert.strictEqual(document.activeElement, $(".sri-notes"));
  t.assert.strictEqual($(".sri-notes").value, both);
  t.assert.strictEqual($(".sri-notes").selectionStart, 77);
  t.assert.strictEqual(both.slice(67, 77), "A second l");
  // So typing on does not take her lines out again.
  fill(".sri-notes", `${both} And more.`);
  await wait(2300);
  await flush();
  t.assert.strictEqual(shared().body.notes, `${both} And more.`);

  // Second, theirs arrives while what was typed here is not saved yet.
  theirNotes((notes) => notes.replace("Noor's first line.", "Noor's opening."));
  fill(".sri-notes", `${both} And more.\nNot saved yet.`);
  await sync();
  const all = `${both.replace("Noor's first line.", "Noor's opening.")} And more.\nNot saved yet.`;
  t.assert.strictEqual($(".sri-notes").value, all);
  await wait(2300);
  await flush();
  t.assert.strictEqual(shared().body.notes, all);
  t.assert.strictEqual(project().notes, all);
  $(".sri-notes").dispatchEvent(
    new dom.window.FocusEvent("focusout", {bubbles: true}),
  );
  $(".sri-notes").blur();
  await wait(1700);
  await flush();
  t.assert.strictEqual(shared().body.notes, all);
  t.assert.match(text(".sri-notes-view"), /Noor's opening\. Typing while/v);

  // Who is in it is the service's to say. Someone without a Zulip account
  // cannot be put in a shared project; someone with one can.
  fill(".sri-member-input", "Sam Visitor");
  await submit('[data-form="add-member"]');
  await flush();
  t.assert.match(text(".sri-status"), /Only someone with a Zulip account/v);
  store.act({
    type: "sync-people",
    me: 11,
    people: [{zulipId: 13, name: "Lena Brandt", email: ""}],
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  fill(".sri-member-input", "Lena Brandt");
  await submit('[data-form="add-member"]');
  await flush();
  await flush();
  t.assert.deepStrictEqual(service.projects.get(id).members.get(13), "member");
  t.assert.ok(
    $$(".sri-member-name").some((name) =>
      name.textContent.includes("Lena Brandt"),
    ),
  );
  t.assert.strictEqual($(".sri-member-input").value, "");

  // A project has one manager, on the server as here. Ada, who is that,
  // cannot be made anything else where she stands: the page says how a
  // manager is changed, her box is put back, and the service is asked
  // nothing.
  const membersAsked = [];
  serviceSays = (request) => {
    if (request.path.includes("/members/")) {
      membersAsked.push([request.method, request.path, request.body]);
    }

    return asAda(request);
  };

  const seatBox = (name) =>
    $$(".sri-member")
      .find((row) => row.textContent.includes(name))
      .querySelector(".sri-member-role");
  const seat = async (name, value) => {
    const box = seatBox(name);
    box.value = value;
    box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await flush();
    await flush();
  };

  const roles = () =>
    project().members.map((member) => [
      library().people.find((one) => one.id === member.personId).name,
      member.role,
    ]);
  const there = () => [...service.projects.get(id).members];
  for (const other of ["member", "lead", "observer"]) {
    // eslint-disable-next-line no-await-in-loop
    await seat("Ada Park", other);
    t.assert.strictEqual(text(".sri-status"), sriOneManager);
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      true,
    );
    t.assert.strictEqual(seatBox("Ada Park").value, "manager");
  }

  t.assert.deepStrictEqual(membersAsked, []);
  t.assert.deepStrictEqual(there(), [
    [11, "owner"],
    [12, "member"],
    [13, "member"],
  ]);
  t.assert.deepStrictEqual(roles(), [
    ["Ada Park", "owner"],
    ["Noor Haddad", "member"],
    ["Lena Brandt", "member"],
  ]);
  // Noor is appointed. The service is asked to make her the manager first
  // and then Ada, who was, a member: it lets go of a project's manager only
  // once the project has another.
  await seat("Noor Haddad", "manager");
  t.assert.deepStrictEqual(membersAsked, [
    ["PUT", `/projects/${id}/members/12`, {role: "owner"}],
    ["PUT", `/projects/${id}/members/11`, {role: "member"}],
  ]);
  t.assert.deepStrictEqual(there(), [
    [11, "member"],
    [12, "owner"],
    [13, "member"],
  ]);
  t.assert.deepStrictEqual(roles(), [
    ["Ada Park", "member"],
    ["Noor Haddad", "owner"],
    ["Lena Brandt", "member"],
  ]);
  t.assert.deepStrictEqual(
    ["Ada Park", "Noor Haddad", "Lena Brandt"].map(
      (name) => seatBox(name).value,
    ),
    ["member", "manager", "member"],
  );
  // A member appoints nobody: the service refuses, which the page says,
  // and whoever is the manager stays that.
  membersAsked.length = 0;
  await seat("Lena Brandt", "manager");
  t.assert.deepStrictEqual(membersAsked, [
    ["PUT", `/projects/${id}/members/13`, {role: "owner"}],
  ]);
  t.assert.strictEqual(
    text(".sri-status"),
    "Not changed: only an owner of the project says who is in it.",
  );
  t.assert.strictEqual(seatBox("Lena Brandt").value, "member");
  t.assert.strictEqual(
    there().filter(([, role]) => role === "owner").length,
    1,
  );
  serviceSays = asAda;

  // Taken out by Noor on her computer, Lena is gone from the list here.
  noor("PUT", `/projects/${id}/members/13`, {role: null});
  await sync();
  t.assert.ok(
    !$$(".sri-member-name").some((name) =>
      name.textContent.includes("Lena Brandt"),
    ),
  );

  // A project someone else made and puts this person in arrives by
  // itself; being on the server like every other, it has no mark.
  const theirs = crypto.randomUUID();
  noor("POST", "/projects", {id: theirs});
  noor("POST", `/projects/${theirs}/docs`, {
    changes: [
      {
        kind: "project",
        id: theirs,
        base: 0,
        body: {
          title: "Noor's project",
          description: "",
          notes: "",
          tasks: [],
          channel: "",
        },
      },
      {
        kind: "question",
        id: crypto.randomUUID(),
        base: 0,
        body: {
          text: "Asked on Noor's computer",
          detail: "",
          createdAt: new Date().toISOString(),
        },
      },
    ],
  });
  noor("PUT", `/projects/${theirs}/members/11`, {role: "member"});
  await sync();
  await click('.sri-nav-item[data-go="projects"]');
  const row = $$(".sri-row").find((one) =>
    one.textContent.includes("Noor's project"),
  );
  t.assert.match(
    row.textContent.replaceAll(/\s+/gv, " "),
    /^ Noor's project 0 artifacts · 0 to-dos open · 1 topic $/v,
  );
  t.assert.strictEqual(row.querySelector(".sri-share-mark"), null);
  t.assert.deepStrictEqual(state(theirs), [true, false]);
  t.assert.ok(
    library().questions.some((one) => one.text === "Asked on Noor's computer"),
  );

  // A member cannot say who is in it, and is told so.
  await click(row.querySelector("[data-act='show-project']"));
  t.assert.deepStrictEqual(
    $$(".sri-member").map((member) =>
      [
        member
          .querySelector(".sri-member-name")
          .textContent.replaceAll(/\s+/gv, " ")
          .trim(),
        member.querySelector(".sri-member-role").value,
      ].join(": "),
    ),
    ["Noor Haddad: manager", "Ada Park (you): member"],
  );
  fill(".sri-member-input", "Lena Brandt");
  await submit('[data-form="add-member"]');
  await flush();
  await flush();
  t.assert.match(
    text(".sri-status"),
    /only an owner of the project says who is in it/v,
  );

  // A project on the server is deleted by its manager alone. Ada, who is
  // a member of this one, leaves it instead, which its button says and
  // asks a second time: Noor keeps it.
  const leave = $('[data-act="delete-project"]');
  sharedDeleted.button = [
    leave.textContent.trim(),
    leave.dataset.confirm,
    leave.title,
  ];
  const leftAt = shareSteps.length;
  const leaveAsked = [];
  serviceSays = (request) => {
    if (request.method !== "GET") {
      leaveAsked.push([request.method, request.path, request.body]);
    }

    return asAda(request);
  };

  await click(leave);
  // (Asked a second time, nothing is asked of the service yet.)
  t.assert.deepStrictEqual(
    [leave.textContent.trim(), leaveAsked],
    ["Really leave?", []],
  );
  await click(leave);
  await flush();
  await flush();
  serviceSays = asAda;
  // (What the service was asked, what the page says of it, and what becomes
  // of the project's topics, is held against what it should be in the test
  // after this one, so that this one goes on either way.)
  sharedDeleted.asked = leaveAsked.map(([method, address, body]) => [
    method,
    address.replace(theirs, "theirs"),
    body,
  ]);
  sharedDeleted.steps = shareSteps
    .slice(leftAt)
    .filter(([, which]) => which === theirs)
    .map(([step]) => step);
  sharedDeleted.said = [
    text(".sri-status"),
    $(".sri-status").classList.contains("sri-error"),
    text(".sri-title"),
  ];
  sharedDeleted.topics = library()
    .questions.filter((one) => one.text === "Asked on Noor's computer")
    .map((one) => one.projectId);
  t.assert.ok(!library().projects.some((one) => one.id === theirs));
  t.assert.deepStrictEqual(
    [...service.projects.get(theirs).members.keys()],
    [12],
  );
  // Nothing of it was deleted on the service by its being left here.
  const kept = noor("GET", `/projects/${theirs}`).body.docs;
  t.assert.ok(kept.every((doc) => doc.body !== null));
  t.assert.deepStrictEqual(
    kept.filter((doc) => doc.kind !== "person").map((doc) => doc.kind),
    ["project", "question"],
  );
  await sync().catch(() => undefined);
  t.assert.ok(!library().projects.some((one) => one.id === theirs));

  // A project that an earlier version of the app kept here when it was
  // gone on the service, or when the person was taken out of it there, is
  // still here as that version left it: neither on the server nor to be
  // put there unasked. Its page says so and offers to save it there again;
  // the list marks it, and it alone.
  const shareLine = () => text(".sri-share-line");
  const leftLine =
    " Not on Iliad's server: you were taken out of it there, or it was deleted there, under an earlier version of the app. Save it there again ";
  service.projects.delete(fresh.id);
  share.end(fresh.id);
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${fresh.id}"]`);
  t.assert.deepStrictEqual(state(fresh.id), [false, true]);
  t.assert.strictEqual(shareLine(), leftLine);
  t.assert.deepStrictEqual(
    [
      $(".sri-share-line .sri-link").dataset.act,
      $(".sri-share-line .sri-link").dataset.id,
    ],
    ["share-project", fresh.id],
  );
  t.assert.strictEqual($('[data-act="sync-shared"]'), null);
  t.assert.match(
    text(".sri-members-note"),
    /The project is not on Iliad's server yet; once it is, everyone in it has it\./v,
  );
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.deepStrictEqual(
    marks(),
    library().projects.map((one) =>
      one.id === fresh.id ? "Not saved yet" : "",
    ),
  );
  // It is not put back unasked: not by a change to it, and not when the
  // others are brought up to date.
  const putThere = made();
  await click(`[data-act="show-project"][data-id="${fresh.id}"]`);
  fill(".sri-step-input", "Only here");
  await submit('[data-form="add-step"]');
  await wait(1400);
  await flush();
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${id}"]`);
  await sync();
  t.assert.strictEqual(made(), putThere);
  t.assert.ok(!service.projects.has(fresh.id));
  t.assert.deepStrictEqual(state(fresh.id), [false, true]);
  // Asked for, it is saved there again, with what was changed meanwhile.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${fresh.id}"]`);
  await click('.sri-share-line [data-act="share-project"]');
  await until(() => state(fresh.id)[0] && text(".sri-status") !== "");
  await flush();
  t.assert.strictEqual(
    text(".sri-status"),
    "Saved on Iliad's server for the people in it.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.deepStrictEqual(state(fresh.id), [true, false]);
  t.assert.strictEqual(made(), putThere + 1);
  t.assert.deepStrictEqual(
    [...service.projects.get(fresh.id).members],
    [[11, "owner"]],
  );
  t.assert.deepStrictEqual(
    service
      .request(11, "GET", `/projects/${fresh.id}`)
      .body.docs.find((doc) => doc.kind === "project")
      .body.tasks.map((step) => step.text),
    ["Only here"],
  );
  t.assert.match(
    shareLine(),
    /^ Saved on Iliad's server, for the people in it\. /v,
  );

  // One that is in that state because the person was taken out of it
  // cannot be saved there again by them, since it is there and they are
  // not in it: asked for, the page says so. (What becomes of it here is
  // held against what it should be in a test after this one, so that this
  // one goes on either way.)
  const taken = crypto.randomUUID();
  noor("POST", "/projects", {id: taken});
  store.change((draft) => {
    draft.projects.push({
      ...structuredClone(draft.projects.find((one) => one.id === fresh.id)),
      id: taken,
      title: "Taken out of, once",
      shared: false,
      left: true,
      tasks: [],
    });
  });
  store.act({
    type: "ask",
    text: "Asked before being taken out",
    detail: "",
    projectId: taken,
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${taken}"]`);
  t.assert.strictEqual(shareLine(), leftLine);
  t.assert.deepStrictEqual(state(taken), [false, true]);
  $(".sri-status").textContent = "";
  await click('.sri-share-line [data-act="share-project"]');
  await until(() => text(".sri-status") !== "");
  await flush();
  leftAsked.said = text(".sri-status");
  t.assert.match(leftAsked.said, /^Not saved on Iliad's server: /v);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.deepStrictEqual(
    [...service.projects.get(taken).members.keys()],
    [12],
  );
  leftAsked.kept = library()
    .projects.filter((one) => one.id === taken)
    .map((one) => [one.title, one.shared, one.left]);
  leftAsked.topics = library()
    .questions.filter((one) => one.text === "Asked before being taken out")
    .map((one) => one.projectId === taken);
  // It goes again, and its topic with it, whatever became of it.
  service.projects.delete(taken);
  store.change((draft) => {
    draft.projects = draft.projects.filter((one) => one.id !== taken);
    draft.questions = draft.questions.filter(
      (one) => one.text !== "Asked before being taken out",
    );
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();

  // Noor appoints Ada the manager of the first project again, as the app
  // does it: the new manager first, then herself a member.
  noor("PUT", `/projects/${id}/members/11`, {role: "owner"});
  noor("PUT", `/projects/${id}/members/12`, {role: "member"});
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${id}"]`);
  await sync();
  t.assert.match(
    shareLine(),
    /^ Saved on Iliad's server, for the people in it\. /v,
  );
  t.assert.deepStrictEqual(roles(), [
    ["Ada Park", "owner"],
    ["Noor Haddad", "member"],
  ]);
  t.assert.deepStrictEqual(
    ["Ada Park", "Noor Haddad"].map((name) => seatBox(name).value),
    ["manager", "member"],
  );
});

test("a project on Iliad's server that is someone else's to manage is left, not deleted: the person alone is taken out of it, and it leaves this computer with its topics", (t) => {
  // Its button says what it does, and that only the manager deletes it.
  t.assert.deepStrictEqual(sharedDeleted.button, [
    "Leave",
    "Really leave?",
    "Takes you out of the project; it stays for the others. Only its manager can delete it.",
  ]);
  // The service is asked one thing: to take this person (11) out of it.
  // Nobody else is taken out, and nothing of the project is deleted there.
  t.assert.deepStrictEqual(sharedDeleted.asked, [
    ["PUT", "/projects/theirs/members/11", {role: null}],
  ]);
  // The page says that the person left and that the others keep it, on the
  // list of projects: not that the project is deleted, and not that there
  // is no such project, which is what the library answers when it is asked
  // to delete a project that the bringing up to date has taken away a
  // moment before.
  t.assert.deepStrictEqual(sharedDeleted.said, [
    "You left Noor's project. It stays for the others in it.",
    false,
    "Projects",
  ]);
  // It leaves this computer as a project does that the person was taken
  // out of by someone else: in one step, and its topics go with it. (Those
  // of a project that is not on the server stay, in no project.)
  t.assert.deepStrictEqual(sharedDeleted.steps, ["gone"]);
  t.assert.deepStrictEqual(sharedDeleted.topics, []);
});

test("a project kept here from before, which cannot be saved on Iliad's server again because the person is not in it there, stays here when that is asked for", (t) => {
  // The page says that it is not saved there and whom to ask. The project
  // is not on the server for this person, as it was not before they asked:
  // it stays as it was, with what is in it, and is not taken away from
  // this computer by the asking.
  t.assert.strictEqual(
    leftAsked.said,
    "Not saved on Iliad's server: a project of this name is there, and you are not in it; ask its manager to put you in.",
  );
  t.assert.deepStrictEqual(leftAsked.kept, [
    ["Taken out of, once", false, true],
  ]);
  t.assert.deepStrictEqual(leftAsked.topics, [true]);
});

// A project of Noor's that Ada is in, in the two tests below: what it is on
// the service, with a topic and two artifacts of Noor's. The file of the
// first of them is on the service; that of the second is not there yet.
const readingGroup = {
  id: crypto.randomUUID(),
  topic: crypto.randomUUID(),
  list: crypto.randomUUID(),
  late: crypto.randomUUID(),
  // The artifact Ada adds to it herself, once she has.
  mine: undefined,
};
// What the service says it keeps, in those tests: files up to so many
// bytes (undefined: none). The page asks once and remembers; `again` has
// it ask anew at the next bringing up to date.
const serviceKeeps = {
  files: undefined,
  says: (request) =>
    request.path === "/health"
      ? {
          status: 200,
          body: {
            ok: true,
            projects: true,
            ...(serviceKeeps.files !== undefined && {
              files: serviceKeeps.files,
            }),
          },
        }
      : asAda(request),
  async again(files) {
    serviceKeeps.files = files;
    await byItself("render");
    mounted.shareable = undefined;
  },
};
// The sign-in to the service that the Zulip page hands over, which the
// main process sends and fetches files with: none until a test says.
const signIn = {token: undefined};
const zulipSignsIn = (script) =>
  script.startsWith("(async function zulipToken") ? signIn.token : undefined;
const upToDate = async () => {
  await byItself("syncShared");
  await wait(40);
  await flush();
  await flush();
};

test("an artifact in a project is shared with the project's people: the list says how, its page shares it in further projects, its file goes to Iliad's server, and one that someone else shared is fetched when it is first opened", async (t) => {
  const service = overlay;
  const library = () => store.read();
  const noor = (method, address, body) =>
    service.request(12, method, address, body);
  const {id: hers, topic, list, late} = readingGroup;
  serviceSays = serviceKeeps.says;
  zulipSays = zulipSignsIn;
  t.after(() => {
    serviceSays = () => undefined;
    zulipSays = () => undefined;
    filesRefused = undefined;
    signIn.token = undefined;
  });
  const probe = () =>
    library().projects.find((one) => one.title.startsWith("Probe study"));
  const paperOf = (id) => library().papers.find((one) => one.id === id);
  const filed = (id) => [paperOf(id).projectId, paperOf(id).shares];
  const sends = () => filesAsked.filter(([what]) => what === "send");
  const fetches = () => filesAsked.filter(([what]) => what === "fetch");
  const said = () => [
    text(".sri-status"),
    $(".sri-status").classList.contains("sri-error"),
  ];

  // Noor's project, as her computer put it on the service: what is said of
  // each of its artifacts is a document of the project, and the file of
  // one of them is kept with it.
  const now = new Date().toISOString();
  const about = (title, id) => ({
    kind: "paper",
    id,
    base: 0,
    body: {
      title,
      fileName: `${id}.md`,
      size: 14,
      tags: ["reading"],
      kind: null,
      description: "",
      by: "Noor Haddad",
      sha256: "",
      createdAt: now,
    },
  });
  noor("POST", "/projects", {id: hers});
  noor("POST", `/projects/${hers}/docs`, {
    changes: [
      {
        kind: "project",
        id: hers,
        base: 0,
        body: {
          title: "Noor's reading group",
          description: "",
          notes: "",
          tasks: [],
          channel: "",
        },
      },
      {
        kind: "question",
        id: topic,
        base: 0,
        body: {text: "What do we read next?", detail: "", createdAt: now},
      },
      about("Reading list", list),
      about("Not sent yet", late),
    ],
  });
  noor("PUT", `/projects/${hers}/files/${list}`, Buffer.from("# Reading list"));
  noor("PUT", `/projects/${hers}/members/11`, {role: "member"});

  // It arrives here with its artifacts, which are listed from when the
  // project says so: each is the project's, came from it, and has no file
  // on this computer yet.
  const before = [sends().length, fetches().length];
  await serviceKeeps.again(1000);
  await upToDate();
  t.assert.deepStrictEqual(
    [list, late].map((id) => {
      const {title, projectId, shares, here, origin, by, size} = paperOf(id);
      return [title, projectId, shares, here, origin, by, size];
    }),
    [
      ["Reading list", hers, [], false, "shared", "Noor Haddad", 14],
      ["Not sent yet", hers, [], false, "shared", "Noor Haddad", 14],
    ],
  );
  // With no sign-in to hand to the main process, no file is sent.
  t.assert.strictEqual(sends().length, before[0]);

  // The list of artifacts says of each that its file is on the server
  // still, beside who added it; the project counts them.
  await click('.sri-nav-item[data-go="papers"]');
  const row = (id) => $(`.sri-file-row[data-id="${id}"]`);
  const tags = (id) =>
    [...row(id).querySelectorAll(".sri-tag")].map((tag) => [
      squashed(tag),
      tag.className,
    ]);
  const remote = ["on the server", "sri-tag sri-tag-remote"];
  const large = ["too large to share", "sri-tag sri-tag-large"];
  for (const id of [list, late]) {
    t.assert.strictEqual(
      row(id).closest(".sri-file-group").dataset.project,
      hers,
    );
    t.assert.deepStrictEqual(tags(id), [
      ["reading", "sri-tag"],
      ["by Noor Haddad", "sri-tag sri-tag-by"],
      remote,
    ]);
  }

  t.assert.strictEqual(
    row(list).querySelector(".sri-tag-remote").title,
    "Its file is on Iliad's server, and is fetched when you open it",
  );
  await click('.sri-nav-item[data-go="projects"]');
  const listed = (id) =>
    squashed(
      $$(".sri-main .sri-row").find((one) =>
        one.querySelector(`[data-act="show-project"][data-id="${id}"]`),
      ),
    );
  t.assert.match(
    listed(hers),
    /^Noor's reading group 2 artifacts · 0 to-dos open · 1 topic$/v,
  );

  // Its own page says how it comes to be here. Opened while the Zulip page
  // hands over no sign-in, it cannot be fetched, which the page says; the
  // main process is not asked, and nothing is opened.
  const open = async (id) => {
    await click('.sri-nav-item[data-go="papers"]');
    await click(`[data-act="open-paper"][data-id="${id}"]`);
  };

  await open(list);
  t.assert.strictEqual($(".sri-title-input").value, "Reading list");
  t.assert.strictEqual(
    squashed($(".sri-paper-shares .sri-row-meta")),
    "Shared with you through its project. Its file is on Iliad's server, and is fetched to this computer when you open it.",
  );
  const unsigned =
    "Its file is on Iliad's server and not on this computer yet: open the organization in the Zulip tab and sign in there, and it is fetched.";
  const wasOpened = opened.length;
  for (const act of ["read-paper", "open-outside"]) {
    $(".sri-status").textContent = "";
    // eslint-disable-next-line no-await-in-loop
    await click(`[data-act="${act}"]`);
    t.assert.deepStrictEqual(said(), [unsigned, true], act);
  }

  t.assert.deepStrictEqual(
    [fetches().length, opened.length, $(".sri-reader"), paperOf(list).here],
    [before[1], wasOpened, null, false],
  );

  // Signed in, one whose file is not on the server yet says so: whoever
  // added it has not sent it. It is asked for once for each try, the page
  // saying meanwhile that it is being fetched, and nothing is opened.
  signIn.token = "a-token";
  const fetching = "Fetching its file from Iliad's server…";
  await open(late);
  for (const act of ["read-paper", "open-outside"]) {
    const tried = fetches().length;
    // eslint-disable-next-line no-await-in-loop
    await click(`[data-act="${act}"]`);
    // eslint-disable-next-line no-await-in-loop
    await until(() => text(".sri-status") !== fetching);
    t.assert.deepStrictEqual(fetches().slice(tried), [
      ["fetch", "a-token", late, fetching],
    ]);
    t.assert.deepStrictEqual(
      said(),
      [
        "Its file is not on Iliad's server yet. It is sent from the computer of whoever added it, while the app is open there.",
        true,
      ],
      act,
    );
  }

  // Nor where the service does not hand it over, which says so.
  filesRefused = 503;
  await click('[data-act="read-paper"]');
  await until(() => text(".sri-status") !== fetching);
  t.assert.deepStrictEqual(said(), [
    "Its file could not be fetched (503).",
    true,
  ]);
  filesRefused = undefined;
  t.assert.deepStrictEqual(
    [opened.length, $(".sri-reader"), paperOf(late).here],
    [wasOpened, null, false],
  );

  // One whose file is there is fetched first and then shown: its file is
  // on this computer from then on, which the library notes with its size
  // and what tells the same bytes apart, and the list says so no more.
  await open(list);
  const tried = fetches().length;
  await click('[data-act="read-paper"]');
  await until(() => $(".sri-reader") !== null);
  t.assert.deepStrictEqual(fetches().slice(tried), [
    ["fetch", "a-token", list, fetching],
  ]);
  t.assert.match($(".sri-reader").getAttribute("src"), /^file:.*\.md$/v);
  t.assert.strictEqual(text(".sri-reader-title"), "Reading list");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual(
    await fs.readFile(store.paperPath(list), "utf8"),
    "# Reading list",
  );
  t.assert.deepStrictEqual(
    [paperOf(list).here, paperOf(list).size, paperOf(list).origin],
    [true, 14, "shared"],
  );
  t.assert.match(paperOf(list).sha256, /^[\da-f]{64}$/v);
  // Opened again, in the app or outside it, it is not fetched again.
  await click('[data-act="open-outside"]');
  t.assert.deepStrictEqual(opened.slice(wasOpened), [list]);
  await click('[data-act="back"]');
  await click('[data-act="read-paper"]');
  await until(() => $(".sri-reader") !== null);
  t.assert.strictEqual(fetches().length, tried + 1);
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.deepStrictEqual(tags(list), [
    ["reading", "sri-tag"],
    ["by Noor Haddad", "sri-tag sri-tag-by"],
  ]);
  t.assert.deepStrictEqual(tags(late).at(-1), remote);

  // Ada adds an artifact of her own to Noor's project. It is hers, its
  // file is here, and it is in that one project. (The service, for now,
  // takes no file as large as this one.)
  await serviceKeeps.again(10);
  await upToDate();
  const had = library().papers.length;
  await store.importFiles([paper], hers, false);
  const mine = library().papers.at(-1).id;
  readingGroup.mine = mine;
  t.assert.strictEqual(library().papers.length, had + 1);
  await lookAgain();
  t.assert.deepStrictEqual(
    [filed(mine), paperOf(mine).here, paperOf(mine).origin],
    [[hers, []], true, "own"],
  );
  t.assert.match(paperOf(mine).sha256, /^[\da-f]{64}$/v);
  // Its page says who can open it, and offers the other projects to share
  // it in as well: each but the one it is in.
  await open(mine);
  const shares = () =>
    $$(".sri-paper-shares .sri-tag").map((tag) => [
      squashed(tag),
      tag.querySelector("button").dataset.act,
      tag.querySelector("button").dataset.id,
      tag.querySelector("button").getAttribute("aria-label"),
    ]);
  const offered = () =>
    [...$('[data-change="paper-share"]').options].map((option) => [
      option.value,
      option.textContent.trim(),
    ]);
  t.assert.strictEqual(
    squashed($(".sri-paper-shares").previousElementSibling),
    "Also shared in",
  );
  t.assert.deepStrictEqual(shares(), []);
  t.assert.deepStrictEqual(offered(), [
    ["", "Share in another project…"],
    ...library()
      .projects.filter((one) => one.id !== hers)
      .map((one) => [one.id, one.title]),
  ]);
  t.assert.strictEqual(
    squashed($(".sri-paper-shares .sri-row-meta")),
    "Everyone in a project it is in can open it: its file is kept on Iliad's server for them, once, however many projects share it.",
  );
  // Chosen, it is in that project as well, and stays filed where it was.
  await change('[data-change="paper-share"]', probe().id);
  t.assert.deepStrictEqual(actionsSent.at(-1), {
    type: "paper-share",
    id: mine,
    projectId: probe().id,
    on: true,
  });
  t.assert.deepStrictEqual(said(), [
    "Shared in that project as well: its people can open it once its file is on Iliad's server.",
    false,
  ]);
  t.assert.deepStrictEqual(filed(mine), [hers, [probe().id]]);
  t.assert.deepStrictEqual(shares(), [
    [
      `${probe().title} ×`,
      "paper-unshare",
      probe().id,
      `Take it out of ${probe().title}`,
    ],
  ]);
  t.assert.ok(!offered().some(([id]) => id === probe().id || id === hers));
  // Choosing nothing in the box shares it nowhere.
  const sent = actionsSent.length;
  await change('[data-change="paper-share"]', "");
  t.assert.strictEqual(actionsSent.length, sent);

  // The list of artifacts has it once, under the project it is filed in,
  // and says where else it is. That other project's page lists it too,
  // though it is filed under another, and counts it.
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.strictEqual($$(`.sri-file-row[data-id="${mine}"]`).length, 1);
  t.assert.strictEqual(
    row(mine).closest(".sri-file-group").dataset.project,
    hers,
  );
  t.assert.deepStrictEqual(tags(mine), [
    ["by Ada Park", "sri-tag sri-tag-by"],
    [`also in ${probe().title}`, "sri-tag"],
    large,
  ]);
  t.assert.strictEqual(
    [...row(mine).querySelectorAll(".sri-tag")].at(1).title,
    "Shared in these projects as well",
  );
  const inProbe = library().papers.filter(
    (one) => !one.ofAnswer && paperProjects(one).includes(probe().id),
  );
  t.assert.ok(inProbe.some((one) => one.id === mine));
  t.assert.ok(inProbe.length > 1);
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.ok(
    listed(probe().id).startsWith(
      `${probe().title} ${inProbe.length} artifacts · `,
    ),
    listed(probe().id),
  );
  t.assert.match(listed(hers), /^Noor's reading group 3 artifacts · /v);
  await click(`[data-act="show-project"][data-id="${probe().id}"]`);
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-file-row")
      .map((one) => one.dataset.id)
      .toSorted(),
    inProbe.map((one) => one.id).toSorted(),
  );

  // Its file goes to the service at the next bringing up to date, for the
  // people of each project it is in: the main process is asked with the
  // sign-in and the largest file the service takes. While the service
  // takes none as large as this one, the list says that it is too large
  // to share, and it stays here.
  const onService = (project) =>
    service.projects.get(project).files?.get(mine)?.bytes.toString("utf8");
  let asked = sends().length;
  await upToDate();
  await until(() => sends().length > asked);
  t.assert.deepStrictEqual(sends().at(-1), ["send", "a-token", 10]);
  t.assert.deepStrictEqual(
    [onService(hers), onService(probe().id)],
    [undefined, undefined],
  );
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.ok(paperOf(mine).size > 10);
  t.assert.deepStrictEqual(tags(mine).at(-1), large);
  t.assert.strictEqual(
    row(mine).querySelector(".sri-tag-large").title,
    "The server keeps files up to 1 KB: this one stays on this computer",
  );
  // (Not one that is not on this computer, whatever its size is said to
  // be, and not one that is in no project.)
  t.assert.deepStrictEqual(tags(late).at(-1), remote);
  t.assert.strictEqual(
    $('.sri-file-group[data-project="none"] .sri-tag-large'),
    null,
  );
  // With room for it there, it is sent, and the list says nothing of it.
  await serviceKeeps.again(1000);
  asked = sends().length;
  await upToDate();
  await until(() => onService(hers) !== undefined);
  await until(() => onService(probe().id) !== undefined);
  t.assert.deepStrictEqual(sends().at(-1), ["send", "a-token", 1000]);
  t.assert.ok(sends().length > asked);
  t.assert.deepStrictEqual(
    [onService(hers), onService(probe().id)],
    ["# Attention\nResearch notes.", "# Attention\nResearch notes."],
  );
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.deepStrictEqual(tags(mine), [
    ["by Ada Park", "sri-tag sri-tag-by"],
    [`also in ${probe().title}`, "sri-tag"],
  ]);
  // Nothing is asked of the main process where the Zulip page hands over
  // no sign-in, nor where the service keeps no files.
  await wait(1500);
  await flush();
  asked = sends().length;
  signIn.token = undefined;
  await upToDate();
  t.assert.strictEqual(sends().length, asked);
  signIn.token = "a-token";
  await serviceKeeps.again(undefined);
  await upToDate();
  t.assert.strictEqual(sends().length, asked);

  // Taken out of the further project on its own page, it is in the one it
  // is filed under alone again.
  await open(mine);
  await click('.sri-paper-shares [data-act="paper-unshare"]');
  t.assert.deepStrictEqual(actionsSent.at(-1), {
    type: "paper-share",
    id: mine,
    projectId: probe().id,
    on: false,
  });
  t.assert.deepStrictEqual(said(), ["Taken out of that project.", false]);
  t.assert.deepStrictEqual(filed(mine), [hers, []]);
  t.assert.deepStrictEqual(shares(), []);
  t.assert.ok(offered().some(([id]) => id === probe().id));
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.deepStrictEqual(tags(mine), [["by Ada Park", "sri-tag sri-tag-by"]]);
});

test("a project that is the person's no more on Iliad's server leaves this computer with its meetings and topics, and the page says so; their own artifacts stay, in no project, and those that came from it go", async (t) => {
  const service = overlay;
  const library = () => store.read();
  const noor = (method, address, body) =>
    service.request(12, method, address, body);
  const {id: hers, list, late, mine} = readingGroup;
  serviceSays = serviceKeeps.says;
  zulipSays = zulipSignsIn;
  signIn.token = "a-token";
  t.after(async () => {
    // The service keeps no files again, as the tests after this one find
    // it, and hands over no sign-in.
    signIn.token = undefined;
    await serviceKeeps.again(undefined);
    await upToDate();
    serviceSays = () => undefined;
    zulipSays = () => undefined;
  });
  const project = () => library().projects.find((one) => one.id === hers);
  const paperOf = (id) => library().papers.find((one) => one.id === id);
  const exists = async (file) =>
    fs.access(file).then(
      () => true,
      () => false,
    );
  // What the library has of the project: itself, its meetings, its topics,
  // the answers to them, and which of the three artifacts.
  const ofIt = () => {
    const topics = library()
      .questions.filter((one) => one.projectId === hers)
      .map((one) => one.id);
    return {
      project: project()?.title,
      meetings: library()
        .plans.filter((one) => one.projectId === hers)
        .map((one) => one.title),
      topics: library()
        .questions.filter((one) => one.projectId === hers)
        .map((one) => one.text)
        .toSorted(),
      answers: library()
        .answers.filter((one) => topics.includes(one.questionId))
        .map((one) => one.text),
      artifacts: [list, late, mine].map((id) => paperOf(id) !== undefined),
    };
  };

  // In Noor's project Ada has, beside her artifact, a topic of her own
  // with an answer to it, a meeting and a to-do; all of it is on the
  // service for the project's people.
  store.act({
    type: "ask",
    text: "Asked here, in Noor's group",
    detail: "",
    projectId: hers,
  });
  const asked = library().questions.at(-1).id;
  store.act({
    type: "answer",
    questionId: asked,
    text: "Answered here.",
    paperId: null,
    title: "",
    from: "self",
    verdict: null,
    summary: "",
  });
  store.act({
    type: "plan-meeting",
    projectId: hers,
    questionId: asked,
    title: "Reading hour",
  });
  const {title, description, notes} = project();
  store.act({
    type: "save-project",
    id: hers,
    title,
    description,
    notes,
    tasks: [{id: crypto.randomUUID(), text: "Bring the list", done: false}],
  });
  await serviceKeeps.again(1000);
  await upToDate();
  await upToDate();
  const whole = {
    project: "Noor's reading group",
    meetings: ["Reading hour"],
    topics: ["Asked here, in Noor's group", "What do we read next?"],
    answers: ["Answered here."],
    artifacts: [true, true, true],
  };
  t.assert.deepStrictEqual(ofIt(), whole);
  const there = () =>
    noor("GET", `/projects/${hers}`)
      .body.docs.filter((doc) => doc.body !== null && doc.kind !== "person")
      .map((doc) => doc.kind)
      .toSorted();
  const kinds = [
    "answer",
    "paper",
    "paper",
    "paper",
    "plan",
    "project",
    "question",
    "question",
  ];
  t.assert.deepStrictEqual(there(), kinds);
  // The file of the artifact that came from it is on this computer, since
  // it was opened here; that of Ada's own is, since she added it.
  const files = [list, mine].map((id) => store.paperPath(id));
  t.assert.deepStrictEqual(await Promise.all(files.map(exists)), [true, true]);
  t.assert.ok(share.revs()[hers] > 0);

  // Its manager takes Ada out of it. At the next bringing up to date it is
  // gone from here as well: its page gives way to the list of projects,
  // and the page says why.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${hers}"]`);
  t.assert.strictEqual(text(".sri-title"), " Noor's reading group ");
  const steps = shareSteps.length;
  noor("PUT", `/projects/${hers}/members/11`, {role: null});
  await upToDate();
  const gone =
    "Noor's reading group is no longer yours on Iliad's server (you were taken out of it, or it was deleted), so it is gone from here too.";
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    [gone, false],
  );
  t.assert.strictEqual(text(".sri-title"), "Projects");
  t.assert.strictEqual($(`[data-act="show-project"][data-id="${hers}"]`), null);
  t.assert.deepStrictEqual(
    shareSteps.slice(steps).filter(([, id]) => id === hers),
    [["gone", hers]],
  );
  // With it went what was the project's: its meeting, its topics, whoever
  // asked them, and the answers to them; and the artifacts that came from
  // it, with the file that was fetched. Ada's own artifact stays, with
  // its file, in no project.
  t.assert.deepStrictEqual(ofIt(), {
    project: undefined,
    meetings: [],
    topics: [],
    answers: [],
    artifacts: [false, false, true],
  });
  t.assert.ok(
    !library().questions.some(
      (one) => one.id === asked || one.id === readingGroup.topic,
    ),
  );
  t.assert.ok(!library().plans.some((one) => one.title === "Reading hour"));
  t.assert.ok(!library().answers.some((one) => one.text === "Answered here."));
  t.assert.deepStrictEqual(
    [paperOf(mine).projectId, paperOf(mine).shares, paperOf(mine).here],
    [null, [], true],
  );
  t.assert.deepStrictEqual(await Promise.all(files.map(exists)), [false, true]);
  t.assert.strictEqual(share.revs()[hers], undefined);
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.strictEqual(
    $(`.sri-file-row[data-id="${mine}"]`).closest(".sri-file-group").dataset
      .project,
    "none",
  );
  t.assert.deepStrictEqual(
    [list, late].map((id) => $(`.sri-file-row[data-id="${id}"]`)),
    [null, null],
  );
  // What it held is written beside the library first, as its documents.
  const removed = path.join(store.where(), "removed");
  const copies = (await fs.readdir(removed)).filter((name) =>
    name.endsWith(`-${hers}.json`),
  );
  t.assert.strictEqual(copies.length, 1);
  const copy = JSON.parse(
    await fs.readFile(path.join(removed, copies[0]), "utf8"),
  );
  t.assert.deepStrictEqual(
    Object.keys(copy)
      .map((key) => key.split("/")[0])
      .filter((kind) => kind !== "person")
      .toSorted(),
    kinds,
  );
  t.assert.strictEqual(copy[`project/${hers}`].tasks[0].text, "Bring the list");
  // Nothing of it was taken from the service, where the others have it.
  t.assert.deepStrictEqual(there(), kinds);
  t.assert.deepStrictEqual(
    [...service.projects.get(hers).members.keys()],
    [12],
  );
  // And nothing is sent for it from here any more.
  const sent = service.asked.length;
  await upToDate();
  t.assert.deepStrictEqual(
    service.asked.slice(sent).filter(([, , address]) => address.includes(hers)),
    [],
  );

  // Put in again by its manager, it arrives again as the service has it:
  // with its meeting, its topics and the answer, and its artifacts. Those
  // of Noor are to be fetched again; Ada's own, which stayed here, is the
  // project's once more, filed under it once.
  noor("PUT", `/projects/${hers}/members/11`, {role: "member"});
  await upToDate();
  await upToDate();
  t.assert.deepStrictEqual(ofIt(), whole);
  t.assert.deepStrictEqual([project().shared, project().left], [true, false]);
  t.assert.deepStrictEqual(
    [list, late, mine].map((id) => [
      paperOf(id).projectId,
      paperOf(id).shares,
      paperOf(id).here,
      paperOf(id).origin,
    ]),
    [
      [hers, [], false, "shared"],
      [hers, [], false, "shared"],
      [hers, [], true, "own"],
    ],
  );
  t.assert.strictEqual(project().tasks[0].text, "Bring the list");
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.deepStrictEqual(
    [...$(`.sri-file-row[data-id="${mine}"]`).querySelectorAll(".sri-tag")].map(
      (tag) => squashed(tag),
    ),
    ["by Ada Park"],
  );

  // Deleted on the service, it is gone from here the same way, which the
  // page says in the same words.
  $(".sri-status").textContent = "";
  service.projects.delete(hers);
  await upToDate();
  t.assert.strictEqual(text(".sri-status"), gone);
  t.assert.deepStrictEqual(ofIt(), {
    project: undefined,
    meetings: [],
    topics: [],
    answers: [],
    artifacts: [false, false, true],
  });
  t.assert.deepStrictEqual(
    [paperOf(mine).projectId, paperOf(mine).shares],
    [null, []],
  );
  // No project is left here that is not on the server.
  t.assert.ok(library().projects.every((one) => one.shared && !one.left));
  // (Ada's artifact goes too, for the tests after this one.)
  store.act({type: "delete-paper", id: mine});
  await lookAgain();
});

test("who is in a project and who is in its Zulip channel are kept the same, both ways", async (t) => {
  // What is run in the Zulip page to put people in a channel or take them
  // out of it: Zulip takes the channel by its name, which is asked first.
  const sent = [];
  let refusal;
  const fetched = t.mock.method(
    globalThis,
    "fetch",
    async (address, options) => {
      sent.push([
        address,
        options?.method ?? "GET",
        options?.headers,
        [...(options?.body ?? [])],
      ]);
      if (address === "/json/streams/77") {
        return {
          ok: true,
          status: 200,
          json: async () => ({stream: {name: "probe study"}}),
        };
      }

      if (address.startsWith("/json/streams/") || refusal !== undefined) {
        return {ok: false, status: 400, json: async () => ({msg: refusal})};
      }

      return {ok: true, status: 200, json: async () => ({result: "success"})};
    },
  );
  const token = document.createElement("input");
  token.name = "csrfmiddlewaretoken";
  token.value = "tok";
  document.body.append(token);
  const asked = async (change) => {
    sent.length = 0;
    return [await zulipChannelPeople(change), sent.slice()];
  };

  t.assert.deepStrictEqual(
    await asked({channel: 77, people: [13, 14], in: true}),
    [
      {ok: true},
      [
        ["/json/streams/77", "GET", undefined, []],
        [
          "/json/users/me/subscriptions",
          "POST",
          {"X-CSRFToken": "tok"},
          [
            ["subscriptions", '[{"name":"probe study"}]'],
            ["principals", "[13,14]"],
          ],
        ],
      ],
    ],
  );
  t.assert.deepStrictEqual(
    (await asked({channel: 77, people: [13], in: false})).at(-1).at(-1),
    [
      "/json/users/me/subscriptions",
      "DELETE",
      {"X-CSRFToken": "tok"},
      [
        ["subscriptions", '["probe study"]'],
        ["principals", "[13]"],
      ],
    ],
  );
  // Refused, it says why; a channel Zulip does not name is not guessed at.
  refusal = "Insufficient permission";
  t.assert.deepStrictEqual(
    (await asked({channel: 77, people: [13], in: true}))[0],
    {ok: false, error: "Insufficient permission"},
  );
  refusal = undefined;
  t.assert.deepStrictEqual(await asked({channel: 78, people: [13], in: true}), [
    {ok: false, error: "Zulip did not say which channel that is."},
    [["/json/streams/78", "GET", undefined, []]],
  ]);
  token.remove();
  t.assert.match(
    (await zulipChannelPeople({channel: 77, people: [13], in: true})).error,
    /Nobody is signed in/v,
  );
  fetched.mock.restore();

  // The project is on the service, where Ada is one of its owners, and has
  // a Zulip channel. Zulip is stood in for by who is in that channel.
  const service = overlay;
  const library = () => store.read();
  const project = () =>
    library().projects.find((one) => one.title.startsWith("Probe study"));
  const {id, title} = project();
  const named = (name) => library().people.find((one) => one.name === name);
  const lena = named("Lena Brandt");
  t.assert.deepStrictEqual(
    [project().shared, project().channelPeople, lena.zulipId],
    [true, [], 13],
  );
  const inChannel = new Set([11, 12]);
  let listed = () => ({members: [...inChannel]});
  let refuses = "";
  zulipSays = (script) => {
    const {name, argument} = ran(script);
    if (name === "zulipChannelMembers") {
      return argument === 77 ? listed() : null;
    }

    if (name === "zulipChannelPeople") {
      if (refuses !== "") {
        return {ok: false, error: refuses};
      }

      for (const one of argument.people) {
        if (argument.in) {
          inChannel.add(one);
        } else {
          inChannel.delete(one);
        }
      }

      return {ok: true};
    }

    return undefined;
  };

  serviceSays = asAda;
  t.after(() => {
    zulipSays = () => undefined;
    serviceSays = () => undefined;
  });
  const inProject = () =>
    [...service.projects.get(id).members.keys()].toSorted((a, b) => a - b);
  const changes = () => zulipRan("zulipChannelPeople");
  const looks = () => zulipRan("zulipChannelMembers").length;
  // The two are compared once a minute, and whenever someone is put in the
  // project or taken out of it here, or what they are in it is changed:
  // each of these is waited for until Zulip was asked and what follows is
  // done.
  const compared = async (act) => {
    const before = looks();
    await act();
    await until(() => looks() > before);
    await wait(40);
    await flush();
    await flush();
  };

  // A minute passes, as far as this goes: a comparison with nothing else
  // going on. (Who the manager is cannot be changed back and forth for it:
  // a project has one, and whoever is that is the one who puts people in.)
  const again = async () =>
    compared(async () => {
      void byItself("syncChannelPeople");
    });
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${id}"]`);
  t.assert.deepStrictEqual(inProject(), [11, 12]);

  // The first time the two are compared nobody is taken out of either:
  // who is in both is noted, to tell later who was newly put in one from
  // who was taken out of the other.
  await again();
  t.assert.deepStrictEqual(zulipRan("zulipChannelMembers").at(-1), [
    "https://alignment-theory.zulipchat.com",
    77,
  ]);
  t.assert.deepStrictEqual(project().channelPeople, [11, 12]);
  t.assert.deepStrictEqual(changes(), []);
  t.assert.deepStrictEqual(
    [inProject(), [...inChannel]],
    [
      [11, 12],
      [11, 12],
    ],
  );

  // Put in the project here, someone is put in the channel.
  await compared(async () => {
    fill(".sri-member-input", "Lena Brandt");
    await submit('[data-form="add-member"]');
  });
  await until(() => project().channelPeople.length === 3);
  t.assert.deepStrictEqual(inProject(), [11, 12, 13]);
  t.assert.deepStrictEqual(changes(), [
    [
      "https://alignment-theory.zulipchat.com",
      {channel: 77, people: [13], in: true},
    ],
  ]);
  t.assert.deepStrictEqual([...inChannel], [11, 12, 13]);
  t.assert.strictEqual(text(".sri-status"), "Lena Brandt put in probe study.");
  t.assert.deepStrictEqual(project().channelPeople, [11, 12, 13]);

  // Taken out of the project here, she is taken out of the channel.
  await compared(async () =>
    click(`.sri-member [data-act="drop-member"][data-id="${lena.id}"]`),
  );
  await until(() => project().channelPeople.length === 2);
  t.assert.deepStrictEqual(inProject(), [11, 12]);
  t.assert.deepStrictEqual(changes().at(-1)[1], {
    channel: 77,
    people: [13],
    in: false,
  });
  t.assert.strictEqual(changes().length, 2);
  t.assert.deepStrictEqual([...inChannel], [11, 12]);
  t.assert.strictEqual(
    text(".sri-status"),
    "Lena Brandt taken out of probe study.",
  );
  t.assert.deepStrictEqual(project().channelPeople, [11, 12]);

  // Someone who joins the channel in Zulip is put in the project, as a
  // member. An account the library does not know (a bot) is left alone:
  // neither put in the project nor taken out of the channel.
  inChannel.add(13);
  inChannel.add(99);
  await again();
  await until(() => project().members.length === 3);
  t.assert.deepStrictEqual(inProject(), [11, 12, 13]);
  t.assert.strictEqual(service.projects.get(id).members.get(13), "member");
  t.assert.strictEqual(
    text(".sri-status"),
    `Lena Brandt is in probe study, and now in ${title} too.`,
  );
  t.assert.ok(project().members.some((one) => one.personId === lena.id));
  t.assert.ok(
    $$(".sri-member-name").some((name) =>
      name.textContent.includes("Lena Brandt"),
    ),
  );
  t.assert.deepStrictEqual(project().channelPeople, [11, 12, 13]);
  t.assert.strictEqual(changes().length, 2);
  t.assert.ok(inChannel.has(99));

  // Someone who leaves the channel in Zulip is taken out of the project.
  inChannel.delete(13);
  await again();
  await until(() => project().members.length === 2);
  t.assert.deepStrictEqual(inProject(), [11, 12]);
  t.assert.strictEqual(
    text(".sri-status"),
    `Lena Brandt left probe study and is out of ${title} too.`,
  );
  t.assert.ok(!project().members.some((one) => one.personId === lena.id));
  t.assert.deepStrictEqual(project().channelPeople, [11, 12]);
  t.assert.strictEqual(changes().length, 2);
  // With nothing changed on either side, nothing is done and nothing said.
  $(".sri-status").textContent = "";
  await again();
  t.assert.strictEqual(text(".sri-status"), "");
  t.assert.deepStrictEqual([inProject(), changes().length], [[11, 12], 2]);

  // A list that does not name the person themself, or no list at all, is
  // not one to act on: nobody is taken out of the project for it.
  listed = () => ({members: [12, 99]});
  await again();
  listed = () => null;
  await again();
  listed = () => ({members: [...inChannel]});
  t.assert.deepStrictEqual([inProject(), changes().length], [[11, 12], 2]);
  t.assert.deepStrictEqual(project().channelPeople, [11, 12]);

  // More people in the channel than a project is given unasked: none of
  // them is put in it, and the page says what to do instead.
  store.act({
    type: "sync-people",
    me: 11,
    people: Array.from({length: 41}, (_, at) => ({
      zulipId: 201 + at,
      name: `Reader ${at + 1}`,
      email: "",
    })),
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  for (let account = 201; account <= 241; account++) {
    inChannel.add(account);
  }

  await again();
  // (What is said of the comparison stays to be read, although it followed
  // a change of what someone is in the project.)
  t.assert.strictEqual(
    text(".sri-status"),
    `probe study has 41 people who are not in ${title}: too many to put in the project by itself. Add those who belong in it by name.`,
  );
  t.assert.deepStrictEqual([inProject(), changes().length], [[11, 12], 2]);
  for (let account = 201; account <= 241; account++) {
    inChannel.delete(account);
  }

  // Where Zulip does not let this person put someone in the channel, the
  // page says so, with Zulip's reason. She stays in the project, and Zulip
  // is not asked the same again at every comparison.
  refuses = "Only channel administrators can do that";
  await compared(async () => {
    fill(".sri-member-input", "Lena Brandt");
    await submit('[data-form="add-member"]');
  });
  t.assert.strictEqual(changes().length, 3);
  t.assert.deepStrictEqual(changes().at(-1)[1], {
    channel: 77,
    people: [13],
    in: true,
  });
  t.assert.strictEqual(
    text(".sri-status"),
    "Zulip did not put Lena Brandt in probe study: Only channel administrators can do that",
  );
  t.assert.deepStrictEqual(inProject(), [11, 12, 13]);
  t.assert.deepStrictEqual(project().channelPeople, [11, 12]);
  refuses = "";
  await again();
  t.assert.strictEqual(changes().length, 3);
  t.assert.deepStrictEqual(inProject(), [11, 12, 13]);
  t.assert.ok(!inChannel.has(13));
  // Once she is in the channel by other means, the two are the same again.
  inChannel.add(13);
  await again();
  t.assert.deepStrictEqual(project().channelPeople, [11, 12, 13]);
  t.assert.deepStrictEqual(inProject(), [11, 12, 13]);

  // Only an owner's computer does any of this: as a member, nothing. (The
  // way to bring the project up to date is where the page says where it is
  // kept, behind the "!" in its head.)
  service.projects.get(id).members.set(11, "member");
  service.projects.get(id).members.set(12, "owner");
  await showInfo();
  await click('[data-act="sync-shared"]');
  await flush();
  await flush();
  t.assert.strictEqual(
    project().members.find((one) => one.personId === library().me).role,
    "member",
  );
  inChannel.delete(13);
  const before = looks();
  fill(".sri-member-input", "Reader 1");
  await submit('[data-form="add-member"]');
  await flush();
  await wait(60);
  await flush();
  t.assert.strictEqual(looks(), before);
  t.assert.deepStrictEqual(inProject(), [11, 12, 13]);
  t.assert.match(
    text(".sri-status"),
    /only an owner of the project says who is in it/v,
  );
  // (As it was, for the tests after this one.)
  service.projects.get(id).members.set(11, "owner");
  service.projects.get(id).members.delete(13);
  await click('[data-act="sync-shared"]');
  await flush();
  await flush();
  await showInfo(false);
  t.assert.deepStrictEqual(
    project().members.map((member) => member.role),
    ["owner", "owner"],
  );
});

// -------------------------------- a project on the server is deleted, or left

// A project of Ada's on the service for the tests below, which delete one:
// with a Zulip channel, a meeting, a topic and a to-do. Zulip is stood in
// for by who is in that channel. What the service answers passes through
// `answers`, which a test replaces to have it refuse or wait; what it was
// asked about who is in a project is kept, in the order it was asked.
const deleting = (title, number) => {
  const kit = {
    title,
    channel: `https://alignment-theory.zulipchat.com/#narrow/channel/${number}-${title.toLowerCase().replaceAll(" ", "-")}`,
    inChannel: new Set([11]),
    asked: [],
    answers: (request) => asAda(request),
    since: 0,
    project: () => store.read().projects.find((one) => one.title === title),
    // Who is in it, here and on the service.
    names: () =>
      kit
        .project()
        .members.map(
          (member) =>
            store.read().people.find((one) => one.id === member.personId).name,
        ),
    there: () => [...(overlay.projects.get(kit.id)?.members ?? [])],
    // What Zulip was asked since the test began: to put people in the
    // channel or take them out of it, and how often who is in it.
    changes: () =>
      zulipRan("zulipChannelPeople", kit.since)
        .map(([, asked]) => asked)
        .filter((asked) => asked.channel === number),
    looks: () =>
      zulipRan("zulipChannelMembers", kit.since).filter(
        ([, channel]) => channel === number,
      ).length,
    // The stand-ins are put in place for one test, which begins with
    // nothing asked. (Nothing is done at a quarter minute of the page's own
    // timer meanwhile: what the page does by itself is run by hand.)
    begin(t) {
      kit.since = zulipAsked.length;
      kit.asked.length = 0;
      kit.answers = (request) => asAda(request);
      quarterMinutesHeld = true;
      serviceSays = (request) => {
        if (request.path.includes("/members/")) {
          kit.asked.push([request.method, request.path, request.body]);
        }

        return kit.answers(request);
      };

      zulipSays = (script) => {
        const {name, argument} = ran(script);
        if (name === "zulipChannelMembers") {
          return argument === number ? {members: [...kit.inChannel]} : null;
        }

        if (name === "zulipChannelPeople" && argument.channel === number) {
          for (const one of argument.people) {
            if (argument.in) {
              kit.inChannel.add(one);
            } else {
              kit.inChannel.delete(one);
            }
          }

          return {ok: true};
        }

        return undefined;
      };

      t.after(() => {
        serviceSays = () => undefined;
        zulipSays = () => undefined;
        quarterMinutesHeld = false;
      });
    },
    // It is made here, and put on the service by the bringing up to date.
    async make() {
      store.act({
        type: "create-project",
        title,
        description: "",
        channel: kit.channel,
      });
      kit.id = kit.project().id;
      store.act({
        type: "plan-meeting",
        projectId: kit.id,
        questionId: null,
        title: `${title}: a meeting`,
      });
      store.act({
        type: "ask",
        text: `Asked in ${title}`,
        detail: "",
        projectId: kit.id,
      });
      store.act({type: "add-task", projectId: kit.id, text: `Of ${title}`});
      await lookAgain();
      await upToDate();
      await upToDate();
    },
    // Its manager puts someone in it, who is in its channel too.
    async put(account, role = "member") {
      overlay.request(11, "PUT", `/projects/${kit.id}/members/${account}`, {
        role,
      });
      kit.inChannel.add(account);
      await upToDate();
    },
    // A minute passes, as far as who is in the project and who is in its
    // channel goes: the two are compared.
    async compared() {
      const before = kit.looks();
      void byItself("syncChannelPeople");
      await until(() => kit.looks() > before);
      await wait(40);
      await flush();
      await flush();
    },
    // What the library has of it: itself, its meetings and its topics.
    here: () => ({
      project: kit.project()?.title,
      meetings: store
        .read()
        .plans.filter((one) => one.projectId === kit.id)
        .map((one) => one.title),
      topics: store
        .read()
        .questions.filter((one) => one.text === `Asked in ${title}`)
        .map((one) => one.projectId === kit.id),
    }),
    whole: {
      project: title,
      meetings: [`${title}: a meeting`],
      topics: [true],
    },
    // The button of its page, and what it says it does.
    button: () => $('.sri-main [data-act="delete-project"]'),
    says: () => [
      kit.button().textContent.trim(),
      kit.button().dataset.confirm,
      kit.button().title,
    ],
    // Its manager says yes to what the dialog asks.
    async deleted() {
      $(".sri-status").textContent = "";
      await click(kit.button());
      await submit("dialog form");
      await until(() => text(".sri-status") !== "");
    },
    // Whatever a test left of it goes, from the service and from here.
    async away() {
      if (kit.id !== undefined) {
        overlay.projects.delete(kit.id);
        share.gone(kit.id);
        await lookAgain();
      }
    },
  };
  return kit;
};

// What the dialog says that asks a project's manager before it is deleted,
// after it has said who else is taken out of it.
const deletedWith =
  "Its meetings, topics, to-dos and notes go, and the files of its artifacts go from Iliad's server (each person keeps the artifacts they added themselves, unshared). Its Zulip channel and what was posted there stay as they are. This cannot be undone.";
const taking = (member) => [
  "PUT",
  `/projects/${member.project}/members/${member.account}`,
  {role: null},
];

test("a project on Iliad's server is deleted by its manager alone, for everyone, who is asked first: its people are taken out of it there, the manager last, and it leaves this computer with its meetings and topics; nobody is taken out of its Zulip channel", async (t) => {
  const service = overlay;
  const kit = deleting("Doomed study", 98);
  kit.begin(t);
  t.after(async () => kit.away());
  const noor = (method, address, body) =>
    service.request(12, method, address, body);
  await kit.make();
  const {id} = kit;
  await openProject("Doomed study");
  t.assert.deepStrictEqual(
    [kit.project().shared, kit.there()],
    [true, [[11, "owner"]]],
  );

  // To its manager the button says that the project goes for everyone. It
  // asks nothing a second time where it stands: a dialog asks, which says
  // what goes and what stays, and how many people it is taken from.
  const manager = [
    "Delete…",
    undefined,
    "Deletes the project for everyone in it",
  ];
  t.assert.deepStrictEqual(kit.says(), manager);
  const asks = async () => {
    await click(kit.button());
    const said = [
      text("dialog .sri-dialog-title"),
      text("dialog .sri-dialog-note").trim(),
      text("dialog [type=submit]").trim(),
    ];
    await click("dialog [data-cancel]");
    await flush();
    return said;
  };

  const asked = (who) => [
    "Delete project",
    `Doomed study is deleted for everyone: ${who} ${deletedWith}`,
    "Delete for everyone",
  ];
  // Given up, nothing is done: the service is asked nothing, the project
  // is as it was, and the button is as it was.
  const held = JSON.stringify(store.read());
  $(".sri-status").textContent = "";
  t.assert.deepStrictEqual(await asks(), asked("nobody else is in it."));
  t.assert.strictEqual($("dialog"), null);
  await wait(40);
  await flush();
  t.assert.deepStrictEqual(kit.asked, []);
  t.assert.strictEqual(JSON.stringify(store.read()), held);
  t.assert.deepStrictEqual(kit.there(), [[11, "owner"]]);
  t.assert.deepStrictEqual(
    [text(".sri-status"), text(".sri-title")],
    ["", " Doomed study "],
  );
  t.assert.deepStrictEqual(kit.says(), manager);
  // With one other person in it, and with two.
  await kit.put(12);
  t.assert.deepStrictEqual(kit.names(), ["Ada Park", "Noor Haddad"]);
  t.assert.deepStrictEqual(
    await asks(),
    asked(
      "1 other person is taken out of it, and it goes from their Central Command too.",
    ),
  );
  await kit.put(13);
  t.assert.deepStrictEqual(kit.names(), [
    "Ada Park",
    "Noor Haddad",
    "Lena Brandt",
  ]);
  t.assert.deepStrictEqual(
    await asks(),
    asked(
      "2 other people are taken out of it, and it goes from their Central Command too.",
    ),
  );
  t.assert.deepStrictEqual(kit.asked, []);

  // Were someone else its manager, Ada would leave it, on a second click,
  // and no dialog would ask.
  await kit.put(12, "owner");
  await kit.put(11, "member");
  t.assert.deepStrictEqual(kit.says(), [
    "Leave",
    "Really leave?",
    "Takes you out of the project; it stays for the others. Only its manager can delete it.",
  ]);
  noor("PUT", `/projects/${id}/members/11`, {role: "owner"});
  noor("PUT", `/projects/${id}/members/12`, {role: "member"});
  await upToDate();
  t.assert.deepStrictEqual(kit.says(), manager);
  t.assert.deepStrictEqual(kit.there(), [
    [11, "owner"],
    [12, "member"],
    [13, "member"],
  ]);

  // The same people are in its Zulip channel, which the page has noted.
  await kit.compared();
  t.assert.deepStrictEqual(kit.project().channelPeople, [11, 12, 13]);
  t.assert.deepStrictEqual(kit.changes(), []);
  t.assert.deepStrictEqual(kit.here(), kit.whole);
  t.assert.ok(share.revs()[id] > 0);

  // She says yes. The service is asked to take the others out, one after
  // the other, and her last: it keeps nothing of a project nobody is in.
  // (Before it takes her out, a quarter minute passes: the project is
  // brought up to date, so that the others are out of it here as well, and
  // who is in it is compared with who is in its channel.)
  const midway = [];
  const looked = kit.looks();
  kit.answers = async (request) => {
    if (request.method === "PUT" && request.path.endsWith("/members/11")) {
      await mounted.syncShared();
      await mounted.syncChannelPeople();
      await flush();
      midway.push([
        kit.names(),
        kit.project().channelPeople,
        kit.there(),
        kit.looks() - looked,
      ]);
    }

    return asAda(request);
  };

  const steps = shareSteps.length;
  const sent = actionsSent.length;
  const made = () =>
    service.asked.filter(
      ([, method, address]) => method === "POST" && address === "/projects",
    ).length;
  const put = made();
  await kit.deleted();
  await until(() => kit.project() === undefined);
  t.assert.deepStrictEqual(kit.asked, [
    taking({project: id, account: 12}),
    taking({project: id, account: 13}),
    taking({project: id, account: 11}),
  ]);
  // It is gone from the service, for everyone who was in it: Noor's
  // computer finds it there no more at its next bringing up to date, and
  // lets go of it as this one does of a project deleted there (the test
  // of a project that is the person's no more, above).
  t.assert.strictEqual(service.projects.has(id), false);
  t.assert.deepStrictEqual(
    noor("GET", "/projects").body.projects.filter((one) => one.id === id),
    [],
  );
  t.assert.strictEqual(noor("GET", `/projects/${id}`).status, 404);
  t.assert.strictEqual(
    service.request(13, "GET", `/projects/${id}`).status,
    404,
  );
  // The page says so, on the list of projects, where it is no more.
  t.assert.deepStrictEqual(
    [
      text(".sri-status"),
      $(".sri-status").classList.contains("sri-error"),
      text(".sri-title"),
      $(`[data-act="show-project"][data-id="${id}"]`),
      $("dialog"),
    ],
    [
      "Doomed study is deleted, for everyone who was in it.",
      false,
      "Projects",
      null,
      null,
    ],
  );
  // It left this computer as a project does that the service has no more
  // for the person: in one step, with its meeting and its topic, and not
  // as a project that is deleted here, whose topics stay.
  t.assert.deepStrictEqual(kit.here(), {
    project: undefined,
    meetings: [],
    topics: [],
  });
  t.assert.deepStrictEqual(
    shareSteps
      .slice(steps)
      .filter(
        ([step, which]) =>
          which === id && step !== "pulled" && step !== "pushed",
      ),
    [["gone", id]],
  );
  t.assert.deepStrictEqual(
    actionsSent.slice(sent).filter((one) => one.type === "delete-project"),
    [],
  );
  t.assert.strictEqual(share.revs()[id], undefined);
  // What it held is written beside the library first.
  const removed = path.join(store.where(), "removed");
  const copies = (await fs.readdir(removed)).filter((name) =>
    name.endsWith(`-${id}.json`),
  );
  t.assert.strictEqual(copies.length, 1);
  const copy = JSON.parse(
    await fs.readFile(path.join(removed, copies[0]), "utf8"),
  );
  t.assert.deepStrictEqual(
    [copy[`project/${id}`].title, copy[`project/${id}`].tasks[0].text],
    ["Doomed study", "Of Doomed study"],
  );
  // Midway the others were out of the project, here as on the service,
  // and still noted as in its channel: Zulip was not asked who is in the
  // channel, and nobody was taken out of it for being taken out of the
  // project. The channel has the people it had.
  t.assert.deepStrictEqual(midway, [
    [["Ada Park"], [11, 12, 13], [[11, "owner"]], 0],
  ]);
  t.assert.deepStrictEqual(kit.changes(), []);
  t.assert.deepStrictEqual([...kit.inChannel], [11, 12, 13]);
  // Brought up to date again, it is not put back there, and stays away.
  await upToDate();
  t.assert.strictEqual(made(), put);
  t.assert.strictEqual(service.projects.has(id), false);
  t.assert.strictEqual(kit.project(), undefined);
  t.assert.deepStrictEqual(kit.changes(), []);
});

test("a project with nobody else in it is deleted by taking its manager out of it, which is all the service is asked", async (t) => {
  const kit = deleting("Solitary study", 98);
  kit.begin(t);
  t.after(async () => kit.away());
  await kit.make();
  const {id} = kit;
  await openProject("Solitary study");
  await kit.deleted();
  await until(() => kit.project() === undefined);
  t.assert.deepStrictEqual(kit.asked, [taking({project: id, account: 11})]);
  t.assert.strictEqual(overlay.projects.has(id), false);
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    ["Solitary study is deleted, for everyone who was in it.", false],
  );
  t.assert.deepStrictEqual(kit.here(), {
    project: undefined,
    meetings: [],
    topics: [],
  });
});

// The project of the three tests below, whose deleting is refused half-way.
const halfStudy = deleting("Half study", 99);

test("a deleting that the service refuses half-way says so and stops there: whoever was taken out before is put back, nobody else is taken out, and the project is still here as it was", async (t) => {
  const kit = halfStudy;
  kit.begin(t);
  await kit.make();
  const {id} = kit;
  await kit.put(12);
  await kit.put(13);
  await kit.compared();
  t.assert.deepStrictEqual(kit.project().channelPeople, [11, 12, 13]);
  await openProject("Half study");
  // The service takes Noor out and refuses to take Lena out.
  kit.answers = (request) =>
    request.method === "PUT" && request.path.endsWith("/members/13")
      ? {status: 503, body: {detail: "the service is restarting"}}
      : asAda(request);
  const steps = shareSteps.length;
  await kit.deleted();
  await until(() => text(".sri-status").startsWith("Not deleted"));
  // Nothing more is taken out once one is refused, not the manager either;
  // and whoever was taken out before is put back, as a member.
  t.assert.deepStrictEqual(kit.asked, [
    taking({project: id, account: 12}),
    taking({project: id, account: 13}),
    ["PUT", `/projects/${id}/members/12`, {role: "member"}],
  ]);
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    ["Not deleted: the service is restarting.", true],
  );
  t.assert.deepStrictEqual(
    kit.there().toSorted(([a], [b]) => a - b),
    [
      [11, "owner"],
      [12, "member"],
      [13, "member"],
    ],
  );
  // The project is here as it was, on its page: with everyone who was in
  // it, and with all that was in it.
  await until(() => kit.project().members.length === 3);
  t.assert.deepStrictEqual(kit.names().toSorted(), [
    "Ada Park",
    "Lena Brandt",
    "Noor Haddad",
  ]);
  t.assert.deepStrictEqual(
    [kit.project().shared, kit.project().left, text(".sri-title")],
    [true, false, " Half study "],
  );
  t.assert.deepStrictEqual(kit.here(), kit.whole);
  t.assert.deepStrictEqual(
    shareSteps
      .slice(steps)
      .filter(
        ([step, which]) => which === id && (step === "gone" || step === "end"),
      ),
    [],
  );
  t.assert.ok(share.revs()[id] > 0);
  // Nobody was taken out of its Zulip channel meanwhile.
  t.assert.deepStrictEqual(kit.changes(), []);
  t.assert.deepStrictEqual([...kit.inChannel], [11, 12, 13]);
});

test("whoever a deleting took out of a project before it was refused is not taken out of the project's Zulip channel for it afterwards", async (t) => {
  const kit = halfStudy;
  kit.begin(t);
  // Noor was taken out of the project and put back, as the test above
  // left it, and is in its channel, where the page noted her the last time
  // it compared the two.
  t.assert.deepStrictEqual(kit.names().toSorted(), [
    "Ada Park",
    "Lena Brandt",
    "Noor Haddad",
  ]);
  t.assert.deepStrictEqual(kit.project().channelPeople, [11, 12, 13]);
  // A minute passes: the two are the same people, and nobody is taken out
  // of the channel for a deleting that did not happen.
  await kit.compared();
  t.assert.deepStrictEqual(
    kit.changes().filter((asked) => !asked.in),
    [],
  );
  t.assert.deepStrictEqual([...kit.inChannel], [11, 12, 13]);
});

test("a deleting that was refused half-way is asked for again, and takes out whoever is still in the project, the manager last", async (t) => {
  const kit = halfStudy;
  kit.begin(t);
  t.after(async () => kit.away());
  const {id} = kit;
  await openProject("Half study");
  // The dialog counts those who are in it now.
  const others = kit
    .there()
    .map(([account]) => account)
    .filter((account) => account !== 11);
  t.assert.strictEqual(kit.project().members.length, others.length + 1);
  await click(kit.button());
  t.assert.match(
    text("dialog .sri-dialog-note"),
    others.length === 1
      ? /: 1 other person is taken out of it, /v
      : /: 2 other people are taken out of it, /v,
  );
  await click("dialog [data-cancel]");
  await kit.deleted();
  await until(() => kit.project() === undefined);
  t.assert.deepStrictEqual(
    kit.asked,
    [...others, 11].map((account) => taking({project: id, account})),
  );
  t.assert.strictEqual(overlay.projects.has(id), false);
  t.assert.deepStrictEqual(
    [
      text(".sri-status"),
      $(".sri-status").classList.contains("sri-error"),
      text(".sri-title"),
    ],
    ["Half study is deleted, for everyone who was in it.", false, "Projects"],
  );
  t.assert.deepStrictEqual(kit.here(), {
    project: undefined,
    meetings: [],
    topics: [],
  });
});

test("a project that is not on Iliad's server is deleted on a second click, as it always was: the service is asked nothing about who is in it, and its topics stay, in no project", async (t) => {
  // The service is not reached, so the project is not put there.
  const asked = [];
  serviceSays = (request) => {
    asked.push([request.method, request.path]);
    return undefined;
  };

  t.after(() => {
    serviceSays = () => undefined;
  });
  const project = () =>
    store.read().projects.find((one) => one.title === "Kept apart");
  const topics = () =>
    store.read().questions.filter((one) => one.text === "Asked apart");
  t.after(async () => {
    for (const topic of topics()) {
      store.act({type: "delete-question", id: topic.id});
    }

    if (project()) {
      store.act({type: "delete-project", id: project().id});
    }

    await lookAgain();
  });
  store.act({type: "create-project", title: "Kept apart", description: ""});
  const {id} = project();
  store.act({
    type: "plan-meeting",
    projectId: id,
    questionId: null,
    title: "Apart, a meeting",
  });
  store.act({type: "ask", text: "Asked apart", detail: "", projectId: id});
  await lookAgain();
  await openProject("Kept apart");
  t.assert.deepStrictEqual([project().shared, project().left], [false, false]);
  const button = $('.sri-main [data-act="delete-project"]');
  t.assert.deepStrictEqual(
    [button.textContent.trim(), button.dataset.confirm, button.title],
    ["Delete", "Really delete?", ""],
  );
  // The first click asks, where the button stands; no dialog does.
  const steps = shareSteps.length;
  await click(button);
  t.assert.deepStrictEqual(
    [button.textContent.trim(), $("dialog"), project()?.title],
    ["Really delete?", null, "Kept apart"],
  );
  await click(button);
  await flush();
  await flush();
  t.assert.deepStrictEqual(
    [
      text(".sri-status"),
      $(".sri-status").classList.contains("sri-error"),
      text(".sri-title"),
    ],
    ["Project deleted.", false, "Projects"],
  );
  // The library deletes it, as it does any project of its own: its
  // meeting goes with it, and its topic stays, in no project.
  t.assert.deepStrictEqual(actionsSent.at(-1), {type: "delete-project", id});
  t.assert.strictEqual(project(), undefined);
  t.assert.deepStrictEqual(
    store.read().plans.filter((one) => one.projectId === id),
    [],
  );
  t.assert.deepStrictEqual(
    topics().map((one) => one.projectId),
    [null],
  );
  t.assert.deepStrictEqual(
    shareSteps
      .slice(steps)
      .filter(([step, which]) => which === id && step !== "begin"),
    [],
  );
  t.assert.deepStrictEqual(
    asked.filter(
      ([method, address]) => method === "PUT" || address.includes("/members/"),
    ),
    [],
  );
});

test("agents: who is signed in as you, what they see, and what the app does for them", async (t) => {
  // The same service the projects are on.
  const service = overlay;
  const signedIn = [
    {
      id: 7,
      agent: "Claude Code on a laptop",
      created: Date.now() / 1000 - 7200,
      last_used: Date.now() / 1000 - 60,
    },
    {
      id: 9,
      agent: "Claude on a server",
      created: Date.now() / 1000 - 90_000,
      last_used: Date.now() / 1000 - 4000,
    },
  ];
  serviceSays = (request) => {
    if (request.path === "/auth/agents") {
      return {status: 200, body: {agents: signedIn}};
    }

    const revoke = /^\/auth\/agents\/(?<id>\d+)\/revoke$/v.exec(request.path);
    if (revoke) {
      signedIn.splice(
        signedIn.findIndex((one) => one.id === Number(revoke.groups.id)),
        1,
      );
      return {status: 200, body: {agents: signedIn}};
    }

    return asAda(request);
  };

  t.after(() => {
    serviceSays = () => undefined;
  });
  const library = () => store.read();
  const settle = async () => {
    await wait(1500);
    await flush();
    await flush();
  };

  // The page says what an agent is, and lists those signed in as the
  // person; one is signed out.
  await click('.sri-nav-item[data-go="agents"]');
  await flush();
  t.assert.match(
    text(".sri-agents-about"),
    /^ An agent is an AI assistant, such as a Claude, that works in your Central Command for you from somewhere else, .* and from then on reads and changes the projects you are in, as you\. $/v,
  );
  t.assert.deepStrictEqual(
    $$(".sri-agent .sri-row-title").map((one) => one.textContent),
    ["Claude Code on a laptop", "Claude on a server"],
  );
  t.assert.match(text(".sri-agent .sri-row-meta"), /signed in .* last active/v);
  const out = $$('[data-act="agent-revoke"]')[1];
  await click(out);
  await click(out.isConnected ? out : $$('[data-act="agent-revoke"]')[1]);
  await flush();
  t.assert.deepStrictEqual(
    $$(".sri-agent .sri-row-title").map((one) => one.textContent),
    ["Claude Code on a laptop"],
  );

  // The projects are on the server in any case, for the people in them:
  // those only the person is in too. Nothing else is anyone's until the
  // person says so, and the page says what saying so adds.
  t.assert.strictEqual($('[data-change="agents-see"]').checked, false);
  t.assert.strictEqual($('[data-change="agents-act"]').disabled, true);
  t.assert.deepStrictEqual(library().agents, {
    see: false,
    act: false,
    approve: false,
    space: null,
    kept: [],
  });
  t.assert.strictEqual(
    $('[data-change="agents-see"]')
      .closest("label")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim(),
    "Everything in my Central Command, not only my projects",
  );
  t.assert.match(
    $$(".sri-agents-about")[1].textContent.replaceAll(/\s+/gv, " "),
    /^ Your projects are on Iliad's server \(the overlay service\) in any case, for the people in them\. With this, what is in no project is kept there too, for you and your agents and for nobody else: .* Switched off, that is taken off the server again; the projects stay\. $/v,
  );
  const projects = library().projects;
  const alone = projects.filter((project) => project.members.length <= 1);
  t.assert.ok(alone.length > 0);
  t.assert.ok(projects.length > alone.length);
  const onTheServer = () => {
    for (const project of projects) {
      const here = library().projects.find((one) => one.id === project.id);
      t.assert.deepStrictEqual(
        [here.title, here.shared, here.left, service.projects.has(project.id)],
        [project.title, true, false, true],
      );
    }
  };

  onTheServer();
  const places = () =>
    service.asked.filter(
      ([, method, address]) => method === "POST" && address === "/projects",
    ).length;
  const placesBefore = places();
  const tick = async (name, on) => {
    const box = $(`[data-change="${name}"]`);
    box.checked = on;
    box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await settle();
    await settle();
  };

  await tick("agents-see", true);
  const {space} = library().agents;
  t.assert.strictEqual(library().agents.see, true);
  t.assert.strictEqual(
    text(".sri-status"),
    "Your agents now see everything in your Central Command.",
  );
  // The library has its own place on the service, with what is in no
  // project. That is all that was put there: the projects were there, each
  // for the people in it, and none is noted as kept for agents alone.
  const kept = () =>
    service
      .request(11, "GET", `/projects/${space}`)
      .body.docs.filter((doc) => doc.body !== null);
  const kinds = new Set(kept().map((doc) => doc.kind));
  t.assert.ok(
    kinds.has("space") && kinds.has("question") && kinds.has("paper"),
  );
  t.assert.strictEqual(places(), placesBefore + 1);
  t.assert.deepStrictEqual(
    [...service.projects.get(space).members],
    [[11, "owner"]],
  );
  t.assert.deepStrictEqual(library().agents.kept, []);
  onTheServer();
  for (const project of alone) {
    t.assert.deepStrictEqual(
      [...service.projects.get(project.id).members],
      [[11, "owner"]],
    );
  }

  // An agent adds an event there; it is in the library at the next look.
  service.request(
    11,
    "POST",
    `/projects/${space}/docs`,
    {
      changes: [
        {
          kind: "event",
          id: "66666666-6666-4666-8666-666666666666",
          base: 0,
          body: {
            label: "From an agent",
            date: "2027-04-01",
            end: null,
            place: "",
            detail: "",
            dismissed: false,
          },
        },
      ],
    },
    "Claude Code on a laptop",
  );

  // And it asks the app for what only the app can do. While that is not
  // allowed, it is refused in words.
  const plan = library().plans.find(
    (one) => one.event === null && one.date !== null && one.time !== null,
  );
  t.assert.ok(plan, "a planned meeting with a day and a time");
  const ask = (id, what, args) =>
    service.request(
      11,
      "POST",
      `/projects/${space}/docs`,
      {
        changes: [
          {
            kind: "request",
            id,
            base: 0,
            body: {
              do: what,
              by: "Claude Code on a laptop",
              args,
              state: "asked",
              askedAt: new Date().toISOString(),
            },
          },
        ],
      },
      "Claude Code on a laptop",
    );
  const answered = (id) =>
    kept().find((doc) => doc.kind === "request" && doc.id === id).body;
  ask("r-refused", "calendar", {meeting: plan.id, what: "send"});
  const asked = calendarAsked.length;
  await tick("agents-see", true);
  t.assert.ok(library().events.some((one) => one.label === "From an agent"));
  t.assert.strictEqual(answered("r-refused").state, "refused");
  t.assert.match(answered("r-refused").result, /switched off/v);
  t.assert.strictEqual(calendarAsked.length, asked);

  // Allowed, the same request puts the meeting in the calendar, as the
  // button would, and the agent is told so.
  await tick("agents-act", true);
  t.assert.deepStrictEqual(
    [library().agents.see, library().agents.act],
    [true, true],
  );
  ask("r-calendar", "calendar", {meeting: plan.id, what: "send"});
  ask("r-unknown", "fly", {});
  ask("r-act", "act", {
    action: {
      type: "save-sprint",
      sprint: {label: "Asked for", start: "2027-01-04", end: "2027-01-08"},
    },
  });
  ask("r-own", "act", {action: {type: "agents", see: true, act: true}});
  ask("r-nothing", "calendar", {
    meeting: "77777777-7777-4777-8777-777777777777",
    what: "send",
  });
  await tick("agents-act", true);
  t.assert.deepStrictEqual(
    [answered("r-calendar").state, answered("r-calendar").result],
    ["done", "In Google Calendar. Google tells those invited."],
  );
  t.assert.strictEqual(calendarAsked.at(-1)[0], "save");
  t.assert.strictEqual(
    library().plans.find((one) => one.id === plan.id).event.id,
    "event1",
  );
  t.assert.strictEqual(answered("r-unknown").state, "refused");
  t.assert.match(
    answered("r-unknown").result,
    /does not know the request "fly"/v,
  );
  t.assert.strictEqual(answered("r-act").state, "done");
  t.assert.strictEqual(library().schedule.sprint.label, "Asked for");
  t.assert.strictEqual(answered("r-own").state, "refused");
  t.assert.deepStrictEqual(
    [answered("r-nothing").state, answered("r-nothing").result],
    ["failed", "No such meeting in this library."],
  );
  // The page says what was asked and how it went, and by which agent.
  await click('.sri-nav-item[data-go="agents"]');
  t.assert.match(text(".sri-main"), /What they asked this app to do 6/v);
  t.assert.match(
    text(".sri-main"),
    /calendar .*Claude Code on a laptop · .* · done: In Google Calendar/v,
  );
  // A file an agent put on the service becomes an artifact, with what the
  // agent said about it.
  zulipSays = (script) =>
    script.startsWith("(async function zulipToken") ? "a-token" : undefined;
  t.after(() => {
    zulipSays = () => undefined;
  });
  ask("r-file", "add-artifact", {
    upload: "upload-1",
    fileName: "From an agent.md",
    title: "The agent's notes",
    kind: "context",
    tags: ["agent"],
  });
  // And the review of a research meeting's shared notes is done as asked:
  // a passage kept, and, since the person has ticked that an agent may say
  // yes for them, the approval under the person's name through the agent,
  // and the saving.
  await tick("agents-approve", true);
  const calls = meetingCalls.length;
  ask("r-keep", "held", {meeting: meetingNotes.id, what: "keep", passage: 1});
  ask("r-approve", "held", {meeting: meetingNotes.id, what: "approve"});
  ask("r-drive", "held", {meeting: meetingNotes.id, what: "drive"});
  await tick("agents-act", true);
  t.assert.match(answered("r-file").result, /Added as an artifact/v);
  const added = library().papers.find(
    (one) => one.title === "The agent's notes",
  );
  t.assert.deepStrictEqual(
    [added.kind, added.tags, added.ofAnswer],
    ["context", ["agent"], false],
  );
  const reviewed = meetingCalls
    .slice(calls)
    .filter(([kind]) => kind !== "notes");
  t.assert.deepStrictEqual(
    reviewed.map(([kind, , , more]) => [kind, more]),
    [
      ["censor", {flag: 1, removed: false}],
      ["approve", "Ada Park, through their agent Claude Code on a laptop"],
      ["publish", "drive"],
    ],
  );
  t.assert.strictEqual(
    answered("r-approve").result,
    "Approved; the review is recorded as by Ada Park, through their agent Claude Code on a laptop.",
  );
  t.assert.match(answered("r-drive").result, /^Saved to Drive: https:/v);
  // The calendar is undone, for the tests after this one.
  ask("r-cancel", "calendar", {meeting: plan.id, what: "cancel"});
  await tick("agents-act", true);
  t.assert.strictEqual(answered("r-cancel").state, "done");
  t.assert.strictEqual(
    library().plans.find((one) => one.id === plan.id).event,
    null,
  );

  // The library's own place is no project. Where the service lists it no
  // more, it is only let go of: nothing of the library leaves this
  // computer with it, as a project's meetings and topics would, and the
  // page says nothing of a project being gone.
  const place = service.projects.get(space);
  const holds = () => {
    const {projects, plans, questions, answers, papers, events, agents} =
      library();
    return JSON.stringify([
      projects.map((one) => one.id),
      plans.length,
      questions.length,
      answers.length,
      papers.length,
      events.length,
      agents,
    ]);
  };

  const held = holds();
  const steps = shareSteps.length;
  $(".sri-status").textContent = "";
  service.projects.delete(space);
  await byItself("syncShared");
  await until(() =>
    shareSteps
      .slice(steps)
      .some(([step, id]) => step === "end" && id === space),
  );
  t.assert.deepStrictEqual(
    shareSteps.slice(steps).filter(([, id]) => id === space),
    [["end", space]],
  );
  t.assert.deepStrictEqual(
    shareSteps.slice(steps).filter(([step]) => step === "gone"),
    [],
  );
  t.assert.strictEqual(holds(), held);
  t.assert.strictEqual(library().agents.space, space);
  t.assert.doesNotMatch(text(".sri-status"), /no longer yours|gone from here/v);
  // (There again, it is taken up again.)
  service.projects.set(space, place);
  await byItself("syncShared");
  await until(() =>
    shareSteps
      .slice(steps)
      .some(([step, id]) => step === "pulled" && id === space),
  );
  t.assert.deepStrictEqual(
    shareSteps
      .slice(steps)
      .filter(([step, id]) => id === space && step !== "pulled")
      .map(([step]) => step),
    ["end", "begin"],
  );
  t.assert.strictEqual(holds(), held);

  // Seeing switched off: the library's place is gone from the service.
  // The projects stay there, those only the person is in too: they are
  // kept there whatever agents may see. What is here stays as it was.
  await tick("agents-see", false);
  t.assert.deepStrictEqual(
    [library().agents.see, library().agents.act],
    [false, false],
  );
  t.assert.ok(!service.projects.has(space));
  onTheServer();
  t.assert.strictEqual(places(), placesBefore + 1);
  t.assert.strictEqual(
    text(".sri-status"),
    "Taken off the server again: your agents see only the projects you are in.",
  );
});

test("SRI is the library of whoever is signed in to Zulip, and nobody's when signed out", async (t) => {
  const look = async () => {
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
    await flush();
    await flush();
  };

  t.after(() => {
    meSays = () => undefined;
  });
  const hers = store.read().projects.map((project) => project.title);
  t.assert.ok(hers.length > 0);

  // Zulip says who is signed in: Ada, whose library this has been all
  // along. It is hers from now on, with everything in it.
  meSays = () => ({id: 11});
  await look();
  t.assert.deepStrictEqual(accountsTold, [11]);
  t.assert.match(store.where(), /accounts[\/\\]11$/v);
  t.assert.deepStrictEqual(
    store.read().projects.map((project) => project.title),
    hers,
  );
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.strictEqual($$(".sri-main .sri-row").length, hers.length);
  // Asked again at the next look, nothing is told twice.
  await look();
  t.assert.deepStrictEqual(accountsTold, [11]);

  // Signed out of Zulip, SRI shows nothing of anyone's, and nothing can be
  // added to it.
  meSays = () => ({signedOut: true});
  await look();
  t.assert.deepStrictEqual(accountsTold, [11, null]);
  t.assert.strictEqual(text(".sri-title"), "Signed out");
  t.assert.strictEqual(
    text(".sri-signed-out"),
    " Nobody is signed in to Zulip. Central Command shows the topics, projects and meetings of whoever is signed in there: sign in on the Zulip side, and yours are here again. ",
  );
  t.assert.strictEqual($$(".sri-nav-item").length, 0);
  t.assert.doesNotMatch(text(".sri-main"), new RegExp(hers[0], "v"));
  t.assert.deepStrictEqual(store.read().projects, []);
  t.assert.throws(
    () =>
      store.act({type: "create-project", title: "Nobody's", description: ""}),
    /Nobody is signed in to Zulip/v,
  );
  // With no Zulip page to ask, it stays as it was: signed out.
  meSays = () => undefined;
  await look();
  t.assert.strictEqual(text(".sri-title"), "Signed out");

  // Someone else signs in: a library of their own, which starts with the
  // overview and none of Ada's things.
  meSays = () => ({id: 12});
  await look();
  t.assert.deepStrictEqual(accountsTold, [11, null, 12]);
  t.assert.strictEqual(text(".sri-title"), "Overview");
  t.assert.deepStrictEqual(store.read().projects, []);
  // With nothing in it, each part of the overview says so, and nothing
  // else waits but the meetings to look at.
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-empty").map((empty) =>
      empty.textContent.replaceAll(/\s+/gv, " ").trim(),
    ),
    [
      "Nothing to do. A to-do of a project that is yours, or nobody's yet, shows up here.",
      "No meeting is planned and no event is coming up.",
      "No projects yet. A project holds the topics, meetings, to-dos and artifacts that belong together.",
    ],
  );
  t.assert.deepStrictEqual(alsoWaiting(), [
    ["3 meetings to look at", "meetings"],
  ]);
  // A library that was just made has no sprint of its own and no event:
  // the bar counts down to the end of the month all the same, and the
  // Meetings page says what can be planned.
  t.assert.strictEqual(store.read().schedule.sprint, null);
  t.assert.strictEqual($(".app-notice"), null);
  const month = new Date().toLocaleDateString("en", {month: "long"});
  const counted = new RegExp(
    `^(?:\\d+ days?(?: \\(\\d+ weeks?(?: and \\d+ days?)?\\))? left until the end|Last day) of the ${month} sprint$`,
    "v",
  );
  t.assert.match(text(".app-sprint-text"), counted);
  await click('.sri-nav-item[data-go="meetings"]');
  t.assert.match(
    text(".sri-planned .sri-plans-none"),
    /^ Nothing is coming up\. A meeting is planned in a project, about its topics: from here, from the project or from a topic\. A retreat, a deadline or a talk is added with New event\. $/v,
  );
  t.assert.strictEqual($(".sri-planned .sri-plans"), null);
  t.assert.match(text(".sri-sprint .sri-timeline-text"), counted);
  t.assert.doesNotMatch(text(".sri-sprint"), /No sprint is set/v);
  t.assert.strictEqual($(".sri-past"), null);
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Noor's own");
  await submit("dialog form");
  t.assert.deepStrictEqual(
    store.read().projects.map((project) => project.title),
    ["Noor's own"],
  );

  // A third account has nothing of its own. Its overview says that there
  // are other libraries on this computer, whose and how much they hold,
  // so that what someone made under another account is found again; a
  // copy of one can be taken, and the other stays as it is.
  meSays = () => ({id: 13});
  await look();
  t.assert.strictEqual(text(".sri-title"), "Overview");
  t.assert.match(
    text(".sri-other-libraries"),
    /Looking for your projects\? Central Command keeps a library for each Zulip account, and the account signed in now has nothing in its own yet\. This computer has other libraries with things in them\. Nothing was deleted/v,
  );
  // It stands above everything else on the overview.
  t.assert.strictEqual(
    $(".sri-other-libraries").nextElementSibling,
    $("section.sri-todos"),
  );
  const offered = $$(".sri-other-libraries .sri-row").map((row) =>
    row.textContent.replaceAll(/\s+/gv, " ").trim(),
  );
  t.assert.strictEqual(offered.length, 2);
  // (Noor's says nothing of whose it is: Zulip was not asked who is who
  // while she was signed in. It is named by its account's number.)
  t.assert.match(offered[0], /^The library of Zulip account 12 1 project · /v);
  t.assert.match(
    offered[1],
    new RegExp(
      `^The library of Ada Park ${hers.length} projects · .* Use a copy for this account$`,
      "v",
    ),
  );
  await click(
    $$(".sri-other-libraries .sri-row")[1].querySelector(
      '[data-act="adopt-library"]',
    ),
  );
  await flush();
  t.assert.match(store.where(), /accounts[\/\\]13$/v);
  t.assert.deepStrictEqual(
    store.read().projects.map((project) => project.title),
    hers,
  );
  t.assert.match(text(".sri-status"), /now has a copy of that library/v);
  t.assert.strictEqual($(".sri-other-libraries"), null);
  // With something in its library, nothing is offered any more.
  await look();
  t.assert.strictEqual($(".sri-other-libraries"), null);

  // Ada back, her things are as she left them, and Noor's are not among
  // them.
  meSays = () => ({id: 11});
  await look();
  t.assert.strictEqual(text(".sri-title"), "Overview");
  t.assert.deepStrictEqual(
    store.read().projects.map((project) => project.title),
    hers,
  );
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.doesNotMatch(text(".sri-main"), /Noor's own/v);
});

// ------------------------------------------------ what follows a meeting

// The meeting that was held, which the tests below are about: its id once
// the first of them has planned it, and how it is in the store.
const followed = {id: ""};
const followedPlan = () =>
  store.read().plans.find((one) => one.id === followed.id);
// Its page, opened from the Meetings page.
const openFollowed = async () => {
  await click('.sri-nav-item[data-go="meetings"]');
  await click(`[data-act="show-plan"][data-id="${followed.id}"]`);
  await flush();
};

// Notes typed into the box on that page, and Muse asked to draft from them.
const draftFrom = async (notes) => {
  if ($(".sri-follow-source-choice").value !== "paste") {
    await change(".sri-follow-source-choice", "paste");
  }

  fill(".sri-follow-notes", notes);
  await click('.sri-follow [data-act="follow-draft"]');
};

// A card of the draft by its words: in the store, and its row on the page.
const followCard = (words) =>
  followedPlan().follow.cards.find((one) => one.text === words);
const followRow = (words) =>
  $$(".sri-follow-card").find(
    (row) => row.querySelector(".sri-follow-text")?.textContent === words,
  );
const squashed = (element) =>
  element.textContent.replaceAll(/\s+/gv, " ").trim();
// The cards as the page shows them: whether each is decided, what kind it
// is, the question it is about, what it says, what goes with that (whose a
// to-do is, when a meeting is), the words of the notes it rests on, and
// what can be done about it or was.
const followShown = () =>
  $$(".sri-follow-card").map((row) => {
    const part = (selector) => {
      const found = row.querySelector(`.sri-follow-what ${selector}`);
      return found ? squashed(found) : null;
    };

    return [
      row.dataset.state,
      row.dataset.kind,
      squashed(row.querySelector(".sri-kind")),
      part(".sri-follow-about"),
      part(".sri-follow-text"),
      part(".sri-row-meta:not(.sri-follow-about)"),
      part(".sri-follow-source"),
      [...row.querySelector(".sri-follow-actions").children].map((one) =>
        squashed(one),
      ),
    ];
  });
// A button of a card's row is pressed.
const followPress = async (words, act) => {
  await click(followRow(words).querySelector(`[data-act="${act}"]`));
};

// A day as a card of a follow-up meeting shows it.
const fullDay = (year, month, day) =>
  new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
// What saying yes can have made, counted.
const followMade = () => {
  const library = store.read();
  return [
    library.projects.reduce((sum, one) => sum + one.tasks.length, 0),
    library.answers.length,
    library.plans.length,
  ];
};

const notApproved =
  "The notes of that meeting are not approved yet. Approve its shared notes on the meeting's own page first, or paste notes here.";

test("a meeting that was held has a place for what follows from it, which Muse is asked to draft", async (t) => {
  const library = () => store.read();
  const project = library().projects.find((one) =>
    one.title.startsWith("Probe study"),
  );
  const [every, seed] = library().questions.filter(
    (one) => one.projectId === project.id,
  );
  t.assert.deepStrictEqual(
    [every.text, seed.text],
    ["Every width?", "Is seed 3 special?"],
  );
  const noor = library().people.find((one) => one.name === "Noor Haddad");
  t.after(() => {
    museSays = () => undefined;
  });

  // What is run in the Zulip page to ask Muse: the overlay's own relay to
  // Muse, with the overlay's sign-in. With no relay, or not signed in to
  // the overlay service, it says so.
  const page = globalThis;
  const ask = {method: "POST", path: "/follow-up", body: {version: 1}};
  t.assert.deepStrictEqual(await zulipMuse(ask), {status: -1, body: undefined});
  page.__zulipOverlay = {state: {token: "tok"}};
  t.assert.deepStrictEqual(await zulipMuse(ask), {status: -1, body: undefined});
  const relayed = [];
  page.zulip_overlay = {
    async muse(...asked) {
      relayed.push(asked);
      return {status: 202, body: {id: "r1", status: "queued"}};
    },
  };
  t.assert.deepStrictEqual(await zulipMuse(ask), {
    status: 202,
    body: {id: "r1", status: "queued"},
  });
  await zulipMuse({method: "GET", path: "/requests/r1", body: null});
  t.assert.deepStrictEqual(relayed, [
    ["POST", "/follow-up", {version: 1}, "tok"],
    ["GET", "/requests/r1", undefined, "tok"],
  ]);
  page.__zulipOverlay = {state: {}};
  t.assert.deepStrictEqual(await zulipMuse(ask), {status: -1, body: undefined});
  t.assert.strictEqual(relayed.length, 2);
  delete page.__zulipOverlay;
  delete page.zulip_overlay;

  // The notes Muse can be given to read for a meeting: those of the
  // research meetings with a transcript that are kept here, the nearest to
  // the meeting's day first and no more than eight, and last what is typed
  // in by hand. A meeting that is not research, or whose notes are not
  // there, is not among them.
  const kept = (name, day, more = {}) => ({
    id: `records/${name}/transcripts/1`,
    title: `Call ${name}`,
    // Noon where the test runs, so that its day is the same there.
    start: new Date(`${day}T12:00:00`).toISOString(),
    status: "prepared",
    participants: [],
    research: {value: true, by: "model", reason: ""},
    problem: "",
    ...more,
  });
  const meetings = [
    kept("far", "2026-10-20"),
    kept("d", "2026-11-02"),
    kept("f", "2026-10-31"),
    kept("b", "2026-11-04", {status: "published"}),
    kept("not", "2026-11-05", {research: {value: false, by: "person"}}),
    kept("unknown", "2026-11-05", {research: unknown}),
    kept("preparing", "2026-11-05", {status: "preparing"}),
    kept("failed", "2026-11-05", {status: "preparation_failed"}),
    kept("skipped", "2026-11-05", {status: "skipped"}),
    kept("a", "2026-11-05"),
    kept("i", "2026-11-13"),
    kept("c", "2026-11-07"),
    kept("e", "2026-11-09"),
    kept("h", "2026-10-29"),
    kept("g", "2026-11-11"),
  ];
  const onTheFifth = {date: "2026-11-05"};
  const typedIn = {id: "paste", label: "Notes typed or pasted here"};
  const nearest = [
    ["a", 11, 5],
    ["b", 11, 4],
    ["c", 11, 7],
    ["d", 11, 2],
    ["e", 11, 9],
    ["f", 10, 31],
    ["g", 11, 11],
    ["h", 10, 29],
  ].map(([name, month, day]) => ({
    id: `records/${name}/transcripts/1`,
    label: `The approved notes of Call ${name} (${shortDay(2026, month, day)})`,
  }));
  t.assert.deepStrictEqual(
    followSources({meetings: {state: "ready", meetings}}, onTheFifth),
    [...nearest, typedIn],
  );
  // Until the meetings are known, or with none of them, the notes are typed.
  for (const none of [
    undefined,
    {state: "error", message: "No"},
    {state: "ready", meetings: []},
  ]) {
    t.assert.deepStrictEqual(followSources({meetings: none}, onTheFifth), [
      typedIn,
    ]);
  }

  // A meeting with no day yet is taken to be about now.
  const today = toDay(new Date());
  const lately = [
    kept("old", toDay(addDays(new Date(), -40))),
    kept("now", today),
  ];
  t.assert.deepStrictEqual(
    followSources(
      {meetings: {state: "ready", meetings: lately}},
      {date: null},
    ).map((one) => one.id),
    ["records/now/transcripts/1", "records/old/transcripts/1", "paste"],
  );

  // A meeting of the project about its two questions, led by Noor, which
  // was held; for now no meeting with a transcript is research.
  for (const meeting of meetingList) {
    meeting.research = unknown;
  }

  store.act({
    type: "plan-meeting",
    projectId: project.id,
    questionId: every.id,
    title: "Seeds",
  });
  followed.id = library().plans.at(-1).id;
  const {id} = followed;
  store.act({type: "plan-question", id, questionId: seed.id, on: true});
  store.act({
    type: "save-plan",
    id,
    title: "Seeds",
    date: "2026-11-05",
    time: "14:00",
    minutes: 30,
    zone: "Europe/Amsterdam",
  });
  store.act({type: "plan-person", id, name: "Noor Haddad"});
  store.act({type: "plan-role", id, personId: noor.id, role: "Lead"});
  store.act({
    type: "plan-item",
    id,
    questionId: every.id,
    goal: "Agree on the widths.",
    success: "A list of three widths.",
    ownerId: noor.id,
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();

  // While it is only planned, its page says nothing of what follows from
  // it; nor does another meeting's that was not held.
  await openFollowed();
  t.assert.strictEqual(text(".sri-title"), "Seeds");
  t.assert.strictEqual($(".sri-follow"), null);
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-heading").map((heading) => heading.textContent),
    ["Agenda", "To-dos", "To read beforehand", "Google Calendar"],
  );

  // Held, it has its record and "After the meeting" between its agenda and
  // its to-dos.
  await click('[data-act="plan-held"]');
  await flush();
  t.assert.strictEqual(followedPlan().held, true);
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-heading").map((heading) => heading.textContent),
    [
      "Agenda",
      "Record",
      "After the meeting",
      "To-dos",
      "To read beforehand",
      "Google Calendar",
    ],
  );
  t.assert.strictEqual(
    $("section.sri-plan-agenda").nextElementSibling,
    $("section.sri-plan-record"),
  );
  t.assert.strictEqual(
    $("section.sri-plan-record").nextElementSibling,
    $("section.sri-follow"),
  );
  t.assert.strictEqual(
    $("section.sri-follow").nextElementSibling,
    $("section.sri-plan-todos"),
  );
  // With nothing drafted it says that it waits for proposals and whose
  // agent makes them (the meeting is whoever planned it: here Ada, as whom
  // the store was asked), what Muse would draft from notes, and what is
  // sent to it for that. Its head says what it waits for; there are no
  // cards.
  t.assert.strictEqual(followedPlan().follow, null);
  t.assert.strictEqual(followedPlan().ownerId, library().me);
  t.assert.strictEqual(
    text(".sri-follow-lede"),
    " Waiting for proposals. Once the meeting's transcript is there, the agent of whoever the meeting is (Ada Park) reads it and proposes here what follows: new to-dos with whose they are and their day, where each earlier to-do stands, the decisions, and a summary. You say yes or no to each. Muse can also draft from notes you choose here; those notes, this meeting's agenda and the names of the project's people and topics are then sent to Muse's service. ",
  );
  t.assert.deepStrictEqual(
    [
      $$(".sri-follow .sri-count").length,
      $(".sri-follow .sri-section-head .sri-follow-state").dataset.state,
      text(".sri-follow-state"),
    ],
    [1, "waiting", "Waiting for the transcript"],
  );
  t.assert.strictEqual($(".sri-follow-cards"), null);
  t.assert.strictEqual($(".sri-follow-again"), null);
  t.assert.strictEqual($('[data-act="follow-all"]'), null);
  t.assert.strictEqual($('[data-act="follow-clear"]'), null);
  // With no research meeting kept here, the notes are typed or pasted in.
  const choice = () => $(".sri-follow-source-choice");
  t.assert.strictEqual(choice().dataset.change, "follow-source");
  t.assert.deepStrictEqual(
    [...choice().options].map((option) => [
      option.value,
      option.textContent.trim(),
    ]),
    [["paste", "Notes typed or pasted here"]],
  );
  t.assert.strictEqual(choice().value, "paste");
  t.assert.notStrictEqual($("textarea.sri-follow-notes"), null);
  t.assert.strictEqual($(".sri-follow-notes").value, "");
  const draft = () => $('.sri-follow [data-act="follow-draft"]');
  t.assert.deepStrictEqual(
    [draft().textContent.trim(), draft().dataset.id, draft().disabled],
    ["Draft the follow-up", id, false],
  );
  t.assert.strictEqual(text(".sri-follow-busy"), "");

  // With no notes, Muse is not asked.
  const asked = museAsked.length;
  await click(draft());
  t.assert.strictEqual(
    text(".sri-status"),
    "Type or paste the notes of the meeting into the box first.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  await draftFrom("  \n ");
  t.assert.strictEqual(
    text(".sri-status"),
    "Type or paste the notes of the meeting into the box first.",
  );
  t.assert.strictEqual(museAsked.length, asked);

  // Not held after all, the place for what follows is gone again.
  await click('[data-act="plan-unheld"]');
  await flush();
  t.assert.strictEqual($(".sri-follow"), null);
  await click('[data-act="plan-held"]');
  await flush();
  t.assert.notStrictEqual($(".sri-follow"), null);

  // The meeting that is planned and was not held has no such place.
  const ahead = library().plans.find((one) => !one.held);
  await click('.sri-nav-item[data-go="meetings"]');
  await click(`[data-act="show-plan"][data-id="${ahead.id}"]`);
  await flush();
  t.assert.strictEqual(text(".sri-title"), ahead.title);
  t.assert.strictEqual($(".sri-follow"), null);
  t.assert.strictEqual($('[data-act="follow-draft"]'), null);
});

test("Muse says why it drafts nothing, and then nothing is put on the meeting", async (t) => {
  t.after(() => {
    museSays = () => undefined;
  });
  const notes = "Ada: we rerun 32, 64 and 128.\nNoor: I will do it.";
  const before = JSON.stringify(store.read());
  await openFollowed();

  // Each way of not getting an answer is said in words; the meeting has no
  // draft afterwards and Muse can be asked again.
  const why = [
    // No Zulip page of the organization is open to ask through.
    [
      () => undefined,
      "open the organization in the Zulip tab and sign in there",
    ],
    [
      () => "nonsense",
      "open the organization in the Zulip tab and sign in there",
    ],
    [
      () => ({status: -2, body: undefined}),
      "open the organization in the Zulip tab and sign in there",
    ],
    // The overlay is not signed in to its service.
    [
      () => ({status: -1, body: undefined}),
      "the app is not signed in to the overlay service yet",
    ],
    // It is, and Muse's service does not take the sign-in: that is not
    // said as not being signed in.
    [
      () => ({status: 401, body: {detail: "Token expired"}}),
      "Muse did not accept the app's sign-in to the overlay service: reload the organization in the Zulip tab and try again",
    ],
    // Nothing answers.
    [() => ({status: 0, body: undefined}), "Muse cannot be reached"],
    [
      () => {
        throw new Error("The page went away");
      },
      "Muse cannot be reached",
    ],
    // A Muse from before it drafted follow-ups.
    [
      () => ({status: 404, body: {detail: "Not Found"}}),
      "Muse's service does not draft follow-ups yet",
    ],
    [
      () => ({status: 405, body: {detail: "Method Not Allowed"}}),
      "Muse's service does not draft follow-ups yet",
    ],
    // Anything else it refuses, in its own words where it has any: Muse's
    // in `error`, those of a relay on the way in `detail`.
    [
      () => ({status: 413, body: {error: "The notes are too long for Muse"}}),
      "The notes are too long for Muse",
    ],
    [
      () => ({
        status: 422,
        body: {error: "No agenda was sent", detail: "Unprocessable"},
      }),
      "No agenda was sent",
    ],
    [
      () => ({
        status: 429,
        body: {detail: "Too many requests; try in a minute"},
      }),
      "Too many requests; try in a minute",
    ],
    [
      () => ({status: 500, body: "Internal Server Error"}),
      "Muse refused (500)",
    ],
    // It took the request and could not do it.
    [
      () => ({
        status: 200,
        body: {
          status: "failed",
          detail: "The notes say nothing of this meeting",
        },
      }),
      "The notes say nothing of this meeting",
    ],
    [
      () => ({status: 200, body: {status: "failed"}}),
      "Muse could not draft it; ask again",
    ],
    // What it had drafted was kept too long ago to be fetched.
    [
      () => ({status: 200, body: {status: "expired"}}),
      "Muse could not draft it; ask again",
    ],
    // What it answers is not an answer.
    [
      () => ({status: 200, body: {cards: []}}),
      "Muse's answer could not be read",
    ],
    [() => ({status: 200, body: "done"}), "Muse's answer could not be read"],
  ];
  // A test build is signed in to the test copy of the overlay service,
  // which Muse's service does not know: that is what it says then.
  t.assert.match(
    museSignInRefused(true),
    /^Muse does not take the sign-in of a test build, which is to the test copy of the overlay service: /v,
  );
  t.assert.strictEqual(
    museSignInRefused(false),
    why.find(([says]) => says()?.status === 401)[1],
  );
  for (const [says, words] of why) {
    museSays = says;
    const asked = museAsked.length;
    $(".sri-status").textContent = "";
    // eslint-disable-next-line no-await-in-loop
    await draftFrom(notes);
    t.assert.strictEqual(text(".sri-status"), `Not drafted: ${words}.`, words);
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      true,
    );
    // It was asked once, for a follow-up, with the notes.
    t.assert.strictEqual(museAsked.length, asked + 1);
    t.assert.deepStrictEqual(
      [
        museAsked.at(-1).method,
        museAsked.at(-1).path,
        museAsked.at(-1).body.notes,
      ],
      ["POST", "/follow-up", notes],
    );
    t.assert.strictEqual(followedPlan().follow, null);
    t.assert.strictEqual($(".sri-follow-cards"), null);
    t.assert.strictEqual(
      $('.sri-follow [data-act="follow-draft"]').disabled,
      false,
    );
    t.assert.strictEqual(text(".sri-follow-busy"), "");
  }

  // It read the notes and has nothing to propose, or nothing that can be
  // done here: that is said, as no failure, and there is no draft.
  for (const cards of [
    undefined,
    [],
    ["not a card", {kind: "outcome", question: "no-such", text: "Nowhere"}],
  ]) {
    museSays = () => ({status: 200, body: {status: "done", cards}});
    // eslint-disable-next-line no-await-in-loop
    await draftFrom(notes);
    t.assert.strictEqual(
      text(".sri-status"),
      "Muse found nothing in those notes to propose for this meeting.",
    );
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      false,
    );
    t.assert.strictEqual(followedPlan().follow, null);
    t.assert.strictEqual($(".sri-follow-cards"), null);
  }

  // Nothing at all was changed by any of it.
  t.assert.strictEqual(JSON.stringify(store.read()), before);
});

test("what Muse proposes after a meeting is shown as cards, and nothing is done by the draft", async (t) => {
  const library = () => store.read();
  const project = library().projects.find((one) =>
    one.title.startsWith("Probe study"),
  );
  const [every, seed] = library().questions.filter(
    (one) => one.projectId === project.id,
  );
  const {id} = followed;
  t.after(() => {
    museSays = () => undefined;
  });
  await openFollowed();
  const made = followMade();
  const asked = museAsked.length;

  // Muse answers at once: something agreed, two to-dos (one for someone
  // the app does not know), an answer, a meeting to follow and a summary;
  // and two things that are no cards.
  museSays = () => ({
    status: 200,
    body: {
      status: "done",
      cards: [
        {
          kind: "outcome",
          question: every.id,
          text: "Rerun 32, 64 and 128.",
          source: "we rerun 32, 64 and 128",
        },
        {
          kind: "todo",
          text: "Rerun the sweep",
          owner: "noor haddad",
          source: "Noor: I will do it.",
        },
        "not a card",
        {kind: "todo", text: "Book a room", owner: "Someone Else"},
        {kind: "answer", question: seed.id, text: "Yes, it is."},
        {kind: "outcome", question: seed.id.replace(/^./v, "x"), text: "Lost"},
        {
          kind: "meeting",
          title: "Seeds, the rerun",
          date: "2027-02-02",
          time: "10:00",
          questions: [seed.id],
          people: [
            {name: "Noor Haddad", role: "Lead"},
            {name: "Ada Park", role: ""},
          ],
        },
        {kind: "post", text: "**After the meeting**\n- Rerun three widths."},
      ],
    },
  });
  await draftFrom(
    "\n  Ada: we rerun 32, 64 and 128.\nNoor: I will do it. (As agreed)(twice)\n\n",
  );

  // What Muse was sent, once: the meeting as it was planned, with the ids
  // of its questions, the notes, and who and what it may name.
  t.assert.strictEqual(museAsked.length, asked + 1);
  t.assert.deepStrictEqual(museAsked.at(-1), {
    method: "POST",
    path: "/follow-up",
    body: {
      version: 1,
      today: toDay(new Date()),
      meeting: {
        title: "Seeds",
        project: project.title,
        date: "2026-11-05",
        time: "14:00",
        zone: "Europe/Amsterdam",
        lead: "Noor Haddad",
        people: [
          {name: "Ada Park", role: ""},
          {name: "Noor Haddad", role: "Lead"},
        ],
        agenda: [
          {
            id: every.id,
            question: "Every width?",
            goal: "Agree on the widths.",
            success: "A list of three widths.",
            owner: "Noor Haddad",
            agreed: "",
          },
          {
            id: seed.id,
            question: "Is seed 3 special?",
            goal: "",
            success: "",
            owner: "",
            agreed: "",
          },
        ],
      },
      notes:
        "Ada: we rerun 32, 64 and 128.\nNoor: I will do it. (As agreed)(twice)",
      people: ["Ada Park", "Noor Haddad"],
      questions: [
        {id: every.id, text: "Every width?"},
        {id: seed.id, text: "Is seed 3 special?"},
      ],
      // What the project is committed to and has not done, each to-do with
      // whose it is, its day and where it stands: a proposal may say where
      // one of them stands after the meeting. None came out of a meeting
      // before this one in a series, and no meeting of a series is next.
      commitments: [
        ["Write up the widths", "Ada Park"],
        ["Tidy the notebook", ""],
        ["Check the seeds", "Noor Haddad"],
        // (Added on the project's page, where the day of the project's
        // next meeting was offered and left.)
        ["Shared step", "", "2027-01-19"],
        ["Noor's step", "Ada Park"],
      ].map(([words, owner, due = null]) => ({
        id: project.tasks.find((step) => step.text === words).id,
        text: words,
        owner,
        due,
        status: "open",
        fromLast: false,
      })),
      nextMeeting: null,
    },
  });
  t.assert.deepStrictEqual(
    museAsked.at(-1).body.commitments.map((one) => one.id),
    project.tasks.filter((step) => !step.done).map((step) => step.id),
  );

  // The cards are on the meeting, asked for by whoever is signed in, from
  // the notes that were typed; the page says how many and that nothing is
  // changed yet.
  t.assert.strictEqual(
    text(".sri-status"),
    "Muse proposes 6 things. Nothing is changed until you say yes.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  const {follow} = followedPlan();
  t.assert.deepStrictEqual(
    [follow.by, follow.from],
    ["Ada Park", "notes typed in by hand"],
  );
  t.assert.deepStrictEqual(
    follow.cards.map((card) => [card.kind, card.state, card.text, card.owner]),
    [
      ["outcome", "proposed", "Rerun 32, 64 and 128.", ""],
      ["todo", "proposed", "Rerun the sweep", "Noor Haddad"],
      ["todo", "proposed", "Book a room", "Someone Else"],
      ["answer", "proposed", "Yes, it is.", ""],
      ["meeting", "proposed", "Seeds, the rerun", ""],
      ["post", "proposed", "**After the meeting**\n- Rerun three widths.", ""],
    ],
  );
  // Nothing else is: no to-do, no answer, no meeting, nothing agreed.
  t.assert.deepStrictEqual(followMade(), made);
  t.assert.deepStrictEqual(
    followedPlan().items.map((item) => item.outcome),
    ["", ""],
  );

  // The page: that a model drafted it, from what and asked for by whom,
  // that it is a model's reading, how many are open, and all of them at
  // once. That it is there has not been said in the meeting's thread.
  t.assert.strictEqual(follow.announced, false);
  t.assert.strictEqual(
    text(".sri-follow-lede").trim(),
    "Drafted by a model from notes typed in by hand, asked for by Ada Park, today. It is a model's reading: nothing below is done until someone says yes to it.",
  );
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 6 open");
  t.assert.strictEqual($(".sri-follow-state").dataset.state, "drafted");
  t.assert.strictEqual(text('[data-act="follow-all"]').trim(), "Accept all 6");
  // Each card: its kind in words, what it would do (the question it is
  // about above it, whose a to-do is, when a meeting is, about what and
  // with whom), the words of the notes it rests on, and yes, edit or no.
  const open = ["Yes", "Edit", "No"];
  t.assert.strictEqual($(".sri-follow-cards").tagName, "UL");
  t.assert.deepStrictEqual(followShown(), [
    [
      "proposed",
      "outcome",
      "Agreed",
      "Every width?",
      "Rerun 32, 64 and 128.",
      null,
      "From the notes: “we rerun 32, 64 and 128”",
      open,
    ],
    [
      "proposed",
      "todo",
      "To-do",
      null,
      "Rerun the sweep",
      "Noor Haddad",
      "From the notes: “Noor: I will do it.”",
      open,
    ],
    [
      "proposed",
      "todo",
      "To-do",
      null,
      "Book a room",
      "Someone Else (not someone the app knows: it would be nobody's)",
      null,
      open,
    ],
    [
      "proposed",
      "answer",
      "Answer",
      "Is seed 3 special?",
      "Yes, it is.",
      null,
      null,
      open,
    ],
    [
      "proposed",
      "meeting",
      "Follow-up meeting",
      null,
      "Seeds, the rerun",
      `${fullDay(2027, 2, 2)}, 10:00 · about: Is seed 3 special? · with Noor Haddad (Lead), Ada Park`,
      null,
      open,
    ],
    [
      "proposed",
      "post",
      "Summary",
      null,
      "**After the meeting** - Rerun three widths.",
      null,
      null,
      open,
    ],
  ]);
  // The question a card is about stands above its words.
  const [about, words] = followRow("Rerun 32, 64 and 128.").querySelector(
    ".sri-follow-what",
  ).children;
  t.assert.deepStrictEqual(
    [about.className, words.className],
    ["sri-row-meta sri-follow-about", "sri-follow-text"],
  );
  t.assert.deepStrictEqual(
    $$(".sri-follow-card").map((row) =>
      [...row.querySelectorAll("[data-act]")].map((button) => [
        button.dataset.act,
        button.dataset.id,
      ]),
    ),
    follow.cards.map((card) => [
      ["follow-yes", card.id],
      ["follow-edit", card.id],
      ["follow-no", card.id],
    ]),
  );

  // Under the cards: drafting again from the same choice of notes, whose
  // box is empty again now that they were used, and taking the draft off.
  const again = $("details.sri-follow-again");
  t.assert.strictEqual($(".sri-follow-cards").nextElementSibling, again);
  t.assert.strictEqual(again.open, false);
  t.assert.strictEqual(
    squashed(again.querySelector("summary")),
    "Draft again, or take the draft off",
  );
  t.assert.strictEqual($$(".sri-follow-source-choice").length, 1);
  t.assert.strictEqual(
    again.querySelector(".sri-follow-source-choice").value,
    "paste",
  );
  t.assert.strictEqual(again.querySelector(".sri-follow-notes").value, "");
  t.assert.deepStrictEqual(
    [...again.querySelectorAll("[data-act]")].map((button) => [
      squashed(button),
      button.dataset.act,
      button.dataset.id,
    ]),
    [
      ["Draft again", "follow-draft", id],
      ["Take the draft off this meeting", "follow-clear", id],
    ],
  );

  // It is all there after another page, and at the next look.
  await click('.sri-nav-item[data-go="home"]');
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await openFollowed();
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 6 open");
  t.assert.strictEqual($$(".sri-follow-card").length, 6);
  t.assert.deepStrictEqual(followedPlan().follow, follow);
});

test("a proposal is said yes or no to, changed first, or put back", async (t) => {
  const library = () => store.read();
  const project = () =>
    library().projects.find((one) => one.title.startsWith("Probe study"));
  const [every, seed] = library().questions.filter(
    (one) => one.projectId === project().id,
  );
  const named = (name) => library().people.find((one) => one.name === name);
  const {id} = followed;
  const step = (words) => project().tasks.find((one) => one.text === words);
  const actions = (words) =>
    [...followRow(words).querySelector(".sri-follow-actions").children].map(
      (one) => squashed(one),
    );
  await openFollowed();
  const [steps, answers, plans] = followMade();

  // Yes to what was agreed: it is noted on the question of the agenda, and
  // the card says it is done and by whom. The others are still open.
  await followPress("Rerun 32, 64 and 128.", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: noted on the agenda as what was agreed.",
  );
  t.assert.deepStrictEqual(
    followedPlan().items.map((item) => item.outcome),
    ["Rerun 32, 64 and 128.", ""],
  );
  t.assert.strictEqual(
    $(`.sri-plan-item [data-field="outcome"][data-id="${every.id}"]`).value,
    "Rerun 32, 64 and 128.",
  );
  const agreed = followCard("Rerun 32, 64 and 128.");
  t.assert.deepStrictEqual(
    [agreed.state, agreed.decidedBy, agreed.made],
    ["accepted", "Ada Park", every.id],
  );
  t.assert.strictEqual(
    followRow("Rerun 32, 64 and 128.").dataset.state,
    "accepted",
  );
  t.assert.deepStrictEqual(actions("Rerun 32, 64 and 128."), [
    "✓ Done by Ada Park",
  ]);
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 5 open");
  t.assert.strictEqual(text('[data-act="follow-all"]').trim(), "Accept all 5");
  t.assert.deepStrictEqual(followMade(), [steps, answers, plans]);

  // Yes to a to-do: a next step of the project that came out of this
  // meeting and is whose the card said, shown among the meeting's to-dos.
  await followPress("Rerun the sweep", "follow-yes");
  t.assert.strictEqual(text(".sri-status"), "Done: added to the to-dos.");
  t.assert.deepStrictEqual(step("Rerun the sweep"), {
    id: followCard("Rerun the sweep").made,
    text: "Rerun the sweep",
    done: false,
    ownerId: named("Noor Haddad").id,
    planId: id,
    // The notes said no day for it; it is open, and nobody set that.
    due: null,
    status: "open",
    history: [],
  });
  t.assert.deepStrictEqual(
    $$(".sri-plan-todos .sri-step-text").map((one) => one.textContent),
    ["Rerun the sweep"],
  );
  t.assert.deepStrictEqual(followMade(), [steps + 1, answers, plans]);

  // A to-do is changed before it is decided: its words, whose it is, among
  // the project's people and whoever the card named, and the day it is to
  // be done by.
  await followPress("Book a room", "follow-edit");
  t.assert.strictEqual(text(".sri-dialog-title"), "Edit: to-do");
  t.assert.strictEqual($('dialog input[name="text"]').value, "Book a room");
  t.assert.deepStrictEqual(
    [...$('dialog select[name="owner"]').options].map((option) => [
      option.value,
      option.textContent.trim(),
    ]),
    [
      ["", "Nobody's yet"],
      ["Ada Park", "Ada Park"],
      ["Noor Haddad", "Noor Haddad"],
      ["Someone Else", "Someone Else"],
    ],
  );
  t.assert.strictEqual($('dialog [name="owner"]').value, "Someone Else");
  // The notes said no day for it: one can be given. A to-do has no time.
  const due = $('dialog input[name="date"]');
  t.assert.deepStrictEqual(
    [due.type, due.value, squashed(due.closest("label"))],
    ["date", "", "To be done by"],
  );
  t.assert.strictEqual($('dialog [name="time"]'), null);
  fill('dialog [name="text"]', "Book the big room");
  $('dialog [name="owner"]').value = "Ada Park";
  fill('dialog [name="date"]', "2027-01-04");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(followRow("Book a room"), undefined);
  t.assert.strictEqual(
    squashed(followRow("Book the big room").querySelector(".sri-follow-what")),
    `Book the big room Ada Park · due ${shortDay(2027, 1, 4)}`,
  );
  t.assert.deepStrictEqual(actions("Book the big room"), ["Yes", "Edit", "No"]);
  const room = followCard("Book the big room");
  t.assert.deepStrictEqual(
    [room.state, room.owner, room.date, room.decidedBy, room.made],
    ["proposed", "Ada Park", "2027-01-04", "", ""],
  );
  // The day it has is the one its dialog starts out with, and is taken
  // away by emptying the box.
  await followPress("Book the big room", "follow-edit");
  t.assert.strictEqual($('dialog [name="date"]').value, "2027-01-04");
  fill('dialog [name="date"]', "");
  await submit("dialog form");
  t.assert.strictEqual(followCard("Book the big room").date, null);
  t.assert.strictEqual(
    squashed(followRow("Book the big room").querySelector(".sri-follow-what")),
    "Book the big room Ada Park",
  );
  await followPress("Book the big room", "follow-edit");
  fill('dialog [name="date"]', "2027-01-04");
  await submit("dialog form");
  // Changing it did nothing yet; yes to it does, as it now stands: the
  // to-do is whose the card says and due by its day.
  t.assert.deepStrictEqual(followMade(), [steps + 1, answers, plans]);
  await followPress("Book the big room", "follow-yes");
  t.assert.deepStrictEqual(
    [
      step("Book the big room").ownerId,
      step("Book the big room").planId,
      step("Book the big room").due,
    ],
    [named("Ada Park").id, id, "2027-01-04"],
  );
  t.assert.strictEqual(step("Book a room"), undefined);
  // Given to nobody in the dialog, a to-do is nobody's.
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 3 open");

  // No to the answer: nothing is added to the question, and the card says
  // who said no; it is put back, changed, and then said yes to.
  await followPress("Yes, it is.", "follow-no");
  t.assert.strictEqual(followRow("Yes, it is.").dataset.state, "rejected");
  t.assert.deepStrictEqual(actions("Yes, it is."), [
    "No by Ada Park",
    "Put back",
  ]);
  t.assert.strictEqual(
    followRow("Yes, it is.").querySelector('[data-act="follow-back"]').dataset
      .id,
    followCard("Yes, it is.").id,
  );
  t.assert.deepStrictEqual(
    [followCard("Yes, it is.").state, followCard("Yes, it is.").decidedBy],
    ["rejected", "Ada Park"],
  );
  t.assert.notStrictEqual(followCard("Yes, it is.").decidedAt, "");
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 2 open");
  t.assert.strictEqual(text('[data-act="follow-all"]').trim(), "Accept all 2");
  t.assert.strictEqual(library().answers.length, answers);
  await followPress("Yes, it is.", "follow-back");
  t.assert.strictEqual(followRow("Yes, it is.").dataset.state, "proposed");
  t.assert.deepStrictEqual(actions("Yes, it is."), ["Yes", "Edit", "No"]);
  t.assert.deepStrictEqual(
    [
      followCard("Yes, it is.").state,
      followCard("Yes, it is.").decidedBy,
      followCard("Yes, it is.").decidedAt,
    ],
    ["proposed", "", ""],
  );
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 3 open");
  await followPress("Yes, it is.", "follow-edit");
  t.assert.strictEqual(text(".sri-dialog-title"), "Edit: answer");
  t.assert.strictEqual($('dialog textarea[name="text"]').value, "Yes, it is.");
  t.assert.strictEqual($('dialog [name="owner"]'), null);
  fill('dialog [name="text"]', "Yes: seed 3 is special, at every width.");
  await submit("dialog form");
  await followPress("Yes: seed 3 is special, at every width.", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: added to the topic as an answer.",
  );
  const given = library().answers.at(-1);
  t.assert.deepStrictEqual(
    [
      given.id,
      given.questionId,
      given.text,
      given.title,
      given.from,
      given.summary,
      given.answeredOn,
    ],
    [
      followCard("Yes: seed 3 is special, at every width.").made,
      seed.id,
      "Yes: seed 3 is special, at every width.",
      "From the meeting Seeds",
      "self",
      // It says what the model read, as the draft does.
      "Source: drafted by a model from notes typed in by hand, and accepted by Ada Park.",
      "2026-11-05",
    ],
  );
  t.assert.deepStrictEqual(followMade(), [steps + 2, answers + 1, plans]);

  // A follow-up meeting is given another name, day and time first. A time
  // without a day is none.
  const meta = (words) =>
    squashed(followRow(words).querySelector(".sri-row-meta"));
  const about = "about: Is seed 3 special? · with Noor Haddad (Lead), Ada Park";
  await followPress("Seeds, the rerun", "follow-edit");
  t.assert.strictEqual(text(".sri-dialog-title"), "Edit: follow-up meeting");
  t.assert.deepStrictEqual(
    ["text", "date", "time"].map((name) => $(`dialog [name="${name}"]`).value),
    ["Seeds, the rerun", "2027-02-02", "10:00"],
  );
  t.assert.strictEqual($('dialog [name="owner"]'), null);
  fill('dialog [name="text"]', "Seeds, once more");
  fill('dialog [name="date"]', "2027-02-03");
  fill('dialog [name="time"]', "");
  await submit("dialog form");
  t.assert.strictEqual(
    meta("Seeds, once more"),
    `${fullDay(2027, 2, 3)} · ${about}`,
  );
  t.assert.deepStrictEqual(
    [followCard("Seeds, once more").date, followCard("Seeds, once more").time],
    ["2027-02-03", null],
  );
  await followPress("Seeds, once more", "follow-edit");
  fill('dialog [name="date"]', "");
  fill('dialog [name="time"]', "09:30");
  await submit("dialog form");
  t.assert.strictEqual(meta("Seeds, once more"), `no day yet · ${about}`);
  t.assert.deepStrictEqual(
    [followCard("Seeds, once more").date, followCard("Seeds, once more").time],
    [null, null],
  );
  await followPress("Seeds, once more", "follow-edit");
  t.assert.deepStrictEqual(
    ["date", "time"].map((name) => $(`dialog [name="${name}"]`).value),
    ["", ""],
  );
  fill('dialog [name="date"]', "2027-02-03");
  fill('dialog [name="time"]', "11:00");
  await submit("dialog form");
  t.assert.strictEqual(
    meta("Seeds, once more"),
    `${fullDay(2027, 2, 3)}, 11:00 · ${about}`,
  );
  // A dialog that is given up changes nothing.
  await followPress("Seeds, once more", "follow-edit");
  fill('dialog [name="text"]', "Given up");
  await click("dialog [data-cancel]");
  t.assert.strictEqual($("dialog"), null);
  t.assert.notStrictEqual(followCard("Seeds, once more"), undefined);

  // Yes to it plans that meeting in the same project, and the card leads
  // to its page: named, timed and as long as said, in the zone of the one
  // that was held, with the people and the question the card named. It was
  // not held, so nothing follows from it yet.
  t.assert.deepStrictEqual(followMade(), [steps + 2, answers + 1, plans]);
  await followPress("Seeds, once more", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: the follow-up meeting is planned.",
  );
  t.assert.deepStrictEqual(followMade(), [steps + 2, answers + 1, plans + 1]);
  t.assert.deepStrictEqual(actions("Seeds, once more"), [
    "✓ Done by Ada Park",
    "Open it",
  ]);
  const planned = library().plans.at(-1);
  t.assert.strictEqual(followCard("Seeds, once more").made, planned.id);
  const leads = followRow("Seeds, once more").querySelector(
    '[data-act="show-plan"]',
  );
  t.assert.strictEqual(leads.dataset.id, planned.id);
  await click(leads);
  await flush();
  t.assert.strictEqual(text(".sri-title"), "Seeds, once more");
  t.assert.match(text(".sri-lede"), /Planned · .*2027.*11:00.*30 minutes/v);
  t.assert.deepStrictEqual(pills(), ["Noor Haddad Lead", "Ada Park (you)"]);
  t.assert.deepStrictEqual(
    $$(".sri-plan-item-head").map((head) => squashed(head)),
    ["Is seed 3 special? ×"],
  );
  t.assert.strictEqual($(".sri-follow"), null);
  t.assert.deepStrictEqual(
    [
      planned.projectId,
      planned.title,
      planned.date,
      planned.time,
      planned.zone,
      planned.minutes,
      planned.held,
      planned.follow,
      planned.thread,
      planned.items.map((item) => item.questionId),
      planned.people,
    ],
    [
      project().id,
      "Seeds, once more",
      "2027-02-03",
      "11:00",
      "Europe/Amsterdam",
      30,
      false,
      null,
      "",
      [seed.id],
      [
        {personId: named("Noor Haddad").id, role: "Lead"},
        {personId: named("Ada Park").id, role: ""},
      ],
    ],
  );

  // Back on the meeting that was held: what was decided stays so, in the
  // order it was proposed in; one card is open, so there is nothing to
  // accept "all" of.
  await openFollowed();
  t.assert.deepStrictEqual(
    followShown().map((shown) => [shown[0], shown[1], shown.at(-1)]),
    [
      ["accepted", "outcome", ["✓ Done by Ada Park"]],
      ["accepted", "todo", ["✓ Done by Ada Park"]],
      ["accepted", "todo", ["✓ Done by Ada Park"]],
      ["accepted", "answer", ["✓ Done by Ada Park"]],
      ["accepted", "meeting", ["✓ Done by Ada Park", "Open it"]],
      ["proposed", "post", ["Yes", "Edit", "No"]],
    ],
  );
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 1 open");
  t.assert.strictEqual($('[data-act="follow-all"]'), null);
  // What is done has nothing left to press that would do it again.
  t.assert.strictEqual(
    $('.sri-follow-card[data-state="accepted"] [data-act^="follow-"]'),
    null,
  );
});

test("Muse reads the approved notes of a meeting that was held, and none that are not approved", async (t) => {
  const library = () => store.read();
  const features = meetingList.find(
    (one) => one.id === "records/a/transcripts/1",
  );
  // Two research meetings with a transcript: one on the meeting's own day,
  // whose notes cannot be read here, and one the day before.
  const lost = {
    id: "records/d/transcripts/4",
    title: "Seeds call",
    start: new Date("2026-11-05T12:00:00").toISOString(),
    status: "prepared",
    participants: ["Ada"],
    research: {value: true, by: "person", reason: ""},
    problem: "",
  };
  const featuresWas = structuredClone(features);
  const notesWere = structuredClone(meetingNotes);
  Object.assign(features, {
    start: new Date("2026-11-04T12:00:00").toISOString(),
    status: "prepared",
    research: {value: true, by: "model", reason: "Mostly results."},
  });
  meetingList.push(lost);
  t.after(() => {
    museSays = () => undefined;
    meetingList.splice(meetingList.indexOf(lost), 1);
    Object.assign(features, featuresWas);
    Object.assign(meetingNotes, notesWere);
  });
  await openFollowed();
  const kept = followedPlan().follow.cards.filter(
    (card) => card.state === "accepted",
  );
  t.assert.strictEqual(kept.length, 5);

  // They are offered, the nearest to the meeting's day first and chosen,
  // before what is typed in; with one of them chosen there is no box to
  // type into.
  const choice = () => $(".sri-follow-source-choice");
  t.assert.deepStrictEqual(
    [...choice().options].map((option) => [
      option.value,
      option.textContent.trim(),
    ]),
    [
      [lost.id, `The approved notes of Seeds call (${shortDay(2026, 11, 5)})`],
      [
        features.id,
        `The approved notes of Features of tree tensor networks (${shortDay(2026, 11, 4)})`,
      ],
      ["paste", "Notes typed or pasted here"],
    ],
  );
  t.assert.strictEqual(choice().value, lost.id);
  t.assert.strictEqual($(".sri-follow-notes"), null);
  const draft = () => $('.sri-follow [data-act="follow-draft"]');
  t.assert.strictEqual(draft().textContent.trim(), "Draft again");
  const asked = museAsked.length;
  const before = JSON.stringify(library());
  museSays = () => ({
    status: 200,
    body: {
      status: "done",
      cards: [
        {kind: "todo", text: "Ask Sam about seed 3"},
        {kind: "post", text: "A shorter summary."},
      ],
    },
  });

  // Notes that cannot be read: why is said, and Muse is not asked.
  let noted = meetingCalls.length;
  await click(draft());
  t.assert.deepStrictEqual(meetingCalls.slice(noted), [["notes", lost.id]]);
  t.assert.strictEqual(text(".sri-status"), "Meeting not found.");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual(museAsked.length, asked);

  // The other meeting is chosen. Its notes are shared but nobody approved
  // them, or approved but not the version that is shared: nothing of them
  // is sent, and the page says what to do.
  await change(".sri-follow-source-choice", features.id);
  t.assert.strictEqual(choice().value, features.id);
  t.assert.strictEqual($(".sri-follow-notes"), null);
  const summary = "# Features\n\n**Decisions**\n- Test the second feature.\n";
  for (const state of [
    {shared: true, approved: false},
    {shared: false, approved: true},
    {shared: false, approved: false},
  ]) {
    Object.assign(meetingNotes, {summary, ...state});
    noted = meetingCalls.length;
    $(".sri-status").textContent = "";
    // eslint-disable-next-line no-await-in-loop
    await click(draft());
    t.assert.deepStrictEqual(meetingCalls.slice(noted), [
      ["notes", features.id],
    ]);
    t.assert.strictEqual(text(".sri-status"), notApproved);
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      true,
    );
    t.assert.strictEqual(museAsked.length, asked);
  }

  // Approved notes with nothing in them are not sent either.
  Object.assign(meetingNotes, {summary: " \n", shared: true, approved: true});
  await click(draft());
  t.assert.strictEqual(text(".sri-status"), "Those notes are empty.");
  t.assert.strictEqual(museAsked.length, asked);
  t.assert.strictEqual(JSON.stringify(library()), before);

  // Approved, they are what Muse is sent, with what was noted as agreed on
  // the agenda in the meantime.
  Object.assign(meetingNotes, {summary, shared: true, approved: true});
  await click(draft());
  t.assert.strictEqual(museAsked.length, asked + 1);
  const {method, path: address, body} = museAsked.at(-1);
  t.assert.deepStrictEqual([method, address], ["POST", "/follow-up"]);
  t.assert.strictEqual(
    body.notes,
    "# Features\n\n**Decisions**\n- Test the second feature.",
  );
  t.assert.deepStrictEqual(
    body.meeting.agenda.map((item) => [item.question, item.agreed]),
    [
      ["Every width?", "Rerun 32, 64 and 128."],
      ["Is seed 3 special?", ""],
    ],
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Muse proposes 2 things. Nothing is changed until you say yes.",
  );

  // The new draft says which notes it is from. What was said yes to is
  // done and stays, in front; the summary that was still open made way.
  const {follow} = followedPlan();
  t.assert.deepStrictEqual(
    [follow.by, follow.from],
    ["Ada Park", "the approved notes of Features of tree tensor networks"],
  );
  t.assert.deepStrictEqual(follow.cards.slice(0, 5), kept);
  t.assert.deepStrictEqual(
    follow.cards.slice(5).map((card) => [card.kind, card.state, card.text]),
    [
      ["todo", "proposed", "Ask Sam about seed 3"],
      ["post", "proposed", "A shorter summary."],
    ],
  );
  t.assert.strictEqual(
    text(".sri-follow-lede").trim(),
    "Drafted by a model from the approved notes of Features of tree tensor networks, asked for by Ada Park, today. It is a model's reading: nothing below is done until someone says yes to it.",
  );
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 2 open");
  t.assert.strictEqual($$(".sri-follow-card").length, 7);
  // A to-do that is nobody's says so.
  t.assert.strictEqual(
    squashed(
      followRow("Ask Sam about seed 3").querySelector(".sri-follow-what"),
    ),
    "Ask Sam about seed 3 nobody's yet",
  );
  // The meeting chosen stays chosen while the page is that meeting's.
  t.assert.strictEqual(choice().value, features.id);
});

test("all that is open is accepted at once; a summary is kept as the meeting's and goes into the thread the meeting was posted in, or else into the project's meetings thread under the meeting's name", async (t) => {
  const library = () => store.read();
  const project = () =>
    library().projects.find((one) => one.title.startsWith("Probe study"));
  const {id} = followed;
  const posts = () => zulipRan("zulipPost").length;
  const onlyPosts = (answer) => (script) =>
    ran(script).name === "zulipPost" ? answer : undefined;
  // The summary as the meeting's record has it, in the store and in its
  // box on the page.
  const kept = () => [
    followedPlan().summary,
    $('.sri-plan-record [data-change="plan-summary"]').value,
  ];
  t.after(() => {
    museSays = () => undefined;
    zulipSays = () => undefined;
  });
  await openFollowed();
  const [steps, answers, plans] = followMade();
  let posted = posts();
  t.assert.strictEqual(followedPlan().thread, "");
  t.assert.deepStrictEqual(kept(), ["", ""]);

  // A to-do and a summary are open. The meeting itself was not posted, and
  // its project has a thread for its meetings: accepting all does the
  // to-do, and the summary is to go into that thread first, under the
  // meeting's name. With no Zulip page open it does not get there, so its
  // card stays open and the meeting has no summary yet.
  const thread =
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Meetings/near/";
  t.assert.strictEqual(project().meetings, `${thread}555`);
  t.assert.strictEqual(text('[data-act="follow-all"]').trim(), "Accept all 2");
  await click('[data-act="follow-all"]');
  await flush();
  t.assert.strictEqual(
    text(".sri-status"),
    "1 proposal done. Not posted. Open the organization in the Zulip tab and sign in there.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.deepStrictEqual(
    ["Ask Sam about seed 3", "A shorter summary."].map((words) => [
      followCard(words).state,
      followCard(words).decidedBy,
    ]),
    [
      ["accepted", "Ada Park"],
      ["proposed", ""],
    ],
  );
  t.assert.deepStrictEqual(
    project()
      .tasks.filter((one) => one.text === "Ask Sam about seed 3")
      .map((one) => [one.ownerId, one.planId, one.done]),
    [[null, id, false]],
  );
  t.assert.deepStrictEqual(followMade(), [steps + 1, answers, plans]);
  t.assert.deepStrictEqual(kept(), ["", ""]);
  t.assert.strictEqual(followCard("A shorter summary.").made, "");
  // Zulip was asked once, for the project's meetings thread, and no new
  // thread was to be made for the meeting.
  t.assert.strictEqual(posts(), posted + 1);
  const underItsName = (words, read) => [
    "https://alignment-theory.zulipchat.com",
    {
      channel: 77,
      topic: "Meetings",
      content: `**Seeds**: what it came to\n${followPost(words, "Ada Park", read)}`,
    },
  ];
  t.assert.deepStrictEqual(
    zulipRan("zulipPost").at(-1),
    underItsName("A shorter summary.", false),
  );
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 1 open");
  // Once Zulip takes it, the summary is the meeting's, in its record, and
  // its card leads to where the copy is.
  zulipSays = onlyPosts({ok: true, id: 599});
  t.assert.strictEqual($('[data-act="follow-all"]'), null);
  await followPress("A shorter summary.", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: kept as the meeting's summary.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual(posts(), posted + 2);
  t.assert.deepStrictEqual(
    zulipRan("zulipPost").at(-1),
    underItsName("A shorter summary.", true),
  );
  t.assert.deepStrictEqual(kept(), [
    "A shorter summary.",
    "A shorter summary.",
  ]);
  t.assert.deepStrictEqual(
    [
      followCard("A shorter summary.").state,
      followCard("A shorter summary.").decidedBy,
      followCard("A shorter summary.").made,
    ],
    ["accepted", "Ada Park", `${thread}599`],
  );
  t.assert.strictEqual(
    squashed(
      followRow("A shorter summary.").querySelector(".sri-follow-decided"),
    ),
    "✓ Done by Ada Park",
  );
  t.assert.strictEqual(
    followRow("A shorter summary.").querySelector('[data-act="open-thread"]')
      .dataset.id,
    `${thread}599`,
  );
  // The meeting itself is no more posted than it was, and the project's
  // meetings thread is the one it was.
  t.assert.strictEqual(followedPlan().thread, "");
  t.assert.strictEqual(project().meetings, `${thread}555`);
  // With nothing left open, the head says that all of it is decided.
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Decided");
  t.assert.strictEqual($(".sri-follow-state").dataset.state, "decided");
  t.assert.strictEqual($('[data-act="follow-all"]'), null);

  // The meeting is posted, in the project's meetings thread, and Muse
  // drafts another summary.
  zulipSays = onlyPosts({ok: true, id: 600});
  await click('[data-act="plan-post"]');
  await flush();
  t.assert.strictEqual(followedPlan().thread, `${thread}600`);
  t.assert.strictEqual(zulipRan("zulipPost").at(-1)[1].topic, "Meetings");
  t.assert.match(zulipRan("zulipPost").at(-1)[1].content, /^\*\*Seeds\*\*\n/v);
  museSays = () => ({
    status: 200,
    body: {
      status: "done",
      cards: [{kind: "post", text: "A summary for the thread."}],
    },
  });
  await draftFrom("The same, said again.");
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 1 open");
  posted = posts();

  // Yes to a summary now posts a copy of it in the thread first, as whoever
  // is signed in to Zulip. Refused, or with no Zulip page open, the card
  // stays open and the meeting's summary is the one it had.
  zulipSays = onlyPosts({ok: false, error: "Not authorized for this channel"});
  await followPress("A summary for the thread.", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Not posted. Not authorized for this channel",
  );
  t.assert.strictEqual(
    followCard("A summary for the thread.").state,
    "proposed",
  );
  t.assert.strictEqual(posts(), posted + 1);
  zulipSays = () => undefined;
  await followPress("A summary for the thread.", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Not posted. Open the organization in the Zulip tab and sign in there.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual(
    followCard("A summary for the thread.").state,
    "proposed",
  );
  t.assert.deepStrictEqual(followShown().at(-1).at(-1), ["Yes", "Edit", "No"]);
  t.assert.deepStrictEqual(kept(), [
    "A shorter summary.",
    "A shorter summary.",
  ]);
  zulipSays = onlyPosts({ok: true, id: 601});
  await followPress("A summary for the thread.", "follow-yes");
  t.assert.strictEqual(posts(), posted + 3);
  // It is posted under the person's name, marked as what a model wrote
  // and this person read: Muse's words, folded away under that label. In
  // the thread that holds every meeting of the project it says first
  // which meeting it is of.
  t.assert.deepStrictEqual(zulipRan("zulipPost").at(-1), [
    "https://alignment-theory.zulipchat.com",
    {
      channel: 77,
      topic: "Meetings",
      content:
        "**Seeds**: what it came to\n```spoiler \u{1F7E1} Muse, via Ada Park | A summary for the thread.\nA summary for the thread.\n```",
    },
  ]);
  t.assert.deepStrictEqual(
    zulipRan("zulipPost").at(-1),
    underItsName("A summary for the thread.", true),
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: kept as the meeting's summary.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  // It is the meeting's summary now, in place of the one before it.
  t.assert.deepStrictEqual(kept(), [
    "A summary for the thread.",
    "A summary for the thread.",
  ]);
  // The card says where the copy was posted, and leads there.
  const summary = followCard("A summary for the thread.");
  t.assert.deepStrictEqual(
    [summary.state, summary.decidedBy, summary.made],
    ["accepted", "Ada Park", `${thread}601`],
  );
  const where = followRow("A summary for the thread.").querySelector(
    '[data-act="open-thread"]',
  );
  t.assert.strictEqual(where.dataset.id, `${thread}601`);
  t.assert.strictEqual(
    squashed(
      followRow("A summary for the thread.").querySelector(
        ".sri-follow-decided",
      ),
    ),
    "✓ Done by Ada Park",
  );
  await click(where);
  t.assert.strictEqual(shownThreads.at(-1), `${thread}601`);
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Decided");
  t.assert.strictEqual($('[data-act="follow-all"]'), null);
  // Where the meeting was posted is as it was.
  t.assert.strictEqual(followedPlan().thread, `${thread}600`);

  // Drafted again, with the thread there: all of it is accepted at once,
  // in its order, the summary posted on the way.
  museSays = () => ({
    status: 200,
    body: {
      status: "done",
      cards: [
        {kind: "todo", text: "Send the plots", owner: "Noor Haddad"},
        {kind: "post", text: "The plots are on their way."},
        {kind: "todo", text: "Thank Sam"},
      ],
    },
  });
  await draftFrom("Noor sends the plots.");
  t.assert.strictEqual(
    text(".sri-status"),
    "Muse proposes 3 things. Nothing is changed until you say yes.",
  );
  t.assert.strictEqual(followedPlan().follow.from, "notes typed in by hand");
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 3 open");
  t.assert.strictEqual(text('[data-act="follow-all"]').trim(), "Accept all 3");
  posted = posts();
  zulipSays = onlyPosts({ok: true, id: 602});
  await click('[data-act="follow-all"]');
  await flush();
  t.assert.strictEqual(text(".sri-status"), "All 3 proposals done.");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual(posts(), posted + 1);
  // Said yes to with all the others, the summary is marked as posted
  // without having been read on its own.
  t.assert.deepStrictEqual(zulipRan("zulipPost").at(-1), [
    "https://alignment-theory.zulipchat.com",
    {
      channel: 77,
      topic: "Meetings",
      content:
        "**Seeds**: what it came to\n```spoiler \u{1F534} Muse, via Ada Park | The plots are on their way.\nThe plots are on their way.\n```",
    },
  ]);
  t.assert.deepStrictEqual(
    zulipRan("zulipPost").at(-1),
    underItsName("The plots are on their way.", false),
  );
  t.assert.strictEqual(
    followCard("The plots are on their way.").made,
    `${thread}602`,
  );
  t.assert.deepStrictEqual(kept(), [
    "The plots are on their way.",
    "The plots are on their way.",
  ]);
  t.assert.ok(
    followedPlan().follow.cards.every(
      (card) => card.state === "accepted" && card.decidedBy === "Ada Park",
    ),
  );
  t.assert.deepStrictEqual(
    project()
      .tasks.slice(-2)
      .map((one) => [
        one.text,
        library().people.find((person) => person.id === one.ownerId)?.name,
        one.planId,
      ]),
    [
      ["Send the plots", "Noor Haddad", id],
      ["Thank Sam", undefined, id],
    ],
  );
  t.assert.deepStrictEqual(followMade(), [steps + 3, answers, plans]);
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Decided");
  t.assert.strictEqual($('[data-act="follow-all"]'), null);
  t.assert.strictEqual(
    $('.sri-follow-card:not([data-state="accepted"])'),
    null,
  );
});

test("Muse is waited for while it drafts, and the draft is taken off the meeting again", async (t) => {
  const {id} = followed;
  t.after(() => {
    museSays = () => undefined;
  });
  await openFollowed();
  const made = followMade();
  const done = followedPlan().follow.cards.length;
  const asked = museAsked.length;

  // Muse takes the request and is not done at once: it is looked at again
  // a moment later, under the id it gave.
  museSays = (request) =>
    request.method === "POST"
      ? {status: 202, body: {id: "r1", status: "queued"}}
      : {
          status: 200,
          body: {
            status: "done",
            id: "r1",
            cards: [{kind: "todo", text: "Check seed 4"}],
          },
        };
  await draftFrom("Seed 4 was not looked at.");
  // Meanwhile the page says that Muse is asked, and it is not asked twice.
  const draft = () => $('.sri-follow [data-act="follow-draft"]');
  t.assert.strictEqual(draft().disabled, true);
  t.assert.match(
    text(".sri-follow-busy"),
    /^Asking Muse \(0:0\d\)\. This usually takes a minute or two\.$/v,
  );
  await click(draft());
  t.assert.deepStrictEqual(
    museAsked.slice(asked).map((one) => [one.method, one.path]),
    [["POST", "/follow-up"]],
  );
  t.assert.strictEqual(followedPlan().follow.cards.length, done);
  await wait(1900);
  await until(() => followCard("Check seed 4") !== undefined);
  t.assert.deepStrictEqual(
    museAsked
      .slice(asked)
      .map((one) => [one.method, one.path, one.body?.notes]),
    [
      ["POST", "/follow-up", "Seed 4 was not looked at."],
      ["GET", "/requests/r1", undefined],
    ],
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Muse proposes 1 thing. Nothing is changed until you say yes.",
  );
  t.assert.strictEqual(followCard("Check seed 4").state, "proposed");
  t.assert.strictEqual(followedPlan().follow.cards.length, done + 1);
  t.assert.strictEqual(draft().disabled, false);
  t.assert.strictEqual(text(".sri-follow-busy"), "");
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 1 open");

  // The draft is taken off the meeting: the page is as before one was
  // made, and what was said yes to stays done.
  await click('[data-act="follow-clear"]');
  t.assert.strictEqual(
    text(".sri-status"),
    "The draft is taken off. What was said yes to stays done.",
  );
  t.assert.strictEqual(followedPlan().follow, null);
  t.assert.strictEqual($(".sri-follow-cards"), null);
  t.assert.strictEqual($(".sri-follow-again"), null);
  t.assert.deepStrictEqual(
    [text(".sri-follow .sri-count"), $(".sri-follow-state").dataset.state],
    ["Waiting for the transcript", "waiting"],
  );
  t.assert.match(
    text(".sri-follow-lede"),
    /^ Waiting for proposals\. .* Muse can also draft from notes you choose here; /v,
  );
  // The summary that was said yes to is the meeting's still.
  t.assert.strictEqual(followedPlan().summary, "The plots are on their way.");
  t.assert.strictEqual(
    $('.sri-follow [data-act="follow-draft"]').textContent.trim(),
    "Draft the follow-up",
  );
  t.assert.deepStrictEqual(followMade(), made);
  t.assert.strictEqual(
    followedPlan().items[0].outcome,
    "Rerun 32, 64 and 128.",
  );
  t.assert.strictEqual(followedPlan().id, id);
});

test("notes typed in for Muse stay in their box while the page is drawn afresh", async (t) => {
  const notes = "Ada: we rerun 32, 64 and 128.\nNoor: I will do it.";
  await openFollowed();
  t.assert.strictEqual(followedPlan().follow, null);
  if ($(".sri-follow-source-choice").value !== "paste") {
    await change(".sri-follow-source-choice", "paste");
  }

  // While they are typed, a meeting is fetched or prepared in the
  // background, which draws a planned meeting's page afresh.
  fill(".sri-follow-notes", notes);
  heard["sri-meetings-changed"]();
  await flush();
  await flush();
  t.assert.strictEqual($(".sri-follow-notes").value, notes);
  // Or something else on the page is clicked: who is in the meeting is
  // opened and closed again.
  fill(".sri-follow-notes", notes);
  await click(".sri-plan-add-members");
  t.assert.strictEqual($(".sri-follow-notes").value, notes);
  await click(".sri-plan-add-members");
  t.assert.strictEqual($(".sri-follow-notes").value, notes);
  // To Zulip and back, they are still there.
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  t.assert.strictEqual($(".sri-follow-notes").value, notes);
  fill(".sri-follow-notes", "");
});

test("notes typed in for Muse stay in their box when Muse could not draft from them", async (t) => {
  const notes = "Ada: we rerun 32, 64 and 128.\nNoor: I will do it.";
  t.after(() => {
    museSays = () => undefined;
  });
  await openFollowed();
  t.assert.strictEqual(followedPlan().follow, null);
  // Muse cannot be asked: the notes are there to try again with.
  museSays = () => ({status: 404, body: {detail: "Not Found"}});
  await draftFrom(notes);
  t.assert.strictEqual(
    text(".sri-status"),
    "Not drafted: Muse's service does not draft follow-ups yet.",
  );
  t.assert.strictEqual(followedPlan().follow, null);
  t.assert.strictEqual($(".sri-follow-notes").value, notes);
  // Asked again as they stand, Muse gets the same notes.
  museSays = () => ({
    status: 200,
    body: {status: "failed", detail: "Try again in a while"},
  });
  await click('.sri-follow [data-act="follow-draft"]');
  t.assert.strictEqual(
    text(".sri-status"),
    "Not drafted: Try again in a while.",
  );
  t.assert.strictEqual(museAsked.at(-1).body.notes, notes);
  t.assert.strictEqual($(".sri-follow-notes").value, notes);
  fill(".sri-follow-notes", "");
});

test("a summary with nothing in it is not posted in the meeting's thread", async (t) => {
  t.after(() => {
    zulipSays = () => undefined;
  });
  // The meeting has its thread, and a summary whose words were all taken
  // out is open on it.
  t.assert.match(followedPlan().thread, /\/near\/600$/v);
  const empty = crypto.randomUUID();
  store.act({
    type: "plan-follow",
    id: followed.id,
    follow: {
      by: "Ada Park",
      from: "notes typed in by hand",
      cards: [{id: empty, kind: "post", text: " \n "}],
    },
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await openFollowed();
  const posted = zulipRan("zulipPost").length;
  zulipSays = (script) =>
    ran(script).name === "zulipPost" ? {ok: true, id: 650} : undefined;
  await click(`.sri-follow-card [data-act="follow-yes"][data-id="${empty}"]`);
  // Yes cannot be said to it, and so nothing went to Zulip under the
  // person's name either; the meeting's summary is the one it had.
  t.assert.strictEqual(followedPlan().follow.cards[0].state, "proposed");
  t.assert.strictEqual(followedPlan().summary, "The plots are on their way.");
  t.assert.strictEqual(
    text(".sri-status"),
    "There is nothing in it to say yes to: give it words with Edit first.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.deepStrictEqual(zulipRan("zulipPost", 0).slice(posted), []);
});

test("accepting all says why one was not done, wherever it stands among them; a summary of a meeting that was not posted goes into the project's meetings thread, and with no Zulip channel it is kept and nothing is posted", async (t) => {
  t.after(() => {
    museSays = () => undefined;
    zulipSays = () => undefined;
  });
  const posts = () => zulipRan("zulipPost").length;
  // The meeting has its thread, and Muse proposes a summary for it before
  // a to-do.
  t.assert.match(followedPlan().thread, /\/near\/600$/v);
  await openFollowed();
  museSays = () => ({
    status: 200,
    body: {
      status: "done",
      cards: [
        {kind: "post", text: "Said first."},
        {kind: "todo", text: "Done after it"},
      ],
    },
  });
  await draftFrom("Notes of it.");
  t.assert.strictEqual(text('[data-act="follow-all"]').trim(), "Accept all 2");
  // Zulip does not take the copy for the thread.
  zulipSays = (script) =>
    ran(script).name === "zulipPost"
      ? {ok: false, error: "Not authorized for this channel"}
      : undefined;
  let posted = posts();
  await click('[data-act="follow-all"]');
  await flush();
  // The to-do is done and the summary is not, as when it came last: its
  // copy was not posted, and it is not the meeting's summary either.
  t.assert.deepStrictEqual(
    [followCard("Said first.").state, followCard("Done after it").state],
    ["proposed", "accepted"],
  );
  t.assert.strictEqual(posts(), posted + 1);
  t.assert.strictEqual(
    text(".sri-status"),
    "1 proposal done. Not posted. Not authorized for this channel",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual(followedPlan().summary, "The plots are on their way.");
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 1 open");

  // The meeting is posted nowhere any more. Said yes to now, the summary
  // goes into the project's meetings thread, under the meeting's name, and
  // is kept as the meeting's, which the page says; its card leads to the
  // copy, and the meeting is no more posted than it was.
  store.act({type: "plan-thread", id: followed.id, thread: ""});
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await openFollowed();
  zulipSays = (script) =>
    ran(script).name === "zulipPost" ? {ok: true, id: 651} : undefined;
  posted = posts();
  await followPress("Said first.", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: kept as the meeting's summary.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  const inMeetings =
    "https://alignment-theory.zulipchat.com/#narrow/channel/77-probe-study/topic/Meetings/near/651";
  const first = followCard("Said first.");
  t.assert.deepStrictEqual(
    [first.state, first.decidedBy, first.made],
    ["accepted", "Ada Park", inMeetings],
  );
  t.assert.deepStrictEqual(
    [
      followedPlan().summary,
      $('.sri-plan-record [data-change="plan-summary"]').value,
    ],
    ["Said first.", "Said first."],
  );
  t.assert.strictEqual(posts(), posted + 1);
  t.assert.deepStrictEqual(zulipRan("zulipPost").at(-1)[1], {
    channel: 77,
    topic: "Meetings",
    content: `**Seeds**: what it came to\n${followPost("Said first.", "Ada Park", true)}`,
  });
  t.assert.strictEqual(
    followRow("Said first.").querySelector('[data-act="open-thread"]').dataset
      .id,
    inMeetings,
  );
  t.assert.strictEqual(followedPlan().thread, "");
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Decided");

  // In a project that has no Zulip channel there is nowhere for a copy to
  // go: the summary is kept as the meeting's, nothing is asked of Zulip,
  // which would take it, and the card leads nowhere.
  const plain = store
    .read()
    .projects.find((one) => one.title === "Attention study");
  t.assert.strictEqual(plain.channel, "");
  store.act({
    type: "plan-meeting",
    projectId: plain.id,
    questionId: null,
    title: "With no channel",
  });
  const lone = store.read().plans.at(-1).id;
  const card = crypto.randomUUID();
  t.after(async () => {
    store.act({type: "delete-plan", id: lone});
    await click('[data-workspace="zulip"]');
    await click('[data-workspace="sri"]');
    await flush();
  });
  store.act({type: "plan-held", id: lone, held: true});
  store.act({
    type: "plan-follow",
    id: lone,
    follow: {
      by: "Ada Park",
      from: "notes typed in by hand",
      cards: [{id: card, kind: "post", text: "Kept here only."}],
    },
  });
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
  await click('.sri-nav-item[data-go="meetings"]');
  await click(`[data-act="show-plan"][data-id="${lone}"]`);
  await flush();
  t.assert.strictEqual(text(".sri-title"), "With no channel");
  posted = posts();
  await click(`.sri-follow-card [data-act="follow-yes"][data-id="${card}"]`);
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: kept as the meeting's summary.",
  );
  const kept = store.read().plans.find((one) => one.id === lone);
  t.assert.deepStrictEqual(
    [
      kept.follow.cards[0].state,
      kept.follow.cards[0].made,
      kept.summary,
      $('.sri-plan-record [data-change="plan-summary"]').value,
    ],
    ["accepted", "", "Kept here only.", "Kept here only."],
  );
  t.assert.strictEqual(posts(), posted);
  t.assert.strictEqual($('.sri-follow-card [data-act="open-thread"]'), null);
});

// ------------------------------------ types, parts, commitments and series

// A day so many weeks after a week from now, and so many days after that:
// whenever this is run, the meetings below are all still to come.
const ahead = (weeks = 0, days = 0) =>
  toDay(addDays(new Date(), 7 + 7 * weeks + days));
// A day as the page says it in few words: "Jan 12".
const dayShown = (day) => {
  const [year, month, date] = day.split("-").map(Number);
  return shortDay(year, month, date);
};

// The series of meetings made below, in their order, and its project.
let sprintIds = [];
const sprintPlan = (at) =>
  store.read().plans.find((one) => one.id === sprintIds[at]);
const sprintProject = () =>
  store.read().projects.find((one) => one.title === "Sprint study");
const sprintStep = (words) =>
  sprintProject().tasks.find((step) => step.text === words);
// The page of one of them, opened from the Meetings page.
const openSprint = async (at) => {
  await click('.sri-nav-item[data-go="meetings"]');
  await click(`[data-act="show-plan"][data-id="${sprintIds[at]}"]`);
  await flush();
};

// What was changed in the store behind the page shows at the next look.
const lookAgain = async () => {
  await click('[data-workspace="zulip"]');
  await click('[data-workspace="sri"]');
  await flush();
};

// The parts of the open meeting's agenda: what kind each is, its name and
// the minutes it is given; and the part of a kind, or of a name.
const partsShown = () =>
  $$(".sri-plan-part").map((part) => [
    part.dataset.kind,
    part.querySelector(".sri-part-title").value,
    part.querySelector(".sri-part-minutes").value,
  ]);
const partOf = (kind) => `.sri-plan-part[data-kind="${kind}"]`;
const partNamed = (title) =>
  $$(".sri-plan-part").find(
    (part) => part.querySelector(".sri-part-title").value === title,
  );
const startsWith = (type) =>
  planTemplate(type).map((part) => [
    part.kind,
    part.title,
    part.minutes === null ? "" : String(part.minutes),
  ]);
const choicesOf = (select) =>
  [...select.options].map((option) => [
    option.value,
    option.textContent.trim(),
  ]);
// Where the open meeting says it is in its series, and where that leads.
const seriesShown = () => [
  squashed($(".sri-plan-series")),
  ...$$('.sri-plan-series [data-act="show-plan"]').map((link) => [
    link.textContent.trim(),
    sprintIds.indexOf(link.dataset.id),
    link.title,
  ]),
];
// The row of a next step among those a selector holds, by its words.
const stepIn = (within, words) =>
  $$(`${within} .sri-step`).find(
    (row) => row.querySelector(".sri-step-text").textContent === words,
  );
// A box of such a row is given another value, and left.
const setIn = async (row, box, value) => {
  const control = row.querySelector(box);
  if (control.type === "checkbox") {
    control.checked = value;
  } else {
    control.value = value;
  }

  control.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
};

test("a meeting is planned as a type, and made the first of a series from its Edit dialog: the same meeting again each time, each of which can be given another type", async (t) => {
  const library = () => store.read();
  store.act({type: "create-project", title: "Sprint study", description: ""});
  store.act({type: "add-member", id: sprintProject().id, name: "Noor Haddad"});
  await lookAgain();
  t.assert.deepStrictEqual(
    sprintProject()
      .members.map(
        (one) =>
          library().people.find((person) => person.id === one.personId).name,
      )
      .toSorted(),
    ["Ada Park", "Noor Haddad"],
  );

  // A new meeting is said to be of a type, which is a plain meeting unless
  // another is chosen. It has no day yet, so nothing is asked of a series.
  await click('.sri-nav-item[data-go="meetings"]');
  await click('[data-act="new-plan"]');
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "New meeting");
  t.assert.deepStrictEqual(choicesOf($('dialog [name="planType"]')), [
    ["plain", "Meeting"],
    ["kickoff", "Kick-off"],
    ["checkpoint", "Checkpoint"],
    ["roundoff", "Round-off"],
  ]);
  t.assert.strictEqual($('dialog [name="planType"]').value, "plain");
  for (const name of ["repeat", "scope", "date"]) {
    t.assert.strictEqual($(`dialog [name="${name}"]`), null, name);
  }

  const plans = library().plans.length;
  fill('dialog [name="title"]', "Midweek check");
  $('dialog [name="projectId"]').value = sprintProject().id;
  $('dialog [name="planType"]').value = "checkpoint";
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(library().plans.length, plans + 1);
  const {id} = library().plans.at(-1);
  const plan = () => library().plans.find((one) => one.id === id);
  t.assert.deepStrictEqual(
    [
      plan().title,
      plan().type,
      plan().projectId,
      plan().series,
      plan().parts.map((part) => part.kind),
    ],
    [
      "Midweek check",
      "checkpoint",
      sprintProject().id,
      null,
      ["commitments", "blockers", "next"],
    ],
  );

  // Its page says its type before anything else, and its agenda has the
  // parts a checkpoint starts out with, each with its minutes, counted
  // against how long the meeting is.
  t.assert.strictEqual(text(".sri-title"), "Midweek check");
  t.assert.strictEqual(text(".sri-plan-type"), "Checkpoint");
  t.assert.match(text(".sri-lede"), /^\s*Checkpoint · Planned · No day yet/v);
  t.assert.strictEqual($(".sri-plan-series"), null);
  t.assert.strictEqual(
    text(".sri-plan-agenda .sri-count"),
    "3 parts · 0 topics · 40 of 60 minutes",
  );
  t.assert.deepStrictEqual(partsShown(), startsWith("checkpoint"));
  t.assert.deepStrictEqual(partsShown(), [
    ["commitments", "To-do check", "10"],
    ["blockers", "Blockers and key updates", "20"],
    ["next", "Next week's to-dos", "10"],
  ]);
  t.assert.strictEqual($(".sri-plan-agenda .sri-empty"), null);
  // With no meeting before it there is nothing to check, which it says.
  t.assert.strictEqual(
    squashed($(`${partOf("commitments")} .sri-plans-none`)),
    "This is the first meeting of its series: there are no to-dos from one before it. The project's open to-dos are on the project's page.",
  );
  t.assert.strictEqual($(".sri-commitments"), null);
  t.assert.strictEqual(
    squashed($(`${partOf("blockers")} .sri-block-body .sri-row-meta`)),
    "The two or three that matter most this week.",
  );
  // What is committed to at it is added under the part that asks for it,
  // and nowhere else on the page; with no meeting after it, no day is
  // proposed for it.
  t.assert.strictEqual($$('[data-form="add-step"]').length, 1);
  const form = $(`${partOf("next")} div.sri-plan-todos [data-form="add-step"]`);
  t.assert.deepStrictEqual(
    [
      form.dataset.project,
      form.dataset.plan,
      form.querySelector('[name="due"]').type,
      form.querySelector('[name="due"]').value,
    ],
    [sprintProject().id, id, "date", ""],
  );
  t.assert.strictEqual(
    squashed($(`${partOf("next")} .sri-plans-none`)),
    "Who does what, by when. Each is a to-do of Sprint study and shows up on its owner's overview.",
  );
  t.assert.strictEqual($("section.sri-plan-todos").hidden, true);
  t.assert.strictEqual($(".sri-plan-decision"), null);
  // Every part has a place for notes, and the agenda a way to add a part.
  t.assert.deepStrictEqual(
    $$(".sri-plan-part .sri-part-notes").map((box) => [
      box.dataset.change,
      box.value,
      box.getAttribute("aria-label"),
    ]),
    [
      ["part-notes", "", "Notes on To-do check"],
      ["part-notes", "", "Notes on Blockers and key updates"],
      ["part-notes", "", "Notes on Next week's to-dos"],
    ],
  );
  t.assert.strictEqual(
    $('.sri-plan-agenda [data-form="add-part"] input').placeholder,
    "Add a part to the agenda",
  );
  // A meeting of no series is deleted with the same button as one of a
  // series, which asks first in a dialog; that dialog asks nothing about
  // which meetings go. Its people are its own, with nobody to give them to.
  const remove = () => $('.sri-head-actions [data-act="delete-plan"]');
  t.assert.deepStrictEqual(
    [remove().textContent.trim(), remove().dataset.confirm],
    ["Delete…", undefined],
  );
  await click(remove());
  t.assert.deepStrictEqual(
    [text(".sri-dialog-title"), $('dialog [name="scope"]')],
    ["Delete meeting", null],
  );
  t.assert.doesNotMatch(text("dialog .sri-dialog-note"), /series/v);
  await click("dialog [data-cancel]");
  await click(".sri-plan-add-members");
  t.assert.strictEqual($('[data-act="plan-people-copy"]'), null);
  await click(".sri-plan-add-members");

  // Given another type with Edit, it has that type's agenda: a plain
  // meeting has no parts, and its to-dos are a part of the page again.
  await click('[data-act="edit-plan"]');
  t.assert.strictEqual($('dialog [name="planType"]').value, "checkpoint");
  $('dialog [name="planType"]').value = "plain";
  await submit("dialog form");
  t.assert.deepStrictEqual([plan().type, plan().parts], ["plain", []]);
  t.assert.strictEqual($(".sri-plan-type"), null);
  t.assert.match(text(".sri-lede"), /^\s*Planned · No day yet/v);
  t.assert.deepStrictEqual(partsShown(), []);
  t.assert.strictEqual(text(".sri-plan-agenda .sri-count"), "0 topics");
  t.assert.match(
    text(".sri-plan-agenda .sri-empty"),
    /This meeting is about no topic yet\./v,
  );
  t.assert.deepStrictEqual(
    [
      $("section.sri-plan-todos").hidden,
      $$('section.sri-plan-todos [data-form="add-step"]').length,
      $$('[data-form="add-step"]').length,
    ],
    [false, 1, 1],
  );

  // A meeting that is not one of a series can be made the first of one in
  // the same dialog, which the button says while the meeting has no day.
  // How it repeats is asked only once it is to.
  t.assert.strictEqual(
    text('.sri-head-actions [data-act="edit-plan"]').trim(),
    "Set the time, or make it repeat",
  );
  await click('[data-act="edit-plan"]');
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "Edit meeting");
  t.assert.strictEqual($('dialog [name="scope"]'), null);
  t.assert.deepStrictEqual(choicesOf($('dialog [name="repeat"]')), [
    ["", "Does not repeat"],
    ["1", "Every week"],
    ["2", "Every 2 weeks"],
    ["custom", "Every … weeks"],
  ]);
  t.assert.deepStrictEqual(choicesOf($('dialog [name="ends"]')), [
    ["count", "After so many meetings"],
    ["date", "On a day"],
  ]);
  // Hidden or not: all of it, every how many weeks, how many, up to when.
  const asked = () => [
    $("dialog [data-repeat]").hidden,
    $("dialog [data-repeat-custom]").hidden,
    $('dialog [data-ends="count"]').hidden,
    $('dialog [data-ends="date"]').hidden,
  ];
  t.assert.strictEqual($('dialog [name="repeat"]').value, "");
  t.assert.deepStrictEqual(asked(), [true, true, false, true]);
  await change('dialog [name="repeat"]', "custom");
  t.assert.deepStrictEqual(asked(), [false, false, false, true]);
  t.assert.deepStrictEqual(
    [$('dialog [name="weeks"]').value, $('dialog [name="count"]').value],
    ["3", "5"],
  );
  await change('dialog [name="ends"]', "date");
  t.assert.deepStrictEqual(asked(), [false, false, true, false]);
  await change('dialog [name="repeat"]', "1");
  t.assert.deepStrictEqual(asked(), [false, true, true, false]);
  await change('dialog [name="ends"]', "count");
  t.assert.deepStrictEqual(asked(), [false, true, false, true]);
  t.assert.strictEqual(
    text("dialog [data-repeat] .sri-dialog-note"),
    ` Each time it is held is a meeting of its own, with the same name and type and its own agenda and to-dos. A sprint's kick-off, checkpoints and round-off are laid out with "Plan sprint meetings" on the project's page. `,
  );

  // A series starts on a day, has from two to 52 meetings, and is every 1
  // to 52 weeks: otherwise the dialog says so, and nothing is saved.
  const refused = async () => {
    await submit("dialog form");
    return text("dialog .sri-dialog-error");
  };

  const few =
    "A series has from 2 to 52 meetings: say how many, or a last day that leaves room for a second one.";
  fill('dialog [name="title"]', "Sprint sync");
  fill('dialog [name="count"]', "4");
  t.assert.strictEqual(
    await refused(),
    "A series starts on a day: say the day.",
  );
  fill('dialog [name="date"]', ahead());
  fill('dialog [name="time"]', "15:30");
  fill('dialog [name="minutes"]', "45");
  for (const count of ["1", "53", ""]) {
    fill('dialog [name="count"]', count);
    // eslint-disable-next-line no-await-in-loop
    t.assert.strictEqual(await refused(), few, count);
  }

  await change('dialog [name="ends"]', "date");
  for (const last of ["", ahead(0, 6), ahead(0, -1)]) {
    fill('dialog [name="until"]', last);
    // eslint-disable-next-line no-await-in-loop
    t.assert.strictEqual(await refused(), few, last);
  }

  await change('dialog [name="repeat"]', "custom");
  fill('dialog [name="until"]', ahead(30));
  for (const weeks of ["0", "53", ""]) {
    fill('dialog [name="weeks"]', weeks);
    // eslint-disable-next-line no-await-in-loop
    const why = await refused();
    t.assert.strictEqual(why, "Say every how many weeks, from 1 to 52.", weeks);
  }

  t.assert.notStrictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    [plan().title, plan().date, plan().series, library().plans.length],
    ["Midweek check", null, null, plans + 1],
  );

  // Every week up to a last day three weeks after the first: four meetings,
  // which the page says, with what they are called. It is the same meeting
  // again each time: every one has the first one's name and its type,
  // which is a plain meeting's here, with no parts on its agenda.
  await change('dialog [name="repeat"]', "1");
  fill('dialog [name="until"]', ahead(3, 2));
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "4 meetings planned, one every week, each named Sprint sync.",
  );
  t.assert.strictEqual(library().plans.length, plans + 4);
  sprintIds = seriesOf(library(), plan()).map((one) => one.id);
  t.assert.strictEqual(sprintIds[0], id);
  t.assert.deepStrictEqual(
    sprintIds.map((_, at) => [
      sprintPlan(at).title,
      sprintPlan(at).type,
      sprintPlan(at).parts,
      sprintPlan(at).date,
      sprintPlan(at).series.slot,
    ]),
    [0, 1, 2, 3].map((at) => [
      "Sprint sync",
      "plain",
      [],
      ahead(at),
      ahead(at),
    ]),
  );
  // The page is still the first one's: the first of four, and of no type.
  t.assert.strictEqual(text(".sri-title"), "Sprint sync");
  t.assert.strictEqual($(".sri-plan-type"), null);
  t.assert.match(text(".sri-lede"), /^\s*Planned · /v);
  t.assert.strictEqual(text(".sri-plan-agenda .sri-count"), "0 topics");
  t.assert.deepStrictEqual(partsShown(), []);
  t.assert.strictEqual(
    seriesShown()[0],
    "1 of 4 in a series, every week. The next ›",
  );
  // Now that it has a day, the button is the one that changes it.
  t.assert.strictEqual(
    text('.sri-head-actions [data-act="edit-plan"]').trim(),
    "Edit",
  );
  await click('.sri-nav-item[data-go="meetings"]');
  t.assert.deepStrictEqual(
    sprintIds.map(
      (one) =>
        squashed(
          $(`[data-act="show-plan"][data-id="${one}"] .sri-row-meta`),
        ).split(" · ")[0],
    ),
    ["Sprint study", "Sprint study", "Sprint study", "Sprint study"],
  );

  // Each of them can be given another type, which is its alone, and has
  // that type's agenda then. The four are made the meetings of a sprint
  // here: a kick-off, two checkpoints and a round-off, which the tests
  // after this one are about. (Laid out in one go, such meetings come from
  // "Plan sprint meetings", which has a test of its own.)
  for (const [at, type] of [
    "kickoff",
    "checkpoint",
    "checkpoint",
    "roundoff",
  ].entries()) {
    // eslint-disable-next-line no-await-in-loop
    await openSprint(at);
    // eslint-disable-next-line no-await-in-loop
    await click('[data-act="edit-plan"]');
    t.assert.deepStrictEqual(
      [$('dialog [name="planType"]').value, $('dialog [name="scope"]').value],
      ["plain", "one"],
    );
    $('dialog [name="planType"]').value = type;
    // eslint-disable-next-line no-await-in-loop
    await submit("dialog form");
    t.assert.strictEqual($("dialog"), null);
  }

  await openSprint(0);
  t.assert.deepStrictEqual(
    sprintIds.map((_, at) => [
      sprintPlan(at).title,
      sprintPlan(at).type,
      sprintPlan(at).date,
      sprintPlan(at).time,
      sprintPlan(at).minutes,
      sprintPlan(at).series.weeks,
      sprintPlan(at).series.slot,
    ]),
    [
      ["Sprint sync", "kickoff", ahead(0), "15:30", 45, 1, ahead(0)],
      ["Sprint sync", "checkpoint", ahead(1), "15:30", 45, 1, ahead(1)],
      ["Sprint sync", "checkpoint", ahead(2), "15:30", 45, 1, ahead(2)],
      ["Sprint sync", "roundoff", ahead(3), "15:30", 45, 1, ahead(3)],
    ],
  );

  // The first one's page says that it is the kick-off now, the first of
  // four, and leads to the next.
  t.assert.strictEqual(text(".sri-title"), "Sprint sync");
  t.assert.strictEqual(text(".sri-plan-type"), "Kick-off");
  t.assert.match(text(".sri-lede"), /^\s*Kick-off · Planned · /v);
  t.assert.deepStrictEqual(seriesShown(), [
    "1 of 4 in a series, every week. The next ›",
    ["The next ›", 1, ahead(1)],
  ]);
  t.assert.strictEqual(
    text(".sri-plan-agenda .sri-count"),
    "7 parts · 0 topics",
  );
  t.assert.deepStrictEqual(partsShown(), startsWith("kickoff"));
  t.assert.strictEqual(partsShown()[6][1], "Week 1 to-dos");
  // One of a series is deleted by asking which of them go.
  t.assert.deepStrictEqual(
    [remove().textContent.trim(), remove().dataset.confirm],
    ["Delete…", undefined],
  );
  // Its Edit dialog asks which meetings a change is for, and no longer
  // how it repeats.
  await click('[data-act="edit-plan"]');
  t.assert.strictEqual($('dialog [name="repeat"]'), null);
  t.assert.strictEqual($("dialog [data-repeat]"), null);
  t.assert.strictEqual($('dialog [name="planType"]').value, "kickoff");
  t.assert.strictEqual($('dialog [name="scope"]').value, "one");
  t.assert.deepStrictEqual(choicesOf($('dialog [name="scope"]')), [
    ["one", "This meeting"],
    ["following", "This and the following meetings"],
    ["all", "All meetings of the series"],
  ]);
  await click("dialog [data-cancel]");

  // In the list of meetings each says what it is.
  await click('.sri-nav-item[data-go="meetings"]');
  t.assert.deepStrictEqual(
    sprintIds.map(
      (one) =>
        squashed(
          $(`[data-act="show-plan"][data-id="${one}"] .sri-row-meta`),
        ).split(" · ")[0],
    ),
    ["Kick-off", "Checkpoint", "Checkpoint", "Round-off"],
  );
});

test("the meetings of a series lead to one another, and a checkpoint checks the to-dos of the meeting before it", async (t) => {
  // From the first to the last and back, by the links under the name.
  await openSprint(0);
  const onward = async (words) => {
    await click(
      $$('.sri-plan-series [data-act="show-plan"]').find(
        (link) => link.textContent.trim() === words,
      ),
    );
  };

  await onward("The next ›");
  t.assert.deepStrictEqual(seriesShown(), [
    "2 of 4 in a series, every week. ‹ The one before The next ›",
    ["‹ The one before", 0, ahead(0)],
    ["The next ›", 2, ahead(2)],
  ]);
  t.assert.strictEqual(text(".sri-plan-type"), "Checkpoint");
  t.assert.strictEqual(
    text(".sri-plan-agenda .sri-count"),
    "3 parts · 0 topics · 40 of 45 minutes",
  );
  await onward("The next ›");
  t.assert.strictEqual(seriesShown()[0].slice(0, 6), "3 of 4");
  // Nothing was committed to at the second yet, which the third says.
  t.assert.strictEqual(
    squashed($(`${partOf("commitments")} .sri-plans-none`)),
    `No to-do came out of Sprint sync on ${ahead(1)}.`,
  );
  await onward("The next ›");
  t.assert.deepStrictEqual(seriesShown(), [
    "4 of 4 in a series, every week. ‹ The one before",
    ["‹ The one before", 2, ahead(2)],
  ]);
  t.assert.strictEqual(text(".sri-plan-type"), "Round-off");
  t.assert.deepStrictEqual(partsShown(), startsWith("roundoff"));
  await onward("‹ The one before");
  t.assert.strictEqual(seriesShown()[0].slice(0, 6), "3 of 4");

  // At the kick-off, what is committed to is added under "Week 1
  // commitments". It is due by the next meeting unless another day is
  // said, or none.
  await openSprint(0);
  const next = partOf("next");
  const commit = async (words, due) => {
    fill(`${next} .sri-step-input`, words);
    if (due !== undefined) {
      fill(`${next} [name="due"]`, due);
    }

    await submit(`${next} [data-form="add-step"]`);
  };

  t.assert.strictEqual($(`${next} [name="due"]`).value, ahead(1));
  await commit("Rerun the sweep");
  // The box is empty again, and proposes the same day for the next one.
  t.assert.deepStrictEqual(
    [$(`${next} .sri-step-input`).value, $(`${next} [name="due"]`).value],
    ["", ahead(1)],
  );
  await commit("Write it up", ahead(0, 3));
  await commit("Ask Sam", "");
  t.assert.deepStrictEqual(
    sprintProject().tasks.map((step) => [
      step.text,
      step.planId,
      step.due,
      step.status,
      step.history,
    ]),
    [
      ["Rerun the sweep", sprintIds[0], ahead(1), "open", []],
      ["Write it up", sprintIds[0], ahead(0, 3), "open", []],
      ["Ask Sam", sprintIds[0], null, "open", []],
    ],
  );
  // They stand under that part, each with its day.
  t.assert.deepStrictEqual(
    $$(`${next} div.sri-plan-todos .sri-step`).map((row) => [
      row.querySelector(".sri-step-text").textContent,
      row.querySelector(".sri-step-due").value,
      row.querySelector(".sri-step-due").classList.contains("sri-step-late"),
      row.querySelector(".sri-step-status").value,
    ]),
    [
      ["Rerun the sweep", ahead(1), false, "open"],
      ["Write it up", ahead(0, 3), false, "open"],
      ["Ask Sam", "", false, "open"],
    ],
  );
  await setIn(
    stepIn(`${next} div.sri-plan-todos`, "Rerun the sweep"),
    ".sri-step-owner",
    store.read().people.find((one) => one.name === "Noor Haddad").id,
  );

  // The checkpoint after it starts with those commitments, as they stand:
  // whose each is, its day, and where it stands, all of which are said
  // there.
  await onward("The next ›");
  const check = `${partOf("commitments")} .sri-commitments`;
  t.assert.strictEqual(
    squashed($(`${partOf("commitments")} .sri-block-body .sri-row-meta`)),
    `The to-dos of the meeting before (${dayShown(ahead(0))}), and where each stands.`,
  );
  t.assert.strictEqual($(check).tagName, "UL");
  t.assert.deepStrictEqual(
    $$(`${check} .sri-step`).map((row) => [
      row.querySelector(".sri-step-text").textContent,
      row
        .querySelector(".sri-step-owner")
        .selectedOptions[0].textContent.trim(),
      row.querySelector(".sri-step-due").value,
      row.querySelector(".sri-step-status").value,
      row.querySelector(".sri-step-box").checked,
    ]),
    [
      ["Rerun the sweep", "Noor Haddad", ahead(1), "open", false],
      ["Write it up", "Unclaimed", ahead(0, 3), "open", false],
      ["Ask Sam", "Unclaimed", "", "open", false],
    ],
  );
  // The checkpoint's own to-dos are another list, still empty.
  t.assert.strictEqual($(`${next} .sri-step`), null);

  // Said to be at risk here, a commitment is: set at this meeting, by
  // whoever is signed in, which it says under itself.
  const history = (words) =>
    sprintStep(words).history.map(({at: _, ...entry}) => entry);
  await setIn(stepIn(check, "Rerun the sweep"), ".sri-step-status", "risk");
  t.assert.deepStrictEqual(
    [sprintStep("Rerun the sweep").status, history("Rerun the sweep")],
    [
      "risk",
      [
        {
          by: "Ada Park",
          status: "risk",
          planId: sprintIds[1],
          text: "",
          due: null,
        },
      ],
    ],
  );
  t.assert.deepStrictEqual(
    [
      stepIn(check, "Rerun the sweep").dataset.status,
      stepIn(check, "Rerun the sweep").querySelector(".sri-step-status").value,
      squashed(
        stepIn(check, "Rerun the sweep").querySelector(".sri-step-history"),
      ),
    ],
    [
      "risk",
      "risk",
      `1 change of where it stands At risk, set by Ada Park, ${setTimes("Rerun the sweep")[0]}, in Sprint sync of ${dayShown(ahead(1))}`,
    ],
  );

  // Renegotiated: the new words and the new day are asked for first, with
  // those it has; until they are given, nothing is changed.
  await setIn(
    stepIn(check, "Rerun the sweep"),
    ".sri-step-status",
    "renegotiated",
  );
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "Renegotiated");
  t.assert.deepStrictEqual(
    [
      $('dialog [name="text"]').value,
      $('dialog [name="due"]').value,
      $('dialog [name="due"]').type,
    ],
    ["Rerun the sweep", ahead(1), "date"],
  );
  t.assert.strictEqual(sprintStep("Rerun the sweep").status, "risk");
  // Given up, the step is as it was, and so is what the page chooses.
  await click("dialog [data-cancel]");
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    [
      sprintStep("Rerun the sweep").status,
      sprintStep("Rerun the sweep").due,
      history("Rerun the sweep").length,
      stepIn(check, "Rerun the sweep").querySelector(".sri-step-status").value,
    ],
    ["risk", ahead(1), 1, "risk"],
  );
  // Without words it is not saved.
  await setIn(
    stepIn(check, "Rerun the sweep"),
    ".sri-step-status",
    "renegotiated",
  );
  fill('dialog [name="text"]', " ".repeat(3));
  await submit("dialog form");
  t.assert.notStrictEqual($("dialog"), null);
  t.assert.notStrictEqual(text("dialog .sri-dialog-error"), "");
  t.assert.strictEqual(sprintStep("Rerun the sweep").status, "risk");
  // Saved with new words and a later day, it has both, and what it said
  // and when it was due before are kept under it, the last change first.
  fill('dialog [name="text"]', "Rerun the sweep at width 64");
  fill('dialog [name="due"]', ahead(2));
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  const rerun = "Rerun the sweep at width 64";
  t.assert.strictEqual(sprintStep("Rerun the sweep"), undefined);
  t.assert.deepStrictEqual(
    [
      sprintStep(rerun).status,
      sprintStep(rerun).done,
      sprintStep(rerun).due,
      sprintStep(rerun).planId,
    ],
    ["renegotiated", false, ahead(2), sprintIds[0]],
  );
  t.assert.deepStrictEqual(history(rerun), [
    {by: "Ada Park", status: "risk", planId: sprintIds[1], text: "", due: null},
    {
      by: "Ada Park",
      status: "renegotiated",
      planId: sprintIds[1],
      text: "Rerun the sweep",
      due: ahead(1),
    },
  ]);
  t.assert.deepStrictEqual(
    [
      stepIn(check, rerun).dataset.status,
      stepIn(check, rerun).querySelector(".sri-step-status").value,
      stepIn(check, rerun).querySelector(".sri-step-due").value,
      squashed(stepIn(check, rerun).querySelector(".sri-step-history summary")),
    ],
    ["renegotiated", "renegotiated", ahead(2), "2 changes of where it stands"],
  );
  t.assert.deepStrictEqual(
    [...stepIn(check, rerun).querySelectorAll(".sri-step-history li")].map(
      (line) => squashed(line),
    ),
    [
      `Renegotiated, set by Ada Park, ${setTimes(rerun)[0]}, in Sprint sync of ${dayShown(ahead(1))}. Before: “Rerun the sweep”, due ${dayShown(ahead(1))}`,
      `At risk, set by Ada Park, ${setTimes(rerun)[1]}, in Sprint sync of ${dayShown(ahead(1))}`,
    ],
  );
  // Renegotiated once more, to another day alone, it is recorded again.
  // (The choice is first given another value: a choice that is made
  // again is no change to a page.)
  await setIn(stepIn(check, rerun), ".sri-step-status", "risk");
  await setIn(stepIn(check, rerun), ".sri-step-status", "renegotiated");
  t.assert.strictEqual($('dialog [name="text"]').value, rerun);
  fill('dialog [name="due"]', ahead(3));
  await submit("dialog form");
  t.assert.deepStrictEqual(
    history(rerun)
      .slice(2)
      .map((entry) => [entry.status, entry.text, entry.due]),
    [
      ["risk", "", null],
      ["renegotiated", rerun, ahead(2)],
    ],
  );
  t.assert.deepStrictEqual(
    [sprintStep(rerun).status, sprintStep(rerun).due, sprintStep(rerun).text],
    ["renegotiated", ahead(3), rerun],
  );
  t.assert.strictEqual(
    squashed(stepIn(check, rerun).querySelector(".sri-step-history summary")),
    "4 changes of where it stands",
  );
  // One that had no day says so of before.
  await setIn(stepIn(check, "Ask Sam"), ".sri-step-status", "renegotiated");
  t.assert.strictEqual($('dialog [name="due"]').value, "");
  fill('dialog [name="text"]', "Ask Sam or Lena");
  await submit("dialog form");
  t.assert.deepStrictEqual(
    [sprintStep("Ask Sam or Lena").status, sprintStep("Ask Sam or Lena").due],
    ["renegotiated", null],
  );
  t.assert.strictEqual(
    squashed(
      stepIn(check, "Ask Sam or Lena").querySelector(".sri-step-history li"),
    ),
    `Renegotiated, set by Ada Park, ${setTimes("Ask Sam or Lena")[0]}, in Sprint sync of ${dayShown(ahead(1))}. Before: “Ask Sam”, no day`,
  );
  // Ticked here, a commitment was done by this meeting; its day changed
  // here is no change of where it stands.
  await setIn(stepIn(check, "Write it up"), ".sri-step-box", true);
  t.assert.deepStrictEqual(
    [
      sprintStep("Write it up").done,
      sprintStep("Write it up").status,
      history("Write it up"),
    ],
    [
      true,
      "done",
      [
        {
          by: "Ada Park",
          status: "done",
          planId: sprintIds[1],
          text: "",
          due: null,
        },
      ],
    ],
  );
  await setIn(stepIn(check, "Write it up"), ".sri-step-due", ahead(0, 4));
  t.assert.deepStrictEqual(
    [sprintStep("Write it up").due, history("Write it up").length],
    [ahead(0, 4), 1],
  );
  t.assert.strictEqual(
    stepIn(check, "Write it up").querySelector(".sri-step-status").value,
    "done",
  );
  // A day that is past is marked on a commitment that is still open, and
  // not on one that is done.
  const late = (words) => {
    const day = stepIn(check, words).querySelector(".sri-step-due");
    return [day.value, day.classList.contains("sri-step-late"), day.title];
  };

  const yesterday = toDay(addDays(new Date(), -1));
  await setIn(stepIn(check, "Write it up"), ".sri-step-due", yesterday);
  t.assert.deepStrictEqual(late("Write it up"), [
    yesterday,
    false,
    "The day this is to be done by",
  ]);
  await setIn(stepIn(check, "Write it up"), ".sri-step-box", false);
  t.assert.deepStrictEqual(late("Write it up"), [
    yesterday,
    true,
    "It was due on this day",
  ]);
  await setIn(stepIn(check, "Write it up"), ".sri-step-box", true);
  t.assert.deepStrictEqual(
    [sprintStep("Write it up").status, late("Write it up")[1]],
    ["done", false],
  );

  // What is committed to at the checkpoint is its own, due by the meeting
  // after it, and stands under "Next week's to-dos", not among what
  // is checked.
  t.assert.strictEqual($(`${next} [name="due"]`).value, ahead(2));
  await commit("Check the seeds");
  t.assert.deepStrictEqual(
    [
      sprintStep("Check the seeds").planId,
      sprintStep("Check the seeds").due,
      sprintStep("Check the seeds").status,
    ],
    [sprintIds[1], ahead(2), "open"],
  );
  t.assert.deepStrictEqual(
    $$(`${next} div.sri-plan-todos .sri-step-text`).map(
      (one) => one.textContent,
    ),
    ["Check the seeds"],
  );
  t.assert.deepStrictEqual(
    $$(`${check} .sri-step-text`).map((one) => one.textContent),
    [rerun, "Write it up", "Ask Sam or Lena"],
  );
  // The meeting after it checks that one, and none of the kick-off's.
  await onward("The next ›");
  t.assert.strictEqual(
    squashed($(`${partOf("commitments")} .sri-block-body .sri-row-meta`)),
    `The to-dos of the meeting before (${dayShown(ahead(1))}), and where each stands.`,
  );
  t.assert.deepStrictEqual(
    $$(`${check} .sri-step`).map((row) => [
      row.querySelector(".sri-step-text").textContent,
      row.querySelector(".sri-step-due").value,
    ]),
    [["Check the seeds", ahead(2)]],
  );
  // The last meeting has none after it: nothing is proposed for the day.
  await onward("The next ›");
  t.assert.strictEqual($(partOf("next")), null);
  t.assert.deepStrictEqual(
    [
      $("section.sri-plan-todos").hidden,
      $('section.sri-plan-todos [data-form="add-step"] [name="due"]').value,
    ],
    [false, ""],
  );

  // On the overview, the project's card lists what is open of them, each
  // with whose it is, its day and where it stands.
  await click('.sri-nav-item[data-go="home"]');
  const card = $$(".sri-project-card").find(
    (one) =>
      one.querySelector(".sri-project-card-title").textContent.trim() ===
      "Sprint study",
  );
  t.assert.deepStrictEqual(
    [...card.querySelectorAll(".sri-step")].map((row) => [
      row.querySelector(".sri-step-text").textContent,
      row.dataset.status,
      squashed(row.querySelector(".sri-step-whose")),
    ]),
    [
      [
        rerun,
        "renegotiated",
        `Noor Haddad · due ${dayShown(ahead(3))} · renegotiated`,
      ],
      ["Ask Sam or Lena", "renegotiated", "nobody's yet · renegotiated"],
      ["Check the seeds", "open", `nobody's yet · due ${dayShown(ahead(2))}`],
    ],
  );
});

test("the parts of an agenda are renamed, timed, noted under, added and taken away; a round-off says what was decided", async (t) => {
  await openSprint(1);
  const parts = () =>
    sprintPlan(1).parts.map((part) => [
      part.kind,
      part.title,
      part.minutes,
      part.notes,
    ]);
  const box = (kind, what) => `${partOf(kind)} .sri-part-${what}`;

  // A part's name, its minutes and what is noted under it are typed where
  // they stand, and kept when the box is left.
  await change(box("blockers", "title"), "Blockers");
  t.assert.strictEqual(text(".sri-status"), "Saved.");
  await change(box("blockers", "minutes"), "15");
  await change(box("commitments", "minutes"), "");
  await change(box("blockers", "notes"), "GPU quota.\nThe seeds.");
  t.assert.deepStrictEqual(parts(), [
    ["commitments", "To-do check", null, ""],
    ["blockers", "Blockers", 15, "GPU quota.\nThe seeds."],
    ["next", "Next week's to-dos", 10, ""],
  ]);
  // A part keeps a name: emptied, the box says again what it is called.
  await change(box("blockers", "title"), " ".repeat(3));
  t.assert.deepStrictEqual(
    [sprintPlan(1).parts[1].title, $(box("blockers", "title")).value],
    ["Blockers", "Blockers"],
  );
  // Minutes are whole and at most ten hours.
  await change(box("next", "minutes"), "900");
  t.assert.strictEqual(sprintPlan(1).parts[2].minutes, 600);
  await change(box("next", "minutes"), "7.6");
  t.assert.strictEqual(sprintPlan(1).parts[2].minutes, 8);
  await change(box("next", "minutes"), "10");
  // Drawn afresh, the page has all of it, and counts the minutes given.
  await openSprint(1);
  t.assert.deepStrictEqual(partsShown(), [
    ["commitments", "To-do check", ""],
    ["blockers", "Blockers", "15"],
    ["next", "Next week's to-dos", "10"],
  ]);
  t.assert.strictEqual(
    text(".sri-plan-agenda .sri-count"),
    "3 parts · 0 topics · 25 of 45 minutes",
  );
  t.assert.deepStrictEqual(
    [
      $(box("blockers", "notes")).value,
      $(box("blockers", "notes")).getAttribute("aria-label"),
      $(box("commitments", "notes")).value,
    ],
    ["GPU quota.\nThe seeds.", "Notes on Blockers", ""],
  );

  // A part of one's own is added at the foot of the agenda: words, and a
  // place for notes.
  fill('[data-form="add-part"] input', "Any other business");
  await submit('[data-form="add-part"]');
  t.assert.strictEqual($('[data-form="add-part"] input').value, "");
  t.assert.deepStrictEqual(partsShown().at(-1), [
    "text",
    "Any other business",
    "",
  ]);
  t.assert.deepStrictEqual(parts().at(-1), [
    "text",
    "Any other business",
    null,
    "",
  ]);
  t.assert.strictEqual(
    text(".sri-plan-agenda .sri-count"),
    "4 parts · 0 topics · 25 of 45 minutes",
  );
  await setIn(partNamed("Any other business"), ".sri-part-notes", "Dates.");
  t.assert.strictEqual(parts().at(-1)[3], "Dates.");
  // What was noted elsewhere is still in its box after the page was drawn
  // for the new part.
  t.assert.strictEqual(
    $(box("blockers", "notes")).value,
    "GPU quota.\nThe seeds.",
  );
  // It is taken off the agenda with the × beside its name.
  await click(
    partNamed("Any other business").querySelector(
      '[data-act="plan-drop-part"]',
    ),
  );
  t.assert.strictEqual(partNamed("Any other business"), undefined);
  t.assert.deepStrictEqual(
    parts().map(([kind]) => kind),
    ["commitments", "blockers", "next"],
  );

  // So is a part its type gave it. Without the part its to-dos stood
  // under, a meeting has them in a section of their own again, where one
  // is added as before, due by the next meeting.
  await openSprint(2);
  t.assert.deepStrictEqual(
    [$("section.sri-plan-todos").hidden, $$('[data-form="add-step"]').length],
    [true, 1],
  );
  await click($(`${partOf("next")} [data-act="plan-drop-part"]`));
  t.assert.deepStrictEqual(
    sprintPlan(2).parts.map((part) => part.kind),
    ["commitments", "blockers"],
  );
  t.assert.deepStrictEqual(
    [
      $(partOf("next")),
      $("section.sri-plan-todos").hidden,
      $$('[data-form="add-step"]').length,
      $('section.sri-plan-todos [data-form="add-step"] [name="due"]').value,
    ],
    [null, false, 1, ahead(3)],
  );
  t.assert.strictEqual(
    text(".sri-plan-agenda .sri-count"),
    "2 parts · 0 topics · 30 of 45 minutes",
  );
  // The commitments of the meeting before are checked while that part is
  // on the agenda.
  t.assert.strictEqual($$(".sri-commitments .sri-step").length, 1);
  await click($(`${partOf("commitments")} [data-act="plan-drop-part"]`));
  t.assert.strictEqual($(".sri-commitments"), null);
  t.assert.deepStrictEqual(partsShown(), [
    ["blockers", "Blockers and key updates", "20"],
  ]);

  // The round-off has a part that decides: to continue, to pivot or to
  // stop, or nothing yet. What is chosen is the meeting's decision.
  await openSprint(3);
  const decision = `${partOf("decision")} .sri-plan-decision`;
  t.assert.strictEqual($$(".sri-plan-decision").length, 1);
  t.assert.deepStrictEqual(choicesOf($(decision)), [
    ["", "Not decided yet"],
    ["continue", "Continue"],
    ["pivot", "Pivot"],
    ["stop", "Stop"],
  ]);
  t.assert.deepStrictEqual(
    [$(decision).value, sprintPlan(3).decision],
    ["", ""],
  );
  for (const chosen of ["pivot", "stop", "", "continue"]) {
    // eslint-disable-next-line no-await-in-loop
    await change(decision, chosen);
    t.assert.deepStrictEqual(
      [sprintPlan(3).decision, $(decision).value],
      [chosen, chosen],
    );
  }

  // Why, is noted under it like under any part.
  await change(
    `${partOf("decision")} .sri-part-notes`,
    "Two of three deliverables hold.",
  );
  t.assert.deepStrictEqual(
    sprintPlan(3).parts.map((part) => [part.kind, part.notes]),
    [
      ["text", ""],
      ["decision", "Two of three deliverables hold."],
      ["text", ""],
    ],
  );
  // The other meetings of the series decided nothing by it.
  t.assert.deepStrictEqual(
    sprintIds.map((_, at) => sprintPlan(at).decision),
    ["", "", "", "continue"],
  );
});

test("a change to a meeting of a series is for it alone, for it and those after it, or for all; its people are given to the others", async (t) => {
  const shown = () =>
    sprintIds.map((_, at) => {
      const {title, date, time, minutes, series} = sprintPlan(at);
      return [title, date, time, minutes, series.slot];
    });
  // One of them is changed with Edit, for the meetings chosen there.
  const edit = async (at, values, scope) => {
    await openSprint(at);
    await click('[data-act="edit-plan"]');
    t.assert.strictEqual($('dialog [name="scope"]').value, "one");
    for (const [name, value] of Object.entries(values)) {
      fill(`dialog [name="${name}"]`, value);
    }

    if (scope !== undefined) {
      $('dialog [name="scope"]').value = scope;
    }

    await submit("dialog form");
    t.assert.strictEqual($("dialog"), null);
  };

  t.assert.deepStrictEqual(shown(), [
    ["Sprint sync", ahead(0), "15:30", 45, ahead(0)],
    ["Sprint sync", ahead(1), "15:30", 45, ahead(1)],
    ["Sprint sync", ahead(2), "15:30", 45, ahead(2)],
    ["Sprint sync", ahead(3), "15:30", 45, ahead(3)],
  ]);

  // For this and the following, from the second: another name, two days
  // later, at ten, for half an hour. The first is as it was; the others
  // have all of it, each moved by the two days; their places in the
  // series stay.
  await edit(
    1,
    {title: "Sprint review", date: ahead(1, 2), time: "10:00", minutes: "30"},
    "following",
  );
  t.assert.deepStrictEqual(shown(), [
    ["Sprint sync", ahead(0), "15:30", 45, ahead(0)],
    ["Sprint review", ahead(1, 2), "10:00", 30, ahead(1)],
    ["Sprint review", ahead(2, 2), "10:00", 30, ahead(2)],
    ["Sprint review", ahead(3, 2), "10:00", 30, ahead(3)],
  ]);
  t.assert.strictEqual(text(".sri-title"), "Sprint review");
  t.assert.deepStrictEqual(seriesShown().slice(1), [
    ["‹ The one before", 0, ahead(0)],
    ["The next ›", 2, ahead(2, 2)],
  ]);
  // A commitment made there is now due by the day the next one moved to.
  t.assert.strictEqual(
    $(`${partOf("next")} [data-form="add-step"] [name="due"]`).value,
    ahead(2, 2),
  );

  // For this meeting, which is what the dialog proposes: the third a day
  // later. Its place in the series stays, and the others stay.
  await edit(2, {date: ahead(2, 3)});
  t.assert.deepStrictEqual(shown(), [
    ["Sprint sync", ahead(0), "15:30", 45, ahead(0)],
    ["Sprint review", ahead(1, 2), "10:00", 30, ahead(1)],
    ["Sprint review", ahead(2, 3), "10:00", 30, ahead(2)],
    ["Sprint review", ahead(3, 2), "10:00", 30, ahead(3)],
  ]);
  // Moved back two days from the second on, each goes back by two.
  await edit(1, {date: ahead(1)}, "following");
  t.assert.deepStrictEqual(
    shown().map((one) => [one[1], one[4]]),
    [
      [ahead(0), ahead(0)],
      [ahead(1), ahead(1)],
      [ahead(2, 1), ahead(2)],
      [ahead(3), ahead(3)],
    ],
  );
  // For all, from the last: a name for every one of them, and nothing
  // else of any.
  await edit(3, {title: "Sprint"}, "all");
  t.assert.deepStrictEqual(shown(), [
    ["Sprint", ahead(0), "15:30", 45, ahead(0)],
    ["Sprint", ahead(1), "10:00", 30, ahead(1)],
    ["Sprint", ahead(2, 1), "10:00", 30, ahead(2)],
    ["Sprint", ahead(3), "10:00", 30, ahead(3)],
  ]);
  // Each is still the type it was, with its agenda.
  t.assert.deepStrictEqual(
    sprintIds.map((_, at) => [
      sprintPlan(at).type,
      sprintPlan(at).parts.length,
    ]),
    [
      ["kickoff", 7],
      ["checkpoint", 3],
      ["checkpoint", 1],
      ["roundoff", 3],
    ],
  );

  // The people of a meeting are its own. Under them, the page offers to
  // make them those of the meetings after it, or of all.
  const library = () => store.read();
  const noor = library().people.find((one) => one.name === "Noor Haddad");
  const people = () =>
    sprintIds.map((_, at) =>
      sprintPlan(at).people.map((one) => [
        library().people.find((person) => person.id === one.personId).name,
        one.role,
      ]),
    );
  const alone = [["Ada Park", ""]];
  const both = [
    ["Ada Park", ""],
    ["Noor Haddad", "Lead"],
  ];
  t.assert.deepStrictEqual(people(), [alone, alone, alone, alone]);
  await openSprint(1);
  await click(".sri-plan-add-members");
  t.assert.strictEqual(
    squashed($(".sri-plan-people-copy")),
    "These are the people of this meeting alone. Use them for the meetings after it or all meetings of the series that were not held yet.",
  );
  t.assert.deepStrictEqual(
    $$('.sri-plan-people-copy [data-act="plan-people-copy"]').map((link) => [
      link.textContent.trim(),
      link.dataset.id,
    ]),
    [
      ["the meetings after it", "following"],
      ["all meetings of the series", "all"],
    ],
  );
  fill(".sri-plan-person-input", "Noor Haddad");
  await submit('[data-form="plan-person"]');
  await change(`.sri-plan-people .sri-plan-role[data-id="${noor.id}"]`, "Lead");
  t.assert.deepStrictEqual(people(), [alone, both, alone, alone]);
  await click('[data-act="plan-people-copy"][data-id="following"]');
  t.assert.strictEqual(
    text(".sri-status"),
    "These are now the people of the meetings after this one.",
  );
  t.assert.deepStrictEqual(people(), [alone, both, both, both]);
  await click('[data-act="plan-people-copy"][data-id="all"]');
  t.assert.strictEqual(
    text(".sri-status"),
    "These are now the people of every meeting of the series that was not held yet.",
  );
  t.assert.deepStrictEqual(people(), [both, both, both, both]);
  await click(".sri-plan-add-members");
  t.assert.deepStrictEqual(pills(), ["Ada Park (you)", "Noor Haddad Lead"]);
});

test("a series is put in Google Calendar as one event that repeats, and its meetings are cancelled or deleted alone, from one on, or all", async (t) => {
  const library = () => store.read();
  const section = () => text(".sri-plan-calendar");
  const button = (act) => $(`.sri-plan-calendar [data-act="${act}"]`);
  const events = () =>
    sprintIds.map((_, at) => [
      sprintPlan(at)?.event?.id,
      sprintPlan(at)?.event?.master,
    ]);
  const both = ["ada@iliad.ac", "noor@iliad.ac"];
  const named = (kind, at, of = 4) =>
    `Sprint study: Sprint, ${kind} ${at} of ${of} · led by Noor Haddad`;
  t.after(() => {
    calendarRefuses = "";
  });

  // Not in the calendar, a meeting of a series offers to put the whole
  // series there, as one event: so many meetings as are still to come.
  await openSprint(1);
  let from = calendarAsked.length;
  const told = calendarTold.length;
  t.assert.match(
    section(),
    /Not in the calendar\. Putting the series there makes one event that repeats, with one Meet link, in your Google Calendar: those invited get one invitation for its 4 meetings that are still to come\. Each meeting is its own occurrence of it, with its own agenda, and its own time, length and people where it differs from the others\./v,
  );
  t.assert.match(section(), /Invited: Ada Park, Noor Haddad\./v);
  t.assert.strictEqual(button("plan-event"), null);
  t.assert.deepStrictEqual(
    [
      button("plan-event-series").textContent.trim(),
      button("plan-event-series").dataset.id,
    ],
    ["Put the series of 4 in Google Calendar and invite", sprintIds[1]],
  );
  t.assert.doesNotMatch(section(), /needs a day and a time first/v);

  // While one of them has no time, the page says so, and Google is not
  // asked.
  const last = {
    type: "save-plan",
    id: sprintIds[3],
    title: "Sprint",
    date: ahead(3),
    minutes: 30,
  };
  store.act({...last, time: null});
  await lookAgain();
  t.assert.match(
    section(),
    /Every meeting of the series needs a day and a time first\./v,
  );
  await click(button("plan-event-series"));
  t.assert.match(
    text(".sri-status"),
    /Every meeting of the series needs a day and a time first; one has none\./v,
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual(calendarAsked.length, from);
  store.act({...last, time: "10:00"});
  // One that was held is not put there, and not counted.
  store.act({type: "plan-held", id: sprintIds[0], held: true});
  await lookAgain();
  t.assert.strictEqual(
    button("plan-event-series").textContent.trim(),
    "Put the series of 3 in Google Calendar and invite",
  );
  store.act({type: "plan-held", id: sprintIds[0], held: false});
  await lookAgain();
  t.assert.doesNotMatch(section(), /needs a day and a time first/v);

  // Put there: one event that repeats, named after the project and the
  // series, then each meeting's own occurrence under its own name. Those
  // invited are told of the series, and again only of the meetings that
  // differ from it: the first, at another time and longer, and the third,
  // a day after its place.
  await click(button("plan-event-series"));
  t.assert.strictEqual(
    text(".sri-status"),
    "The series is in Google Calendar as one event that repeats. Google tells those invited.",
  );
  t.assert.deepStrictEqual(calendarAsked.slice(from), [
    ["save", null, "Sprint study: Sprint", both],
    ["instances", "series1"],
    ["save", "series1_1", named("kick-off", 1), both],
    ["save", "series1_2", named("checkpoint", 2), both],
    ["save", "series1_3", named("checkpoint", 3), both],
    ["save", "series1_4", named("round-off", 4), both],
  ]);
  t.assert.deepStrictEqual(calendarTold.slice(told), [
    "all",
    "all",
    "none",
    "all",
    "none",
  ]);
  t.assert.strictEqual(
    calendarSeries.get("series1").rule,
    "RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=4",
  );
  t.assert.match(
    calendarTexts.at(-1),
    /^Sprint study · Round-off · led by Noor Haddad\nAgenda:\n1\. Review against the sprint charter\n2\. Decision: continue, pivot or stop\n3\. Retro on the process\n\nPlanned round-off: /v,
  );
  t.assert.deepStrictEqual(events(), [
    ["series1_1", "series1"],
    ["series1_2", "series1"],
    ["series1_3", "series1"],
    ["series1_4", "series1"],
  ]);

  // The page of each now says it is in the calendar, as one occurrence of
  // the series' event, with what can be done to it alone and to all.
  const offered = () =>
    $$('.sri-plan-calendar button[data-act^="plan-event"]').map((one) => [
      one.dataset.act,
      one.textContent.trim(),
      one.dataset.id,
    ]);
  t.assert.match(section(), /In your Google Calendar, last sent today\./v);
  t.assert.strictEqual(
    squashed($(".sri-plan-series-event")),
    "This is one occurrence of the series' repeating event.",
  );
  t.assert.deepStrictEqual(offered(), [
    ["plan-event", "Update the invitation", sprintIds[1]],
    ["plan-event-cancel", "Delete this meeting's calendar event", sprintIds[1]],
    ["plan-event-series", "Update the whole series", sprintIds[1]],
    [
      "plan-event-cancel-series",
      "Delete the whole repeating calendar event",
      sprintIds[1],
    ],
  ]);
  t.assert.deepStrictEqual(
    $$(".sri-plan-calendar [data-act='open-thread']").map(
      (link) => link.dataset.id,
    ),
    [
      "https://calendar.google.com/event?eid=series1_2",
      "https://meet.google.com/abc-defg-hij",
    ],
  );

  // This meeting's invitation alone is updated: the same occurrence.
  from = calendarAsked.length;
  await click(button("plan-event"));
  t.assert.deepStrictEqual(calendarAsked.slice(from), [
    ["save", "series1_2", named("checkpoint", 2), both],
  ]);
  t.assert.strictEqual(
    text(".sri-status"),
    "In Google Calendar. Google tells those invited.",
  );
  t.assert.deepStrictEqual(events()[1], ["series1_2", "series1"]);
  // The whole series is updated: every meeting's occurrence, and no new
  // event.
  from = calendarAsked.length;
  await click(button("plan-event-series"));
  t.assert.deepStrictEqual(calendarAsked.slice(from), [
    ["save", "series1_1", named("kick-off", 1), both],
    ["save", "series1_2", named("checkpoint", 2), both],
    ["save", "series1_3", named("checkpoint", 3), both],
    ["save", "series1_4", named("round-off", 4), both],
  ]);
  t.assert.strictEqual(
    text(".sri-status"),
    "The series is in Google Calendar as one event that repeats. Google tells those invited.",
  );

  // This meeting's event alone is deleted from the calendar, on a second
  // click that says whom Google writes to: the others stay there.
  t.assert.deepStrictEqual(
    [
      button("plan-event-cancel").dataset.confirm,
      button("plan-event-cancel").title,
    ],
    [
      "Delete it there and email those invited?",
      "Deletes the event from your Google Calendar. Google emails everyone invited that it is cancelled. The meeting stays here.",
    ],
  );
  await click(button("plan-event-cancel"));
  t.assert.strictEqual(
    button("plan-event-cancel").textContent.trim(),
    "Delete it there and email those invited?",
  );
  t.assert.strictEqual(sprintPlan(1).event.id, "series1_2");
  await click(button("plan-event-cancel"));
  t.assert.deepStrictEqual(calendarAsked.at(-1), ["cancel", "series1_2"]);
  t.assert.match(text(".sri-status"), /The calendar event is cancelled/v);
  t.assert.deepStrictEqual(events(), [
    ["series1_1", "series1"],
    [undefined, undefined],
    ["series1_3", "series1"],
    ["series1_4", "series1"],
  ]);
  // With the rest of the series there and this meeting not, the page
  // offers to put this meeting there as an event of its own, not the
  // series once more (which the main process would refuse: see
  // sri-meetings.test.mjs).
  from = calendarAsked.length;
  t.assert.strictEqual(button("plan-event-series"), null);
  t.assert.strictEqual(
    button("plan-event").textContent.trim(),
    "Put in Google Calendar and invite",
  );
  t.assert.match(
    section(),
    /this meeting's own occurrence was cancelled, while others of its series are there/v,
  );

  // The whole repeating event is deleted from the calendar from the page
  // of any meeting that is in it, on a second click that says how much
  // goes and whom Google writes to; every meeting stays planned.
  await openSprint(2);
  t.assert.deepStrictEqual(
    [
      button("plan-event-cancel-series").dataset.confirm,
      button("plan-event-cancel-series").title,
    ],
    [
      "Delete every occurrence and email those invited?",
      "Deletes the whole repeating event from your Google Calendar, with every time it is held, also those that are no meeting here. Google emails everyone invited that it is cancelled. The meetings stay here.",
    ],
  );
  await click(button("plan-event-cancel-series"));
  t.assert.strictEqual(
    button("plan-event-cancel-series").textContent.trim(),
    "Delete every occurrence and email those invited?",
  );
  t.assert.strictEqual(calendarAsked.length, from);
  await click(button("plan-event-cancel-series"));
  t.assert.deepStrictEqual(calendarAsked.slice(from), [["cancel", "series1"]]);
  t.assert.strictEqual(
    text(".sri-status"),
    "The series' calendar event is cancelled. Google tells those who were invited.",
  );
  t.assert.deepStrictEqual(
    events(),
    sprintIds.map(() => [undefined, undefined]),
  );
  t.assert.match(section(), /Not in the calendar\. Putting the series there/v);
  t.assert.strictEqual(sprintIds.filter((_, at) => sprintPlan(at)).length, 4);

  // Deleting one of a series asks which of them go. While none of them is
  // in the calendar, that is all it asks.
  const remove = async (at, scope, calendar) => {
    await openSprint(at);
    await click('.sri-head-actions [data-act="delete-plan"]');
    if (scope === undefined) {
      return;
    }

    $('dialog [name="scope"]').value = scope;
    if (calendar !== undefined) {
      $(`dialog [name="calendar"][value="${calendar}"]`).checked = true;
    }

    await submit("dialog form");
    await flush();
  };

  await remove(3);
  t.assert.notStrictEqual($('dialog [name="scope"]'), null);
  t.assert.strictEqual($("dialog .sri-delete-calendar"), null);
  await click("dialog [data-cancel]");

  // Put there again, for deleting.
  await openSprint(2);
  await click(button("plan-event-series"));
  t.assert.deepStrictEqual(
    events().map(([, repeating]) => repeating),
    ["series1", "series1", "series1", "series1"],
  );

  // In the calendar, it asks as well whether what is there goes too; given
  // up, nothing does.
  const left = () => sprintIds.flatMap((_, at) => (sprintPlan(at) ? [at] : []));
  const plans = library().plans.length;
  await remove(3);
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "Delete meeting");
  t.assert.deepStrictEqual(
    $$("dialog .sri-dialog-note").map((note) => squashed(note)),
    [
      "Sprint is deleted for everyone in its project, and that cannot be undone. Its to-dos stay in the project. It is one of a series: meetings that were held are kept unless they are the one deleted here.",
    ],
  );
  t.assert.deepStrictEqual(choicesOf($('dialog [name="scope"]')), [
    ["one", "This meeting"],
    ["following", "This and the following meetings"],
    ["all", "All meetings of the series"],
  ]);
  t.assert.strictEqual($('dialog [name="scope"]').value, "one");
  t.assert.strictEqual(
    squashed($("dialog .sri-delete-calendar legend")),
    "Meetings of it are in Google Calendar",
  );
  t.assert.deepStrictEqual(
    $$('dialog .sri-delete-calendar [name="calendar"]').map((radio) => [
      radio.value,
      radio.checked,
      squashed(radio.closest("label")),
    ]),
    [
      [
        "keep",
        true,
        "Delete here only. Google Calendar is not touched: the event stays there as it is, and nobody is told.",
      ],
      [
        "delete",
        false,
        "Also delete the event from Google Calendar. Google emails the 2 people invited that it is cancelled. Where every meeting of a repeating event is deleted, the whole repeating event is deleted, with every time it is held.",
      ],
    ],
  );
  await click("dialog [data-cancel]");
  await flush();
  t.assert.deepStrictEqual(
    [$("dialog"), library().plans.length, text(".sri-title")],
    [null, plans, "Sprint"],
  );

  // Said to go from the calendar too while Google cannot be asked, nothing
  // is deleted: its event would be left behind.
  calendarRefuses = "Google cannot be reached.";
  from = calendarAsked.length;
  await remove(3, "one", "delete");
  t.assert.match(text(".sri-status"), /Google cannot be reached\./v);
  t.assert.deepStrictEqual(left(), [0, 1, 2, 3]);
  await remove(1, "all", "delete");
  t.assert.deepStrictEqual(left(), [0, 1, 2, 3]);
  t.assert.strictEqual(calendarAsked.length, from);
  calendarRefuses = "";

  // This and the following, from the third, with what is in the calendar:
  // the two are taken out of the calendar one by one, since the event that
  // repeats still has meetings, and then deleted. Their to-dos stay in the
  // project.
  const steps = sprintProject().tasks.length;
  await remove(2, "following", "delete");
  t.assert.deepStrictEqual(calendarAsked.slice(from), [
    ["cancel", "series1_3"],
    ["cancel", "series1_4"],
  ]);
  t.assert.strictEqual(
    text(".sri-status"),
    "2 meetings deleted. Its event is deleted from Google Calendar, and Google tells those invited.",
  );
  t.assert.deepStrictEqual(left(), [0, 1]);
  t.assert.strictEqual(library().plans.length, plans - 2);
  t.assert.strictEqual(sprintProject().tasks.length, steps);
  t.assert.strictEqual($("dialog"), null);
  // The page is no longer that of a meeting that is gone.
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  // Those left count themselves anew.
  await openSprint(1);
  t.assert.deepStrictEqual(seriesShown(), [
    "2 of 2 in a series, every week. ‹ The one before",
    ["‹ The one before", 0, ahead(0)],
  ]);

  // The second alone, with the dialog left as it stands: Google is asked
  // nothing, not even through the main process, and its occurrence stays
  // in the calendar.
  from = calendarAsked.length;
  const untouched = planEventAsked.length;
  await remove(1, "one");
  t.assert.deepStrictEqual(
    [calendarAsked.length, planEventAsked.length],
    [from, untouched],
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Meeting deleted. Google Calendar was not touched: the event stays there.",
  );
  t.assert.deepStrictEqual(left(), [0]);
  t.assert.strictEqual(library().plans.length, plans - 3);

  // All of them, with what is in the calendar: every meeting here of the
  // event that repeats goes, so that event is deleted whole, once, and
  // then they are deleted.
  await remove(0, "all", "delete");
  t.assert.deepStrictEqual(calendarAsked.slice(from), [["cancel", "series1"]]);
  t.assert.strictEqual(
    text(".sri-status"),
    "Meeting deleted. Its event is deleted from Google Calendar, and Google tells those invited.",
  );
  t.assert.deepStrictEqual(left(), []);
  t.assert.strictEqual(library().plans.length, plans - 4);
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  for (const one of sprintIds) {
    t.assert.strictEqual($(`[data-act="show-plan"][data-id="${one}"]`), null);
  }

  // What was committed to at them is still the project's, and says what
  // was set of it; the meeting it was set at is no longer named.
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${sprintProject().id}"]`);
  t.assert.deepStrictEqual(
    $$(".sri-step .sri-step-text").map((one) => one.textContent),
    [
      "Rerun the sweep at width 64",
      "Write it up",
      "Ask Sam or Lena",
      "Check the seeds",
    ],
  );
  t.assert.strictEqual(
    squashed($(".sri-step-history li")),
    `Renegotiated, set by Ada Park, ${setTimes("Rerun the sweep at width 64")[0]}. Before: “Rerun the sweep at width 64”, due ${dayShown(ahead(2))}`,
  );
});

test("a series is every two weeks, or every so many, and the page says what was planned of it: so many meetings, each of the first one's name and type", async (t) => {
  const library = () => store.read();
  const before = new Set(library().plans.map((one) => one.id));
  t.after(async () => {
    // What was made here, and the project of these tests, go again.
    await click('.sri-nav-item[data-go="home"]');
    for (const one of store.read().plans) {
      if (!before.has(one.id)) {
        store.act({type: "delete-plan", id: one.id});
      }
    }

    store.act({type: "delete-project", id: sprintProject().id});
    await lookAgain();
  });
  // A meeting in the project, and what is made of it with Edit: the type,
  // the day and the name of each of its series, with how many parts its
  // agenda has, and what the page then says.
  const repeated = async (title, values) => {
    await click('.sri-nav-item[data-go="meetings"]');
    await click('[data-act="new-plan"]');
    fill('dialog [name="title"]', title);
    $('dialog [name="projectId"]').value = sprintProject().id;
    await submit("dialog form");
    const {id} = library().plans.at(-1);
    await click('[data-act="edit-plan"]');
    fill('dialog [name="date"]', ahead(0));
    fill('dialog [name="time"]', "11:00");
    for (const [name, value] of Object.entries(values)) {
      // eslint-disable-next-line no-await-in-loop
      await change(`dialog [name="${name}"]`, value);
    }

    await submit("dialog form");
    t.assert.strictEqual($("dialog"), null);
    return {
      made: seriesOf(
        library(),
        library().plans.find((one) => one.id === id),
      ).map((one) => [
        one.type,
        one.date,
        one.series.weeks,
        one.title,
        one.parts.length,
      ]),
      shown: squashed($(".sri-plan-series")),
      said: text(".sri-status"),
    };
  };

  // Every two weeks, three times: the same plain meeting each time, with
  // no parts, and not a kick-off, a checkpoint and a round-off.
  t.assert.deepStrictEqual(
    await repeated("Reading group", {repeat: "2", count: "3"}),
    {
      made: [
        ["plain", ahead(0), 2, "Reading group", 0],
        ["plain", ahead(2), 2, "Reading group", 0],
        ["plain", ahead(4), 2, "Reading group", 0],
      ],
      shown: "1 of 3 in a series, every 2 weeks. The next ›",
      said: "3 meetings planned, one every 2 weeks, each named Reading group.",
    },
  );
  // Every five weeks, as typed in, up to a day that leaves room for two.
  t.assert.deepStrictEqual(
    await repeated("Review", {
      repeat: "custom",
      weeks: "5",
      ends: "date",
      until: ahead(9, 6),
    }),
    {
      made: [
        ["plain", ahead(0), 5, "Review", 0],
        ["plain", ahead(5), 5, "Review", 0],
      ],
      shown: "1 of 2 in a series, every 5 weeks. The next ›",
      said: "2 meetings planned, one every 5 weeks, each named Review.",
    },
  );

  // Of a meeting said to be a checkpoint in the same dialog: every one of
  // the series is a checkpoint, the last as well, each with the parts a
  // checkpoint starts out with.
  const typed = await repeated("Standing check", {
    planType: "checkpoint",
    repeat: "1",
    count: "3",
  });
  const parts = planTemplate("checkpoint").length;
  t.assert.strictEqual(parts, 3);
  t.assert.deepStrictEqual(typed, {
    made: [
      ["checkpoint", ahead(0), 1, "Standing check", parts],
      ["checkpoint", ahead(1), 1, "Standing check", parts],
      ["checkpoint", ahead(2), 1, "Standing check", parts],
    ],
    shown: "1 of 3 in a series, every week. The next ›",
    said: "3 meetings planned, one every week, each named Standing check.",
  });
  t.assert.doesNotMatch(typed.said, /kick-off|round-off/v);
});

// ------------ memos, charters, the record, and what the owner's app does

// What the page does by itself once a minute for the meetings that are the
// signed-in person's (reminding of a memo, saying in a thread that a draft
// is there) is private to it, and run by an interval that no test waits
// for. Here it is run by hand, on the workspace the page was mounted with,
// which is caught as the page is looked at.
let mounted;
const caught = (workspace) => {
  mounted = workspace;
};

const byItself = async (what, ...handed) => {
  if (mounted === undefined) {
    const {load} = SriWorkspace.prototype;
    SriWorkspace.prototype.load = async function () {
      caught(this);
      return load.call(this);
    };

    await lookAgain();
    SriWorkspace.prototype.load = load;
  }

  await mounted[what](...handed);
  await flush();
};

// What a bringing up to date begins with: the page takes the library as
// the main process has it now, and does not draw itself afresh while a box
// is being typed into. So what was changed in the store behind the page,
// as by someone else whose change was fetched, is in the page's library
// while its boxes still show what they showed.
const fetchedUnderThePage = async () => byItself("shareStep", {step: "revs"});

// The project of the tests below, which has a channel in Zulip, and the
// meetings of its series in their order: a kick-off some days ago, a
// checkpoint tomorrow, one a week after that, and a round-off.
const memoChannel =
  "https://alignment-theory.zulipchat.com/#narrow/channel/88-memo-study";
let memoIds = [];
const memoProject = () =>
  store.read().projects.find((one) => one.title === "Memo study");
const memoPlan = (at) =>
  store.read().plans.find((one) => one.id === memoIds[at]);
const memoStep = (words) =>
  memoProject().tasks.find((step) => step.text === words);
const known = (name) => store.read().people.find((one) => one.name === name);
// The page of a meeting, opened from the Meetings page: one of the series,
// or any by its id.
const openPlan = async (id) => {
  await click('.sri-nav-item[data-go="meetings"]');
  await click(`[data-act="show-plan"][data-id="${id}"]`);
  await flush();
};

const openMemo = async (at) => openPlan(memoIds[at]);
// A day and a time so many hours from now, as a meeting is given them: said
// in UTC, to the minute.
const hoursFromNow = (hours) => {
  const when = new Date(Date.now() + hours * 3_600_000).toISOString();
  return {date: when.slice(0, 10), time: when.slice(11, 16), zone: "UTC"};
};

// When a meeting starts, and a moment as the page says one in few words:
// "Tue, Jan 5, 03:30 PM".
const startOf = (plan) => zonedMoment(plan.date, plan.time, plan.zone);
const momentShown = (moment) =>
  moment.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
// A day in full, as "2027-01-12" is written: "Tue, Jan 12, 2027".
const dayInFull = (day) => fullDay(...day.split("-").map(Number));
// A box of the page that was typed into and left.
const typedInto = async (box, value) => {
  box.value = value;
  box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
};

// What a list of names and what goes under each says, pair by pair.
const pairsOf = (list) =>
  [...list.querySelectorAll("dt")].map((term) => [
    squashed(term),
    squashed(term.nextElementSibling),
  ]);
// What the memo's section says about the memo, under its head.
const memoAbout =
  "Three to five lines in all, a day before the meeting. It is read before the meeting, and its blockers stand in the agenda.";
// And of reminding, while no reminder waits in Zulip yet: who is written to
// in whose name, and that Zulip sends it once that person's app has put it
// there.
const memoAhead =
  "If there is none by then, each other person of the project gets a direct message in Zulip from Ada Park, whose meeting this is. It is put in Zulip ahead of time once Ada Park's app has run, and Zulip then sends it whether or not any app is open.";

test("a checkpoint has a weekly memo, typed where it stands: its blockers stand in the agenda, and it is the first thing to read beforehand", async (t) => {
  const library = () => store.read();
  // Nothing was written on a meeting's page yet, so the artifacts list no
  // such thing.
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.strictEqual($(".sri-written"), null);

  // A project with a channel and four people, one of them with no Zulip
  // account, and a series of four meetings in it, a week apart: all of
  // them the meetings of whoever planned the first.
  store.act({
    type: "create-project",
    title: "Memo study",
    description: "",
    channel: memoChannel,
  });
  for (const name of ["Noor Haddad", "Lena Brandt", "Sam Visitor"]) {
    store.act({type: "add-member", id: memoProject().id, name});
  }

  const {id: first} = store
    .act({
      type: "plan-meeting",
      projectId: memoProject().id,
      questionId: null,
      title: "Memo sync",
    })
    .plans.at(-1);
  store.act({
    type: "save-plan",
    id: first,
    title: "Memo sync",
    date: toDay(addDays(new Date(), -6)),
    time: "15:30",
    minutes: 45,
    zone: "UTC",
  });
  store.act({type: "plan-repeat", id: first, weeks: 1, count: 4});
  memoIds = seriesOf(
    library(),
    library().plans.find((one) => one.id === first),
  ).map((one) => one.id);
  // Made to repeat, it is the same plain meeting four times. Here the four
  // are the meetings of a sprint, each given its type.
  t.assert.deepStrictEqual(
    memoIds.map((_, at) => memoPlan(at).type),
    ["plain", "plain", "plain", "plain"],
  );
  for (const [at, planType] of [
    "kickoff",
    "checkpoint",
    "checkpoint",
    "roundoff",
  ].entries()) {
    const {id, title, date, time, minutes} = memoPlan(at);
    store.act({type: "save-plan", id, title, date, time, minutes, planType});
  }

  await lookAgain();
  t.assert.deepStrictEqual(
    memoIds.map((_, at) => [memoPlan(at).type, memoPlan(at).ownerId]),
    [
      ["kickoff", library().me],
      ["checkpoint", library().me],
      ["checkpoint", library().me],
      ["roundoff", library().me],
    ],
  );

  // The second checkpoint, more than a week from now. Its memo stands above
  // its agenda: none yet, when it is due (a day before the meeting), and
  // who is reminded by whose app if there is none by then. (Its project
  // has a Zulip channel, and Zulip has not said yet which channels are
  // private: until it does, the page takes this one to be.)
  const plan = () => memoPlan(2);
  await openMemo(2);
  const due = new Date(startOf(plan()).getTime() - 24 * 3_600_000);
  const none = `None yet · due ${momentShown(due)}`;
  t.assert.strictEqual(text(".sri-plan-type"), "Checkpoint");
  t.assert.match(text(".sri-lede"), / · Memo study · Ada Park's meeting ?$/v);
  t.assert.strictEqual(
    $("section.sri-plan-memo").nextElementSibling,
    $("section.sri-plan-agenda"),
  );
  t.assert.strictEqual(text(".sri-plan-memo .sri-heading"), "Weekly memo");
  t.assert.strictEqual(text(".sri-plan-memo .sri-count"), none);
  const note = () => squashed($(".sri-memo-note"));
  t.assert.strictEqual(note(), `${memoAbout} ${memoAhead}`);
  // Its four parts are boxes to type into.
  const boxes = () => $$('.sri-plan-memo [data-change="plan-memo"]');
  const box = (field) =>
    $(`.sri-plan-memo [data-change="plan-memo"][data-field="${field}"]`);
  t.assert.deepStrictEqual(
    boxes().map((one) => [
      one.tagName,
      one.dataset.field,
      squashed(one.closest("label")),
      one.value,
      one.maxLength,
    ]),
    [
      ["TEXTAREA", "state", "Current state", "", 2000],
      ["TEXTAREA", "changed", "What changed", "", 2000],
      ["TEXTAREA", "blockers", "Blockers", "", 2000],
      ["TEXTAREA", "next", "Next week's to-dos", "", 2000],
    ],
  );
  const clear = () => $('.sri-plan-memo [data-act="memo-clear"]');
  const blockers = () => $(`${partOf("blockers")} .sri-memo-blockers`);
  const toRead = () => text(".sri-plan-reading .sri-count");
  t.assert.deepStrictEqual(
    [clear(), blockers(), $(".sri-memo-read"), toRead()],
    [null, null, null, "0"],
  );

  // A box left with nothing in it writes no memo.
  const before = JSON.stringify(library());
  await typedInto(box("state"), "  \n ");
  t.assert.strictEqual(JSON.stringify(library()), before);
  box("state").value = "";

  // Its first words make the memo, written by whoever is signed in, which
  // the page says; nobody is to be reminded of it any more.
  const began = Date.now();
  await typedInto(box("blockers"), "Width 64 fails on seed 3.");
  const {at, ...written} = plan().memo;
  t.assert.deepStrictEqual(written, {
    state: "",
    changed: "",
    blockers: "Width 64 fails on seed 3.",
    next: "",
    by: "Ada Park",
  });
  t.assert.ok(Date.parse(at) >= began - 1000);
  t.assert.strictEqual(
    text(".sri-plan-memo .sri-count"),
    "Written by Ada Park, today",
  );
  t.assert.strictEqual(note(), memoAbout);
  t.assert.deepStrictEqual(
    boxes().map((one) => one.value),
    ["", "", "Width 64 fails on seed 3.", ""],
  );
  t.assert.deepStrictEqual(
    [squashed(clear()), clear().dataset.id, clear().dataset.confirm],
    ["Take the memo away", plan().id, "Really take away?"],
  );
  // Its blockers stand in the part of the agenda that is about blockers,
  // under what that part says of itself.
  t.assert.strictEqual(
    squashed(blockers()),
    "From the memo of Ada Park: Width 64 fails on seed 3.",
  );
  t.assert.strictEqual(
    squashed($(`${partOf("blockers")} .sri-block-body .sri-row-meta`)),
    "The two or three that matter most this week.",
  );
  // And it is the first thing to read before the meeting, counted there:
  // the parts of it that say something, each under its name.
  t.assert.strictEqual(toRead(), "1");
  t.assert.strictEqual(
    $(".sri-plan-reading .sri-section-head").nextElementSibling,
    $(".sri-memo-read"),
  );
  t.assert.strictEqual(
    squashed($(".sri-memo-read .sri-row-meta")),
    "The weekly memo, by Ada Park, today",
  );
  t.assert.deepStrictEqual(pairsOf($(".sri-memo-read dl")), [
    ["Blockers", "Width 64 fails on seed 3."],
  ]);

  // More of it is typed into the other boxes, each kept as its box is left
  // without the page being drawn afresh under the typing.
  const state = box("state");
  await typedInto(state, "The sweep ran at three widths.");
  await typedInto(box("next"), "Rerun width 64 with five seeds.");
  t.assert.strictEqual(state.isConnected, true);
  t.assert.strictEqual(text(".sri-status"), "Saved.");
  t.assert.deepStrictEqual(
    [plan().memo.state, plan().memo.changed, plan().memo.blockers],
    ["The sweep ran at three widths.", "", "Width 64 fails on seed 3."],
  );
  t.assert.deepStrictEqual(
    [plan().memo.next, plan().memo.by],
    ["Rerun width 64 with five seeds.", "Ada Park"],
  );
  // Only the box that was typed into is saved. While this page shows the
  // memo as it was, with the caret in one of its boxes, Noor writes in two
  // others on her computer, and that is fetched: the library has her
  // words, and the boxes here still show the old ones.
  await byItself("render");
  box("changed").focus();
  t.assert.strictEqual(document.activeElement, box("changed"));
  const memoNow = () => {
    const {state, changed, blockers, next} = plan().memo;
    return {state, changed, blockers, next};
  };

  store.act({
    type: "plan-memo",
    id: plan().id,
    memo: {
      ...memoNow(),
      blockers: "Noor: seed 3 is fixed.",
      next: "Noor: rerun with ten seeds.",
    },
    by: "Noor Haddad",
  });
  await fetchedUnderThePage();
  t.assert.deepStrictEqual(
    boxes().map((one) => one.value),
    [
      "The sweep ran at three widths.",
      "",
      "Width 64 fails on seed 3.",
      "Rerun width 64 with five seeds.",
    ],
  );
  // The box typed into here goes to the library with what the library has
  // in the others now: her words, not the old ones this page still shows,
  // which are not put back.
  await typedInto(box("changed"), "Seed 3 was looked at.");
  t.assert.deepStrictEqual(actionsSent.at(-1), {
    type: "plan-memo",
    id: plan().id,
    memo: {
      state: "The sweep ran at three widths.",
      changed: "Seed 3 was looked at.",
      blockers: "Noor: seed 3 is fixed.",
      next: "Noor: rerun with ten seeds.",
    },
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(memoNow(), actionsSent.at(-1).memo);
  // Typed into a box she wrote in, what is typed here stands: of two who
  // write in the same box, the later one.
  await typedInto(box("blockers"), "Width 64 fails on seed 3.");
  t.assert.deepStrictEqual(memoNow(), {
    state: "The sweep ran at three widths.",
    changed: "Seed 3 was looked at.",
    blockers: "Width 64 fails on seed 3.",
    next: "Noor: rerun with ten seeds.",
  });
  // (As the test goes on from: nothing changed, and the to-dos as before.)
  await typedInto(box("changed"), "");
  box("next").value = "Rerun width 64 with five seeds.";
  await typedInto(box("next"), "Rerun width 64 with five seeds.");
  t.assert.deepStrictEqual(memoNow(), {
    state: "The sweep ran at three widths.",
    changed: "",
    blockers: "Width 64 fails on seed 3.",
    next: "Rerun width 64 with five seeds.",
  });

  // A box that several people write in is typed into: what the others
  // wrote is fetched at once, where a project is on Iliad's server, and
  // not only at the next quarter of a minute. A box of another kind
  // starts nothing.
  const serviceAsked = [];
  const service = serviceSays;
  serviceSays = (request) => {
    serviceAsked.push([request.method, request.path]);
    return undefined;
  };

  t.after(() => {
    serviceSays = service;
  });
  t.assert.ok(library().projects.some((one) => one.shared));
  const focused = async (one) => {
    await wait(30);
    await flush();
    const before = serviceAsked.length;
    one.dispatchEvent(new dom.window.FocusEvent("focusin", {bubbles: true}));
    await wait(30);
    await flush();
    return serviceAsked.length > before;
  };

  t.assert.strictEqual(await focused($(".sri-part-notes")), true);
  t.assert.strictEqual(
    await focused($('.sri-plan-todos [data-form="add-step"] input')),
    false,
  );
  t.assert.strictEqual(await focused(box("state")), true);
  t.assert.strictEqual($(".sri-part-notes").dataset.change, "part-notes");
  serviceSays = service;

  // At the next look all of it is there to be read, in the order of its
  // parts, and in its boxes.
  await lookAgain();
  t.assert.deepStrictEqual(pairsOf($(".sri-memo-read dl")), [
    ["Current state", "The sweep ran at three widths."],
    ["Blockers", "Width 64 fails on seed 3."],
    ["Next week's to-dos", "Rerun width 64 with five seeds."],
  ]);
  t.assert.deepStrictEqual(
    boxes().map((one) => one.value),
    [
      "The sweep ran at three widths.",
      "",
      "Width 64 fails on seed 3.",
      "Rerun width 64 with five seeds.",
    ],
  );

  // Emptied box by box, the memo goes with the last of its words: there is
  // none again, nothing of it in the agenda and nothing of it to read.
  await typedInto(box("state"), "");
  await typedInto(box("next"), "");
  t.assert.strictEqual(plan().memo.blockers, "Width 64 fails on seed 3.");
  await typedInto(box("blockers"), "");
  t.assert.strictEqual(plan().memo, null);
  t.assert.strictEqual(text(".sri-plan-memo .sri-count"), none);
  t.assert.deepStrictEqual(
    [clear(), blockers(), $(".sri-memo-read"), toRead()],
    [null, null, null, "0"],
  );

  // Written again, it is taken away with its button, on a second click.
  await typedInto(box("changed"), "Seed 3 was rerun.");
  t.assert.strictEqual(plan().memo.changed, "Seed 3 was rerun.");
  await click(clear());
  t.assert.strictEqual(squashed(clear()), "Really take away?");
  t.assert.strictEqual(plan().memo.changed, "Seed 3 was rerun.");
  await click(clear());
  t.assert.strictEqual(plan().memo, null);
  t.assert.strictEqual(text(".sri-status"), "The memo is taken away.");
  t.assert.deepStrictEqual(
    boxes().map((one) => one.value),
    ["", "", "", ""],
  );
  t.assert.strictEqual(clear(), null);

  // A checkpoint that is nobody's has nobody whose app would remind anyone,
  // which it says, with where that is changed.
  store.act({type: "plan-owner", id: plan().id, ownerId: null});
  await lookAgain();
  t.assert.strictEqual(text(".sri-plan-owner"), "nobody's meeting yet");
  t.assert.strictEqual(
    note(),
    `${memoAbout} This meeting has nobody whose it is, so nobody is reminded: choose someone under Add members.`,
  );
  store.act({type: "plan-owner", id: plan().id, ownerId: library().me});
  // One with no day and no time has no moment its memo is due at.
  const loose = store
    .act({
      type: "plan-meeting",
      projectId: memoProject().id,
      questionId: null,
      title: "Loose check",
      planType: "checkpoint",
    })
    .plans.at(-1);
  await lookAgain();
  await openPlan(loose.id);
  t.assert.strictEqual(text(".sri-title"), "Loose check");
  t.assert.strictEqual(text(".sri-plan-memo .sri-count"), "None yet");
  t.assert.strictEqual(
    note(),
    `${memoAbout} Give the meeting a day and a time, and its people are reminded a day before it if there is no memo.`,
  );
  store.act({type: "delete-plan", id: loose.id});
  await lookAgain();

  // Only a checkpoint has a memo: a kick-off and a round-off have none.
  for (const which of [0, 3]) {
    // eslint-disable-next-line no-await-in-loop
    await openMemo(which);
    t.assert.strictEqual($(".sri-plan-memo"), null, memoPlan(which).type);
    t.assert.strictEqual($(".sri-memo-read"), null, memoPlan(which).type);
  }
});

test("only the people of a project whose Zulip channel is private are reminded of a memo, which the memo's section says; and the page does that whichever side of the app is shown", async (t) => {
  t.after(() => {
    zulipSays = () => undefined;
    serviceSays = () => undefined;
  });
  // The first checkpoint of the series is Ada's, has no memo and starts in
  // three hours: its memo is due, and nobody was reminded of it.
  const id = memoIds[1];
  const plan = () => memoPlan(1);
  store.act({
    type: "save-plan",
    id,
    title: "Memo sync",
    minutes: 45,
    ...hoursFromNow(3),
  });
  t.assert.deepStrictEqual(
    [plan().ownerId, plan().memo, plan().reminded, plan().held],
    [store.read().me, null, "", false],
  );
  t.assert.strictEqual(memoProject().channel, memoChannel);
  // Zulip, stood in for: what it says of its channels, where `closed` are
  // those only the people invited can read (left out: it does not say),
  // and what it answers to a direct message. It takes none here, so that
  // nobody is noted as reminded and the next minute tries again.
  let closed;
  zulipSays = (script) => {
    switch (ran(script).name) {
      case "zulipColors": {
        return {colors: [], ...(closed !== undefined && {closed})};
      }

      case "zulipDirect": {
        return {ok: false, error: "Not allowed"};
      }

      default: {
        return undefined;
      }
    }
  };

  const from = zulipAsked.length;
  const tried = () =>
    zulipRan("zulipDirect", from).map(([, asked]) => asked.to);
  // The page is looked at, which asks Zulip about its channels; a minute
  // passes on it; whoever was written to then.
  const minute = async () => {
    await lookAgain();
    const before = tried().length;
    await byItself("remindMemos");
    return tried().slice(before);
  };

  // What the memo's section says of reminding, after what a memo is.
  const says = async () => {
    await openMemo(1);
    return squashed($(".sri-memo-note")).slice(memoAbout.length + 1);
  };

  const reminds = memoAhead;
  const nobody =
    "Nobody is reminded of it: reminders go only to the people of a project whose Zulip channel is private.";

  // Zulip has not said which channels are private: nobody is written to
  // yet. (The section goes by the channel there is, until Zulip says.)
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.strictEqual(await says(), reminds);
  // Zulip says, and the project's channel is not one of the private ones:
  // anyone may be in it, and nobody is written to, which the section says.
  closed = [77];
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.strictEqual(await says(), nobody);
  closed = [];
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.strictEqual(await says(), nobody);
  // A project with no channel says nothing of who reads it: nobody is
  // written to, whatever is private.
  closed = [88];
  const {title, description, notes, tasks} = memoProject();
  const project = {
    type: "save-project",
    id: memoProject().id,
    title,
    description,
    notes,
    tasks,
  };
  store.act({...project, channel: ""});
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.strictEqual(await says(), nobody);
  t.assert.strictEqual(plan().reminded, "");
  // With its channel again, which is private: its other people who have a
  // Zulip account are written to. (Zulip took the message for neither.)
  store.act({...project, channel: memoChannel});
  t.assert.deepStrictEqual(await minute(), [12, 13]);
  t.assert.strictEqual(await says(), reminds);
  t.assert.strictEqual(plan().reminded, "");

  // None of this waits for Central Command to be looked at. With the Zulip
  // side in front, the quarter minutes of the page's own timer pass: in
  // one minute of them the people are written to once more, and the
  // projects are brought up to date with the service.
  const serviceAsked = [];
  serviceSays = (request) => {
    serviceAsked.push([request.method, request.path]);
    return undefined;
  };

  t.assert.strictEqual(quarterMinutes.length, 1);
  await click('[data-workspace="zulip"]');
  t.assert.strictEqual($("#sri").hidden, true);
  await flush();
  await wait(50);
  await flush();
  const [before, asked] = [tried().length, serviceAsked.length];
  for (let quarter = 0; quarter < 4; quarter++) {
    quarterMinutes[0]();
    // eslint-disable-next-line no-await-in-loop
    await flush();
  }

  await until(() => tried().length >= before + 2);
  await until(() => serviceAsked.length > asked);
  t.assert.strictEqual($("#sri").hidden, true);
  t.assert.deepStrictEqual(tried().slice(before), [12, 13]);
  t.assert.ok(
    serviceAsked
      .slice(asked)
      .some(([method, path]) => method === "GET" && path === "/projects"),
    JSON.stringify(serviceAsked.slice(asked)),
  );
  t.assert.strictEqual(plan().reminded, "");
  await click('[data-workspace="sri"]');
  await flush();
});

test("the app of whoever a checkpoint is reminds the project's other people of its memo, once, in the day before the meeting", async (t) => {
  const library = () => store.read();
  t.after(() => {
    zulipSays = () => undefined;
  });

  // What is run in the Zulip page to remind someone: a direct message to
  // that person, under Zulip's own request token.
  const sent = [];
  const fetched = t.mock.method(
    globalThis,
    "fetch",
    async (address, options) => {
      sent.push([address, options.method, options.headers, [...options.body]]);
      return {ok: true, status: 200, json: async () => ({id: 901})};
    },
  );
  const token = document.createElement("input");
  token.name = "csrfmiddlewaretoken";
  token.value = "tok";
  document.body.append(token);
  const message = {to: 12, content: "Hello"};
  t.assert.deepStrictEqual(await zulipDirect(message), {ok: true, id: 901});
  t.assert.deepStrictEqual(sent, [
    [
      "/json/messages",
      "POST",
      {"X-CSRFToken": "tok"},
      [
        ["type", "direct"],
        ["to", "[12]"],
        ["content", "Hello"],
      ],
    ],
  ]);
  fetched.mock.mockImplementation(async () => ({
    ok: false,
    status: 400,
    json: async () => ({msg: "Invalid user"}),
  }));
  t.assert.deepStrictEqual(await zulipDirect(message), {
    ok: false,
    error: "Invalid user",
  });
  fetched.mock.mockImplementation(async () => ({
    ok: false,
    status: 502,
    async json() {
      throw new Error("Not JSON");
    },
  }));
  t.assert.deepStrictEqual(await zulipDirect(message), {
    ok: false,
    error: "Zulip refused it (502).",
  });
  token.remove();
  t.assert.match((await zulipDirect(message)).error, /Nobody is signed in/v);
  fetched.mock.restore();

  // The first checkpoint of the series is Ada's, who is signed in. Of the
  // project's four people one is her and one has no Zulip account.
  const id = memoIds[1];
  const plan = () => memoPlan(1);
  const [ada, noor] = [known("Ada Park"), known("Noor Haddad")];
  t.assert.deepStrictEqual(
    [library().me, plan().ownerId, plan().type, plan().memo, plan().reminded],
    [ada.id, ada.id, "checkpoint", null, ""],
  );
  t.assert.deepStrictEqual(
    memoProject().members.map((one) => {
      const person = library().people.find((each) => each.id === one.personId);
      return [person.name, person.zulipId];
    }),
    [
      ["Ada Park", 11],
      ["Noor Haddad", 12],
      ["Lena Brandt", 13],
      ["Sam Visitor", null],
    ],
  );
  // Zulip, stood in for: what it answers to a direct message, and that the
  // project's channel is one only the people invited can read. Only the
  // people of such a channel are reminded.
  let answers = () => ({ok: true, id: 950});
  zulipSays = (script) => {
    switch (ran(script).name) {
      case "zulipDirect": {
        return answers(ran(script).argument);
      }

      case "zulipColors": {
        return {colors: [], closed: [88]};
      }

      default: {
        return undefined;
      }
    }
  };
  const from = zulipAsked.length;
  const reminders = () => zulipRan("zulipDirect", from);
  // The checkpoint starts so many hours from now, and whatever else is so
  // of it; a minute passes on the page, and whoever was written to then.
  const minute = async (hours, changes = []) => {
    store.act({
      type: "save-plan",
      id,
      title: "Memo sync",
      minutes: 45,
      ...hoursFromNow(hours),
    });
    for (const one of changes) {
      store.act(one);
    }

    await lookAgain();
    const before = reminders().length;
    await byItself("remindMemos");
    return reminders().slice(before);
  };

  // More than a day before the meeting the memo is not due: nobody is
  // reminded yet.
  t.assert.deepStrictEqual(await minute(30), []);
  // Once the meeting has begun it is too late for one: nobody is reminded
  // any more, and its page says when the memo was due.
  t.assert.deepStrictEqual(await minute(-1), []);
  await openMemo(1);
  t.assert.strictEqual(
    text(".sri-plan-memo .sri-count"),
    `None yet · was due ${momentShown(
      new Date(startOf(plan()).getTime() - 24 * 3_600_000),
    )}`,
  );
  // In the day before it, nobody is reminded of a memo that is there.
  t.assert.deepStrictEqual(
    await minute(3, [
      {
        type: "plan-memo",
        id,
        memo: {state: "On track.", changed: "", blockers: "", next: ""},
        by: "Noor Haddad",
      },
    ]),
    [],
  );
  // Nor of that of a meeting that was held.
  t.assert.deepStrictEqual(
    await minute(3, [
      {type: "plan-memo", id, memo: null},
      {type: "plan-held", id, held: true},
    ]),
    [],
  );
  // Nor by the app of someone whose meeting it is not: it is the owner's
  // that reminds, and nobody's where the meeting is nobody's.
  t.assert.deepStrictEqual(
    await minute(3, [
      {type: "plan-held", id, held: false},
      {type: "plan-owner", id, ownerId: noor.id},
    ]),
    [],
  );
  t.assert.deepStrictEqual(
    await minute(3, [{type: "plan-owner", id, ownerId: null}]),
    [],
  );
  t.assert.deepStrictEqual(reminders(), []);
  t.assert.strictEqual(plan().reminded, "");

  // Ada's again, with no memo, in the day before it, but with no Zulip page
  // to send from: the first of them is tried, and nothing is noted as done.
  answers = () => undefined;
  t.assert.deepStrictEqual(
    (await minute(3, [{type: "plan-owner", id, ownerId: ada.id}])).map(
      ([origin, asked]) => [origin, asked.to],
    ),
    [[undefined, 12]],
  );
  t.assert.strictEqual(plan().reminded, "");
  // Nor where Zulip takes the message for nobody.
  answers = () => ({ok: false, error: "Not allowed"});
  t.assert.deepStrictEqual(
    (await minute(3)).map(([, asked]) => asked.to),
    [12, 13],
  );
  t.assert.strictEqual(plan().reminded, "");
  // An observer follows the project and writes no memo: one is not
  // reminded of it, while everyone else is as before.
  const seat = (as) => ({
    type: "member-as",
    id: memoProject().id,
    personId: noor.id,
    as,
  });
  t.assert.deepStrictEqual(
    (await minute(3, [seat("observer")])).map(([, asked]) => asked.to),
    [13],
  );
  t.assert.deepStrictEqual(
    (await minute(3, [seat("lead")])).map(([, asked]) => asked.to),
    [12, 13],
  );
  t.assert.deepStrictEqual(
    (await minute(3, [seat("")])).map(([, asked]) => asked.to),
    [12, 13],
  );
  t.assert.strictEqual(plan().reminded, "");

  // So it is tried again a minute later. With Zulip there, each of the
  // project's people but Ada herself gets a direct message from her, as
  // far as they have a Zulip account: it names the project, the meeting,
  // its day and time, what a memo is made of, where it is written and who
  // sent it.
  answers = () => ({ok: true, id: 950});
  const began = Date.now();
  const told = await minute(3);
  const content = [
    `The weekly memo for **Memo study** is due: its checkpoint **Memo sync** is on ${plan().date} at ${plan().time} (${zonePlace("UTC")} time), and nobody has written the memo yet.`,
    "It is three to five lines in all: current state, what changed, blockers, next week's to-dos.",
    "Write it in Central Command, on that meeting's page (Meetings, then Memo sync). This reminder is sent by the app for Ada Park, whose meeting it is.",
  ].join("\n");
  t.assert.deepStrictEqual(told, [
    [undefined, {to: 12, content}],
    [undefined, {to: 13, content}],
  ]);
  // That they were reminded is noted on the meeting, and said.
  const {reminded} = plan();
  t.assert.ok(Date.parse(reminded) >= began - 1000);
  t.assert.strictEqual(reminded, new Date(Date.parse(reminded)).toISOString());
  t.assert.strictEqual(
    text(".sri-status"),
    "2 people of Memo study reminded of the memo for Memo sync.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  await openMemo(1);
  t.assert.strictEqual(
    squashed($(".sri-memo-note")),
    `${memoAbout} The project's people were reminded today.`,
  );

  // Once: a minute later, and whenever the page is looked at after that,
  // nobody is written to again.
  t.assert.deepStrictEqual(await minute(3), []);
  t.assert.deepStrictEqual(await minute(2), []);
  // (All that was tried: one with no Zulip page, two that Zulip refused,
  // five while Noor was an observer and then was none, and these two.)
  t.assert.strictEqual(reminders().length, 10);
  t.assert.strictEqual(plan().reminded, reminded);

  // The second checkpoint, with only Ada and someone without a Zulip
  // account left in the project: there is nobody to remind, which is said
  // once, and the meeting is not noted as one whose people were reminded,
  // nor does its page say so.
  const [alone, later] = [memoIds[2], () => memoPlan(2)];
  for (const personId of [noor.id, known("Lena Brandt").id]) {
    store.act({type: "drop-member", id: memoProject().id, personId});
  }

  store.act({
    type: "save-plan",
    id: alone,
    title: "Memo sync",
    minutes: 45,
    ...hoursFromNow(3),
  });
  await lookAgain();
  await byItself("remindMemos");
  t.assert.strictEqual(reminders().length, 10);
  t.assert.strictEqual(later().reminded, "");
  t.assert.strictEqual(
    text(".sri-status"),
    "Nobody else is in Memo study to remind of the memo for Memo sync.",
  );
  await openMemo(2);
  t.assert.doesNotMatch(squashed($(".sri-memo-note")), /were reminded/v);
  mounted.status.textContent = "";
  await byItself("remindMemos");
  t.assert.strictEqual(text(".sri-status"), "");
  // Whoever joins before the meeting starts is still reminded.
  store.act({type: "add-member", id: memoProject().id, name: "Noor Haddad"});
  await lookAgain();
  await byItself("remindMemos");
  t.assert.deepStrictEqual(
    reminders()
      .slice(10)
      .map(([, asked]) => asked.to),
    [12],
  );
  t.assert.ok(Date.parse(later().reminded) > 0);
  await openMemo(2);
  t.assert.strictEqual(
    squashed($(".sri-memo-note")),
    `${memoAbout} The project's people were reminded today.`,
  );
  store.act({type: "add-member", id: memoProject().id, name: "Lena Brandt"});
});

test("a reminder of the memo that could not reach everyone at once is not sent a second time to those it reached", async (t) => {
  t.after(() => {
    zulipSays = () => undefined;
  });
  const [ada, noor, lena] = [
    known("Ada Park"),
    known("Noor Haddad"),
    known("Lena Brandt"),
  ];
  // A checkpoint of Ada's, who is signed in, three hours from now, with no
  // memo: Noor and Lena are to be reminded.
  const made = store
    .act({
      type: "plan-meeting",
      projectId: memoProject().id,
      questionId: null,
      title: "Late sync",
      planType: "checkpoint",
    })
    .plans.at(-1);
  t.after(() => {
    store.act({type: "delete-plan", id: made.id, scope: "one"});
  });
  store.act({
    type: "save-plan",
    id: made.id,
    title: "Late sync",
    minutes: 45,
    ...hoursFromNow(3),
  });
  const plan = () => store.read().plans.find((one) => one.id === made.id);
  t.assert.deepStrictEqual(
    [plan().ownerId, plan().type, plan().reminded],
    [ada.id, "checkpoint", ""],
  );

  // Zulip takes the message for Noor; then the Zulip page is gone (it was
  // loaded again, or the network dropped) before Lena's is sent.
  let gone = true;
  zulipSays = (script) => {
    const {name, argument} = ran(script);
    if (name !== "zulipDirect") {
      return undefined;
    }

    return gone && argument.to === lena.zulipId
      ? undefined
      : {ok: true, id: 960};
  };

  const from = zulipAsked.length;
  const written = () =>
    zulipRan("zulipDirect", from).map(([, asked]) => asked.to);
  await lookAgain();
  await byItself("remindMemos");
  t.assert.deepStrictEqual(written(), [noor.zulipId, lena.zulipId]);
  t.assert.strictEqual(plan().reminded, "");

  // A minute later the page is back: Lena is written to, and Noor, who has
  // the reminder already, is not written to again.
  gone = false;
  await byItself("remindMemos");
  t.assert.deepStrictEqual(written(), [
    noor.zulipId,
    lena.zulipId,
    lena.zulipId,
  ]);
  t.assert.ok(Date.parse(plan().reminded) > 0);
  t.assert.strictEqual(
    text(".sri-status"),
    "2 people of Memo study reminded of the memo for Late sync.",
  );
  // And nobody after that.
  await byItself("remindMemos");
  t.assert.strictEqual(written().length, 3);
});

// ------------------------- the reminders of memos that wait in Zulip

test("a reminder is put in Zulip to wait there, what waits is listed and one is taken back, each by a request under Zulip's own token", async (t) => {
  const sent = [];
  let answers = () => ({
    ok: true,
    status: 200,
    json: async () => ({scheduled_message_id: 71}),
  });
  t.mock.method(globalThis, "fetch", async (address, options) => {
    sent.push([
      address,
      options?.method,
      options?.headers,
      options?.body === undefined ? undefined : [...options.body],
    ]);
    return answers();
  });
  const token = document.createElement("input");
  token.name = "csrfmiddlewaretoken";
  token.value = "tok";
  document.body.append(token);
  t.after(() => {
    token.remove();
  });

  // Scheduled: a direct message to one person, for a moment said in whole
  // seconds, which Zulip gives a number of its own.
  const message = {to: 12, content: "Hello", at: 1_800_000_000.4};
  t.assert.deepStrictEqual(await zulipSchedule(message), {ok: true, id: 71});
  t.assert.deepStrictEqual(sent.splice(0), [
    [
      "/json/scheduled_messages",
      "POST",
      {"X-CSRFToken": "tok"},
      [
        ["type", "direct"],
        ["to", "[12]"],
        ["content", "Hello"],
        ["scheduled_delivery_timestamp", "1800000000"],
      ],
    ],
  ]);
  // Refused, it says why, in Zulip's words where it has any.
  answers = () => ({
    ok: false,
    status: 400,
    json: async () => ({msg: "Invalid user"}),
  });
  t.assert.deepStrictEqual(await zulipSchedule(message), {
    ok: false,
    error: "Invalid user",
  });
  answers = () => ({
    ok: false,
    status: 502,
    async json() {
      throw new Error("Not JSON");
    },
  });
  t.assert.deepStrictEqual(await zulipSchedule(message), {
    ok: false,
    error: "Zulip refused it (502).",
  });
  // An answer without a number is no message that waits.
  answers = () => ({ok: true, status: 200, json: async () => ({})});
  t.assert.deepStrictEqual(await zulipSchedule(message), {
    ok: false,
    error: "Zulip refused it (200).",
  });

  // Listed: of each message that waits its number, and whether Zulip
  // could not send it. One without a number is left out.
  sent.length = 0;
  answers = () => ({
    ok: true,
    status: 200,
    json: async () => ({
      scheduled_messages: [
        {scheduled_message_id: 71, to: [12], failed: false},
        {scheduled_message_id: 72, to: [13], failed: true},
        {scheduled_message_id: 73, to: [14]},
        {failed: true},
      ],
    }),
  });
  t.assert.deepStrictEqual(await zulipScheduled(), {
    waiting: [
      {id: 71, failed: false},
      {id: 72, failed: true},
      {id: 73, failed: false},
    ],
  });
  t.assert.deepStrictEqual(sent.splice(0), [
    ["/json/scheduled_messages", undefined, undefined, undefined],
  ]);
  answers = () => ({
    ok: true,
    status: 200,
    json: async () => ({scheduled_messages: []}),
  });
  t.assert.deepStrictEqual(await zulipScheduled(), {waiting: []});
  // Where Zulip does not say, nothing is known of what waits.
  answers = () => ({
    ok: false,
    status: 401,
    json: async () => ({msg: "Not logged in"}),
  });
  t.assert.strictEqual(await zulipScheduled(), null);

  // Taken back: by its number. One that is there no more is as good as
  // taken back; anything else Zulip refuses is not.
  sent.length = 0;
  answers = () => ({ok: true, status: 200, json: async () => ({})});
  t.assert.deepStrictEqual(await zulipUnschedule(71), {ok: true});
  t.assert.deepStrictEqual(sent.splice(0), [
    [
      "/json/scheduled_messages/71",
      "DELETE",
      {"X-CSRFToken": "tok"},
      undefined,
    ],
  ]);
  answers = () => ({ok: false, status: 404, json: async () => ({})});
  t.assert.deepStrictEqual(await zulipUnschedule(71), {ok: true});
  answers = () => ({ok: false, status: 500, json: async () => ({})});
  t.assert.deepStrictEqual(await zulipUnschedule(71), {ok: false});

  // With nobody signed in to Zulip there, nothing is scheduled or taken
  // back, and Zulip is not asked to.
  token.remove();
  sent.length = 0;
  answers = () => ({
    ok: true,
    status: 200,
    json: async () => ({scheduled_message_id: 74}),
  });
  t.assert.deepStrictEqual(await zulipSchedule(message), {
    ok: false,
    error: "Nobody is signed in to Zulip there.",
  });
  t.assert.deepStrictEqual(await zulipUnschedule(71), {ok: false});
  t.assert.deepStrictEqual(sent, []);
});

// Zulip, stood in for where reminders wait in it: the messages of whoever
// is signed in that wait there to be sent (`waiting`: Zulip's number for
// each, whom it is to, what it says, the moment it is for in seconds, and
// whether Zulip could not send it), those it has sent, the direct messages
// it was handed to send at once, what was asked of the messages that wait,
// and the channels it says only the people invited can read. It can be told
// to take no message for someone (`refuses`), to take none back (`keeps`),
// not to say what waits (`silent`), and not to be there at all, as with no
// Zulip tab open: for everyone (`unreachable`) or from someone on
// (`goneFor`).
const zulipWithWaiting = () => {
  const zulip = {
    waiting: [],
    sent: [],
    directs: [],
    asked: [],
    closed: [88, 89],
    refuses: new Set(),
    goneFor: new Set(),
    keeps: false,
    silent: false,
    unreachable: false,
    numbered: 7000,
    // What happens elsewhere while Zulip takes a message to schedule.
    meanwhile() {},
    says(script) {
      const {name, argument} = ran(script);
      switch (name) {
        case "zulipColors": {
          return zulip.unreachable
            ? undefined
            : {
                colors: [],
                ...(zulip.closed !== undefined && {closed: zulip.closed}),
              };
        }

        case "zulipDirect": {
          if (zulip.unreachable) {
            return undefined;
          }

          zulip.directs.push(argument);
          return {ok: true, id: 950};
        }

        case "zulipSchedule": {
          zulip.asked.push(["schedule", argument.to]);
          if (zulip.unreachable || zulip.goneFor.has(argument.to)) {
            return undefined;
          }

          if (zulip.refuses.has(argument.to)) {
            return {ok: false, error: "Not allowed"};
          }

          zulip.numbered += 1;
          zulip.waiting.push({id: zulip.numbered, ...argument, failed: false});
          zulip.meanwhile();
          return {ok: true, id: zulip.numbered};
        }

        case "zulipScheduled": {
          zulip.asked.push(["list"]);
          if (zulip.unreachable) {
            return undefined;
          }

          return zulip.silent
            ? null
            : {waiting: zulip.waiting.map(({id, failed}) => ({id, failed}))};
        }

        case "zulipUnschedule": {
          zulip.asked.push(["unschedule", argument]);
          if (zulip.unreachable) {
            return undefined;
          }

          if (zulip.keeps) {
            return {ok: false};
          }

          // (One that is there no more is as good as taken back.)
          zulip.waiting = zulip.waiting.filter((one) => one.id !== argument);
          return {ok: true};
        }

        default: {
          return undefined;
        }
      }
    },
    // The time of what waits has come, as far as the clock says so: Zulip
    // sends it, which takes it off the list, or cannot send what is to
    // one of `failing`, which stays on the list as failed.
    sends(failing = []) {
      for (const one of zulip.waiting) {
        if (one.at * 1000 <= Date.now() && failing.includes(one.to)) {
          one.failed = true;
        }
      }

      const gone = zulip.waiting.filter(
        (one) => one.at * 1000 <= Date.now() && !one.failed,
      );
      zulip.sent.push(...gone);
      zulip.waiting = zulip.waiting.filter((one) => !gone.includes(one));
    },
    // What was asked about the messages that wait, from `since` on.
    askedSince(since) {
      return zulip.asked.slice(since);
    },
  };
  return zulip;
};

// The clock, held still at a full minute for a test, so that what is due
// how many seconds from now is exact, and moved by hand: to so many
// seconds after where it was stopped.
const stoodStill = (t) => {
  const start = Math.ceil(Date.now() / 60_000) * 60_000;
  t.mock.timers.enable({apis: ["Date"], now: start});
  t.after(() => {
    t.mock.timers.reset();
  });
  const moment = (minutes) => new Date(start + minutes * 60_000);
  return {
    start,
    at(seconds) {
      t.mock.timers.setTime(start + seconds * 1000);
    },
    // The moment so many minutes after that, and the same as a meeting is
    // given its day and time: in UTC.
    moment,
    when(minutes) {
      const said = moment(minutes).toISOString();
      return {date: said.slice(0, 10), time: said.slice(11, 16), zone: "UTC"};
    },
  };
};

// The project of the tests below: its channel, which Zulip says is private,
// and in it Ada, who is signed in, Noor, and Lena who only looks on.
const waitChannel =
  "https://alignment-theory.zulipchat.com/#narrow/channel/89-reminder-study";
const waitProject = () =>
  store.read().projects.find((one) => one.title === "Reminder study");
const waitPeople = () =>
  waitProject().members.map((one) => {
    const person = store.read().people.find((each) => each.id === one.personId);
    return [person.name, person.zulipId, one.as];
  });
// A checkpoint in it, planned by Ada and so hers, which starts so many
// minutes after the clock was stopped; and the meeting it is now.
const waitCheckpoint = (clock, minutes, title = "Reminder sync") => {
  const {id} = store
    .act({
      type: "plan-meeting",
      projectId: waitProject().id,
      questionId: null,
      title,
      planType: "checkpoint",
    })
    .plans.at(-1);
  store.act({
    type: "save-plan",
    id,
    title,
    minutes: 45,
    ...clock.when(minutes),
  });
  return id;
};

const planNow = (id) => store.read().plans.find((one) => one.id === id);
// What this computer keeps, outside the library, of what waits in Zulip
// from Ada's account: Zulip's numbers, by meeting.
const waitKept = () => JSON.parse(localStorage.getItem("sri-scheduled:11"));
// What a reminder says that was scheduled, and what one says that the app
// sends when the memo is due.
const memoLines =
  "It is three to five lines in all: current state, what changed, blockers, next week's to-dos.";
const scheduledText = (plan) =>
  [
    `The weekly memo for **Reminder study** is due: its checkpoint **${plan.title}** is on ${plan.date} at ${plan.time} (${zonePlace("UTC")} time).`,
    memoLines,
    `Write it in Central Command, on that meeting's page (Meetings, then ${plan.title}). This reminder was scheduled by the app for Ada Park, whose meeting it is; if the memo has been written since, nothing is needed.`,
  ].join("\n");
const directText = (plan) =>
  [
    `The weekly memo for **Reminder study** is due: its checkpoint **${plan.title}** is on ${plan.date} at ${plan.time} (${zonePlace("UTC")} time), and nobody has written the memo yet.`,
    memoLines,
    `Write it in Central Command, on that meeting's page (Meetings, then ${plan.title}). This reminder is sent by the app for Ada Park, whose meeting it is.`,
  ].join("\n");
// What the memo's section of a meeting's page says of reminding, after
// what a memo is.
const remindingSaid = async (id) => {
  await openPlan(id);
  return squashed($(".sri-memo-note")).slice(memoAbout.length + 1);
};

const oneWaits =
  "If there is none by then, Zulip sends each other person of the project a direct message from Ada Park, whose meeting this is: 1 message waits there, and is taken back once the memo is written and Ada Park's app has run.";
const twoWait =
  "If there is none by then, Zulip sends each other person of the project a direct message from Ada Park, whose meeting this is: 2 messages wait there, and are taken back once the memo is written and Ada Park's app has run.";
const nobodyReminded =
  "Nobody is reminded of it: reminders go only to the people of a project whose Zulip channel is private.";

// What was changed in the store behind the page, as by someone else whose
// change was fetched, and looked at.
const behindThePage = async (...actions) => {
  for (const one of actions) {
    store.act(one);
  }

  await lookAgain();
};

// A round of what the page does by itself for the reminders that wait in
// Zulip; and a minute of the page's, by hand: that round, and then the
// reminders of the memos that are due and wait nowhere.
const waitRound = async () => byItself("scheduleReminders");
const waitMinute = async () => {
  await byItself("scheduleReminders");
  await byItself("remindMemos");
};

// What the page noted of a meeting from `since` on: which messages wait
// for it, and that its people were reminded.
const notedSince = (since, id) =>
  actionsSent
    .slice(since)
    .filter(
      (one) =>
        (one.type === "plan-scheduled" || one.type === "plan-reminded") &&
        one.id === id,
    );
// A test of these begins with the page's own round not about to run by
// itself (neither a moment after a meeting was changed in a test before,
// nor at a minute of the page's own timer), with nobody whom Zulip was
// found to take no message for, and with its stand-in for Zulip in place
// of the page's Zulip tab.
const waitingBegins = async (t) => {
  await byItself("render");
  clearTimeout(mounted.scheduleTimer);
  mounted.unschedulable.clear();
  quarterMinutesHeld = true;
  // (Nor with anything left of a test before that did not get to its end.)
  for (const one of store.read().plans) {
    if (one.projectId === waitProject()?.id) {
      store.act({type: "delete-plan", id: one.id});
    }
  }

  localStorage.setItem("sri-scheduled:11", "{}");
  const zulip = zulipWithWaiting();
  zulipSays = zulip.says;
  t.after(() => {
    zulipSays = () => undefined;
    quarterMinutesHeld = false;
  });
  return zulip;
};

// And ends with its meetings deleted, as by someone else, after which
// nothing of them waits in Zulip any more and this computer keeps nothing.
const waitingEnds = async (t, zulip, ids) => {
  for (const id of ids) {
    if (planNow(id) !== undefined) {
      store.act({type: "delete-plan", id});
    }
  }

  await lookAgain();
  await waitRound();
  t.assert.deepStrictEqual(zulip.waiting, []);
  t.assert.deepStrictEqual(waitKept(), {});
};

test("the reminder of a memo that is not due yet is put in Zulip to wait there: one direct message to each other person of the project who is no observer, for the moment the memo is due, which the meeting notes and its page says", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  // The project, with a channel that is private, and its three people.
  store.act({
    type: "create-project",
    title: "Reminder study",
    description: "",
    channel: waitChannel,
  });
  for (const name of ["Noor Haddad", "Lena Brandt"]) {
    store.act({type: "add-member", id: waitProject().id, name});
  }

  store.act({
    type: "member-as",
    id: waitProject().id,
    personId: known("Lena Brandt").id,
    as: "observer",
  });
  t.assert.deepStrictEqual(waitPeople(), [
    ["Ada Park", 11, ""],
    ["Noor Haddad", 12, ""],
    ["Lena Brandt", 13, "observer"],
  ]);
  // A checkpoint of Ada's in it, thirty hours from now: its memo is due
  // in six hours.
  const id = waitCheckpoint(clock, 30 * 60);
  const plan = () => planNow(id);
  const due = clock.moment(6 * 60);
  t.assert.deepStrictEqual(
    [plan().ownerId, plan().type, plan().memo, plan().reminded, plan().held],
    [store.read().me, "checkpoint", null, "", false],
  );
  t.assert.strictEqual(plan().scheduled, null);
  await lookAgain();
  // Nothing waits yet, which its page says with what will.
  t.assert.strictEqual(await remindingSaid(id), memoAhead);
  t.assert.deepStrictEqual([zulip.waiting, zulip.asked], [[], []]);
  // (What this computer keeps of what waits cannot be read, as after
  // something else wrote there: it is taken as nothing kept.)
  localStorage.setItem("sri-scheduled:11", '{"unfinished": [7');

  // This does not wait for Central Command to be looked at. With the Zulip
  // side in front, the quarter minutes of the page's own timer pass: in a
  // minute of them the reminder is put in Zulip.
  const [from, noted] = [zulipAsked.length, actionsSent.length];
  await click('[data-workspace="zulip"]');
  t.assert.strictEqual($("#sri").hidden, true);
  await flush();
  await wait(50);
  await flush();
  for (let quarter = 0; quarter < 4; quarter++) {
    quarterMinutes[0]();
    // eslint-disable-next-line no-await-in-loop
    await flush();
  }

  await until(() => plan().scheduled !== null);
  t.assert.strictEqual($("#sri").hidden, true);
  // One message waits: to Noor, who is neither Ada nor an observer, for
  // the moment the memo is due, in whole seconds. It says which memo, when
  // the meeting is, what a memo is made of, where it is written, who
  // scheduled it, and that it may have been written since.
  const content = scheduledText(plan());
  t.assert.strictEqual(
    content,
    [
      `The weekly memo for **Reminder study** is due: its checkpoint **Reminder sync** is on ${plan().date} at ${plan().time} (${zonePlace("UTC")} time).`,
      "It is three to five lines in all: current state, what changed, blockers, next week's to-dos.",
      "Write it in Central Command, on that meeting's page (Meetings, then Reminder sync). This reminder was scheduled by the app for Ada Park, whose meeting it is; if the memo has been written since, nothing is needed.",
    ].join("\n"),
  );
  t.assert.strictEqual(due.getTime(), startOf(plan()).getTime() - 86_400_000);
  t.assert.strictEqual(Number.isInteger(due.getTime() / 1000), true);
  t.assert.deepStrictEqual(zulip.waiting, [
    {id: 7001, to: 12, content, at: due.getTime() / 1000, failed: false},
  ]);
  // (As it was handed to the Zulip page, to run there.)
  t.assert.deepStrictEqual(zulipRan("zulipSchedule", from), [
    [undefined, {to: 12, content, at: due.getTime() / 1000}],
  ]);
  t.assert.deepStrictEqual(zulip.asked, [["schedule", 12]]);
  // The meeting notes it: from whose account, for when, and Zulip's number
  // of the message to each person. Its people are not thereby reminded,
  // and nobody was written to at once.
  const scheduled = {
    by: 11,
    at: due.toISOString(),
    ids: [{to: 12, id: 7001}],
  };
  t.assert.deepStrictEqual(plan().scheduled, scheduled);
  t.assert.deepStrictEqual(notedSince(noted, id), [
    {type: "plan-scheduled", id, scheduled},
  ]);
  t.assert.strictEqual(plan().reminded, "");
  t.assert.deepStrictEqual(zulip.directs, []);
  // This computer keeps Zulip's number too, by the meeting.
  await until(() => Object.keys(waitKept()).length > 0);
  t.assert.deepStrictEqual(waitKept(), {[id]: [7001]});
  await click('[data-workspace="sri"]');
  await flush();
  // Its page says that the message waits, and when it is taken back.
  t.assert.strictEqual(await remindingSaid(id), oneWaits);
  t.assert.strictEqual(
    text(".sri-plan-memo .sri-count"),
    `None yet · due ${momentShown(due)}`,
  );

  // A minute later, and at every minute after it, nothing more is
  // scheduled: Zulip is asked nothing, and nothing is noted.
  for (let minutes = 0; minutes < 3; minutes++) {
    // eslint-disable-next-line no-await-in-loop
    await waitMinute();
  }

  await lookAgain();
  await waitMinute();
  t.assert.deepStrictEqual(zulip.asked, [["schedule", 12]]);
  t.assert.deepStrictEqual(notedSince(noted, id), [
    {type: "plan-scheduled", id, scheduled},
  ]);
  t.assert.deepStrictEqual(plan().scheduled, scheduled);
  t.assert.strictEqual(zulip.waiting.length, 1);
  t.assert.deepStrictEqual(zulip.directs, []);
  t.assert.strictEqual(await remindingSaid(id), oneWaits);

  await waitingEnds(t, zulip, [id]);
  t.assert.deepStrictEqual(zulip.asked, [
    ["schedule", 12],
    ["unschedule", 7001],
  ]);
});

test("nothing is put in Zulip for a meeting that is someone else's, is no checkpoint or has no time, whose memo is there, whose project has no channel that Zulip says is private or nobody to write to, or whose memo is due within a minute and a half", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const [ada, noor] = [known("Ada Park"), known("Noor Haddad")];
  const id = waitCheckpoint(clock, 30 * 60);
  const plan = () => planNow(id);
  // What is so of the meeting or its project; a minute passes on the page;
  // what was scheduled then, or tried to be.
  const scheduledWith = async (...changes) => {
    await behindThePage(...changes);
    const before = zulip.asked.length;
    await waitMinute();
    t.assert.strictEqual(plan().scheduled, null);
    return [zulip.askedSince(before), zulip.waiting];
  };

  const nothing = [[], []];
  const whose = (ownerId) => ({type: "plan-owner", id, ownerId});
  const {title, description, notes, tasks} = waitProject();
  const channelled = (channel) => ({
    type: "save-project",
    id: waitProject().id,
    title,
    description,
    notes,
    tasks,
    channel,
  });
  const typed = (planType, when = clock.when(30 * 60)) => ({
    type: "save-plan",
    id,
    title: "Reminder sync",
    minutes: 45,
    planType,
    ...when,
  });
  const seat = (person, as) => ({
    type: "member-as",
    id: waitProject().id,
    personId: person.id,
    as,
  });

  // A meeting that is someone else's, or nobody's: it is the app of
  // whoever the meeting is that schedules.
  t.assert.deepStrictEqual(await scheduledWith(whose(noor.id)), nothing);
  t.assert.deepStrictEqual(await scheduledWith(whose(null)), nothing);
  // Ada's again, in a project with no channel, which says nothing of who
  // reads it; with its channel, which Zulip says is not private (it names
  // others, or none): its page says that nobody is reminded.
  t.assert.deepStrictEqual(
    await scheduledWith(whose(ada.id), channelled("")),
    nothing,
  );
  t.assert.strictEqual(await remindingSaid(id), nobodyReminded);
  zulip.closed = [77, 88];
  t.assert.deepStrictEqual(
    await scheduledWith(channelled(waitChannel)),
    nothing,
  );
  t.assert.strictEqual(await remindingSaid(id), nobodyReminded);
  zulip.closed = [];
  t.assert.deepStrictEqual(await scheduledWith(), nothing);
  // Before Zulip has said which channels are private, as when the app has
  // just started with no Zulip tab loaded yet: nothing is scheduled, while
  // the page goes by the channel there is.
  zulip.closed = undefined;
  mounted.closedChannels = undefined;
  t.assert.deepStrictEqual(await scheduledWith(), nothing);
  t.assert.strictEqual(mounted.closedChannels, undefined);
  t.assert.strictEqual(await remindingSaid(id), memoAhead);
  // Zulip says, and the channel is private. A meeting that is no
  // checkpoint has no memo to remind anyone of.
  zulip.closed = [88, 89];
  t.assert.deepStrictEqual(await scheduledWith(typed("plain")), nothing);
  t.assert.deepStrictEqual([...mounted.closedChannels], [88, 89]);
  t.assert.deepStrictEqual(await scheduledWith(typed("roundoff")), nothing);
  // A checkpoint with no day and no time has no moment its memo is due at.
  t.assert.deepStrictEqual(
    await scheduledWith(typed("checkpoint", {date: null, time: null})),
    nothing,
  );
  // One that was held, or whose memo is there, calls for none.
  t.assert.deepStrictEqual(
    await scheduledWith(typed("checkpoint"), {
      type: "plan-held",
      id,
      held: true,
    }),
    nothing,
  );
  t.assert.deepStrictEqual(
    await scheduledWith(
      {type: "plan-held", id, held: false},
      {
        type: "plan-memo",
        id,
        memo: {state: "On track.", changed: "", blockers: "", next: ""},
        by: "Noor Haddad",
      },
    ),
    nothing,
  );
  // Nor does one whose project has nobody to write to: beside Ada herself
  // only people who look on, and one with no Zulip account.
  store.act({type: "add-member", id: waitProject().id, name: "Sam Visitor"});
  t.assert.deepStrictEqual(
    await scheduledWith(
      {type: "plan-memo", id, memo: null},
      seat(noor, "observer"),
    ),
    nothing,
  );
  t.assert.deepStrictEqual(waitPeople(), [
    ["Ada Park", 11, ""],
    ["Noor Haddad", 12, "observer"],
    ["Lena Brandt", 13, "observer"],
    ["Sam Visitor", null, ""],
  ]);
  // With all of that as it was to begin with, save that someone without a
  // Zulip account is in the project too, the reminder is scheduled: to
  // Noor alone.
  const [asked, waiting] = await (async () => {
    await behindThePage(seat(noor, ""));
    const before = zulip.asked.length;
    await waitMinute();
    return [zulip.askedSince(before), zulip.waiting];
  })();
  t.assert.deepStrictEqual(asked, [["schedule", 12]]);
  t.assert.deepStrictEqual(
    waiting.map((one) => [one.id, one.to, one.at]),
    [[7001, 12, clock.moment(6 * 60).getTime() / 1000]],
  );
  t.assert.deepStrictEqual(plan().scheduled.ids, [{to: 12, id: 7001}]);
  store.act({
    type: "drop-member",
    id: waitProject().id,
    personId: known("Sam Visitor").id,
  });

  // A memo that is due in a minute and a half or less is not scheduled:
  // the app sends its reminder itself, as it always did, when it is due.
  // Half a minute has passed, and a checkpoint starts a day and two
  // minutes after the clock was stopped: its memo is due in exactly ninety
  // seconds.
  clock.at(30);
  const near = waitCheckpoint(clock, 24 * 60 + 2, "Near sync");
  const nearDue = clock.moment(2);
  t.assert.strictEqual(nearDue.getTime() - Date.now(), 90_000);
  await lookAgain();
  const before = zulip.asked.length;
  await waitMinute();
  t.assert.deepStrictEqual(zulip.askedSince(before), []);
  t.assert.strictEqual(planNow(near).scheduled, null);
  // Nor in the last second before it is due, when nobody is written to
  // yet either.
  clock.at(119);
  await waitMinute();
  t.assert.deepStrictEqual(zulip.askedSince(before), []);
  t.assert.deepStrictEqual(zulip.directs, []);
  t.assert.deepStrictEqual(
    [planNow(near).scheduled, planNow(near).reminded],
    [null, ""],
  );
  // The memo is due: Noor gets the direct message from the app, at once,
  // in the words it always had, and the meeting's people are reminded.
  clock.at(120);
  await waitMinute();
  t.assert.deepStrictEqual(zulip.askedSince(before), []);
  t.assert.deepStrictEqual(zulip.directs, [
    {to: 12, content: directText(planNow(near))},
  ]);
  t.assert.strictEqual(planNow(near).scheduled, null);
  t.assert.strictEqual(planNow(near).reminded, nearDue.toISOString());
  // A thousandth of a second more than a minute and a half is enough to
  // schedule.
  const far = waitCheckpoint(clock, 24 * 60 + 4, "Far sync");
  clock.at(149.999);
  await lookAgain();
  await waitMinute();
  t.assert.deepStrictEqual(zulip.askedSince(before), [["schedule", 12]]);
  t.assert.deepStrictEqual(planNow(far).scheduled, {
    by: 11,
    at: clock.moment(4).toISOString(),
    ids: [{to: 12, id: 7002}],
  });
  // What waits for the first meeting was left as it is through all this.
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => one.id),
    [7001, 7002],
  );
  t.assert.strictEqual(zulip.directs.length, 1);

  await waitingEnds(t, zulip, [id, near, far]);
});

test("a reminder that waits in Zulip is taken back, and not scheduled again, once its memo is written, the meeting is held, is someone else's or no checkpoint, its project's channel is not private, or the meeting is deleted", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const [ada, noor] = [known("Ada Park"), known("Noor Haddad")];
  const id = waitCheckpoint(clock, 30 * 60);
  const plan = () => planNow(id);
  const due = clock.moment(6 * 60);
  const waits = (number) => ({
    by: 11,
    at: due.toISOString(),
    ids: [{to: 12, id: number}],
  });
  await lookAgain();
  await waitMinute();
  t.assert.deepStrictEqual(plan().scheduled, waits(7001));
  t.assert.deepStrictEqual(waitKept(), {[id]: [7001]});

  // Ada types the memo on the meeting's page. The reminder is taken back a
  // moment after that, by itself, not at the page's next full minute: the
  // app may be closed again by then, and Zulip would send it.
  await openPlan(id);
  let [asked, noted] = [zulip.asked.length, actionsSent.length];
  await typedInto(
    $('.sri-plan-memo [data-change="plan-memo"][data-field="state"]'),
    "The sweep ran at three widths.",
  );
  t.assert.strictEqual(plan().memo.state, "The sweep ran at three widths.");
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => one.id),
    [7001],
  );
  await wait(2300);
  await flush();
  t.assert.deepStrictEqual(zulip.askedSince(asked), [["unschedule", 7001]]);
  t.assert.deepStrictEqual(zulip.waiting, []);
  t.assert.strictEqual(plan().scheduled, null);
  t.assert.deepStrictEqual(notedSince(noted, id), [
    {type: "plan-scheduled", id, scheduled: null},
  ]);
  t.assert.deepStrictEqual(waitKept(), {});
  // And none is scheduled in its place, at this minute or a later one.
  // The meeting's page says of the memo what it is, and no more.
  await waitMinute();
  await lookAgain();
  await waitMinute();
  t.assert.deepStrictEqual(zulip.askedSince(asked), [["unschedule", 7001]]);
  t.assert.strictEqual(plan().scheduled, null);
  await openPlan(id);
  t.assert.strictEqual(squashed($(".sri-memo-note")), memoAbout);

  // What is so of the meeting or its project from now on, as changed by
  // someone else; a minute passes on the page; what was asked of Zulip.
  const minuteWith = async (...changes) => {
    await behindThePage(...changes);
    [asked, noted] = [zulip.asked.length, actionsSent.length];
    await waitMinute();
    // (A minute more changes nothing.)
    const after = [zulip.asked.length, plan()?.scheduled];
    await waitMinute();
    t.assert.deepStrictEqual([zulip.asked.length, plan()?.scheduled], after);
    return zulip.askedSince(asked);
  };

  // The memo taken away, the meeting calls for a reminder again: another
  // is scheduled, which Zulip gives another number.
  t.assert.deepStrictEqual(
    await minuteWith({type: "plan-memo", id, memo: null}),
    [["schedule", 12]],
  );
  t.assert.deepStrictEqual(plan().scheduled, waits(7002));
  // The meeting is marked held: taken back.
  t.assert.deepStrictEqual(
    await minuteWith({type: "plan-held", id, held: true}),
    [["unschedule", 7002]],
  );
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.deepStrictEqual(notedSince(noted, id), [
    {type: "plan-scheduled", id, scheduled: null},
  ]);
  t.assert.deepStrictEqual(
    await minuteWith({type: "plan-held", id, held: false}),
    [["schedule", 12]],
  );
  t.assert.deepStrictEqual(plan().scheduled, waits(7003));
  // It is given to Noor: what waits from Ada's account is taken back by
  // Ada's app, which schedules nothing for a meeting that is not hers.
  t.assert.deepStrictEqual(
    await minuteWith({type: "plan-owner", id, ownerId: noor.id}),
    [["unschedule", 7003]],
  );
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.deepStrictEqual(
    await minuteWith({type: "plan-owner", id, ownerId: ada.id}),
    [["schedule", 12]],
  );
  t.assert.deepStrictEqual(plan().scheduled, waits(7004));
  // It is made a plain meeting, which has no memo.
  const typed = (planType) => ({
    type: "save-plan",
    id,
    title: "Reminder sync",
    minutes: 45,
    planType,
    ...clock.when(30 * 60),
  });
  t.assert.deepStrictEqual(await minuteWith(typed("plain")), [
    ["unschedule", 7004],
  ]);
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.deepStrictEqual(await minuteWith(typed("checkpoint")), [
    ["schedule", 12],
  ]);
  t.assert.deepStrictEqual(plan().scheduled, waits(7005));
  // Zulip says the project's channel is private no more: only the people
  // of a private channel are reminded, so it is taken back, and the
  // meeting's page says that nobody is reminded.
  zulip.closed = [88];
  t.assert.deepStrictEqual(await minuteWith(), [["unschedule", 7005]]);
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.strictEqual(await remindingSaid(id), nobodyReminded);
  zulip.closed = [88, 89];
  t.assert.deepStrictEqual(await minuteWith(), [["schedule", 12]]);
  t.assert.deepStrictEqual(plan().scheduled, waits(7006));
  // So it is where the project is left with no channel.
  const {title, description, notes, tasks} = waitProject();
  const channelled = (channel) => ({
    type: "save-project",
    id: waitProject().id,
    title,
    description,
    notes,
    tasks,
    channel,
  });
  t.assert.deepStrictEqual(await minuteWith(channelled("")), [
    ["unschedule", 7006],
  ]);
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.deepStrictEqual(await minuteWith(channelled(waitChannel)), [
    ["schedule", 12],
  ]);
  t.assert.deepStrictEqual(plan().scheduled, waits(7007));
  // But where Zulip has not said which channels are private (the app has
  // just started, with what waits noted on the meeting from before), it is
  // not known whether the reminder is called for: what waits is left.
  zulip.closed = undefined;
  mounted.closedChannels = undefined;
  t.assert.deepStrictEqual(await minuteWith(), []);
  t.assert.deepStrictEqual(plan().scheduled, waits(7007));
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => one.id),
    [7007],
  );
  zulip.closed = [88, 89];
  t.assert.deepStrictEqual(await minuteWith(), []);
  t.assert.deepStrictEqual([...mounted.closedChannels], [88, 89]);
  t.assert.strictEqual(await remindingSaid(id), oneWaits);

  // The meeting is deleted, on someone else's computer: no meeting names
  // the message any more. This computer still knows Zulip's number for
  // it, and takes it back with that; then it keeps the number no longer.
  store.act({type: "delete-plan", id});
  await lookAgain();
  t.assert.strictEqual(plan(), undefined);
  t.assert.deepStrictEqual(waitKept(), {[id]: [7007]});
  asked = zulip.asked.length;
  await waitMinute();
  t.assert.deepStrictEqual(zulip.askedSince(asked), [["unschedule", 7007]]);
  t.assert.deepStrictEqual(zulip.waiting, []);
  t.assert.deepStrictEqual(waitKept(), {});
  await waitMinute();
  t.assert.deepStrictEqual(zulip.askedSince(asked), [["unschedule", 7007]]);
  // Nobody was written to at once in all of this.
  t.assert.deepStrictEqual(zulip.directs, []);
});

test("a reminder that waits in Zulip is taken back and scheduled anew when its meeting is moved to another time, and when other people are to be written to", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const [noor, lena, reader] = [
    known("Noor Haddad"),
    known("Lena Brandt"),
    known("Reader 1"),
  ];
  t.assert.strictEqual(reader.zulipId, 201);
  const id = waitCheckpoint(clock, 30 * 60);
  const plan = () => planNow(id);
  await lookAgain();
  await waitMinute();
  t.assert.deepStrictEqual(plan().scheduled, {
    by: 11,
    at: clock.moment(6 * 60).toISOString(),
    ids: [{to: 12, id: 7001}],
  });

  // What is so from now on; a minute passes on the page; what was asked of
  // Zulip then, and what waits there after it: Zulip's number of each
  // message, whom it is to, and the moment it is for.
  const minuteWith = async (...changes) => {
    await behindThePage(...changes);
    const asked = zulip.asked.length;
    await waitMinute();
    const after = [zulip.asked.length, plan().scheduled];
    await waitMinute();
    t.assert.deepStrictEqual([zulip.asked.length, plan().scheduled], after);
    // What the meeting notes is what waits in Zulip, and what this
    // computer keeps of it.
    t.assert.deepStrictEqual(
      plan().scheduled?.ids ?? [],
      zulip.waiting.map((one) => ({to: one.to, id: one.id})),
    );
    t.assert.deepStrictEqual(
      waitKept(),
      zulip.waiting.length === 0
        ? {}
        : {[id]: zulip.waiting.map((one) => one.id)},
    );
    return [
      zulip.askedSince(asked),
      zulip.waiting.map((one) => [one.id, one.to, one.at * 1000]),
    ];
  };

  const moved = (minutes) => ({
    type: "save-plan",
    id,
    title: "Reminder sync",
    minutes: 45,
    ...clock.when(minutes),
  });
  const inProject = {id: waitProject().id};

  // The meeting is moved an hour and a quarter later: the message for the
  // old moment is taken back, and one is scheduled for the new one, which
  // says the meeting's new time.
  let due = clock.moment(7 * 60 + 15);
  t.assert.deepStrictEqual(await minuteWith(moved(31 * 60 + 15)), [
    [
      ["unschedule", 7001],
      ["schedule", 12],
    ],
    [[7002, 12, due.getTime()]],
  ]);
  t.assert.deepStrictEqual(plan().scheduled, {
    by: 11,
    at: due.toISOString(),
    ids: [{to: 12, id: 7002}],
  });
  t.assert.strictEqual(zulip.waiting[0].content, scheduledText(plan()));
  t.assert.match(
    zulip.waiting[0].content,
    new RegExp(` at ${plan().time} `, "v"),
  );
  t.assert.strictEqual(await remindingSaid(id), oneWaits);
  t.assert.strictEqual(
    text(".sri-plan-memo .sri-count"),
    `None yet · due ${momentShown(due)}`,
  );

  // Someone joins the project: there are two people to write to. What
  // waits is taken back, and both get one, which the page says.
  t.assert.deepStrictEqual(
    await minuteWith({type: "add-member", ...inProject, name: "Reader 1"}),
    [
      [
        ["unschedule", 7002],
        ["schedule", 12],
        ["schedule", 201],
      ],
      [
        [7003, 12, due.getTime()],
        [7004, 201, due.getTime()],
      ],
    ],
  );
  t.assert.deepStrictEqual(plan().scheduled, {
    by: 11,
    at: due.toISOString(),
    ids: [
      {to: 12, id: 7003},
      {to: 201, id: 7004},
    ],
  });
  t.assert.strictEqual(zulip.waiting[1].content, zulip.waiting[0].content);
  t.assert.strictEqual(await remindingSaid(id), twoWait);
  // Lena, who only looked on, is made a member like the others: three.
  t.assert.deepStrictEqual(
    await minuteWith({
      type: "member-as",
      ...inProject,
      personId: lena.id,
      as: "",
    }),
    [
      [
        ["unschedule", 7003],
        ["unschedule", 7004],
        ["schedule", 12],
        ["schedule", 13],
        ["schedule", 201],
      ],
      [
        [7005, 12, due.getTime()],
        [7006, 13, due.getTime()],
        [7007, 201, due.getTime()],
      ],
    ],
  );
  // Noor leaves the project, and Lena looks on again: one.
  t.assert.deepStrictEqual(
    await minuteWith(
      {type: "drop-member", ...inProject, personId: noor.id},
      {type: "member-as", ...inProject, personId: lena.id, as: "observer"},
    ),
    [
      [
        ["unschedule", 7005],
        ["unschedule", 7006],
        ["unschedule", 7007],
        ["schedule", 201],
      ],
      [[7008, 201, due.getTime()]],
    ],
  );
  t.assert.strictEqual(await remindingSaid(id), oneWaits);
  // The last of them leaves: taken back, and nobody is left to schedule
  // one for.
  t.assert.deepStrictEqual(
    await minuteWith({type: "drop-member", ...inProject, personId: reader.id}),
    [[["unschedule", 7008]], []],
  );
  t.assert.strictEqual(plan().scheduled, null);
  // Noor is in the project again, as at first.
  t.assert.deepStrictEqual(
    await minuteWith({type: "add-member", ...inProject, name: "Noor Haddad"}),
    [[["schedule", 12]], [[7009, 12, due.getTime()]]],
  );
  t.assert.deepStrictEqual(waitPeople(), [
    ["Ada Park", 11, ""],
    ["Lena Brandt", 13, "observer"],
    ["Noor Haddad", 12, ""],
  ]);

  // Moved to within a day from now, its memo is due already: what waits is
  // taken back and none is scheduled; the app writes to Noor itself, in
  // the same minute, and the meeting's people are reminded.
  due = clock.moment(-60);
  t.assert.deepStrictEqual(zulip.directs, []);
  t.assert.deepStrictEqual(await minuteWith(moved(23 * 60)), [
    [["unschedule", 7009]],
    [],
  ]);
  t.assert.strictEqual(plan().scheduled, null);
  t.assert.deepStrictEqual(zulip.directs, [
    {to: 12, content: directText(plan())},
  ]);
  t.assert.strictEqual(plan().reminded, new Date(clock.start).toISOString());
  t.assert.deepStrictEqual(zulip.sent, []);

  await waitingEnds(t, zulip, [id]);
});

test("with no Zulip tab to ask through, nothing is noted as scheduled or as taken back, and the page's next round does it", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const id = waitCheckpoint(clock, 30 * 60);
  const plan = () => planNow(id);
  const due = clock.moment(6 * 60);
  const waits = (...ids) => ({by: 11, at: due.toISOString(), ids});
  // A minute passes on the page: what was asked of Zulip in it.
  const minute = async () => {
    const asked = zulip.asked.length;
    await waitMinute();
    return zulip.askedSince(asked);
  };

  // No Zulip tab: scheduling is tried, and nothing is noted.
  zulip.unreachable = true;
  await lookAgain();
  t.assert.deepStrictEqual(await minute(), [["schedule", 12]]);
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.deepStrictEqual(waitKept(), {});
  t.assert.strictEqual(await remindingSaid(id), memoAhead);
  // A minute later it is there, and the reminder is scheduled.
  zulip.unreachable = false;
  t.assert.deepStrictEqual(await minute(), [["schedule", 12]]);
  t.assert.deepStrictEqual(plan().scheduled, waits({to: 12, id: 7001}));
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => one.id),
    [7001],
  );

  // The meeting is held, and the Zulip tab is gone again: the message
  // cannot be taken back, so the meeting goes on saying that it waits, and
  // this computer keeps its number.
  zulip.unreachable = true;
  await behindThePage({type: "plan-held", id, held: true});
  t.assert.deepStrictEqual(await minute(), [["unschedule", 7001]]);
  t.assert.deepStrictEqual(plan().scheduled, waits({to: 12, id: 7001}));
  t.assert.deepStrictEqual(waitKept(), {[id]: [7001]});
  t.assert.strictEqual(zulip.waiting.length, 1);
  // So it is where the tab is there and Zulip does not take it back (as
  // with nobody signed in to it there).
  zulip.unreachable = false;
  zulip.keeps = true;
  t.assert.deepStrictEqual(await minute(), [["unschedule", 7001]]);
  t.assert.deepStrictEqual(plan().scheduled, waits({to: 12, id: 7001}));
  t.assert.strictEqual(zulip.waiting.length, 1);
  // The next minute it does.
  zulip.keeps = false;
  t.assert.deepStrictEqual(await minute(), [["unschedule", 7001]]);
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.deepStrictEqual(waitKept(), {});
  t.assert.deepStrictEqual(await minute(), []);

  // The tab goes while the reminders are being scheduled: Noor's is in
  // Zulip, the next person's is not. What is there is noted, and at the
  // next minute it is taken back and both are scheduled.
  zulip.goneFor.add(201);
  await behindThePage(
    {type: "plan-held", id, held: false},
    {type: "add-member", id: waitProject().id, name: "Reader 1"},
  );
  t.assert.deepStrictEqual(await minute(), [
    ["schedule", 12],
    ["schedule", 201],
  ]);
  t.assert.deepStrictEqual(plan().scheduled, waits({to: 12, id: 7002}));
  t.assert.deepStrictEqual(waitKept(), {[id]: [7002]});
  zulip.goneFor.clear();
  t.assert.deepStrictEqual(await minute(), [
    ["unschedule", 7002],
    ["schedule", 12],
    ["schedule", 201],
  ]);
  t.assert.deepStrictEqual(
    plan().scheduled,
    waits({to: 12, id: 7003}, {to: 201, id: 7004}),
  );
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => [one.id, one.to]),
    [
      [7003, 12],
      [7004, 201],
    ],
  );
  t.assert.deepStrictEqual(await minute(), []);

  // The meeting is deleted, with another checkpoint there that calls for
  // a reminder, and no Zulip tab: what waits for the deleted one cannot be
  // taken back, and the round stops at that. This computer goes on keeping
  // the numbers.
  const other = waitCheckpoint(clock, 31 * 60, "Other sync");
  store.act({type: "delete-plan", id});
  zulip.unreachable = true;
  await lookAgain();
  t.assert.deepStrictEqual(await minute(), [["unschedule", 7003]]);
  t.assert.deepStrictEqual(waitKept(), {[id]: [7003, 7004]});
  t.assert.strictEqual(planNow(other).scheduled, null);
  zulip.unreachable = false;
  zulip.keeps = true;
  t.assert.deepStrictEqual(await minute(), [["unschedule", 7003]]);
  t.assert.deepStrictEqual(waitKept(), {[id]: [7003, 7004]});
  t.assert.strictEqual(planNow(other).scheduled, null);
  // With Zulip there again both are taken back, and the other meeting's
  // reminders are scheduled.
  zulip.keeps = false;
  t.assert.deepStrictEqual(await minute(), [
    ["unschedule", 7003],
    ["unschedule", 7004],
    ["schedule", 12],
    ["schedule", 201],
  ]);
  t.assert.deepStrictEqual(planNow(other).scheduled, {
    by: 11,
    at: clock.moment(7 * 60).toISOString(),
    ids: [
      {to: 12, id: 7005},
      {to: 201, id: 7006},
    ],
  });
  t.assert.deepStrictEqual(waitKept(), {[other]: [7005, 7006]});
  t.assert.deepStrictEqual(zulip.directs, []);

  store.act({
    type: "drop-member",
    id: waitProject().id,
    personId: known("Reader 1").id,
  });
  await waitingEnds(t, zulip, [other]);
});

test("once a memo is due whose reminder waited in Zulip: while Zulip still lists the message nothing is done; once it is gone from there the meeting's people are noted as reminded; and where Zulip could not send it, the app sends the direct message itself", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  // Four checkpoints of Ada's, an hour apart: their memos are due in six,
  // seven, eight and nine hours. Noor is to be reminded of each.
  const titles = ["Sent sync", "Failed sync", "Slow sync", "Mixed sync"];
  const [sent, failed, slow, mixed] = titles.map((title, at) =>
    waitCheckpoint(clock, (30 + at) * 60, title),
  );
  const dueAt = (hours) => new Date(clock.start + hours * 3_600_000);
  await lookAgain();
  await waitMinute();
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => [one.id, one.to, one.at * 1000]),
    [
      [7001, 12, dueAt(6).getTime()],
      [7002, 12, dueAt(7).getTime()],
      [7003, 12, dueAt(8).getTime()],
      [7004, 12, dueAt(9).getTime()],
    ],
  );
  const waits = (hours, ...ids) => ({
    by: 11,
    at: dueAt(hours).toISOString(),
    ids,
  });
  t.assert.deepStrictEqual(
    planNow(sent).scheduled,
    waits(6, {to: 12, id: 7001}),
  );
  // A minute passes on the page: what was asked of Zulip in it, and what
  // the page noted of a meeting.
  let noted = actionsSent.length;
  const minute = async () => {
    const asked = zulip.asked.length;
    noted = actionsSent.length;
    await waitMinute();
    return zulip.askedSince(asked);
  };

  // What the app itself handed Zulip to send at once, by whom it was to.
  const directs = () => zulip.directs.map((one) => one.to);
  const direct = zulipAsked.length;

  // A minute and a half before the first memo is due, and a second before:
  // it is Zulip's to send, and Zulip is not even asked.
  clock.at(6 * 3600 - 90);
  t.assert.deepStrictEqual(await minute(), []);
  clock.at(6 * 3600 - 1);
  t.assert.deepStrictEqual(await minute(), []);
  // It is due. Zulip is asked what still waits: the message does, so
  // nothing is noted, and the app writes to nobody itself.
  clock.at(6 * 3600);
  t.assert.deepStrictEqual(await minute(), [["list"]]);
  t.assert.deepStrictEqual(
    [planNow(sent).scheduled, planNow(sent).reminded],
    [waits(6, {to: 12, id: 7001}), ""],
  );
  t.assert.deepStrictEqual(notedSince(noted, sent), []);
  // Nor where Zulip cannot be asked just then: no tab, or no answer.
  clock.at(6 * 3600 + 20);
  zulip.unreachable = true;
  t.assert.deepStrictEqual(await minute(), [["list"]]);
  zulip.unreachable = false;
  zulip.silent = true;
  t.assert.deepStrictEqual(await minute(), [["list"]]);
  zulip.silent = false;
  t.assert.deepStrictEqual(
    [planNow(sent).scheduled, planNow(sent).reminded],
    [waits(6, {to: 12, id: 7001}), ""],
  );
  t.assert.deepStrictEqual(directs(), []);
  t.assert.deepStrictEqual(zulipRan("zulipDirect", direct), []);
  // Zulip has sent it: it is on the list no more. The meeting's people are
  // noted as reminded, nothing waits for it, and the app sends nothing.
  clock.at(6 * 3600 + 40);
  zulip.sends();
  t.assert.deepStrictEqual(
    zulip.sent.map((one) => [one.id, one.to]),
    [[7001, 12]],
  );
  t.assert.deepStrictEqual(await minute(), [["list"]]);
  t.assert.deepStrictEqual(notedSince(noted, sent), [
    {type: "plan-reminded", id: sent},
    {type: "plan-scheduled", id: sent, scheduled: null},
  ]);
  t.assert.deepStrictEqual(
    [planNow(sent).scheduled, planNow(sent).reminded],
    [null, new Date(clock.start + (6 * 3600 + 40) * 1000).toISOString()],
  );
  t.assert.deepStrictEqual(directs(), []);
  t.assert.deepStrictEqual(waitKept(), {
    [failed]: [7002],
    [slow]: [7003],
    [mixed]: [7004],
  });
  await openPlan(sent);
  t.assert.strictEqual(
    squashed($(".sri-memo-note")),
    `${memoAbout} The project's people were reminded today.`,
  );
  // Nor a minute later.
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.deepStrictEqual(directs(), []);

  // The second memo is due, and Zulip could not send its reminder: the
  // message stays on its list, marked as failed. It is taken off there,
  // nothing waits for the meeting and its people are not noted as
  // reminded.
  clock.at(7 * 3600);
  zulip.sends([12]);
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => [one.id, one.failed]),
    [
      [7002, true],
      [7003, false],
      [7004, false],
    ],
  );
  const asked = zulip.asked.length;
  noted = actionsSent.length;
  await waitRound();
  t.assert.deepStrictEqual(zulip.askedSince(asked), [
    ["list"],
    ["unschedule", 7002],
  ]);
  t.assert.deepStrictEqual(notedSince(noted, failed), [
    {type: "plan-scheduled", id: failed, scheduled: null},
  ]);
  t.assert.deepStrictEqual(
    [planNow(failed).scheduled, planNow(failed).reminded],
    [null, ""],
  );
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => one.id),
    [7003, 7004],
  );
  t.assert.deepStrictEqual(directs(), []);
  // So the app writes to Noor itself, as it does for a memo that is due
  // and waits nowhere: once.
  await byItself("remindMemos");
  t.assert.deepStrictEqual(zulip.directs, [
    {to: 12, content: directText(planNow(failed))},
  ]);
  t.assert.strictEqual(
    planNow(failed).reminded,
    new Date(clock.start + 7 * 3_600_000).toISOString(),
  );
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.deepStrictEqual(directs(), [12]);
  t.assert.deepStrictEqual(zulip.sent.length, 1);

  // The third is due, and Zulip neither sends it nor says that it failed.
  // For ten minutes the app waits for it; then the meeting's people are
  // taken to be reminded, and the app writes to nobody itself.
  clock.at(8 * 3600 + 599.999);
  t.assert.deepStrictEqual(await minute(), [["list"]]);
  t.assert.deepStrictEqual(
    [planNow(slow).scheduled, planNow(slow).reminded],
    [waits(8, {to: 12, id: 7003}), ""],
  );
  clock.at(8 * 3600 + 600);
  t.assert.deepStrictEqual(await minute(), [["list"]]);
  t.assert.deepStrictEqual(notedSince(noted, slow), [
    {type: "plan-reminded", id: slow},
    {type: "plan-scheduled", id: slow, scheduled: null},
  ]);
  t.assert.deepStrictEqual(
    [planNow(slow).scheduled, planNow(slow).reminded],
    [null, new Date(clock.start + (8 * 3600 + 600) * 1000).toISOString()],
  );
  t.assert.deepStrictEqual(directs(), [12]);
  zulip.sends();
  t.assert.deepStrictEqual(
    zulip.sent.map((one) => one.id),
    [7001, 7003],
  );

  // The fourth has two people to remind by now: someone joined the project
  // before its memo was due. Zulip sends Noor's and cannot send the
  // other's. The one that failed is taken off Zulip's list, and the
  // meeting's people are noted as reminded, since one of them was.
  await behindThePage({
    type: "add-member",
    id: waitProject().id,
    name: "Reader 1",
  });
  t.assert.deepStrictEqual(await minute(), [
    ["unschedule", 7004],
    ["schedule", 12],
    ["schedule", 201],
  ]);
  t.assert.deepStrictEqual(
    planNow(mixed).scheduled,
    waits(9, {to: 12, id: 7005}, {to: 201, id: 7006}),
  );
  clock.at(9 * 3600 + 5);
  zulip.sends([201]);
  t.assert.deepStrictEqual(await minute(), [["list"], ["unschedule", 7006]]);
  t.assert.deepStrictEqual(notedSince(noted, mixed), [
    {type: "plan-reminded", id: mixed},
    {type: "plan-scheduled", id: mixed, scheduled: null},
  ]);
  t.assert.deepStrictEqual(
    [planNow(mixed).scheduled, planNow(mixed).reminded],
    [null, new Date(clock.start + (9 * 3600 + 5) * 1000).toISOString()],
  );
  t.assert.deepStrictEqual(
    zulip.sent.map((one) => [one.id, one.to]),
    [
      [7001, 12],
      [7003, 12],
      [7005, 12],
    ],
  );
  t.assert.deepStrictEqual(zulip.waiting, []);
  t.assert.deepStrictEqual(waitKept(), {});
  // In all of it the app itself wrote once, to Noor, for the meeting whose
  // scheduled reminder Zulip could not send.
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.deepStrictEqual(directs(), [12]);
  t.assert.deepStrictEqual(
    zulipRan("zulipDirect", direct).map(([, said]) => said.to),
    [12],
  );

  store.act({
    type: "drop-member",
    id: waitProject().id,
    personId: known("Reader 1").id,
  });
  await waitingEnds(t, zulip, [sent, failed, slow, mixed]);
});

test("a note on a meeting that names messages this computer never scheduled does not have the owner's app take them back in Zulip", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  // A checkpoint of Ada's whose memo is written, so that no reminder is
  // called for, with a note saying in her name that a message of hers
  // waits for it. The note is shared with the project, so anyone in it
  // could have written it: this computer scheduled no such message, and
  // does not ask Zulip to take back whatever of Ada's has that number.
  const id = waitCheckpoint(clock, 30 * 60, "Named sync");
  const due = clock.moment(6 * 60);
  const named = {by: 11, at: due.toISOString(), ids: [{to: 12, id: 9101}]};
  store.act({type: "plan-scheduled", id, scheduled: named});
  store.act({
    type: "plan-memo",
    id,
    memo: {state: "On track.", changed: "", blockers: "", next: ""},
    by: "Ada Park",
  });
  await lookAgain();
  await waitMinute();
  await waitMinute();
  t.assert.deepStrictEqual(zulip.asked, []);
  t.assert.deepStrictEqual(planNow(id).scheduled, named);
  t.assert.deepStrictEqual(waitKept(), {});
});

test("a reminder that waits in Zulip from the account of whoever the meeting was before is left to them: its new owner's app takes nothing back and schedules nothing, and two minutes after its time notes the meeting's people as reminded", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const [ada, noor] = [known("Ada Park"), known("Noor Haddad")];
  // Three checkpoints, whose memos are due in six hours. Each was Noor's,
  // whose app scheduled the reminder from her account (to Ada, who was in
  // the project with her): Zulip's list for Ada, who is signed in here, has
  // none of them. The first is Ada's now and the second too, with its memo
  // written since; the third is still Noor's.
  const [given, written, hers] = ["Given", "Written", "Hers"].map((name) =>
    waitCheckpoint(clock, 30 * 60, `${name} sync`),
  );
  const due = clock.moment(6 * 60);
  const byNoor = (number) => ({
    by: 12,
    at: due.toISOString(),
    ids: [{to: 11, id: number}],
  });
  store.act({type: "plan-scheduled", id: given, scheduled: byNoor(9001)});
  store.act({type: "plan-scheduled", id: written, scheduled: byNoor(9002)});
  store.act({type: "plan-scheduled", id: hers, scheduled: byNoor(9003)});
  store.act({
    type: "plan-memo",
    id: written,
    memo: {state: "On track.", changed: "", blockers: "", next: ""},
    by: "Noor Haddad",
  });
  store.act({type: "plan-owner", id: hers, ownerId: noor.id});
  t.assert.deepStrictEqual(
    [given, written, hers].map((id) => planNow(id).ownerId),
    [ada.id, ada.id, noor.id],
  );
  const state = () =>
    [given, written, hers].map((id) => [
      planNow(id).scheduled?.ids[0].id ?? null,
      planNow(id).reminded,
    ]);
  const untouched = [
    [9001, ""],
    [9002, ""],
    [9003, ""],
  ];
  const noted = actionsSent.length;
  const notedOfAny = () =>
    [given, written, hers].flatMap((id) => notedSince(noted, id));
  await lookAgain();

  // A minute passes, and more: Ada's app asks Zulip nothing. It schedules
  // no reminder of its own beside the one that waits, and takes none back,
  // not even the one whose memo is written: only Noor's app can.
  await waitMinute();
  await waitMinute();
  t.assert.deepStrictEqual(zulip.asked, []);
  t.assert.deepStrictEqual(state(), untouched);
  t.assert.deepStrictEqual(notedOfAny(), []);
  t.assert.deepStrictEqual(waitKept(), {});
  // The page of the one that is Ada's now says what waits for it.
  t.assert.strictEqual(await remindingSaid(given), oneWaits);

  // The memo is due: Zulip sends the reminder from Noor's account, and
  // Ada's app does not send one of its own beside it, then or in the two
  // minutes after.
  for (const seconds of [6 * 3600, 6 * 3600 + 60, 6 * 3600 + 120]) {
    clock.at(seconds);
    // eslint-disable-next-line no-await-in-loop
    await waitMinute();
    t.assert.deepStrictEqual(zulip.asked, [], String(seconds));
    t.assert.deepStrictEqual(state(), untouched, String(seconds));
    t.assert.deepStrictEqual(zulip.directs, [], String(seconds));
  }

  t.assert.deepStrictEqual(notedOfAny(), []);
  // More than two minutes after it, the reminder is taken as sent: the
  // people of the meeting that is Ada's and still has no memo are noted as
  // reminded, and nothing waits for it any more. Of the one whose memo is
  // there, only that nothing waits. The meeting that is Noor's is hers to
  // see to.
  clock.at(6 * 3600 + 120.001);
  await waitMinute();
  const then = new Date(clock.start + (6 * 3600 + 120.001) * 1000);
  t.assert.deepStrictEqual(state(), [
    [null, then.toISOString()],
    [null, ""],
    [9003, ""],
  ]);
  t.assert.deepStrictEqual(notedOfAny(), [
    {type: "plan-reminded", id: given},
    {type: "plan-scheduled", id: given, scheduled: null},
    {type: "plan-scheduled", id: written, scheduled: null},
  ]);
  // Zulip was asked nothing in all of it, and the app wrote to nobody.
  await waitMinute();
  t.assert.deepStrictEqual(zulip.asked, []);
  t.assert.deepStrictEqual(zulip.directs, []);
  t.assert.deepStrictEqual(planNow(hers).scheduled, byNoor(9003));

  await waitingEnds(t, zulip, [given, written, hers]);
  t.assert.deepStrictEqual(zulip.asked, []);
});

// The page of a meeting is drawn afresh when a reminder is scheduled for it
// and when its people are noted as reminded. So it should be when what
// waited is taken back with nothing scheduled in its place: or the page
// goes on saying that a message waits in Zulip which does not.
test("the page of a meeting whose reminder was taken back from Zulip, with none scheduled in its place, says so without being opened again", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const noor = known("Noor Haddad");
  const id = waitCheckpoint(clock, 30 * 60);
  const seat = (as) => ({
    type: "member-as",
    id: waitProject().id,
    personId: noor.id,
    as,
  });
  t.after(() => {
    store.act(seat(""));
  });
  await lookAgain();
  await waitMinute();
  t.assert.strictEqual(await remindingSaid(id), oneWaits);
  const said = () => squashed($(".sri-memo-note"));
  t.assert.strictEqual(said(), `${memoAbout} ${oneWaits}`);

  // On someone else's computer Noor is made an observer, which is fetched
  // and drawn: there is nobody to write to any more. At the page's next
  // minute the message is taken back, and nothing waits.
  store.act(seat("observer"));
  await fetchedUnderThePage();
  await byItself("render");
  t.assert.strictEqual(said(), `${memoAbout} ${oneWaits}`);
  await waitMinute();
  t.assert.deepStrictEqual([planNow(id).scheduled, zulip.waiting], [null, []]);
  // The page, left as it is, says what is so now.
  t.assert.strictEqual(said(), `${memoAbout} ${memoAhead}`);

  store.act(seat(""));
  await waitingEnds(t, zulip, [id]);
});

// What waits in Zulip is known from the meeting that notes it, and by this
// computer from then on. A message that Zulip took and that could then not
// be noted on its meeting (the meeting went in that moment) is known
// nowhere: nothing would ever take it back, and Zulip would send it.
test("a reminder that Zulip took for a meeting which was deleted in that moment is not left waiting there", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const id = waitCheckpoint(clock, 30 * 60);
  t.after(() => {
    if (planNow(id) !== undefined) {
      store.act({type: "delete-plan", id});
    }
  });
  await lookAgain();
  // While Zulip takes the message, the meeting is deleted on someone
  // else's computer, and that reaches this one: there is no meeting to
  // note the message on.
  zulip.meanwhile = () => {
    store.act({type: "delete-plan", id});
    zulip.meanwhile = () => undefined;
  };

  await waitMinute();
  t.assert.deepStrictEqual(zulip.asked.slice(0, 1), [["schedule", 12]]);
  t.assert.strictEqual(planNow(id), undefined);
  // The message is taken back: then, or at the page's next minute.
  await lookAgain();
  await waitMinute();
  t.assert.deepStrictEqual(zulip.waiting, []);
});

// What waits from someone else's account is left to their app, which takes
// it back and says so on the meeting once the meeting is not theirs. But
// the app of someone who has left the project has the meeting no more: it
// takes back what it scheduled (the project left that computer, as in the
// test below) and can say so nowhere. Their note stays on the meeting, and
// a new owner's app that goes by it leaves the reminder to a message that
// waits no longer, sends none itself, and then notes the people as
// reminded whom nobody wrote to.
test("a reminder noted as waiting from the account of someone who is in the project no more is not relied on: the meeting's people are still reminded", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  const [noor, lena] = [known("Noor Haddad"), known("Lena Brandt")];
  const inProject = {id: waitProject().id};
  // The checkpoint was Noor's, whose app scheduled its reminder from her
  // account: to Ada and to Lena, who is a member here. Then Noor left the
  // project, and the meeting was made Ada's.
  const id = waitCheckpoint(clock, 30 * 60);
  const due = clock.moment(6 * 60);
  t.after(() => {
    if (planNow(id) !== undefined) {
      store.act({type: "delete-plan", id});
    }

    store.act({
      type: "member-as",
      ...inProject,
      personId: lena.id,
      as: "observer",
    });
    if (waitProject().members.every((one) => one.personId !== noor.id)) {
      store.act({type: "add-member", ...inProject, name: "Noor Haddad"});
    }
  });
  store.act({type: "member-as", ...inProject, personId: lena.id, as: ""});
  store.act({type: "drop-member", ...inProject, personId: noor.id});
  store.act({
    type: "plan-scheduled",
    id,
    scheduled: {
      by: 12,
      at: due.toISOString(),
      ids: [
        {to: 11, id: 9001},
        {to: 13, id: 9002},
      ],
    },
  });
  t.assert.deepStrictEqual(waitPeople(), [
    ["Ada Park", 11, ""],
    ["Lena Brandt", 13, ""],
  ]);
  t.assert.strictEqual(planNow(id).ownerId, store.read().me);
  await lookAgain();

  // Ada's app runs through the day: now, when the memo is due, and in the
  // minutes after, with Zulip sending what waits in it from her account.
  for (const seconds of [0, 60, 6 * 3600, 6 * 3600 + 60, 6 * 3600 + 180]) {
    clock.at(seconds);
    zulip.sends();
    // eslint-disable-next-line no-await-in-loop
    await waitMinute();
  }

  zulip.sends();
  // Lena was written to, once: by a message that waited from Ada's
  // account, or by the app when the memo was due.
  t.assert.deepStrictEqual(
    [...zulip.sent, ...zulip.directs].map((one) => one.to),
    [13],
  );
  t.assert.notStrictEqual(planNow(id).reminded, "");
});

test("someone Zulip takes no scheduled message for is not tried again at every round; and what waits for the meetings of a project that leaves this computer is taken back", async (t) => {
  const clock = stoodStill(t);
  const zulip = await waitingBegins(t);
  t.after(() => {
    mounted.unschedulable.clear();
    // (The project goes with these tests, however this one ends.)
    if (waitProject() !== undefined) {
      store.act({type: "delete-project", id: waitProject().id});
    }
  });
  const [noor, reader] = [known("Noor Haddad"), known("Reader 2")];
  t.assert.strictEqual(reader.zulipId, 202);
  const inProject = {id: waitProject().id};
  store.act({type: "add-member", ...inProject, name: "Reader 2"});
  const id = waitCheckpoint(clock, 30 * 60);
  const plan = () => planNow(id);
  const due = clock.moment(6 * 60);
  const minute = async () => {
    const asked = zulip.asked.length;
    await waitMinute();
    return zulip.askedSince(asked);
  };

  // Zulip takes the message for Noor and refuses the one for the other:
  // what it took is what waits, which the page says.
  zulip.refuses.add(202);
  await lookAgain();
  t.assert.deepStrictEqual(await minute(), [
    ["schedule", 12],
    ["schedule", 202],
  ]);
  const scheduled = {by: 11, at: due.toISOString(), ids: [{to: 12, id: 7001}]};
  t.assert.deepStrictEqual(plan().scheduled, scheduled);
  t.assert.strictEqual(await remindingSaid(id), oneWaits);
  // At the minutes after that, the one refused is not asked for again, and
  // Noor's message is left as it is.
  t.assert.deepStrictEqual(await minute(), []);
  await lookAgain();
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.deepStrictEqual(plan().scheduled, scheduled);
  // Nor for another meeting.
  const next = waitCheckpoint(clock, 31 * 60, "Next sync");
  await lookAgain();
  t.assert.deepStrictEqual(await minute(), [["schedule", 12]]);
  t.assert.deepStrictEqual(planNow(next).scheduled.ids, [{to: 12, id: 7002}]);
  store.act({type: "delete-plan", id: next});
  await lookAgain();
  t.assert.deepStrictEqual(await minute(), [["unschedule", 7002]]);

  // With Noor only looking on, the one Zulip refuses is the only person to
  // write to: what waits for Noor is taken back, and nothing is asked for
  // the other.
  await behindThePage({
    type: "member-as",
    ...inProject,
    personId: noor.id,
    as: "observer",
  });
  t.assert.deepStrictEqual(await minute(), [["unschedule", 7001]]);
  t.assert.deepStrictEqual([plan().scheduled, zulip.waiting], [null, []]);
  t.assert.deepStrictEqual(await minute(), []);
  // When the memo is due, the app writes to that person itself, as it does
  // where nothing waits.
  clock.at(6 * 3600);
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.deepStrictEqual(zulip.directs, [
    {to: 202, content: directText(plan())},
  ]);
  t.assert.strictEqual(plan().reminded, due.toISOString());

  // The project as it was: Noor a member, and the other not in it.
  await behindThePage(
    {type: "member-as", ...inProject, personId: noor.id, as: ""},
    {type: "drop-member", ...inProject, personId: reader.id},
  );
  await waitingEnds(t, zulip, [id]);

  // Two checkpoints with a reminder waiting for each. Ada is taken out of
  // the project, or it is deleted on the service: it leaves this computer,
  // its meetings with it. What waits for them in Zulip, from her account,
  // is taken back by the numbers this computer kept; then it keeps none.
  const [first, second] = [
    waitCheckpoint(clock, 40 * 60, "First sync"),
    waitCheckpoint(clock, 41 * 60, "Second sync"),
  ];
  await lookAgain();
  t.assert.deepStrictEqual(await minute(), [
    ["schedule", 12],
    ["schedule", 12],
  ]);
  t.assert.deepStrictEqual(
    zulip.waiting.map((one) => [one.id, one.to, one.at * 1000]),
    [
      [7003, 12, clock.moment(16 * 60).getTime()],
      [7004, 12, clock.moment(17 * 60).getTime()],
    ],
  );
  t.assert.deepStrictEqual(waitKept(), {[first]: [7003], [second]: [7004]});
  await byItself("shareStep", {step: "gone", id: inProject.id});
  t.assert.strictEqual(waitProject(), undefined);
  t.assert.deepStrictEqual(
    [planNow(first), planNow(second)],
    [undefined, undefined],
  );
  t.assert.deepStrictEqual(waitKept(), {[first]: [7003], [second]: [7004]});
  t.assert.deepStrictEqual(await minute(), [
    ["unschedule", 7003],
    ["unschedule", 7004],
  ]);
  t.assert.deepStrictEqual(zulip.waiting, []);
  t.assert.deepStrictEqual(waitKept(), {});
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.strictEqual(zulip.directs.length, 1);

  // (As the tests go on from: the page as it was, with Zulip saying of its
  // channels what it said before these tests.)
  zulip.closed = [88];
  await lookAgain();
  t.assert.deepStrictEqual([...mounted.closedChannels], [88]);
});

test("a project made of a Zulip channel says how many people it takes in, and takes in more than forty only when the person says all of them are meant", async (t) => {
  const channel =
    "https://alignment-theory.zulipchat.com/#narrow/channel/93-big-room";
  // A channel with Ada, who makes the project, Noor, the 41 readers the
  // library knows since channel and project were kept the same people, and
  // someone it does not know.
  const readers = store
    .read()
    .people.filter((one) => one.name.startsWith("Reader "))
    .map((one) => one.zulipId);
  t.assert.strictEqual(readers.length, 41);
  const draft = (members) => {
    heard["sri-draft-project"](
      {},
      {title: "big room", description: "", channel, members},
    );
  };

  const before = store.read().projects.length;
  await click('[data-workspace="zulip"]');
  draft([11, 12, 99, ...readers]);
  await flush();
  // How many would be put in the project is said, with what that means
  // for them, and a box asks whether all of them are meant.
  t.assert.match(
    text(".sri-draft-note"),
    /and the 42 people in the channel are put in the project: each of them is given the project, and is sent the direct messages the project sends by itself in your name or another member's \(the reminder of a weekly memo\)\./v,
  );
  t.assert.strictEqual(
    $('dialog [name="manyPeople"]')
      .closest("label")
      .textContent.replaceAll(/\s+/gv, " ")
      .trim(),
    "Yes, put all 42 people of the channel in the project",
  );
  t.assert.strictEqual($('dialog [name="manyPeople"]').checked, false);
  $('dialog [name="planSprint"]').checked = false;
  // Create, with the box left as it is: nothing is made, and why is said.
  await submit("dialog form");
  t.assert.strictEqual(store.read().projects.length, before);
  t.assert.strictEqual(
    text(".sri-dialog-error"),
    'The channel has 42 people, and every one of them would be in the project and get its reminders. If that is meant, tick "Yes, put all 42 people of the channel in the project".',
  );
  // With the box ticked the project is made, with all of them in it.
  $('dialog [name="manyPeople"]').checked = true;
  await submit("dialog form");
  await flush();
  const made = store.read().projects.at(-1);
  t.assert.deepStrictEqual(
    [store.read().projects.length, made.title, made.members.length],
    [before + 1, "big room", 43],
  );
  await click('[data-act="delete-project"]');
  await click('[data-act="delete-project"]');
  t.assert.strictEqual(store.read().projects.length, before);

  // Forty or fewer: the number is said, and nothing more is asked.
  await click('[data-workspace="zulip"]');
  draft([11, 12, 99, ...readers.slice(0, 39)]);
  await flush();
  t.assert.match(
    text(".sri-draft-note"),
    /and the 40 people in the channel are put in the project: /v,
  );
  t.assert.strictEqual($('dialog [name="manyPeople"]'), null);
  await click("dialog [data-cancel]");
  await click('[data-workspace="zulip"]');
  draft([11, 12]);
  await flush();
  t.assert.match(
    text(".sri-draft-note"),
    /and the 1 person in the channel is put in the project: /v,
  );
  await click("dialog [data-cancel]");
});

test("a kick-off has the sprint's charter: started from what was noted at it, changed where it stands, approved, and what the round-off is held against", async (t) => {
  const plan = () => memoPlan(0);
  const lastDay = memoPlan(3).date;
  await openMemo(0);

  // After its agenda a kick-off has the charter of the sprint it opens:
  // none yet, what one is, and the way to start it.
  t.assert.strictEqual(text(".sri-plan-type"), "Kick-off");
  t.assert.strictEqual(
    $("section.sri-plan-agenda").nextElementSibling,
    $("section.sri-plan-charter"),
  );
  t.assert.strictEqual(
    text(".sri-plan-charter .sri-heading"),
    "Sprint charter",
  );
  const count = () => text(".sri-plan-charter .sri-count");
  t.assert.strictEqual(count(), "None yet");
  t.assert.match(
    text(".sri-plan-charter"),
    /What the sprint studies, its hypothesis for the month, what counts as success, what is delivered in four weeks, by what the decision is taken, and the day of the decision meeting\. It is written after the kick-off, and the round-off is held against it\./v,
  );
  const start = () => $('.sri-plan-charter [data-act="charter-start"]');
  t.assert.deepStrictEqual(
    [squashed(start()), start().dataset.id],
    ["Start it from this meeting's notes", plan().id],
  );
  const boxes = () => $$('.sri-plan-charter [data-change="plan-charter"]');
  const box = (field) =>
    $(`.sri-plan-charter [data-change="plan-charter"][data-field="${field}"]`);
  const day = () => $('.sri-plan-charter [data-change="plan-charter-day"]');
  const approve = () => $('.sri-plan-charter [data-act="charter-approve"]');
  const clear = () => $('.sri-plan-charter [data-act="charter-clear"]');
  t.assert.deepStrictEqual(
    [boxes(), day(), approve(), clear()],
    [[], null, null, null],
  );

  // Something is noted under four of the kick-off's parts.
  for (const [title, words] of [
    ["Object of study", "Probes at three widths."],
    ["Main hypothesis for the month", "They fail at width 64.\n"],
    ["Success criteria", "A plot for each width."],
    ["Decision criteria", "Continue if two of three hold."],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    await typedInto(partNamed(title).querySelector(".sri-part-notes"), words);
  }

  // Started, the charter says what was noted under each, and nothing where
  // nothing was; the decision is taken on the day of the last meeting of
  // the series, until another day is said. Nobody approved it yet.
  const began = Date.now();
  await click(start());
  t.assert.strictEqual(
    text(".sri-status"),
    "The charter is started from what was noted here. Change it where it stands, then approve it.",
  );
  const {at, ...charter} = plan().charter;
  t.assert.deepStrictEqual(charter, {
    object: "Probes at three widths.",
    hypothesis: "They fail at width 64.",
    success: "A plot for each width.",
    deliverables: "",
    criteria: "Continue if two of three hold.",
    decisionDay: lastDay,
    by: "Ada Park",
    approvedBy: "",
    approvedAt: "",
  });
  t.assert.ok(Date.parse(at) >= began - 1000);
  // Its parts are boxes to type into, and its day one to choose.
  t.assert.deepStrictEqual(
    boxes().map((one) => [
      one.tagName,
      one.dataset.field,
      squashed(one.closest("label")),
      one.value,
      one.maxLength,
    ]),
    [
      [
        "TEXTAREA",
        "object",
        "Object of study",
        "Probes at three widths.",
        3000,
      ],
      [
        "TEXTAREA",
        "hypothesis",
        "Hypothesis for the month",
        "They fail at width 64.",
        3000,
      ],
      [
        "TEXTAREA",
        "success",
        "Success criteria",
        "A plot for each width.",
        3000,
      ],
      ["TEXTAREA", "deliverables", "4-week deliverables", "", 3000],
      [
        "TEXTAREA",
        "criteria",
        "Decision criteria",
        "Continue if two of three hold.",
        3000,
      ],
    ],
  );
  t.assert.deepStrictEqual(
    [day().type, day().value, squashed(day().closest("label"))],
    ["date", lastDay, "Day of the decision meeting"],
  );
  t.assert.strictEqual(count(), "Not approved yet");
  t.assert.deepStrictEqual(
    [squashed(approve()), approve().dataset.id],
    ["Approve", plan().id],
  );
  t.assert.deepStrictEqual(
    [squashed(clear()), clear().dataset.id, clear().dataset.confirm],
    ["Take the charter away", plan().id, "Really take away?"],
  );
  t.assert.strictEqual(start(), null);

  // It is changed where it stands, each box kept as it is left without the
  // page being drawn afresh; who started it, and when, stays.
  const deliverables = box("deliverables");
  await typedInto(deliverables, "A short report.");
  t.assert.strictEqual(deliverables.isConnected, true);
  t.assert.strictEqual(text(".sri-status"), "Saved.");
  await typedInto(day(), "2027-03-01");
  t.assert.deepStrictEqual(plan().charter, {
    ...charter,
    deliverables: "A short report.",
    decisionDay: "2027-03-01",
    at,
  });

  // Only the box that was typed into is saved, as with a memo. While this
  // page shows the charter as it was, with the caret in one of its boxes,
  // Noor writes in two others and moves the day on her computer, and that
  // is fetched: the library has hers, and this page still shows the old.
  const asWritten = () => {
    const {object, hypothesis, success, deliverables, criteria, decisionDay} =
      plan().charter;
    return {object, hypothesis, success, deliverables, criteria, decisionDay};
  };

  const was = asWritten();
  box("object").focus();
  store.act({
    type: "plan-charter",
    id: plan().id,
    charter: {
      ...was,
      success: "A plot and a table for each width.",
      criteria: "Continue if all three hold.",
      decisionDay: "2027-03-08",
    },
    by: "Noor Haddad",
  });
  await fetchedUnderThePage();
  t.assert.deepStrictEqual(
    [box("success").value, box("criteria").value, day().value],
    ["A plot for each width.", "Continue if two of three hold.", "2027-03-01"],
  );
  // A box typed into here is laid over the charter as the library has it:
  // her words and her day stay, whatever this page still shows of them.
  await typedInto(box("object"), "Probes at four widths.");
  t.assert.deepStrictEqual(actionsSent.at(-1), {
    type: "plan-charter",
    id: plan().id,
    charter: {
      ...was,
      object: "Probes at four widths.",
      success: "A plot and a table for each width.",
      criteria: "Continue if all three hold.",
      decisionDay: "2027-03-08",
    },
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(asWritten(), actionsSent.at(-1).charter);
  // The day chosen here goes with the words the library has, not with
  // those of this page's boxes.
  store.act({
    type: "plan-charter",
    id: plan().id,
    charter: {...asWritten(), hypothesis: "Noor: they fail at width 64."},
    by: "Noor Haddad",
  });
  await fetchedUnderThePage();
  t.assert.strictEqual(box("hypothesis").value, "They fail at width 64.");
  await typedInto(day(), "2027-03-15");
  t.assert.deepStrictEqual(actionsSent.at(-1).charter, {
    ...was,
    object: "Probes at four widths.",
    hypothesis: "Noor: they fail at width 64.",
    success: "A plot and a table for each width.",
    criteria: "Continue if all three hold.",
    decisionDay: "2027-03-15",
  });
  t.assert.deepStrictEqual(asWritten(), actionsSent.at(-1).charter);
  // (As it was, for what follows; who started it, and when, stays.)
  store.act({
    type: "plan-charter",
    id: plan().id,
    charter: was,
    by: "Ada Park",
  });
  await openMemo(0);
  t.assert.deepStrictEqual(plan().charter, {
    ...charter,
    deliverables: "A short report.",
    decisionDay: "2027-03-01",
    at,
  });

  // Approved, it says by whom, and that a change undoes that.
  const before = Date.now();
  await click(approve());
  t.assert.strictEqual(
    text(".sri-status"),
    "The sprint's charter is approved.",
  );
  t.assert.strictEqual(plan().charter.approvedBy, "Ada Park");
  t.assert.ok(Date.parse(plan().charter.approvedAt) >= before - 1000);
  t.assert.strictEqual(count(), "Approved by Ada Park, today");
  t.assert.strictEqual(approve(), null);
  t.assert.match(
    text(".sri-plan-charter"),
    /If it is changed, it is to be approved again\./v,
  );
  t.assert.deepStrictEqual(
    [...boxes().map((one) => one.value), day().value],
    [
      "Probes at three widths.",
      "They fail at width 64.",
      "A plot for each width.",
      "A short report.",
      "Continue if two of three hold.",
      "2027-03-01",
    ],
  );

  // The round-off of the series is held against it: it stands above the
  // parts of the round-off's agenda, as it is read, with who approved it
  // and the way to the kick-off. The round-off has no charter of its own.
  await openMemo(3);
  t.assert.strictEqual(text(".sri-plan-type"), "Round-off");
  const shown = () => $(".sri-plan-agenda .sri-charter-shown");
  t.assert.strictEqual(
    $(".sri-plan-agenda .sri-section-head").nextElementSibling,
    shown(),
  );
  t.assert.strictEqual(
    squashed(shown().querySelector(".sri-row-meta")),
    "The sprint's charter, approved by Ada Park. On the kick-off",
  );
  t.assert.deepStrictEqual(pairsOf(shown().querySelector("dl")), [
    ["Object of study", "Probes at three widths."],
    ["Hypothesis for the month", "They fail at width 64."],
    ["Success criteria", "A plot for each width."],
    ["4-week deliverables", "A short report."],
    ["Decision criteria", "Continue if two of three hold."],
    ["Decision meeting", fullDay(2027, 3, 1)],
  ]);
  t.assert.strictEqual($(".sri-plan-charter"), null);
  const back = shown().querySelector('[data-act="show-plan"]');
  t.assert.strictEqual(back.dataset.id, plan().id);
  // A checkpoint neither has the charter nor shows it.
  await openMemo(2);
  t.assert.deepStrictEqual([$(".sri-plan-charter"), shown()], [null, null]);
  await openMemo(3);
  await click(shown().querySelector('[data-act="show-plan"]'));
  t.assert.strictEqual(text(".sri-plan-type"), "Kick-off");

  // Changed after it was approved, it is to be approved again, which the
  // kick-off and the round-off say.
  await typedInto(box("hypothesis"), "They fail at width 64, on every seed.");
  t.assert.deepStrictEqual(
    [
      plan().charter.hypothesis,
      plan().charter.approvedBy,
      plan().charter.approvedAt,
    ],
    ["They fail at width 64, on every seed.", "", ""],
  );
  t.assert.strictEqual(count(), "Not approved yet");
  t.assert.strictEqual(squashed(approve()), "Approve");
  t.assert.strictEqual(
    box("hypothesis").value,
    "They fail at width 64, on every seed.",
  );
  await openMemo(3);
  t.assert.strictEqual(
    squashed(shown().querySelector(".sri-row-meta")),
    "The sprint's charter, not approved yet. On the kick-off",
  );
  await openMemo(0);
  await click(approve());
  t.assert.strictEqual(plan().charter.approvedBy, "Ada Park");
  t.assert.strictEqual(count(), "Approved by Ada Park, today");

  // Taken away, on a second click, there is none again: nothing for the
  // round-off to be held against, and it can be started anew.
  await click(clear());
  t.assert.strictEqual(squashed(clear()), "Really take away?");
  t.assert.notStrictEqual(plan().charter, null);
  await click(clear());
  t.assert.strictEqual(plan().charter, null);
  t.assert.strictEqual(text(".sri-status"), "The charter is taken away.");
  t.assert.strictEqual(count(), "None yet");
  t.assert.strictEqual(squashed(start()), "Start it from this meeting's notes");
  t.assert.deepStrictEqual(boxes(), []);
  await openMemo(3);
  t.assert.strictEqual(shown(), null);
});

test("a meeting that was held has a record: what it came to in a few lines, and the decisions it took", async (t) => {
  const plan = () => memoPlan(0);
  await openMemo(0);
  // Planned, with nothing on record, it has no place for one.
  t.assert.deepStrictEqual(
    [plan().held, plan().summary, plan().decisions, $(".sri-plan-record")],
    [false, "", [], null],
  );

  // Held, its record stands after its agenda (and, at a kick-off, the
  // charter) and before what follows from it.
  await click('[data-act="plan-held"]');
  await flush();
  t.assert.strictEqual(
    $("section.sri-plan-charter").nextElementSibling,
    $("section.sri-plan-record"),
  );
  t.assert.strictEqual(
    $("section.sri-plan-record").nextElementSibling,
    $("section.sri-follow"),
  );
  t.assert.strictEqual(text(".sri-plan-record .sri-heading"), "Record");
  const count = () => text(".sri-plan-record .sri-count");
  t.assert.strictEqual(count(), "0 decisions");
  const summary = () =>
    $('.sri-plan-record textarea[data-change="plan-summary"]');
  t.assert.deepStrictEqual(
    [
      summary().value,
      summary().placeholder,
      squashed(summary().closest("label")),
      summary().maxLength,
    ],
    ["", "What the meeting came to, in a few lines.", "Summary", 5000],
  );
  t.assert.strictEqual($(".sri-plan-record .sri-decisions"), null);

  // Its summary is typed where it stands, and kept when the box is left.
  const words = "We study probes at three widths.\nNoor reruns width 64.";
  const typed = summary();
  await typedInto(typed, words);
  t.assert.strictEqual(plan().summary, words);
  t.assert.strictEqual(typed.isConnected, true);
  t.assert.strictEqual(text(".sri-status"), "Saved.");

  // A decision it took is added in a line, with who noted it; one of no
  // words is none.
  const decided = () =>
    $$(".sri-plan-record ul.sri-decisions > li").map((row) =>
      squashed(row.querySelector(".sri-member-name")),
    );
  const decide = async (decision) => {
    fill('[data-form="add-decision"] input[name="text"]', decision);
    await submit('[data-form="add-decision"]');
  };

  t.assert.strictEqual(
    $('[data-form="add-decision"] input[name="text"]').placeholder,
    "Add a decision the meeting took",
  );
  const began = Date.now();
  await decide("Continue with three widths.");
  await decide("Drop width 16.");
  await decide(" ".repeat(3));
  t.assert.deepStrictEqual(
    plan().decisions.map(({id: _, at: __, ...rest}) => rest),
    [
      {text: "Continue with three widths.", by: "Ada Park"},
      {text: "Drop width 16.", by: "Ada Park"},
    ],
  );
  t.assert.ok(
    plan().decisions.every((one) => Date.parse(one.at) >= began - 1000),
  );
  t.assert.strictEqual(new Set(plan().decisions.map((one) => one.id)).size, 2);
  t.assert.deepStrictEqual(decided(), [
    "Continue with three widths. Ada Park, today",
    "Drop width 16. Ada Park, today",
  ]);
  t.assert.strictEqual(count(), "2 decisions");
  // The page was drawn afresh for them: the summary is in its box.
  t.assert.strictEqual(summary().value, words);

  // A decision is taken off the record again with its ×.
  const [off] = $$('.sri-decisions [data-act="plan-undecide"]');
  t.assert.deepStrictEqual(
    [off.dataset.id, off.getAttribute("aria-label"), squashed(off)],
    [plan().decisions[0].id, "Take this decision off the record", "×"],
  );
  await click(off);
  t.assert.deepStrictEqual(
    plan().decisions.map((one) => one.text),
    ["Drop width 16."],
  );
  t.assert.deepStrictEqual(decided(), ["Drop width 16. Ada Park, today"]);
  t.assert.strictEqual(count(), "1 decision");

  // Said not to have been held after all, it keeps the record it has, and
  // nothing follows from it.
  await click('[data-act="plan-unheld"]');
  await flush();
  t.assert.deepStrictEqual(
    [plan().held, $(".sri-follow"), summary().value, decided().length],
    [false, null, words, 1],
  );
  await click('[data-act="plan-held"]');
  await flush();
  t.assert.strictEqual(plan().held, true);
});

test("Muse proposes where a to-do stands, a decision, the sprint's charter and a to-do with its day; yes to each does what it says", async (t) => {
  const library = () => store.read();
  const plan = () => memoPlan(1);
  const noor = known("Noor Haddad");
  const projectId = memoProject().id;
  const stepNow = (id) => memoProject().tasks.find((one) => one.id === id);
  const cards = () => plan().follow.cards;
  const cardOf = (kind, at = 0) =>
    cards().filter((one) => one.kind === kind)[at];
  t.after(() => {
    museSays = () => undefined;
  });

  // What the project is committed to: a to-do that came out of the
  // kick-off, the meeting before this one in the series, and two that came
  // out of no meeting. The first checkpoint was held.
  store.act({type: "add-task", projectId, text: "Tidy the notebook"});
  store.act({type: "add-task", projectId, text: "Gone soon"});
  store.act({
    type: "add-task",
    projectId,
    text: "Rerun the sweep",
    ownerId: noor.id,
    planId: memoIds[0],
    due: plan().date,
  });
  store.act({type: "plan-held", id: plan().id, held: true});
  const [tidy, gone, rerun] = [
    "Tidy the notebook",
    "Gone soon",
    "Rerun the sweep",
  ].map((words) => memoStep(words));
  await lookAgain();
  await openMemo(1);
  t.assert.strictEqual(
    text(".sri-follow .sri-count"),
    "Waiting for the transcript",
  );

  // Muse proposes where each of the three stands (and where a to-do stands
  // that is none of the project's), a decision, the charter (and one with
  // nothing in it), and a to-do with the day it is due by.
  const lastDay = memoPlan(3).date;
  const nextDay = memoPlan(2).date;
  museSays = () => ({
    status: 200,
    body: {
      status: "done",
      cards: [
        {
          kind: "status",
          step: rerun.id,
          status: "done",
          source: "Noor: the sweep is done.",
        },
        {
          kind: "status",
          step: tidy.id,
          status: "renegotiated",
          text: " Tidy the notebook and the plots ",
          due: "2027-01-04",
        },
        {
          kind: "status",
          step: gone.id,
          status: "risk",
          text: "Words of no renegotiation",
          due: "2027-01-05",
        },
        {kind: "status", step: crypto.randomUUID(), status: "done"},
        {kind: "decision", text: "Continue with three widths."},
        {
          kind: "charter",
          object: "Probes at three widths.",
          hypothesis: "They fail at width 64.",
          decisionDay: lastDay,
        },
        {kind: "charter", decisionDay: lastDay},
        {kind: "todo", text: "Plot seed 3", owner: "noor haddad", due: nextDay},
      ],
    },
  });
  await draftFrom("Noor: the sweep is done. We continue with three widths.");
  t.assert.strictEqual(
    text(".sri-status"),
    "Muse proposes 6 things. Nothing is changed until you say yes.",
  );

  // For that Muse was told what the project is committed to and has not
  // done, what came out of the meeting before this one first, and the day
  // of the next meeting of the series.
  t.assert.deepStrictEqual(museAsked.at(-1).body.commitments, [
    {
      id: rerun.id,
      text: "Rerun the sweep",
      owner: "Noor Haddad",
      due: plan().date,
      status: "open",
      fromLast: true,
    },
    {
      id: tidy.id,
      text: "Tidy the notebook",
      owner: "",
      due: null,
      status: "open",
      fromLast: false,
    },
    {
      id: gone.id,
      text: "Gone soon",
      owner: "",
      due: null,
      status: "open",
      fromLast: false,
    },
  ]);
  t.assert.strictEqual(museAsked.at(-1).body.nextMeeting, nextDay);

  // The cards: where a to-do would stand names the to-do, and has new
  // words and a new day only where it is renegotiated; the charter has its
  // parts, and its day as the day of the decision meeting.
  t.assert.deepStrictEqual(
    cards().map((one) => [
      one.kind,
      one.stepId,
      one.status,
      one.text,
      one.date,
      one.owner,
    ]),
    [
      ["status", rerun.id, "done", "", null, ""],
      [
        "status",
        tidy.id,
        "renegotiated",
        "Tidy the notebook and the plots",
        "2027-01-04",
        "",
      ],
      ["status", gone.id, "risk", "", null, ""],
      ["decision", null, null, "Continue with three widths.", null, ""],
      ["charter", null, null, "", lastDay, ""],
      ["todo", null, null, "Plot seed 3", nextDay, "Noor Haddad"],
    ],
  );
  t.assert.deepStrictEqual(cardOf("charter").fields, {
    object: "Probes at three widths.",
    hypothesis: "They fail at width 64.",
    success: "",
    deliverables: "",
    criteria: "",
  });
  // On the page: a change of where a to-do stands says the to-do, where it
  // stands now and where it would, with its new words and day if it is
  // renegotiated, and is said yes or no to as it is; a to-do says its day.
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Drafted · 6 open");
  const open = ["Yes", "Edit", "No"];
  t.assert.deepStrictEqual(
    followShown().map((row) => [
      row[1],
      row[2],
      row[4],
      row[5],
      row[6],
      row[7],
    ]),
    [
      [
        "status",
        "Status of a to-do",
        "Rerun the sweep",
        "Open → Done",
        "From the notes: “Noor: the sweep is done.”",
        ["Yes", "No"],
      ],
      [
        "status",
        "Status of a to-do",
        "Tidy the notebook",
        `Open → Renegotiated: “Tidy the notebook and the plots”, due ${shortDay(2027, 1, 4)}`,
        null,
        ["Yes", "No"],
      ],
      [
        "status",
        "Status of a to-do",
        "Gone soon",
        "Open → At risk",
        null,
        ["Yes", "No"],
      ],
      ["decision", "Decision", "Continue with three widths.", null, null, open],
      ["charter", "Sprint charter", null, null, null, open],
      [
        "todo",
        "To-do",
        "Plot seed 3",
        `Noor Haddad · due ${dayShown(nextDay)}`,
        null,
        open,
      ],
    ],
  );
  t.assert.strictEqual(
    squashed(followRow("Rerun the sweep").querySelector("strong")),
    "Done",
  );
  // The charter is shown as it would be read: the parts that say something.
  const charterRow = () => $('.sri-follow-card[data-kind="charter"]');
  t.assert.deepStrictEqual(
    pairsOf(charterRow().querySelector("dl.sri-charter")),
    [
      ["Object of study", "Probes at three widths."],
      ["Hypothesis for the month", "They fail at width 64."],
      ["Decision meeting", dayInFull(lastDay)],
    ],
  );
  // Nothing was done by the draft.
  t.assert.deepStrictEqual(
    [rerun, tidy].map(({id}) => [stepNow(id).status, stepNow(id).history]),
    [
      ["open", []],
      ["open", []],
    ],
  );
  t.assert.deepStrictEqual(
    [plan().decisions, memoPlan(0).charter, memoStep("Plot seed 3")],
    [[], null, undefined],
  );

  // Yes to a to-do being done: it is, set by whoever said yes, on this
  // meeting's page, which its history keeps.
  await followPress("Rerun the sweep", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: the to-do stands as proposed.",
  );
  t.assert.deepStrictEqual(
    [stepNow(rerun.id).status, stepNow(rerun.id).done],
    ["done", true],
  );
  t.assert.deepStrictEqual(
    stepNow(rerun.id).history.map(({at: _, ...entry}) => entry),
    [{by: "Ada Park", status: "done", planId: plan().id, text: "", due: null}],
  );
  t.assert.deepStrictEqual(
    [cardOf("status").state, cardOf("status").decidedBy, cardOf("status").made],
    ["accepted", "Ada Park", rerun.id],
  );
  t.assert.deepStrictEqual(followShown()[0].at(-1), ["✓ Done by Ada Park"]);
  // Yes to a renegotiation: the to-do has its new words and day, and what
  // it said before is in its history.
  await click(
    `.sri-follow-card [data-act="follow-yes"][data-id="${cardOf("status", 1).id}"]`,
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: the to-do stands as proposed.",
  );
  t.assert.deepStrictEqual(
    [
      stepNow(tidy.id).text,
      stepNow(tidy.id).due,
      stepNow(tidy.id).status,
      stepNow(tidy.id).done,
    ],
    ["Tidy the notebook and the plots", "2027-01-04", "renegotiated", false],
  );
  t.assert.deepStrictEqual(
    stepNow(tidy.id).history.map(({at: _, ...entry}) => entry),
    [
      {
        by: "Ada Park",
        status: "renegotiated",
        planId: plan().id,
        text: "Tidy the notebook",
        due: null,
      },
    ],
  );
  t.assert.strictEqual(cardOf("status", 1).made, tidy.id);
  // A to-do that was deleted in the meantime cannot be said anything of:
  // the card says that it is gone, yes to it says why not, and it stays
  // open until it is said no to.
  store.act({type: "delete-task", projectId, id: gone.id});
  await lookAgain();
  t.assert.deepStrictEqual(followShown()[2].slice(4, 6), [
    "A to-do that is gone",
    "→ At risk",
  ]);
  await followPress("A to-do that is gone", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "That to-do is not this project's any more.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.deepStrictEqual(
    [cardOf("status", 2).state, cardOf("status", 2).made],
    ["proposed", ""],
  );
  await followPress("A to-do that is gone", "follow-no");
  t.assert.strictEqual(cardOf("status", 2).state, "rejected");

  // Yes to a decision: it is among the meeting's decisions, in its record,
  // noted by whoever said yes.
  await followPress("Continue with three widths.", "follow-yes");
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: noted among the meeting's decisions.",
  );
  t.assert.deepStrictEqual(
    plan().decisions.map((one) => [one.id, one.text, one.by]),
    [[cardOf("decision").id, "Continue with three widths.", "Ada Park"]],
  );
  t.assert.strictEqual(cardOf("decision").made, cardOf("decision").id);
  t.assert.deepStrictEqual(
    $$(".sri-plan-record ul.sri-decisions > li").map((row) =>
      squashed(row.querySelector(".sri-member-name")),
    ),
    ["Continue with three widths. Ada Park, today"],
  );
  t.assert.strictEqual(text(".sri-plan-record .sri-count"), "1 decision");

  // The charter is changed before it is decided: each of its parts, and
  // the day of the decision meeting.
  await click(charterRow().querySelector('[data-act="follow-edit"]'));
  t.assert.strictEqual(text(".sri-dialog-title"), "Edit: sprint charter");
  t.assert.deepStrictEqual(
    $$("dialog .sri-field").map((one) => [
      squashed(one),
      one.querySelector("textarea, input").name,
      one.querySelector("textarea, input").value,
    ]),
    [
      ["Object of study", "object", "Probes at three widths."],
      ["Hypothesis for the month", "hypothesis", "They fail at width 64."],
      ["Success criteria", "success", ""],
      ["4-week deliverables", "deliverables", ""],
      ["Decision criteria", "criteria", ""],
      ["Day of the decision meeting", "date", lastDay],
    ],
  );
  t.assert.strictEqual($('dialog input[name="date"]').type, "date");
  fill('dialog [name="success"]', "A plot for each width.");
  fill('dialog [name="date"]', "2027-03-08");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    [cardOf("charter").fields.success, cardOf("charter").date],
    ["A plot for each width.", "2027-03-08"],
  );
  t.assert.deepStrictEqual(
    [cardOf("charter").state, cardOf("charter").fields.object],
    ["proposed", "Probes at three widths."],
  );
  t.assert.deepStrictEqual(
    pairsOf(charterRow().querySelector("dl.sri-charter")),
    [
      ["Object of study", "Probes at three widths."],
      ["Hypothesis for the month", "They fail at width 64."],
      ["Success criteria", "A plot for each width."],
      ["Decision meeting", fullDay(2027, 3, 8)],
    ],
  );
  t.assert.strictEqual(memoPlan(0).charter, null);
  // Yes to it sets the charter of the sprint, on the kick-off of the
  // series, approved by whoever said yes; this meeting has none of its own.
  const began = Date.now();
  await click(charterRow().querySelector('[data-act="follow-yes"]'));
  t.assert.strictEqual(
    text(".sri-status"),
    "Done: the sprint's charter is set, approved by you.",
  );
  const {at, approvedAt, ...charter} = memoPlan(0).charter;
  t.assert.deepStrictEqual(charter, {
    object: "Probes at three widths.",
    hypothesis: "They fail at width 64.",
    success: "A plot for each width.",
    deliverables: "",
    criteria: "",
    decisionDay: "2027-03-08",
    // Whoever had it drafted, as the draft says.
    by: "Ada Park",
    approvedBy: "Ada Park",
  });
  t.assert.strictEqual(plan().follow.by, "Ada Park");
  t.assert.ok(Date.parse(at) >= began - 1000);
  t.assert.ok(Date.parse(approvedAt) >= began - 1000);
  t.assert.deepStrictEqual(
    [cardOf("charter").state, cardOf("charter").made, plan().charter],
    ["accepted", memoIds[0], null],
  );

  // Yes to the to-do: a next step of the project that came out of this
  // meeting, whose the card says and due by its day.
  await followPress("Plot seed 3", "follow-yes");
  t.assert.strictEqual(text(".sri-status"), "Done: added to the to-dos.");
  const plot = memoStep("Plot seed 3");
  t.assert.deepStrictEqual(
    [plot.id, plot.ownerId, plot.planId, plot.due, plot.status],
    [cardOf("todo").made, noor.id, plan().id, nextDay, "open"],
  );
  // All of it is decided.
  t.assert.deepStrictEqual(
    cards().map((one) => [one.kind, one.state]),
    [
      ["status", "accepted"],
      ["status", "accepted"],
      ["status", "rejected"],
      ["decision", "accepted"],
      ["charter", "accepted"],
      ["todo", "accepted"],
    ],
  );
  t.assert.strictEqual(text(".sri-follow .sri-count"), "Decided");
  t.assert.strictEqual($(".sri-follow-state").dataset.state, "decided");

  // The kick-off has the charter, approved; the round-off is held against
  // it.
  await openMemo(0);
  t.assert.strictEqual(
    text(".sri-plan-charter .sri-count"),
    "Approved by Ada Park, today",
  );
  t.assert.deepStrictEqual(
    $$('.sri-plan-charter [data-change="plan-charter"]').map(
      (one) => one.value,
    ),
    [
      "Probes at three widths.",
      "They fail at width 64.",
      "A plot for each width.",
      "",
      "",
    ],
  );
  await openMemo(3);
  t.assert.strictEqual(
    squashed($(".sri-charter-shown .sri-row-meta")),
    "The sprint's charter, approved by Ada Park. On the kick-off",
  );
  t.assert.strictEqual(
    library().plans.find((one) => one.charter)?.id,
    memoIds[0],
  );
});

test("that proposals are there is said in the meeting's thread, once for each draft, by the app of whoever the meeting is", async (t) => {
  const id = memoIds[1];
  const plan = () => memoPlan(1);
  const [ada, noor] = [known("Ada Park"), known("Noor Haddad")];
  t.after(() => {
    zulipSays = () => undefined;
  });
  // Zulip, stood in for: what it answers to a message for a thread.
  let answer = {ok: true, id: 960};
  zulipSays = (script) =>
    ran(script).name === "zulipPost" ? answer : undefined;
  const from = zulipAsked.length;
  const posts = () => zulipRan("zulipPost", from);
  // Something changes behind the page, and a minute passes on it: what was
  // posted then.
  const minute = async (changes = []) => {
    for (const one of changes) {
      store.act(one);
    }

    await lookAgain();
    const before = posts().length;
    await byItself("announceDrafts");
    return posts().slice(before);
  };

  // The first checkpoint is Ada's and has no thread. What was decided of
  // its draft stays; a new draft has two to-dos, a decision and a summary,
  // which is said no to.
  t.assert.deepStrictEqual(
    [plan().ownerId, plan().thread, plan().follow.announced],
    [ada.id, "", false],
  );
  const card = (kind, words) => ({id: crypto.randomUUID(), kind, text: words});
  const summary = card("post", "In short: on track.");
  const draft = {
    type: "plan-follow",
    id,
    follow: {
      by: "Noor Haddad",
      from: "the transcript of the meeting",
      cards: [
        card("todo", "Write the memo earlier"),
        card("decision", "Meet on Tuesdays."),
        card("todo", "Book the room"),
        summary,
      ],
    },
  };
  const no = {
    type: "follow-card",
    id,
    cardId: summary.id,
    state: "rejected",
    by: "Ada Park",
  };
  // With no thread there is nowhere to say it.
  t.assert.deepStrictEqual(await minute([draft, no]), []);
  // In a thread, it is not said by the app of someone whose meeting it is
  // not.
  const thread = `${memoChannel}/topic/Memo.20sync/near/900`;
  t.assert.deepStrictEqual(
    await minute([
      {type: "plan-thread", id, thread},
      {type: "plan-owner", id, ownerId: noor.id},
    ]),
    [],
  );
  t.assert.strictEqual(plan().follow.announced, false);

  // Ada's again: it is posted in the meeting's thread, how many of each
  // kind are open, what the model read, and that nothing is done yet. With
  // no Zulip page open, or refused, it is not noted as said.
  const announced = [
    "https://alignment-theory.zulipchat.com",
    {
      channel: 88,
      topic: "Memo sync",
      content:
        "**Proposals for what follows from this meeting are ready** in Central Command, on the meeting's page (Meetings, then Memo sync): 2 × to-do, 1 × decision. They were drafted by a model from the transcript of the meeting; nothing is done until someone says yes to each.",
    },
  ];
  answer = undefined;
  t.assert.deepStrictEqual(
    await minute([{type: "plan-owner", id, ownerId: ada.id}]),
    [announced],
  );
  t.assert.strictEqual(plan().follow.announced, false);
  answer = {ok: false, error: "Not authorized for this channel"};
  t.assert.deepStrictEqual(await minute(), [announced]);
  t.assert.strictEqual(plan().follow.announced, false);
  // Posted, it is noted, and not said again.
  answer = {ok: true, id: 960};
  t.assert.deepStrictEqual(await minute(), [announced]);
  t.assert.strictEqual(plan().follow.announced, true);
  t.assert.deepStrictEqual(await minute(), []);
  t.assert.strictEqual(posts().length, 3);

  // Another draft is another thing to say, but not while nothing of it is
  // open: all of it was said no to.
  const charter = {...card("charter", ""), fields: {object: "Probes."}};
  const thanks = card("todo", "Thank Sam");
  const shorter = card("post", "Shorter.");
  const decide = (one, state) => ({
    type: "follow-card",
    id,
    cardId: one.id,
    state,
    by: "Ada Park",
  });
  t.assert.deepStrictEqual(
    await minute([
      {
        type: "plan-follow",
        id,
        follow: {
          by: "Ada Park",
          from: "notes typed in by hand",
          cards: [charter, thanks, shorter],
        },
      },
      decide(charter, "rejected"),
      decide(thanks, "rejected"),
      decide(shorter, "rejected"),
    ]),
    [],
  );
  t.assert.strictEqual(plan().follow.announced, false);
  // Two of them are put back: those are counted, in the order of the kinds.
  t.assert.deepStrictEqual(
    await minute([decide(shorter, "proposed"), decide(charter, "proposed")]),
    [
      [
        announced[0],
        {
          ...announced[1],
          content:
            "**Proposals for what follows from this meeting are ready** in Central Command, on the meeting's page (Meetings, then Memo sync): 1 × sprint charter, 1 × summary. They were drafted by a model from notes typed in by hand; nothing is done until someone says yes to each.",
        },
      ],
    ],
  );
  t.assert.strictEqual(plan().follow.announced, true);
  t.assert.deepStrictEqual(await minute(), []);
});

// An event as the main process lists it from the person's Google Calendar:
// so many days from now at an hour of the day in UTC, so many minutes long.
const inCalendar = (id, title, days, hour, minutes, more = {}) => {
  const start = new Date(Date.now() + days * 86_400_000);
  start.setUTCHours(hour, 0, 0, 0);
  return {
    id,
    master: "",
    title,
    start: start.toISOString(),
    end: new Date(start.getTime() + minutes * 60_000).toISOString(),
    zone: "UTC",
    url: `https://calendar.google.com/event?eid=${id}`,
    meet: "https://meet.google.com/abc-defg-hij",
    organiser: "ada@iliad.ac",
    mine: true,
    attendees: [],
    ...more,
  };
};

// The meetings that were made of events of the calendar, by the event's id.
const linkedTo = (eventId) =>
  store.read().plans.find((one) => one.event?.id === eventId);
// What "From Google Calendar…" on the Meetings page offers, once it is open:
// each event with what it says of it.
const offered = () =>
  choicesOf($('dialog select[name="event"]')).map(([value, words]) => [
    value,
    words.replaceAll(/\s+/gv, " "),
  ]);
const fromCalendar = async () => {
  await click('.sri-nav-item[data-go="meetings"]');
  await click('.sri-planned .sri-head-links [data-act="link-event"]');
  await flush();
};

test("an event that is in Google Calendar already is made a meeting of, and one that repeats a series of them; nobody is invited again", async (t) => {
  const library = () => store.read();
  const [ada, noor] = [known("Ada Park"), known("Noor Haddad")];
  t.after(() => {
    calendarUpcoming.length = 0;
    calendarRefuses = "";
  });
  await click('.sri-nav-item[data-go="meetings"]');
  const link = () => $('.sri-planned .sri-head-links [data-act="link-event"]');
  t.assert.deepStrictEqual(
    [squashed(link()), link().title],
    [
      "From Google Calendar…",
      "Make a meeting, or a series, of an event that is in your Google Calendar already; nobody is invited again",
    ],
  );

  // Google is asked what is coming up. If it cannot be, why is said; with
  // nothing there to make a meeting of, that is.
  calendarRefuses = "Sign in to Google first.";
  const asked = calendarAsked.length;
  let read = calendarRead;
  await fromCalendar();
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.strictEqual(text(".sri-status"), "Sign in to Google first.");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual($("dialog"), null);
  calendarRefuses = "";
  const nothing =
    "Nothing in your Google Calendar in the coming ten weeks that is not linked already (events with a time; whole-day ones are left out).";
  $(".sri-status").textContent = "";
  await fromCalendar();
  t.assert.strictEqual(text(".sri-status"), nothing);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual($("dialog"), null);

  // In the calendar: an event of Ada's own, to which Noor and someone the
  // app does not know are invited; and one of Noor's that repeats every two
  // weeks, three times, in a calendar that says no time zone.
  const own = inCalendar("own1", "Probe review", 3, 14, 50, {
    meet: "https://meet.google.com/own-ownn-own",
    attendees: ["ada@iliad.ac", "noor@iliad.ac", "stranger@example.org"],
  });
  const theirs = [0, 14, 28].map((days, at) =>
    inCalendar(`rec1_${at + 1}`, "Weekly sync", 5 + days, 9, 30, {
      master: "rec1",
      zone: "",
      meet: "https://meet.google.com/rec-recc-rec",
      organiser: "noor@iliad.ac",
      mine: false,
      attendees: ["noor@iliad.ac", "ada@iliad.ac"],
    }),
  );
  calendarUpcoming.push(own, ...theirs);
  // Offered: each event once, an event that repeats by the first time it
  // is held, with how often it is; and the projects there are.
  read = calendarRead;
  await fromCalendar();
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Meeting from Google Calendar",
  );
  t.assert.match(
    text("dialog .sri-dialog-note"),
    /one meeting for each time it is held in the coming ten weeks\. Nobody is invited again and nothing is sent\. The people invited to it whose Google account the app knows are put in the meeting\./v,
  );
  t.assert.strictEqual(squashed($("dialog [type=submit]")), "Link");
  t.assert.deepStrictEqual(offered(), [
    ["own1", `Probe review · ${momentShown(new Date(own.start))} · yours`],
    [
      "rec1",
      `Weekly sync · ${momentShown(new Date(theirs[0].start))} · repeats, 3 times · of noor@iliad.ac`,
    ],
  ]);
  t.assert.deepStrictEqual(
    choicesOf($('dialog select[name="projectId"]')),
    library().projects.map((one) => [one.id, one.title]),
  );
  // Given up, nothing is made.
  const plans = library().plans.length;
  await click("dialog [data-cancel]");
  t.assert.deepStrictEqual(
    [$("dialog"), library().plans.length],
    [null, plans],
  );

  // Ada's own event, linked to in a project: one plain meeting, called as
  // the event is, at its time in its time zone and as long, with those
  // invited whom the app knows by their Google account; whoever else is
  // invited stays so, as a guest by their address. It is Ada's meeting, and
  // its event is the one in the calendar, with everyone who is invited to
  // it there. Its page is shown.
  await fromCalendar();
  $('dialog select[name="event"]').value = "own1";
  $('dialog select[name="projectId"]').value = memoProject().id;
  const began = Date.now();
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "A meeting made of the event; nobody was invited again.",
  );
  t.assert.strictEqual(library().plans.length, plans + 1);
  const {createdAt, parts, event, ...made} = library().plans.at(-1);
  t.assert.deepStrictEqual(
    {
      projectId: made.projectId,
      title: made.title,
      date: made.date,
      time: made.time,
      zone: made.zone,
      minutes: made.minutes,
      people: made.people,
      guests: made.guests,
      type: made.type,
      series: made.series,
      held: made.held,
      ownerId: made.ownerId,
    },
    {
      projectId: memoProject().id,
      title: "Probe review",
      date: own.start.slice(0, 10),
      time: "14:00",
      zone: "UTC",
      minutes: 50,
      people: [
        {personId: ada.id, role: ""},
        {personId: noor.id, role: ""},
      ],
      guests: ["stranger@example.org"],
      type: "plain",
      series: null,
      held: false,
      ownerId: ada.id,
    },
  );
  t.assert.deepStrictEqual(parts, []);
  t.assert.ok(Date.parse(createdAt) >= began - 1000);
  const {sentAt, ...linked} = event;
  t.assert.deepStrictEqual(linked, {
    id: "own1",
    url: "https://calendar.google.com/event?eid=own1",
    meet: "https://meet.google.com/own-ownn-own",
    invited: ["ada@iliad.ac", "noor@iliad.ac", "stranger@example.org"],
    by: ada.id,
    master: "",
    organiser: "ada@iliad.ac",
    foreign: false,
  });
  t.assert.strictEqual(typeof sentAt, "string");
  t.assert.strictEqual(text(".sri-title"), "Probe review");
  t.assert.match(text(".sri-lede"), / · Memo study · Ada Park's meeting ?$/v);
  t.assert.deepStrictEqual(pills(), [
    "Ada Park (you)",
    "Noor Haddad",
    "stranger@example.org",
  ]);
  // Nothing was sent to anyone: Google's calendar was only read.
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
  t.assert.strictEqual(calendarRead, read + 2);
  // It is in the calendar as an event of Ada's own.
  t.assert.match(
    squashed($(".sri-plan-calendar")),
    /^Google Calendar In your Google Calendar, /v,
  );

  // An event that has a meeting is not offered again.
  await fromCalendar();
  t.assert.deepStrictEqual(
    offered().map(([value]) => value),
    ["rec1"],
  );

  // Noor's repeating event, linked to: a series of three meetings, one for
  // each time it is held, in the order of their days: a kick-off, a
  // checkpoint and a round-off, every two weeks, each at its own time in
  // this computer's time zone, with the people invited whom the app knows.
  // They are Noor's meetings, whose event it is, and each is linked to its
  // own occurrence of that event, which is hers alone to change.
  $('dialog select[name="projectId"]').value = memoProject().id;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "3 meetings made of the event's occurrences; nobody was invited again.",
  );
  t.assert.strictEqual(library().plans.length, plans + 4);
  const series = seriesOf(library(), linkedTo("rec1_1"));
  const local = (iso) => {
    const moment = new Date(iso);
    return [
      toDay(moment),
      [moment.getHours(), moment.getMinutes()]
        .map((part) => String(part).padStart(2, "0"))
        .join(":"),
    ];
  };

  t.assert.deepStrictEqual(
    series.map((one) => [
      one.title,
      one.type,
      one.date,
      one.time,
      one.zone,
      one.minutes,
      one.series.weeks,
      one.series.slot,
      one.event.id,
    ]),
    theirs.map((one, at) => [
      "Weekly sync",
      ["kickoff", "checkpoint", "roundoff"][at],
      ...local(one.start),
      localZone(),
      30,
      2,
      local(one.start)[0],
      one.id,
    ]),
  );
  for (const one of series) {
    t.assert.deepStrictEqual(one.event, {
      id: one.event.id,
      url: `https://calendar.google.com/event?eid=${one.event.id}`,
      meet: "https://meet.google.com/rec-recc-rec",
      invited: ["noor@iliad.ac", "ada@iliad.ac"],
      sentAt: one.event.sentAt,
      by: noor.id,
      master: "rec1",
      organiser: "noor@iliad.ac",
      foreign: true,
    });
    t.assert.deepStrictEqual(
      [one.projectId, one.ownerId, one.people, one.guests, one.held],
      [
        memoProject().id,
        noor.id,
        [
          {personId: ada.id, role: ""},
          {personId: noor.id, role: ""},
        ],
        [],
        false,
      ],
    );
    t.assert.deepStrictEqual(
      one.parts.map((part) => [part.kind, part.title]),
      planTemplate(one.type).map((part) => [part.kind, part.title]),
    );
  }

  t.assert.strictEqual(new Set(series.map((one) => one.series.id)).size, 1);
  // The first of them is shown: the kick-off, the first of three, Noor's.
  t.assert.strictEqual(text(".sri-title"), "Weekly sync");
  t.assert.strictEqual(text(".sri-plan-type"), "Kick-off");
  t.assert.match(text(".sri-lede"), / · Noor Haddad's meeting ?$/v);
  t.assert.strictEqual(
    squashed($(".sri-plan-series")),
    "1 of 3 in a series, every 2 weeks. The next ›",
  );
  // Still nothing was asked of Google but what is there.
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
  t.assert.strictEqual(calendarRead, read + 3);

  // With everything linked there is nothing left to make a meeting of.
  $(".sri-status").textContent = "";
  await fromCalendar();
  t.assert.strictEqual(text(".sri-status"), nothing);
  t.assert.strictEqual($("dialog"), null);
  // A new occurrence of the repeating event, later on, is offered alone.
  calendarUpcoming.push(
    inCalendar("rec1_4", "Weekly sync", 47, 9, 30, {
      master: "rec1",
      zone: "",
      organiser: "noor@iliad.ac",
      mine: false,
      attendees: ["noor@iliad.ac"],
    }),
  );
  await fromCalendar();
  t.assert.deepStrictEqual(offered(), [
    [
      "rec1",
      `Weekly sync · ${momentShown(new Date(calendarUpcoming.at(-1).start))} · of noor@iliad.ac`,
    ],
  ]);
  await click("dialog [data-cancel]");
  t.assert.strictEqual(library().plans.length, plans + 4);
});

test("a meeting linked to someone else's event says whose it is to change, and is only ever let go of", async (t) => {
  const library = () => store.read();
  const noor = known("Noor Haddad");
  const {id: first, event} = linkedTo("rec1_1");
  const kickOff = () => library().plans.find((one) => one.id === first);
  const section = () => squashed($(".sri-plan-calendar"));
  const unlink = () => $('.sri-plan-calendar [data-act="plan-event-cancel"]');
  await openPlan(first);

  // Its calendar section says that the event was there already, whose it
  // is (by name, where the app knows whose Google account that is), that
  // nothing was or is sent, and leads to the event and its call. The one
  // thing to do is to let go of it.
  t.assert.match(
    section(),
    /^Google Calendar Linked to an event that was in Google Calendar already, in the calendar of Noor Haddad, whose it is to change\. Nothing was sent from here, and nothing is\. .+ Unlink it$/v,
  );
  t.assert.deepStrictEqual(
    $$('.sri-plan-calendar [data-act="open-thread"]').map(
      (one) => one.dataset.id,
    ),
    [event.url, event.meet],
  );
  t.assert.deepStrictEqual(
    $$(".sri-plan-calendar [data-act]")
      .filter((one) => one.dataset.act !== "open-thread")
      .map((one) => [squashed(one), one.dataset.act, one.dataset.id]),
    [["Unlink it", "plan-event-cancel", first]],
  );
  t.assert.deepStrictEqual(
    [unlink().title, unlink().dataset.confirm],
    ["The meeting stays here, and the event stays in the calendar", undefined],
  );
  // Asked to send it all the same, the main process refuses, and Google is
  // not asked.
  let asked = calendarAsked.length;
  for (const what of ["send", "send-series"]) {
    // eslint-disable-next-line no-await-in-loop
    await t.assert.rejects(
      globalThis.sriTestInvoke("sri-plan-event", first, what),
      /is in the calendar of whoever put it there\. Only they can change it\./v,
      what,
    );
  }

  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
  t.assert.deepStrictEqual(kickOff().event, event);

  // Whose it is, is said by address where the app does not know them, and
  // not at all where the calendar did not say.
  const other = (eventId, organiser) =>
    store
      .act({
        type: "plan-link",
        projectId: memoProject().id,
        title: `Of ${organiser === "" ? "nobody known" : organiser}`,
        mine: false,
        organiser,
        people: ["ada@iliad.ac"],
        occurrences: [
          {
            id: eventId,
            ...hoursFromNow(72),
            minutes: 30,
            url: "",
            meet: "",
          },
        ],
      })
      .plans.at(-1);
  const strangers = other("for1", "chair@example.org");
  const unsaid = other("for2", "");
  t.assert.deepStrictEqual(
    [strangers, unsaid].map((one) => [
      one.ownerId,
      one.event.by,
      one.event.foreign,
      one.event.organiser,
    ]),
    [
      [null, null, true, "chair@example.org"],
      [null, null, true, ""],
    ],
  );
  await lookAgain();
  await openPlan(strangers.id);
  t.assert.strictEqual(text(".sri-plan-owner"), "nobody's meeting yet");
  t.assert.strictEqual(
    section(),
    "Google Calendar Linked to an event that was in Google Calendar already, in the calendar of chair@example.org, whose it is to change. Nothing was sent from here, and nothing is. Unlink it",
  );
  await openPlan(unsaid.id);
  t.assert.strictEqual(
    section(),
    "Google Calendar Linked to an event that was in Google Calendar already, in the calendar of its organiser, whose it is to change. Nothing was sent from here, and nothing is. Unlink it",
  );

  // Let go of, the meeting stays here without an event, and nothing is
  // asked of Google: the event stays in the calendar of whoever it is. The
  // other meetings of the series keep theirs.
  await openPlan(first);
  asked = calendarAsked.length;
  await click(unlink());
  await until(() => kickOff().event === null);
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
  t.assert.strictEqual(kickOff().event, null);
  t.assert.deepStrictEqual(
    [kickOff().title, kickOff().type, kickOff().ownerId],
    ["Weekly sync", "kickoff", noor.id],
  );
  t.assert.deepStrictEqual(
    seriesOf(library(), kickOff()).map((one) => [
      one.event?.id,
      one.event?.foreign,
    ]),
    [
      [undefined, undefined],
      ["rec1_2", true],
      ["rec1_3", true],
    ],
  );
  t.assert.strictEqual(text(".sri-title"), "Weekly sync");
  t.assert.match(
    section(),
    /^Google Calendar Not linked to the calendar any more, while others of its series are\./v,
  );
  t.assert.strictEqual(unlink(), null);
  // The same of the one whose organiser the app does not know, by hand in
  // the main process: unlinked, and Google not asked.
  await globalThis.sriTestInvoke("sri-plan-event", unsaid.id, "cancel");
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
  t.assert.strictEqual(
    library().plans.find((one) => one.id === unsaid.id).event,
    null,
  );
  store.act({type: "delete-plan", id: unsaid.id});
  await lookAgain();
});

test("letting go of someone else's event does not say that an event was cancelled", async (t) => {
  // The meeting linked to the event of someone the app does not know.
  const {id} = linkedTo("for1");
  t.after(async () => {
    store.setPlanEvent(id, null);
    store.act({type: "delete-plan", id});
    await lookAgain();
  });
  await openPlan(id);
  const asked = calendarAsked.length;
  await click('.sri-plan-calendar [data-act="plan-event-cancel"]');
  await flush();
  t.assert.strictEqual(
    store.read().plans.find((one) => one.id === id).event,
    null,
  );
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  // Nothing was cancelled and Google told nobody anything: the page does
  // not say otherwise.
  t.assert.doesNotMatch(text(".sri-status"), /cancelled|Google tells/v);
});

test("an event of the person's own that was linked to does not say that who is invited has changed, when nobody was put in the meeting or taken out of it", async (t) => {
  // Ada's own event, to which someone the app does not know is invited as
  // well: linked to a moment ago, and nothing was changed since.
  const plan = linkedTo("own1");
  t.assert.deepStrictEqual(plan.event.invited, [
    "ada@iliad.ac",
    "noor@iliad.ac",
    "stranger@example.org",
  ]);
  await openPlan(plan.id);
  t.assert.match(
    squashed($(".sri-plan-calendar")),
    /^Google Calendar In your Google Calendar, /v,
  );
  // Updating the invitation now would uninvite whoever the app does not
  // know, so the page does not ask for it.
  t.assert.doesNotMatch(
    squashed($(".sri-plan-calendar")),
    /Who is invited has changed since it was sent/v,
  );
});

test("a series made of someone else's repeating event is deleted here whole, and nothing is cancelled in their calendar", async (t) => {
  const library = () => store.read();
  const ids = seriesOf(library(), linkedTo("rec1_2")).map((one) => one.id);
  t.assert.strictEqual(ids.length, 3);
  t.after(async () => {
    // Whatever became of them, they are gone after this test.
    for (const id of ids) {
      if (store.read().plans.some((one) => one.id === id)) {
        store.setPlanEvent(id, null);
        store.act({type: "delete-plan", id});
      }
    }

    await lookAgain();
    await click('.sri-nav-item[data-go="meetings"]');
  });
  // From the page of one that is still linked to its occurrence: all of
  // the series.
  await openPlan(linkedTo("rec1_2").id);
  const asked = [calendarAsked.length, planEventAsked.length];
  const {title} = linkedTo("rec1_2");
  // (The first of them was let go of in the test before this one; the
  // other two are still linked to their occurrences of Noor's event.)
  t.assert.deepStrictEqual(
    ids.map(
      (id) => library().plans.find((one) => one.id === id).event?.foreign,
    ),
    [undefined, true, true],
  );
  await click('.sri-head-actions [data-act="delete-plan"]');
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "Delete meeting");
  // Nothing of it is the person's own in the calendar, so the dialog does
  // not ask whether an event goes too: it says that theirs stays.
  t.assert.deepStrictEqual(
    $$("dialog .sri-dialog-note").map((note) => squashed(note)),
    [
      `${title} is deleted for everyone in its project, and that cannot be undone. Its to-dos stay in the project. It is one of a series: meetings that were held are kept unless they are the one deleted here.`,
      "An event in someone else's calendar that a meeting was linked to stays there as it is.",
    ],
  );
  t.assert.deepStrictEqual(
    [$("dialog .sri-delete-calendar"), $('dialog [name="calendar"]')],
    [null, null],
  );
  $('dialog [name="scope"]').value = "all";
  await submit("dialog form");
  await flush();
  await flush();
  // Nothing of it is cancelled in the calendar of whoever it is: Google
  // is asked nothing at all, and the page says nothing of a calendar.
  t.assert.deepStrictEqual(
    [calendarAsked.length, planEventAsked.length],
    asked,
  );
  t.assert.strictEqual(text(".sri-status"), "3 meetings deleted.");
  // And the meetings are gone from here.
  t.assert.deepStrictEqual(
    ids.filter((id) => library().plans.some((one) => one.id === id)),
    [],
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
});

// What is in the calendar in the tests below, its ids starting with `tag`:
// an event of Ada's own with a Meet link, to which Noor and someone the app
// does not know are invited as well; one of Noor's that repeats every two
// weeks, three times, in a calendar that says no time zone; one of someone
// the app does not know, with no Meet link, to which Ada alone is invited;
// and one of Ada's own with no Meet link and nobody invited.
const calendarOf = (tag) => {
  const own = inCalendar(`${tag}1`, "Probe hour", 3, 14, 50, {
    meet: "https://meet.google.com/own-ownn-own",
    attendees: ["ada@iliad.ac", "noor@iliad.ac", "stranger@example.org"],
  });
  const theirs = [0, 14, 28].map((days, at) =>
    inCalendar(`${tag}rec_${at + 1}`, "Weekly sync", 5 + days, 9, 30, {
      master: `${tag}rec`,
      zone: "",
      meet: "https://meet.google.com/rec-recc-rec",
      organiser: "noor@iliad.ac",
      mine: false,
      attendees: ["noor@iliad.ac", "ada@iliad.ac"],
    }),
  );
  const office = inCalendar(`${tag}2`, "Office hour", 6, 16, 25, {
    meet: "",
    organiser: "chair@example.org",
    mine: false,
    attendees: ["ada@iliad.ac"],
  });
  const writing = inCalendar(`${tag}3`, "Writing time", 8, 8, 90, {
    meet: "",
    attendees: [],
  });
  return {own, theirs, office, writing};
};

// The day and the time a meeting takes from an event whose calendar says
// no time zone: this computer's.
const localOf = (iso) => {
  const moment = new Date(iso);
  return [
    toDay(moment),
    [moment.getHours(), moment.getMinutes()]
      .map((part) => String(part).padStart(2, "0"))
      .join(":"),
  ];
};

const nothingToLink =
  "Nothing in your Google Calendar in the coming ten weeks that is not linked already (events with a time; whole-day ones are left out).";
const idsOf = (list) => new Set(list.map((one) => one.id));
// The meetings and the projects that were not there before go again: a
// meeting lets go of the event it is linked to first, which asks nothing
// of Google.
const goneAgain = async (plans, projects) => {
  for (const {id} of store.read().plans) {
    if (!plans.has(id)) {
      store.setPlanEvent(id, null);
      store.act({type: "delete-plan", id});
    }
  }

  for (const {id} of store.read().projects) {
    if (!projects.has(id)) {
      store.act({type: "delete-project", id});
    }
  }

  await lookAgain();
  await click('.sri-nav-item[data-go="meetings"]');
};

// The New meeting dialog, opened from the Meetings page; and where it
// stands with an event of the calendar: whether the button that asks the
// calendar is hidden, whether the choice of events is, what is chosen
// there, what the note under it says (null while it is hidden), and what
// stands in the Name box.
const newMeeting = async () => {
  await click('.sri-nav-item[data-go="meetings"]');
  await click('.sri-planned [data-act="new-plan"]');
};

const connectedTo = () => [
  $("dialog [data-connect]").hidden,
  $('dialog select[name="event"]').hidden,
  $('dialog select[name="event"]').value,
  $("dialog [data-connected]").hidden
    ? null
    : squashed($("dialog [data-connected]")),
  $('dialog [name="title"]').value,
];
// What the dialog's note says of each of those events.
const connectedNotes = ({own, theirs, office, writing}) => ({
  own: `Connected to “Probe hour”: ${momentShown(new Date(own.start))}, 50 minutes, with its Google Meet link, 3 people invited. The meeting takes its day, time and length from it. Nobody is invited again.`,
  theirs: `Connected to “Weekly sync”: ${momentShown(new Date(theirs[0].start))}, 30 minutes, with its Google Meet link, 2 people invited. It repeats: planning it makes a series of 3 meetings, one for each time it is held in the coming ten weeks. Nobody is invited again. It is in the calendar of noor@iliad.ac, whose it stays to change.`,
  office: `Connected to “Office hour”: ${momentShown(new Date(office.start))}, 25 minutes, 1 person invited. The meeting takes its day, time and length from it. Nobody is invited again. It is in the calendar of chair@example.org, whose it stays to change.`,
  writing: `Connected to “Writing time”: ${momentShown(new Date(writing.start))}, 90 minutes, 0 people invited. The meeting takes its day, time and length from it. Nobody is invited again.`,
});

test("a project's page leads to the events in Google Calendar as well, and the meeting made of one there is in that project", async (t) => {
  const library = () => store.read();
  const before = [idsOf(library().plans), idsOf(library().projects)];
  t.after(async () => {
    calendarUpcoming.length = 0;
    await goneAgain(...before);
  });
  const project = memoProject();
  const ada = known("Ada Park");
  // The Meetings section of the page of a project, and its page.
  const meetings = () =>
    $$(".sri-main .sri-section").find(
      (section) =>
        section.querySelector(".sri-heading")?.textContent.trim() ===
        "Meetings",
    );
  const link = () => meetings().querySelector('[data-act="link-event"]');
  const show = async (id) => {
    await click('.sri-nav-item[data-go="projects"]');
    await click(`[data-act="show-project"][data-id="${id}"]`);
  };

  // Beside what plans a meeting, and what lays out a sprint's meetings in
  // one go, stands what leads to the calendar; the last two know of which
  // project's page they are.
  await show(project.id);
  t.assert.deepStrictEqual(
    [...meetings().querySelectorAll(".sri-section-head button")].map((one) => [
      squashed(one),
      one.dataset.act,
      one.dataset.id,
    ]),
    [
      ["Plan a (recurring) meeting", "plan-meeting", ""],
      ["Plan sprint meetings", "plan-sprint", project.id],
      ["From Google Calendar…", "link-event", project.id],
    ],
  );
  t.assert.strictEqual(
    meetings().querySelector('[data-act="plan-sprint"]').title,
    "Lays out a sprint's meetings in one go: a kick-off, a checkpoint for each week between, and a round-off",
  );
  t.assert.strictEqual(
    link().title,
    "Make a meeting in this project, or a series, of an event that is in your Google Calendar already; nobody is invited again",
  );

  // With nothing in the calendar that is said, as on the Meetings page.
  $(".sri-status").textContent = "";
  let read = calendarRead;
  const asked = calendarAsked.length;
  await click(link());
  await flush();
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.strictEqual(text(".sri-status"), nothingToLink);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual($("dialog"), null);

  // With an event there, the same dialog as the Meetings page's opens,
  // with this project chosen: of whichever project the page is.
  const event = inCalendar("proj1", "Planning hour", 4, 10, 40, {
    attendees: ["ada@iliad.ac"],
  });
  calendarUpcoming.push(event);
  read = calendarRead;
  await click(link());
  await flush();
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Meeting from Google Calendar",
  );
  t.assert.strictEqual(squashed($("dialog [type=submit]")), "Link");
  t.assert.deepStrictEqual(offered(), [
    ["proj1", `Planning hour · ${momentShown(new Date(event.start))} · yours`],
  ]);
  t.assert.deepStrictEqual(
    choicesOf($('dialog select[name="projectId"]')),
    library().projects.map((one) => [one.id, one.title]),
  );
  t.assert.strictEqual($('dialog select[name="projectId"]').value, project.id);
  await click("dialog [data-cancel]");
  await click('.sri-nav-item[data-go="projects"]');
  const elsewhere = $$('[data-act="show-project"]')
    .map((one) => one.dataset.id)
    .filter((id) => id !== project.id);
  t.assert.ok(elsewhere.length > 0);
  for (const id of elsewhere) {
    // eslint-disable-next-line no-await-in-loop
    await show(id);
    t.assert.strictEqual(link().dataset.id, id);
    // eslint-disable-next-line no-await-in-loop
    await click(link());
    // eslint-disable-next-line no-await-in-loop
    await flush();
    t.assert.strictEqual($('dialog select[name="projectId"]').value, id);
    // eslint-disable-next-line no-await-in-loop
    await click("dialog [data-cancel]");
  }

  // Linked from the project's page, the meeting is made in that project,
  // and its page is shown. Nothing is asked of Google but what is there.
  const plans = library().plans.length;
  await show(project.id);
  await click(link());
  await flush();
  t.assert.strictEqual($('dialog select[name="projectId"]').value, project.id);
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "A meeting made of the event; nobody was invited again.",
  );
  t.assert.strictEqual(library().plans.length, plans + 1);
  const made = library().plans.at(-1);
  t.assert.deepStrictEqual(
    [
      made.projectId,
      made.title,
      made.type,
      made.date,
      made.time,
      made.zone,
      made.minutes,
      made.people,
      made.ownerId,
      made.event.id,
      made.event.foreign,
    ],
    [
      project.id,
      "Planning hour",
      "plain",
      event.start.slice(0, 10),
      "10:00",
      "UTC",
      40,
      [{personId: ada.id, role: ""}],
      ada.id,
      "proj1",
      false,
    ],
  );
  t.assert.strictEqual(text(".sri-title"), "Planning hour");
  t.assert.match(text(".sri-lede"), / · Memo study · Ada Park's meeting ?$/v);
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
});

test("a new meeting is connected to an event that is in Google Calendar already: the dialog asks the calendar, offers what is there and says what the meeting takes from the one chosen", async (t) => {
  const library = () => store.read();
  const before = [idsOf(library().plans), idsOf(library().projects)];
  t.after(async () => {
    calendarUpcoming.length = 0;
    calendarRefuses = "";
    await goneAgain(...before);
  });
  const ada = known("Ada Park");
  const events = calendarOf("con");
  const notes = connectedNotes(events);
  const asked = calendarAsked.length;

  // Under the project's fields of the dialog stands a button that asks the
  // calendar: until it is pressed nothing is asked, no event is chosen and
  // nothing is said of one.
  let read = calendarRead;
  await newMeeting();
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "New meeting");
  t.assert.strictEqual(squashed($("dialog [type=submit]")), "Plan");
  const button = $("dialog [data-connect]");
  t.assert.deepStrictEqual(
    [squashed(button), button.type, button.disabled],
    ["Connect to an event in Google Calendar…", "button", false],
  );
  t.assert.ok(
    $('dialog [name="project"]').compareDocumentPosition(button) &
      dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
  );
  t.assert.deepStrictEqual(connectedTo(), [false, true, "", null, ""]);
  t.assert.strictEqual($("dialog [data-connected]").textContent, "");
  t.assert.deepStrictEqual(offered(), [["", "Not connected to an event"]]);
  t.assert.strictEqual(calendarRead, read);

  // If the calendar cannot be asked, the note says why; with nothing in it
  // to link, that. Nothing else changes: the button stays to be pressed
  // again, the dialog stays open, and the page says nothing.
  $(".sri-status").textContent = "";
  calendarRefuses = "Sign in to Google first.";
  await click(button);
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.deepStrictEqual(connectedTo(), [
    false,
    true,
    "",
    "Sign in to Google first.",
    "",
  ]);
  t.assert.strictEqual(button.disabled, false);
  calendarRefuses = "";
  await click(button);
  t.assert.strictEqual(calendarRead, read + 2);
  t.assert.deepStrictEqual(connectedTo(), [false, true, "", nothingToLink, ""]);
  t.assert.deepStrictEqual(
    [
      button.disabled,
      offered(),
      text("dialog .sri-dialog-title"),
      text("dialog .sri-dialog-error"),
      text(".sri-status"),
    ],
    [false, [["", "Not connected to an event"]], "New meeting", "", ""],
  );

  // With events there, the button makes way for the choice of them: not
  // connected, or one of the events that no meeting is linked to yet, an
  // event that repeats once, with how often it is held. Nothing is chosen
  // for the person: the meeting is connected to no event until they pick
  // one, there is no note of what it would take from one, and the Name box
  // is left as it was.
  calendarUpcoming.push(
    events.own,
    ...events.theirs,
    events.office,
    events.writing,
  );
  await click(button);
  t.assert.strictEqual(calendarRead, read + 3);
  t.assert.deepStrictEqual(connectedTo(), [true, false, "", null, ""]);
  t.assert.deepStrictEqual(
    [
      $('dialog [name="event"]').selectedOptions[0].textContent.trim(),
      document.activeElement === $('dialog [name="event"]'),
    ],
    ["Not connected to an event", true],
  );
  t.assert.deepStrictEqual(offered(), [
    ["", "Not connected to an event"],
    ["con1", `Probe hour · ${momentShown(new Date(events.own.start))} · yours`],
    [
      "conrec",
      `Weekly sync · ${momentShown(new Date(events.theirs[0].start))} · repeats, 3 times · of noor@iliad.ac`,
    ],
    [
      "con2",
      `Office hour · ${momentShown(new Date(events.office.start))} · of chair@example.org`,
    ],
    [
      "con3",
      `Writing time · ${momentShown(new Date(events.writing.start))} · yours`,
    ],
  ]);

  // The name follows the choice while it is the one that was filled in,
  // and the note says of each event what it is: one that repeats, one that
  // is someone else's, one with no Meet link, one to which one person or
  // nobody is invited.
  const choose = async (value) => change('dialog select[name="event"]', value);
  // Chosen, the note says what the meeting takes from it, and the Name box
  // is filled with its name.
  await choose("con1");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "con1",
    notes.own,
    "Probe hour",
  ]);
  await choose("conrec");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "conrec",
    notes.theirs,
    "Weekly sync",
  ]);
  await choose("con2");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "con2",
    notes.office,
    "Office hour",
  ]);
  await choose("con3");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "con3",
    notes.writing,
    "Writing time",
  ]);
  // Not connected after all, the name that was filled in goes and the note
  // with it; the choice stays, and an event chosen again fills it again.
  await choose("");
  t.assert.deepStrictEqual(connectedTo(), [true, false, "", null, ""]);
  await choose("con1");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "con1",
    notes.own,
    "Probe hour",
  ]);
  // A name the person typed is theirs: it stays whatever is chosen.
  fill('dialog [name="title"]', "Budget talk");
  await choose("conrec");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "conrec",
    notes.theirs,
    "Budget talk",
  ]);
  await choose("");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "",
    null,
    "Budget talk",
  ]);
  // The calendar was asked once for all of this, and nothing else of it.
  t.assert.strictEqual(calendarRead, read + 3);

  // Planned while not connected to an event, it is a meeting as before:
  // of the type chosen, in the project chosen, with no day and no event.
  let plans = library().plans.length;
  $('dialog [name="planType"]').value = "checkpoint";
  $('dialog [name="projectId"]').value = memoProject().id;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(library().plans.length, plans + 1);
  let made = library().plans.at(-1);
  t.assert.deepStrictEqual(
    [
      made.projectId,
      made.title,
      made.type,
      made.date,
      made.time,
      made.people,
      made.guests,
      made.ownerId,
      made.series,
      made.event,
    ],
    [
      memoProject().id,
      "Budget talk",
      "checkpoint",
      null,
      null,
      [{personId: ada.id, role: ""}],
      [],
      ada.id,
      null,
      null,
    ],
  );
  t.assert.strictEqual(text(".sri-title"), "Budget talk");
  t.assert.strictEqual(text(".sri-plan-type"), "Checkpoint");
  t.assert.match(squashed($(".sri-plan-calendar")), /Not in the calendar\./v);
  t.assert.doesNotMatch(text(".sri-status"), /made of the event/v);

  // A name typed before the calendar is asked is not written over.
  read = calendarRead;
  await newMeeting();
  fill('dialog [name="title"]', "Typed first");
  await click("dialog [data-connect]");
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "",
    null,
    "Typed first",
  ]);
  await choose("con1");
  t.assert.deepStrictEqual(connectedTo(), [
    true,
    false,
    "con1",
    notes.own,
    "Typed first",
  ]);
  // Given up, nothing is made of it.
  plans = library().plans.length;
  await click("dialog [data-cancel]");
  t.assert.deepStrictEqual(
    [$("dialog"), library().plans.length],
    [null, plans],
  );

  // An event's name that was filled in is not the name of a meeting that
  // is not connected to it after all: that one is called as a meeting with
  // no name is.
  await newMeeting();
  await click("dialog [data-connect]");
  t.assert.strictEqual($('dialog [name="title"]').value, "");
  await choose("con1");
  t.assert.strictEqual($('dialog [name="title"]').value, "Probe hour");
  await change('dialog select[name="event"]', "");
  $('dialog [name="projectId"]').value = memoProject().id;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(library().plans.length, plans + 1);
  made = library().plans.at(-1);
  t.assert.deepStrictEqual(
    [made.projectId, made.title, made.type, made.date, made.event],
    [memoProject().id, "Meeting", "plain", null, null],
  );
  t.assert.strictEqual(text(".sri-title"), "Meeting");
  // No meeting was linked to any of the events, and nothing was sent.
  t.assert.deepStrictEqual(
    library().plans.filter((one) => one.event?.id.startsWith("con")),
    [],
  );
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
});

test("a new meeting that is connected to an event is made of it when it is planned: one meeting of the type chosen, or of an event that repeats a series", async (t) => {
  const library = () => store.read();
  const before = [idsOf(library().plans), idsOf(library().projects)];
  t.after(async () => {
    calendarUpcoming.length = 0;
    await goneAgain(...before);
  });
  const [ada, noor] = [known("Ada Park"), known("Noor Haddad")];
  const events = calendarOf("new");
  calendarUpcoming.push(
    events.own,
    ...events.theirs,
    events.office,
    events.writing,
  );
  const asked = calendarAsked.length;
  const read = calendarRead;
  const plans = library().plans.length;
  const connected = async () => {
    await newMeeting();
    await click("dialog [data-connect]");
  };

  const choose = async (value) => change('dialog select[name="event"]', value);
  const startsAs = (type) =>
    planTemplate(type).map((part) => [part.kind, part.title]);
  const shape = (plan) => ({
    projectId: plan.projectId,
    title: plan.title,
    type: plan.type,
    parts: plan.parts.map((part) => [part.kind, part.title]),
    date: plan.date,
    time: plan.time,
    zone: plan.zone,
    minutes: plan.minutes,
    people: plan.people,
    guests: plan.guests,
    series: plan.series,
    ownerId: plan.ownerId,
    event: {...plan.event, sentAt: ""},
  });

  // Ada's own event, with a name typed for the meeting and a type chosen:
  // one meeting in the project chosen, called as the Name box says, of
  // that type with the parts of it, at the event's time and as long, with
  // those invited to it, and linked to it. Its page is shown, and the
  // page says that nobody was invited again.
  await connected();
  t.assert.strictEqual($('dialog select[name="event"]').value, "");
  await choose("new1");
  fill('dialog [name="title"]', "Probe check");
  $('dialog [name="planType"]').value = "checkpoint";
  $('dialog [name="projectId"]').value = memoProject().id;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "A meeting made of the event; nobody was invited again.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual(library().plans.length, plans + 1);
  t.assert.deepStrictEqual(shape(library().plans.at(-1)), {
    projectId: memoProject().id,
    title: "Probe check",
    type: "checkpoint",
    parts: startsAs("checkpoint"),
    date: events.own.start.slice(0, 10),
    time: "14:00",
    zone: "UTC",
    minutes: 50,
    people: [
      {personId: ada.id, role: ""},
      {personId: noor.id, role: ""},
    ],
    guests: ["stranger@example.org"],
    series: null,
    ownerId: ada.id,
    event: {
      id: "new1",
      url: "https://calendar.google.com/event?eid=new1",
      meet: "https://meet.google.com/own-ownn-own",
      invited: ["ada@iliad.ac", "noor@iliad.ac", "stranger@example.org"],
      sentAt: "",
      by: ada.id,
      master: "",
      organiser: "ada@iliad.ac",
      foreign: false,
    },
  });
  t.assert.ok(startsAs("checkpoint").length > 0);
  t.assert.strictEqual(text(".sri-title"), "Probe check");
  t.assert.strictEqual(text(".sri-plan-type"), "Checkpoint");
  t.assert.match(text(".sri-lede"), / · Memo study · Ada Park's meeting ?$/v);
  t.assert.match(
    squashed($(".sri-plan-calendar")),
    /^Google Calendar In your Google Calendar, linked or last sent /v,
  );

  // An event that has a meeting is not offered again. Another of Ada's
  // own, with the name that was filled in left as it is and another type:
  // a meeting called as the event is, of that type. Nobody is invited to
  // that event, so nobody is in the meeting, which is Ada's all the same.
  await connected();
  t.assert.deepStrictEqual(
    offered().map(([value]) => value),
    ["", "newrec", "new2", "new3"],
  );
  t.assert.strictEqual($('dialog select[name="event"]').value, "");
  await choose("new3");
  t.assert.strictEqual($('dialog [name="title"]').value, "Writing time");
  $('dialog [name="planType"]').value = "kickoff";
  $('dialog [name="projectId"]').value = memoProject().id;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "A meeting made of the event; nobody was invited again.",
  );
  t.assert.strictEqual(library().plans.length, plans + 2);
  t.assert.deepStrictEqual(shape(library().plans.at(-1)), {
    projectId: memoProject().id,
    title: "Writing time",
    type: "kickoff",
    parts: startsAs("kickoff"),
    date: events.writing.start.slice(0, 10),
    time: "08:00",
    zone: "UTC",
    minutes: 90,
    people: [],
    guests: [],
    series: null,
    ownerId: ada.id,
    event: {
      id: "new3",
      url: "https://calendar.google.com/event?eid=new3",
      meet: "",
      invited: [],
      sentAt: "",
      by: ada.id,
      master: "",
      organiser: "ada@iliad.ac",
      foreign: false,
    },
  });
  t.assert.strictEqual(text(".sri-title"), "Writing time");
  t.assert.strictEqual(text(".sri-plan-type"), "Kick-off");

  // Someone else's event, with the Name box emptied and the type left as
  // it is: a plain meeting called as the event is, which is nobody's, as
  // the app does not know whose the event is; that one stays theirs.
  await connected();
  await choose("new2");
  fill('dialog [name="title"]', "");
  t.assert.strictEqual($('dialog [name="planType"]').value, "plain");
  $('dialog [name="projectId"]').value = memoProject().id;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "A meeting made of the event; nobody was invited again.",
  );
  t.assert.strictEqual(library().plans.length, plans + 3);
  t.assert.deepStrictEqual(shape(library().plans.at(-1)), {
    projectId: memoProject().id,
    title: "Office hour",
    type: "plain",
    parts: [],
    date: events.office.start.slice(0, 10),
    time: "16:00",
    zone: "UTC",
    minutes: 25,
    people: [{personId: ada.id, role: ""}],
    guests: [],
    series: null,
    ownerId: null,
    event: {
      id: "new2",
      url: "https://calendar.google.com/event?eid=new2",
      meet: "",
      invited: ["ada@iliad.ac"],
      sentAt: "",
      by: null,
      master: "",
      organiser: "chair@example.org",
      foreign: true,
    },
  });
  t.assert.strictEqual(text(".sri-title"), "Office hour");
  t.assert.strictEqual(text(".sri-plan-owner"), "nobody's meeting yet");
  t.assert.match(
    squashed($(".sri-plan-calendar")),
    /^Google Calendar Linked to an event that was in Google Calendar already, in the calendar of chair@example\.org, whose it is to change\./v,
  );

  // Noor's event that repeats, in a project that the dialog is to make,
  // with a name typed and a type chosen: a series of three meetings in the
  // new project, one for each time the event is held, all called as the
  // Name box says. The type means nothing for them: they are a kick-off, a
  // checkpoint and a round-off by their place. The first one's page is
  // shown.
  await connected();
  t.assert.deepStrictEqual(
    offered().map(([value]) => value),
    ["", "newrec"],
  );
  // The one event left is not chosen for the person either.
  t.assert.strictEqual($('dialog select[name="event"]').value, "");
  await choose("newrec");
  fill('dialog [name="title"]', "Sprint sync");
  $('dialog [name="planType"]').value = "roundoff";
  await change('dialog [name="projectId"]', "");
  fill('dialog [name="project"]', "Linked study");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "3 meetings made of the event's occurrences; nobody was invited again.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual(library().plans.length, plans + 6);
  const linked = library().projects.filter(
    (one) => one.title === "Linked study",
  );
  t.assert.strictEqual(linked.length, 1);
  t.assert.strictEqual(before[1].has(linked[0].id), false);
  const series = seriesOf(library(), linkedTo("newrec_1"));
  t.assert.deepStrictEqual(
    series.map((one) => shape(one)),
    events.theirs.map((one, at) => ({
      projectId: linked[0].id,
      title: "Sprint sync",
      type: ["kickoff", "checkpoint", "roundoff"][at],
      parts: startsAs(["kickoff", "checkpoint", "roundoff"][at]),
      date: localOf(one.start)[0],
      time: localOf(one.start)[1],
      zone: localZone(),
      minutes: 30,
      people: [
        {personId: ada.id, role: ""},
        {personId: noor.id, role: ""},
      ],
      guests: [],
      series: {
        id: series[0].series.id,
        weeks: 2,
        slot: localOf(one.start)[0],
      },
      ownerId: noor.id,
      event: {
        id: one.id,
        url: `https://calendar.google.com/event?eid=${one.id}`,
        meet: "https://meet.google.com/rec-recc-rec",
        invited: ["noor@iliad.ac", "ada@iliad.ac"],
        sentAt: "",
        by: noor.id,
        master: "newrec",
        organiser: "noor@iliad.ac",
        foreign: true,
      },
    })),
  );
  t.assert.strictEqual(text(".sri-title"), "Sprint sync");
  t.assert.strictEqual(text(".sri-plan-type"), "Kick-off");
  t.assert.match(
    text(".sri-lede"),
    / · Linked study · Noor Haddad's meeting ?$/v,
  );
  t.assert.strictEqual(
    squashed($(".sri-plan-series")),
    "1 of 3 in a series, every 2 weeks. The next ›",
  );

  // With every event linked, the dialog says that there is nothing left
  // to connect to. All along Google's calendar was only read, once for
  // each time it was asked what is there.
  await connected();
  t.assert.deepStrictEqual(connectedTo(), [false, true, "", nothingToLink, ""]);
  await click("dialog [data-cancel]");
  t.assert.strictEqual(library().plans.length, plans + 6);
  t.assert.strictEqual(calendarRead, read + 5);
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
});

test("a meeting that is planned is linked from its page to an event that is in Google Calendar already, one time it is held at a time", async (t) => {
  const library = () => store.read();
  const before = [idsOf(library().plans), idsOf(library().projects)];
  t.after(async () => {
    calendarUpcoming.length = 0;
    calendarRefuses = "";
    waitingReady = true;
    await goneAgain(...before);
  });
  const [ada, noor, sam] = [
    known("Ada Park"),
    known("Noor Haddad"),
    known("Sam Visitor"),
  ];
  const {own, theirs} = calendarOf("att");
  const plan = (id) => library().plans.find((one) => one.id === id);
  const planned = (more = {}) =>
    store
      .act({
        type: "plan-meeting",
        projectId: memoProject().id,
        questionId: null,
        ...more,
      })
      .plans.at(-1).id;
  // Two meetings that are planned: one with the name a meeting has when
  // none was said and no day yet; and a checkpoint with a name of its own,
  // on the day after the second time Noor's event is held, with Sam in it,
  // who has no Google account, and a guest by their address.
  const unnamed = planned();
  const named = planned({title: "Budget talk", planType: "checkpoint"});
  store.act({
    type: "save-plan",
    id: named,
    title: "Budget talk",
    date: toDay(addDays(new Date(theirs[1].start), 1)),
    time: "11:00",
    minutes: 60,
    zone: "UTC",
  });
  store.act({type: "plan-person", id: named, name: "Sam Visitor"});
  store.act({
    type: "plan-guest",
    id: named,
    email: "guest@example.org",
    on: true,
  });
  await lookAgain();
  t.assert.deepStrictEqual(
    [plan(unnamed).title, plan(unnamed).date, plan(unnamed).ownerId],
    ["Meeting", null, ada.id],
  );
  const section = () => squashed($(".sri-plan-calendar"));
  const acts = () =>
    $$(".sri-plan-calendar [data-act]")
      .filter((one) => one.dataset.act !== "open-thread")
      .map((one) => [squashed(one), one.dataset.act, one.dataset.id]);
  const attach = () => $('.sri-plan-calendar [data-act="plan-attach"]');
  const asked = calendarAsked.length;

  // While the meeting is not in the calendar, beside what puts it there
  // stands what links it to an event that is there already.
  await openPlan(unnamed);
  t.assert.match(section(), /^Google Calendar Not in the calendar\./v);
  t.assert.deepStrictEqual(acts(), [
    ["Put in Google Calendar and invite", "plan-event", unnamed],
    ["Link to an event that is there already…", "plan-attach", unnamed],
  ]);
  t.assert.strictEqual(
    attach().title,
    "Link this meeting to an event that is in your Google Calendar already: it takes the event's day, time and length, and nobody is invited again",
  );
  t.assert.strictEqual(
    attach().parentElement,
    $('.sri-plan-calendar [data-act="plan-event"]').parentElement,
  );
  t.assert.strictEqual(attach().closest(".sri-form-row").hidden, false);

  // If the calendar cannot be asked, the page says why; with nothing there
  // to link to, that. No dialog opens, and the meeting is as it was.
  const was = plan(unnamed);
  let read = calendarRead;
  calendarRefuses = "Sign in to Google first.";
  await click(attach());
  await flush();
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.strictEqual(text(".sri-status"), "Sign in to Google first.");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual($("dialog"), null);
  calendarRefuses = "";
  await click(attach());
  await flush();
  t.assert.strictEqual(calendarRead, read + 2);
  t.assert.strictEqual(text(".sri-status"), nothingToLink);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), true);
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(plan(unnamed), was);

  // With events there, a dialog offers every time one is held as a choice
  // of its own: the times an event that repeats is held one by one. For a
  // meeting with no day they stand as the calendar gives them.
  calendarUpcoming.push(own, ...theirs);
  read = calendarRead;
  await click(attach());
  await flush();
  t.assert.strictEqual(calendarRead, read + 1);
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Link to an event in Google Calendar",
  );
  t.assert.strictEqual(squashed($("dialog [type=submit]")), "Link");
  t.assert.strictEqual(
    squashed($("dialog .sri-dialog-note")),
    "This meeting takes the event's day, time and length, and the people invited to it whose Google account the app knows are put in the meeting. Nobody is invited again and nothing is sent. Everything else of the meeting stays as it is, to be filled in.",
  );
  const sync = (one) =>
    `Weekly sync · ${momentShown(new Date(one.start))} · of noor@iliad.ac`;
  t.assert.deepStrictEqual(offered(), [
    ["att1", `Probe hour · ${momentShown(new Date(own.start))} · yours`],
    ["attrec_1", sync(theirs[0])],
    ["attrec_2", sync(theirs[1])],
    ["attrec_3", sync(theirs[2])],
  ]);
  t.assert.strictEqual($('dialog select[name="event"]').value, "att1");
  // Given up, nothing is linked.
  await click("dialog [data-cancel]");
  t.assert.deepStrictEqual([$("dialog"), plan(unnamed)], [null, was]);

  // Linked to Ada's own event: the meeting has the event's day, its time
  // in its time zone and its length; Noor, who is invited to it, is put in
  // the meeting behind Ada, who was in it, and whoever else is invited is
  // its guest. It was called as a meeting with no name is, so it takes the
  // event's name. The rest of it is as it was.
  await click(attach());
  await flush();
  const began = Date.now();
  await submit("dialog form");
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "Linked. The meeting has the event's day, time and length; nobody was invited again.",
  );
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.deepStrictEqual(
    {...plan(unnamed), event: {...plan(unnamed).event, sentAt: ""}},
    {
      ...was,
      title: "Probe hour",
      date: own.start.slice(0, 10),
      time: "14:00",
      zone: "UTC",
      minutes: 50,
      people: [
        {personId: ada.id, role: ""},
        {personId: noor.id, role: ""},
      ],
      guests: ["stranger@example.org"],
      event: {
        id: "att1",
        url: "https://calendar.google.com/event?eid=att1",
        meet: "https://meet.google.com/own-ownn-own",
        invited: ["ada@iliad.ac", "noor@iliad.ac", "stranger@example.org"],
        sentAt: "",
        by: ada.id,
        master: "",
        organiser: "ada@iliad.ac",
        foreign: false,
      },
    },
  );
  t.assert.ok(Date.parse(plan(unnamed).event.sentAt) >= began - 1000);
  // Its page stays, under its new name, and its calendar section shows
  // the event as one of Ada's own calendar, which she can bring up to date
  // or cancel; it is not linked a second time.
  t.assert.strictEqual(text(".sri-title"), "Probe hour");
  t.assert.deepStrictEqual(pills(), [
    "Ada Park (you)",
    "Noor Haddad",
    "stranger@example.org",
  ]);
  t.assert.match(
    section(),
    /^Google Calendar In your Google Calendar, linked or last sent today\. /v,
  );
  t.assert.doesNotMatch(
    section(),
    /Who is invited has changed since it was sent/v,
  );
  t.assert.deepStrictEqual(
    $$('.sri-plan-calendar [data-act="open-thread"]').map(
      (one) => one.dataset.id,
    ),
    [
      "https://calendar.google.com/event?eid=att1",
      "https://meet.google.com/own-ownn-own",
    ],
  );
  t.assert.deepStrictEqual(acts(), [
    ["Update the invitation", "plan-event", unnamed],
    ["Delete the calendar event", "plan-event-cancel", unnamed],
  ]);
  t.assert.strictEqual(attach(), null);
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);

  // The other meeting has a day: the times nearest to it come first, and
  // the nearest is chosen. What a meeting is linked to already is not
  // offered.
  const had = plan(named);
  await openPlan(named);
  t.assert.deepStrictEqual(acts(), [
    ["Put in Google Calendar and invite", "plan-event", named],
    ["Link to an event that is there already…", "plan-attach", named],
  ]);
  await click(attach());
  await flush();
  t.assert.deepStrictEqual(offered(), [
    ["attrec_2", sync(theirs[1])],
    ["attrec_3", sync(theirs[2])],
    ["attrec_1", sync(theirs[0])],
  ]);
  t.assert.strictEqual($('dialog select[name="event"]').value, "attrec_2");
  // Linked to another of them than the nearest, the third time Noor's
  // event is held: the meeting moves to that day, at its time as this
  // computer says it, and Noor is put in it; Sam and the guest stay, who
  // are not invited to the event. It keeps its own name, its type, and
  // whose it is: Ada's, while the event is Noor's alone to change.
  $('dialog select[name="event"]').value = "attrec_3";
  await submit("dialog form");
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "Linked. The meeting has the event's day, time and length; nobody was invited again.",
  );
  t.assert.deepStrictEqual(
    {...plan(named), event: {...plan(named).event, sentAt: ""}},
    {
      ...had,
      date: localOf(theirs[2].start)[0],
      time: localOf(theirs[2].start)[1],
      zone: localZone(),
      minutes: 30,
      people: [
        {personId: ada.id, role: ""},
        {personId: sam.id, role: ""},
        {personId: noor.id, role: ""},
      ],
      guests: ["guest@example.org"],
      event: {
        id: "attrec_3",
        url: "https://calendar.google.com/event?eid=attrec_3",
        meet: "https://meet.google.com/rec-recc-rec",
        invited: ["noor@iliad.ac", "ada@iliad.ac"],
        sentAt: "",
        by: noor.id,
        master: "",
        organiser: "noor@iliad.ac",
        foreign: true,
      },
    },
  );
  t.assert.deepStrictEqual(
    [had.title, had.type, had.ownerId, had.parts.length > 0],
    ["Budget talk", "checkpoint", ada.id, true],
  );
  t.assert.strictEqual(text(".sri-title"), "Budget talk");
  t.assert.strictEqual(text(".sri-plan-type"), "Checkpoint");
  t.assert.deepStrictEqual(pills(), [
    "Ada Park (you)",
    "Sam Visitor",
    "Noor Haddad",
    "guest@example.org",
  ]);
  // Its calendar section says whose the event is, and the one thing to do
  // is to let go of it.
  t.assert.match(
    section(),
    /^Google Calendar Linked to an event that was in Google Calendar already, in the calendar of Noor Haddad, whose it is to change\. Nothing was sent from here, and nothing is\. .+ Unlink it$/v,
  );
  t.assert.deepStrictEqual(acts(), [["Unlink it", "plan-event-cancel", named]]);
  t.assert.deepStrictEqual(
    $$('.sri-plan-calendar [data-act="open-thread"]').map(
      (one) => one.dataset.id,
    ),
    [
      "https://calendar.google.com/event?eid=attrec_3",
      "https://meet.google.com/rec-recc-rec",
    ],
  );
  // Nothing was asked of Google but what is there, and the first meeting
  // is as it was left.
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
  t.assert.strictEqual(plan(unnamed).event.id, "att1");

  // Let go of, it can be linked again; while nobody is signed in to
  // Google, what links it is hidden with what puts it in the calendar.
  await click('.sri-plan-calendar [data-act="plan-event-cancel"]');
  await until(() => plan(named).event === null);
  t.assert.deepStrictEqual(acts(), [
    ["Put in Google Calendar and invite", "plan-event", named],
    ["Link to an event that is there already…", "plan-attach", named],
  ]);
  t.assert.strictEqual(attach().closest(".sri-form-row").hidden, false);
  waitingReady = false;
  await openPlan(named);
  await flush();
  t.assert.match(section(), /You are not signed in to Google yet/v);
  t.assert.strictEqual(attach().closest(".sri-form-row").hidden, true);
  waitingReady = true;
  await openPlan(named);
  await flush();
  t.assert.strictEqual(attach().closest(".sri-form-row").hidden, false);
  t.assert.deepStrictEqual(calendarAsked.slice(asked), []);
});

test("a new meeting that could not be made of its event leaves no second project behind when it is planned again", async (t) => {
  const library = () => store.read();
  const before = [idsOf(library().plans), idsOf(library().projects)];
  t.after(async () => {
    calendarUpcoming.length = 0;
    if ($("dialog")) {
      await click("dialog [data-cancel]");
    }

    await goneAgain(...before);
  });
  // An event that the dialog offers, for a meeting in a project that the
  // dialog is to make.
  calendarUpcoming.push(inCalendar("raced1", "Raced", 4, 10, 40));
  await newMeeting();
  await click("dialog [data-connect]");
  t.assert.strictEqual($('dialog select[name="event"]').value, "");
  await change('dialog select[name="event"]', "raced1");
  await change('dialog [name="projectId"]', "");
  fill('dialog [name="project"]', "Made once");
  // Meanwhile a meeting is made of that event elsewhere, which this page
  // has not seen: as on another computer, in a project that is shared.
  store.act({
    type: "plan-link",
    projectId: memoProject().id,
    title: "Raced",
    mine: true,
    occurrences: [{id: "raced1", ...hoursFromNow(72), minutes: 30}],
  });
  const plans = library().plans.length;
  const made = () =>
    library().projects.filter((one) => one.title === "Made once").length;

  // Planned, the store refuses it: the dialog says why and stays as it is,
  // and no meeting is made.
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-error"),
    "That event is linked to a meeting already.",
  );
  t.assert.deepStrictEqual(
    [
      $('dialog [name="projectId"]').value,
      $('dialog [name="project"]').value,
      library().plans.length,
    ],
    ["", "Made once", plans],
  );
  // Planned again from the dialog as it stands, it is refused again; the
  // project named in it is not made a second time.
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-error"),
    "That event is linked to a meeting already.",
  );
  t.assert.strictEqual(library().plans.length, plans);
  t.assert.ok(made() <= 1, `${made()} projects are called "Made once"`);
});

test("what was written on meetings' pages is among the artifacts: each memo and each sprint charter, leading to its meeting", async (t) => {
  const library = () => store.read();
  // The sprint's charter is on the kick-off, approved by Ada; a memo is
  // written for the second checkpoint, by Noor.
  t.assert.strictEqual(memoPlan(0).charter.approvedBy, "Ada Park");
  t.assert.ok(library().plans.every((one) => one.memo === null));
  await click('.sri-nav-item[data-go="papers"]');
  const rows = () =>
    $$(".sri-written .sri-rows > li").map((row) => [
      squashed(row.querySelector(".sri-kind")),
      squashed(row.querySelector(".sri-row-title")),
      squashed(row.querySelector(".sri-row-meta")),
      row.querySelector('[data-act="show-plan"]').dataset.id,
    ]);
  const charter = [
    "Sprint charter",
    "Memo study",
    `Memo sync of ${dayShown(memoPlan(0).date)} · by Ada Park · today`,
    memoIds[0],
  ];
  t.assert.strictEqual(
    text(".sri-written .sri-heading"),
    "Memos and sprint charters",
  );
  t.assert.strictEqual(text(".sri-written .sri-count"), "1");
  t.assert.deepStrictEqual(rows(), [charter]);
  store.act({
    type: "plan-memo",
    id: memoIds[2],
    memo: {state: "On track.", changed: "", blockers: "", next: ""},
    by: "Noor Haddad",
  });
  await lookAgain();
  // The section stands under the artifacts, says where these were written,
  // and lists the one written last first.
  t.assert.strictEqual(
    $(".sri-main").lastElementChild,
    $("section.sri-written"),
  );
  t.assert.match(
    squashed($(".sri-written > .sri-row-meta")),
    /^Written on their meetings' pages, and kept with the project for everyone in it\.$/v,
  );
  t.assert.strictEqual(text(".sri-written .sri-count"), "2");
  t.assert.deepStrictEqual(rows(), [
    [
      "Memo",
      "Memo study",
      `Memo sync of ${dayShown(memoPlan(2).date)} · by Noor Haddad · today`,
      memoIds[2],
    ],
    charter,
  ]);
  // The project is named in its colour.
  t.assert.strictEqual(
    colorOf($(".sri-written .sri-row-title .sri-dot")),
    asStyled(projectColor({channelColors: new Map()}, memoProject())),
  );
  // Each leads to the meeting it was written for.
  await click(".sri-written .sri-rows > li [data-act='show-plan']");
  t.assert.strictEqual(text(".sri-title"), "Memo sync");
  t.assert.strictEqual(text(".sri-plan-type"), "Checkpoint");
  t.assert.strictEqual(
    text(".sri-plan-memo .sri-count"),
    "Written by Noor Haddad, today",
  );
  t.assert.strictEqual(
    $('.sri-plan-memo [data-field="state"]').value,
    "On track.",
  );
  // A memo that is taken away is no longer among them.
  store.act({type: "plan-memo", id: memoIds[2], memo: null});
  await lookAgain();
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.deepStrictEqual(rows(), [charter]);
});

test("the project of these tests and its meetings go again", async (t) => {
  // A project that has a meeting in the calendar is not deleted, and a
  // meeting linked to an event there is in it: the event is let go of
  // first, as the page would.
  const {id} = memoProject();
  t.assert.throws(
    () => store.act({type: "delete-project", id}),
    /A meeting of this project is in Google Calendar\. Cancel its event first\./v,
  );
  // On its page that is said before the service is asked anything. Were
  // the project on Iliad's server, deleting it here would first take its
  // people out of it there; refused only after that, they would be out of
  // it there and the project still here. So it is put there, as far as
  // this computer knows, and deleted on its page, by its manager and then
  // left by someone who is not: nothing is asked of the service, the page
  // says what to do first, and the project is as it was.
  const serviceAsked = [];
  const service = serviceSays;
  serviceSays = (request) => {
    serviceAsked.push([request.method, request.path]);
    return undefined;
  };

  t.after(() => {
    serviceSays = service;
  });
  const inCalendar = store
    .read()
    .plans.filter((one) => one.projectId === id && one.event !== null);
  t.assert.ok(inCalendar.length > 0);
  store.change((draft) => {
    draft.projects.find((one) => one.id === id).shared = true;
  });
  await lookAgain();
  await openProject("Memo study");
  const refused = async (held, asked) => {
    await flush();
    await flush();
    t.assert.strictEqual(
      text(".sri-status"),
      "A meeting of this project is in Google Calendar. Delete that meeting first: you are then asked whether its calendar event goes too.",
    );
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      true,
    );
    t.assert.deepStrictEqual(
      serviceAsked.filter(
        ([method, path]) => method === "PUT" || path.includes("/members/"),
      ),
      [],
    );
    t.assert.strictEqual(JSON.stringify(store.read()), held);
    t.assert.deepStrictEqual(
      [calendarAsked.length, planEventAsked.length],
      asked,
    );
    t.assert.deepStrictEqual(
      shareSteps.slice(steps).filter(([step]) => step === "gone"),
      [],
    );
    t.assert.strictEqual(text(".sri-title"), " Memo study ");
    $(".sri-status").textContent = "";
  };

  const steps = shareSteps.length;
  const mine = (project) =>
    project.members.find((one) => one.personId === store.read().me);
  // Ada is its manager: she is told at once, before she is asked whether
  // it is to go for everyone.
  t.assert.strictEqual(mine(memoProject()).role, "owner");
  const held = JSON.stringify(store.read());
  const asked = [calendarAsked.length, planEventAsked.length];
  serviceAsked.length = 0;
  t.assert.strictEqual(text('[data-act="delete-project"]').trim(), "Delete…");
  await click('[data-act="delete-project"]');
  t.assert.strictEqual($("dialog[open]"), null);
  await refused(held, asked);
  // Were she a member of it, she would leave it, on a second click: the
  // same is said, and she is still in it on the service.
  store.change((draft) => {
    mine(draft.projects.find((one) => one.id === id)).role = "member";
  });
  await lookAgain();
  serviceAsked.length = 0;
  t.assert.strictEqual(text('[data-act="delete-project"]').trim(), "Leave");
  await click('[data-act="delete-project"]');
  await click('[data-act="delete-project"]');
  await refused(JSON.stringify(store.read()), asked);
  store.change((draft) => {
    mine(draft.projects.find((one) => one.id === id)).role = "owner";
  });
  t.assert.strictEqual(JSON.stringify(store.read()), held);
  store.change((draft) => {
    draft.projects.find((one) => one.id === id).shared = false;
  });
  serviceSays = service;
  await lookAgain();
  for (const plan of store.read().plans) {
    if (plan.projectId === id && plan.event !== null) {
      // eslint-disable-next-line no-await-in-loop
      await globalThis.sriTestInvoke("sri-plan-event", plan.id, "cancel");
    }
  }

  store.act({type: "delete-project", id});
  await lookAgain();
  await click('.sri-nav-item[data-go="home"]');
  t.assert.strictEqual(memoProject(), undefined);
  t.assert.strictEqual(
    store.read().plans.some((one) => one.projectId === id),
    false,
  );
});

// ------------------- folders, sprints, seats, threads: planning a project

// The projects made by the tests below, by name; the page of one, opened
// from the list of projects; and one deleted again, with its meetings.
const projectNamed = (title) =>
  store.read().projects.find((one) => one.title === title);
const personCalled = (name) =>
  store.read().people.find((one) => one.name === name);
const openProject = async (title) => {
  await click('.sri-nav-item[data-go="projects"]');
  await click(`[data-act="show-project"][data-id="${projectNamed(title).id}"]`);
  await flush();
};

const dropProject = async (title) => {
  const project = projectNamed(title);
  if (project) {
    store.act({type: "delete-project", id: project.id});
  }

  await click('.sri-nav-item[data-go="home"]');
  await lookAgain();
};

// The Zulip page as these tests find it, unless one says otherwise: it
// takes what is posted, numbering the messages from 901 on; it has two
// channel folders, and says two channels to be the person's, by name; and
// it makes the channel it is asked for, number 97. Asked for the
// conversations of a channel, it says those a test has put here for the
// channel's number, and nothing for any other channel.
const conversationsIn = new Map();
let postedAs = 900;
const zulipTakesAll = (script) => {
  switch (ran(script).name) {
    case "zulipPost": {
      postedAs += 1;
      return {ok: true, id: postedAs};
    }

    case "zulipColors": {
      return channelsSaid(
        [
          [95, "planner study"],
          [96, "coordination study"],
        ],
        {
          filed: [],
          folders: [
            [5, "Reading"],
            [7, "Projects"],
          ],
        },
      );
    }

    case "zulipCreateChannel": {
      return {
        ok: true,
        id: 97,
        origin: "https://alignment-theory.zulipchat.com",
        existed: false,
        filed: ran(script).argument.folder !== null,
      };
    }

    case "zulipTopics": {
      const topics = conversationsIn.get(ran(script).argument);
      return topics === undefined ? undefined : {topics};
    }

    default: {
      return undefined;
    }
  }
};

// What was posted in Zulip from `since` on: the channel, the conversation
// and the words of each.
const postsSince = (since) =>
  zulipRan("zulipPost")
    .slice(since)
    .map(([, post]) => [post.channel, post.topic, post.content]);

test("the projects are listed by the channel folder Zulip has each one's channel in", async (t) => {
  // What is run in the Zulip page: beside the colour of each channel, the
  // folder each is in and what the folders are called. A channel in no
  // folder is in no pair, and a folder that was archived is none.
  /* eslint-disable camelcase -- Zulip's names */
  const answers = {
    "/json/users/me/subscriptions": {
      subscriptions: [
        {stream_id: 77, color: "#a1b2c3", folder_id: null, name: "probe study"},
        {
          stream_id: 301,
          color: "#112233",
          folder_id: 7,
          invite_only: true,
          name: "tensor networks",
        },
        {stream_id: 302, folder_id: 5, invite_only: false, name: "reading"},
        {stream_id: 303, color: "#445566", folder_id: 3},
        {color: "#ffffff", folder_id: 7, invite_only: true, name: "numberless"},
      ],
    },
    "/json/channel_folders": {
      channel_folders: [
        {id: 3, name: "Old projects", is_archived: true},
        {id: 5, name: "Reading"},
        {id: 7, name: "Projects", is_archived: false},
        {id: 9},
        {name: "No number"},
      ],
    },
  };
  /* eslint-enable camelcase */
  const fetched = t.mock.method(globalThis, "fetch", async (address) => ({
    ok: address in answers,
    json: async () => answers[address] ?? {},
  }));
  // (The script is run in the Zulip page, whose address is the
  // organization's.)
  globalThis.location = {origin: zulipHome};
  t.after(() => {
    delete globalThis.location;
  });
  t.assert.deepStrictEqual(await zulipColors(), {
    colors: [
      [77, "#a1b2c3"],
      [301, "#112233"],
      [303, "#445566"],
    ],
    filed: [
      [301, 7],
      [302, 5],
      [303, 3],
    ],
    folders: [
      [5, "Reading"],
      [7, "Projects"],
    ],
    // What each channel is called, of those that have a number and a name,
    // in Zulip's order; and where the organization is.
    names: [
      [77, "probe study"],
      [301, "tensor networks"],
      [302, "reading"],
    ],
    origin: "https://alignment-theory.zulipchat.com",
    // The channels only the people invited can read: of those Zulip says
    // so of, the ones that have a number.
    closed: [301],
  });
  t.assert.deepStrictEqual(
    fetched.mock.calls.map((call) => call.arguments),
    [["/json/users/me/subscriptions"], ["/json/channel_folders"]],
  );
  // An older Zulip has no folders: the colours come all the same.
  delete answers["/json/channel_folders"];
  t.assert.deepStrictEqual((await zulipColors()).folders, []);
  t.assert.deepStrictEqual((await zulipColors()).colors.length, 3);
  fetched.mock.restore();

  // The projects of the tests so far, one of which has a channel, and four
  // more: two with a channel in a folder each, one with a channel in a
  // folder that Zulip names no more, and one with a channel it knows
  // nothing of.
  const service = serviceSays;
  serviceSays = () => undefined;
  const channelOf = (number, name) =>
    `https://alignment-theory.zulipchat.com/#narrow/channel/${number}-${name}`;
  const made = [
    ["Zebra probes", channelOf(301, "zebra")],
    ["Reading circle", channelOf(302, "circle")],
    ["Archived away", channelOf(303, "archived")],
    ["Alpha probes", channelOf(301, "zebra")],
    ["Elsewhere", channelOf(304, "elsewhere")],
  ];
  for (const [title, channel] of made) {
    store.act({type: "create-project", title, description: "", channel});
  }

  t.after(async () => {
    for (const [title] of made) {
      const project = projectNamed(title);
      if (project) {
        store.act({type: "delete-project", id: project.id});
      }
    }

    zulipSays = () => undefined;
    serviceSays = service;
    await lookAgain();
  });
  const folders = () =>
    $$("section.sri-folder").map((section) => [
      section.dataset.folder,
      section.querySelector(".sri-heading").textContent,
      section.querySelector(".sri-count").textContent.trim(),
      [...section.querySelectorAll('[data-act="show-project"]')].map(
        (row) =>
          store.read().projects.find((one) => one.id === row.dataset.id).title,
      ),
    ]);
  const withChannel = [
    "Probe study, renamed",
    "Zebra probes",
    "Reading circle",
    "Archived away",
    "Alpha probes",
    "Elsewhere",
  ];
  const without = ["Attention study", "Saved by itself"];

  // Until Zulip has said which folder each channel is in, those that have
  // a channel are under "Other", as Zulip lists a channel in no folder;
  // those that have none stand last.
  zulipSays = () => undefined;
  await lookAgain();
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.strictEqual(text(".sri-title"), "Projects");
  t.assert.deepStrictEqual(folders(), [
    ["Other", "Other", "6", withChannel],
    ["No Zulip channel", "No Zulip channel", "2", without],
  ]);

  // Zulip says: the folders stand by name, each with its projects in the
  // order they have anywhere; then "Other", then those with no channel.
  zulipSays = (script) =>
    ran(script).name === "zulipColors"
      ? {
          colors: [[301, "#112233"]],
          filed: [
            [301, 7],
            [302, 5],
            [303, 3],
          ],
          folders: [
            [7, "Projects"],
            [5, "Reading"],
          ],
        }
      : undefined;
  await lookAgain();
  t.assert.strictEqual(text(".sri-title"), "Projects");
  t.assert.deepStrictEqual(folders(), [
    ["Projects", "Projects", "2", ["Zebra probes", "Alpha probes"]],
    ["Reading", "Reading", "1", ["Reading circle"]],
    [
      "Other",
      "Other",
      "3",
      ["Probe study, renamed", "Archived away", "Elsewhere"],
    ],
    ["No Zulip channel", "No Zulip channel", "2", without],
  ]);
  // Only the first of them is drawn as the page's first section; each
  // project is a line as before, in its channel's colour.
  t.assert.deepStrictEqual(
    $$("section.sri-folder").map((section) =>
      section.classList.contains("sri-section-first"),
    ),
    [true, false, false, false],
  );
  t.assert.strictEqual(
    colorOf(
      $(
        `[data-act="show-project"][data-id="${projectNamed("Zebra probes").id}"] .sri-dot`,
      ),
    ),
    asStyled("#112233"),
  );
  t.assert.match(
    squashed(
      $(
        `[data-act="show-project"][data-id="${projectNamed("Zebra probes").id}"]`,
      ),
    ),
    /^Zebra probes Not saved yet 0 artifacts · 0 to-dos open · 0 topics$/v,
  );

  // While Zulip cannot be asked the folders stay as they were; once it
  // says that it has none, every channel is under "Other" again.
  zulipSays = () => undefined;
  await lookAgain();
  t.assert.deepStrictEqual(
    folders().map(([name]) => name),
    ["Projects", "Reading", "Other", "No Zulip channel"],
  );
  zulipSays = (script) =>
    ran(script).name === "zulipColors"
      ? {colors: [], filed: [[301, 7]], folders: []}
      : undefined;
  await lookAgain();
  t.assert.deepStrictEqual(folders(), [
    ["Other", "Other", "6", withChannel],
    ["No Zulip channel", "No Zulip channel", "2", without],
  ]);
  // An answer from before Zulip was asked for folders is taken as none.
  zulipSays = (script) =>
    ran(script).name === "zulipColors" ? {colors: []} : undefined;
  await lookAgain();
  t.assert.deepStrictEqual(
    folders().map(([name]) => name),
    ["Other", "No Zulip channel"],
  );
});

test("a new project names its people, and then its sprint's meetings are laid out in two steps: nothing is made until the second is done", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipTakesAll;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Planner study");
  });
  const library = () => store.read();
  const project = () => projectNamed("Planner study");
  const [ada, noor, lena] = ["Ada Park", "Noor Haddad", "Lena Brandt"].map(
    (name) => personCalled(name),
  );
  const value = (name) => $(`dialog [name="${name}"]`).value;

  // The dialog asks who is in the project besides the person: each is
  // chosen by name among the people the app knows, who are offered, and
  // stands above the box as a pill; and it goes on to the sprint's meetings
  // unless that is unticked.
  await click('.sri-nav-item[data-go="projects"]');
  await click('[data-act="new-project"]');
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "New project");
  t.assert.strictEqual($('dialog [name="people"]'), null);
  t.assert.match(
    squashed($("dialog [data-person-input]").closest(".sri-field")),
    /^Who is in it besides you \+$/v,
  );
  t.assert.deepStrictEqual(
    [
      $("dialog [data-person-input]").getAttribute("list"),
      $("dialog [data-person-input]").placeholder,
      $("dialog [data-person-add]").type,
      $("dialog [data-person-add]").title,
    ],
    [
      "sri-new-project-people",
      "A name: choose from those offered",
      "button",
      "Put this person in the project",
    ],
  );
  t.assert.deepStrictEqual(namesOffered().slice(0, 3), [
    "Noor Haddad",
    "Sam Visitor",
    "Lena Brandt",
  ]);
  t.assert.ok(!namesOffered().includes("Ada Park"));
  t.assert.deepStrictEqual(peopleChosen(), []);
  t.assert.strictEqual($('dialog [name="planSprint"]').checked, true);
  t.assert.strictEqual(
    squashed($('dialog [name="planSprint"]').closest("label")),
    "Then plan its sprint meetings: a kick-off, weekly checkpoints and a round-off",
  );
  // A new project has no meetings thread to name yet.
  t.assert.strictEqual($('dialog [name="meetings"]'), null);

  // A name the app does not know, typed and left in the box, is refused
  // when the project is to be made, and nothing is made; whoever was chosen
  // before stays chosen.
  const projects = library().projects.length;
  const people = library().people.length;
  fill('dialog [name="title"]', "Planner study");
  typePerson("Noor Haddad");
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad"]);
  typePerson("Nobody Known");
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-error"),
    "Not a name the app knows: Nobody Known. Choose from the names offered, or add them on the project's page.",
  );
  t.assert.deepStrictEqual(
    [library().projects.length, library().people.length],
    [projects, people],
  );
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad"]);
  // A name is taken however it is written, with or without spaces around
  // it, and typed but not added it counts as added when the project is
  // made. The project's channel is chosen among the person's, and its
  // topics are named, each to get a thread there. Whoever makes the project
  // is its manager, the others its members.
  const channel =
    "https://alignment-theory.zulipchat.com/#narrow/channel/95-planner-study";
  const topics = library().questions.length;
  const posts = zulipRan("zulipPost").length;
  typePerson("  lena brandt ");
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad"]);
  await change('dialog [name="channel"]', channel);
  t.assert.strictEqual(
    $('dialog [name="channel"]').selectedOptions[0].textContent.trim(),
    "planner study",
  );
  await addTopic("Which layers?");
  await addTopic("   Which seeds?  ");
  t.assert.deepStrictEqual(topicsLaid(), [
    ["Which layers?", true, ""],
    ["Which seeds?", true, ""],
  ]);
  t.assert.deepStrictEqual(
    [library().projects.length, library().questions.length],
    [projects, topics],
  );
  await submit("dialog form");
  t.assert.deepStrictEqual(
    project().members.map((one) => [one.personId, one.role, one.as]),
    [
      [ada.id, "owner", ""],
      [noor.id, "member", ""],
      [lena.id, "member", ""],
    ],
  );
  t.assert.strictEqual(library().people.length, people);
  t.assert.strictEqual(project().channel, channel);
  t.assert.strictEqual(text(".sri-title"), " Planner study ");
  // Each topic is opened in the project, and is a conversation in its
  // channel, named after it, which the app makes at once.
  t.assert.deepStrictEqual(
    library()
      .questions.slice(topics)
      .map((one) => [one.text, one.detail, one.projectId]),
    [
      ["Which layers?", "", project().id],
      ["Which seeds?", "", project().id],
    ],
  );
  await until(() =>
    library()
      .questions.slice(topics)
      .every((one) => one.threads.length === 1),
  );
  t.assert.deepStrictEqual(postsSince(posts), [
    [
      95,
      "Which layers?",
      "**Which layers?**\nA topic of Planner study, opened in Central Command by Ada Park.",
    ],
    [
      95,
      "Which seeds?",
      "**Which seeds?**\nA topic of Planner study, opened in Central Command by Ada Park.",
    ],
  ]);
  t.assert.deepStrictEqual(
    library()
      .questions.slice(topics)
      .map((one) => one.threads.map((link) => link.replace(/\d+$/v, "N"))),
    [
      [`${channel}/topic/Which.20layers.3F/near/N`],
      [`${channel}/topic/Which.20seeds.3F/near/N`],
    ],
  );

  // The first step comes up by itself once the project's page is drawn:
  // how long the sprint runs, when it starts, and what its meetings are
  // called and are to bring. It asks for no topics and no channel, which
  // the project has from its own dialog: it says where the meetings are
  // posted, the channel by its name.
  await wait(20);
  await flush();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Plan sprint meetings: Planner study (1 of 2)",
  );
  t.assert.strictEqual(text("dialog [type=submit]").trim(), "Next");
  t.assert.deepStrictEqual(
    ["weeks", "minutes", "date", "time", "title", "deliverables"].map((name) =>
      value(name),
    ),
    [
      "4",
      "60",
      toDay(addDays(new Date(), 7)),
      "15:00",
      "Planner study: sprint sync",
      "",
    ],
  );
  t.assert.deepStrictEqual(
    [$('dialog [name="weeks"]').min, $('dialog [name="weeks"]').max],
    ["2", "26"],
  );
  t.assert.deepStrictEqual(
    ["topics", "channel", "link"].map((name) => $(`dialog [name="${name}"]`)),
    [null, null, null],
  );
  t.assert.strictEqual($("dialog [data-channel-link]"), null);
  t.assert.strictEqual(
    text("dialog .sri-dialog-note"),
    " planner study: the meetings are posted in its meetings thread. ",
  );
  // (The channel is named in words there, not by a link to it: a link is
  // a button, which in a dialog would send the dialog's form.)
  t.assert.deepStrictEqual(
    [
      squashed($("dialog .sri-dialog-note .sri-channel-name")),
      $("dialog .sri-dialog-note button"),
    ],
    ["planner study", null],
  );

  // It runs from 2 to 26 weeks.
  const plans = library().plans.length;
  const refused = async () => {
    await submit("dialog form");
    return text("dialog .sri-dialog-error");
  };

  for (const weeks of ["1", "27", ""]) {
    fill('dialog [name="weeks"]', weeks);
    t.assert.strictEqual(
      // eslint-disable-next-line no-await-in-loop
      await refused(),
      "Say how many weeks, from 2 to 26, and the first day.",
      weeks,
    );
  }

  t.assert.match(text("dialog .sri-dialog-title"), /\(1 of 2\)$/v);
  fill('dialog [name="weeks"]', "4");
  fill('dialog [name="minutes"]', "45");
  fill('dialog [name="date"]', "2027-03-01");
  fill('dialog [name="time"]', "10:30");
  fill('dialog [name="title"]', "Planner sync");
  fill('dialog [name="deliverables"]', "A probe that transfers.");
  await submit("dialog form");

  // The second step: the meetings as they would be made, a kick-off, a
  // checkpoint for each week between and a round-off, a week apart from
  // the first day, all at the time, of the length, under the name and
  // with the objectives said in the first step. Nothing is made yet.
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Plan sprint meetings: Planner study (2 of 2)",
  );
  t.assert.strictEqual(text("dialog [type=submit]").trim(), "Plan 4 meetings");
  t.assert.match(
    text("dialog .sri-dialog-note"),
    /^ ?A kick-off, 2 checkpoints and a round-off, a week apart\. Change any day or time, take a meeting out with × or add one with \+; open a meeting to say more of it, or leave it for later\. ?$/v,
  );
  t.assert.deepStrictEqual(
    [
      library().plans.length,
      library().questions.length,
      project().meetings,
      zulipRan("zulipPost").length,
    ],
    [plans, topics + 2, "", posts + 2],
  );
  t.assert.deepStrictEqual([value("zone"), value("place")], [localZone(), ""]);
  // Under the meetings it asks what is to be done once they are planned:
  // invitations through Google Calendar, or nothing beyond Central Command,
  // which is what is chosen unless the person says otherwise.
  t.assert.strictEqual(
    squashed($("dialog .sri-sprint-after legend")),
    "Once they are planned",
  );
  t.assert.deepStrictEqual(
    $$('dialog [name="after"]').map((radio) => [
      radio.type,
      radio.value,
      radio.checked,
      squashed(radio.closest("label")),
    ]),
    [
      [
        "radio",
        "google",
        false,
        "Accept and send Google Calendar invitations: the meetings go into your calendar as one event that repeats, with a Meet link, and Google emails the people of the project who have a Google account linked.",
      ],
      [
        "radio",
        "keep",
        true,
        "Accept and keep only in Central Command: nobody is invited. Any of them can be put in Google Calendar from its own page later.",
      ],
    ],
  );
  const calendarAskedBefore = planEventAsked.length;
  const laid = () =>
    $$("dialog .sri-sprint-meeting").map((row) => {
      const {at} = row.dataset;
      return [
        squashed(row.querySelector(".sri-sprint-type")),
        ...["date", "time", "title", "type", "minutes", "objectives"].map(
          (name) => value(`${name}-${at}`),
        ),
      ];
    });
  const asSaid = ["10:30", "Planner sync"];
  const rest = ["45", "A probe that transfers."];
  t.assert.deepStrictEqual(laid(), [
    ["1. Kick-off", "2027-03-01", ...asSaid, "kickoff", ...rest],
    ["2. Checkpoint", "2027-03-08", ...asSaid, "checkpoint", ...rest],
    ["3. Checkpoint", "2027-03-15", ...asSaid, "checkpoint", ...rest],
    ["4. Round-off", "2027-03-22", ...asSaid, "roundoff", ...rest],
  ]);
  // More of a meeting than its day and time is folded away under it.
  t.assert.deepStrictEqual(
    $$("dialog .sri-sprint-more").map((more) => [
      more.open,
      squashed(more.querySelector("summary")),
      more.querySelector('[name^="title-"]') !== null,
      more.querySelector('[name^="date-"]') !== null,
    ]),
    [0, 1, 2, 3].map(() => [false, "More of this meeting", true, false]),
  );
  t.assert.deepStrictEqual(choicesOf($('dialog [name="type-1"]')), [
    ["plain", "Meeting"],
    ["kickoff", "Kick-off"],
    ["checkpoint", "Checkpoint"],
    ["roundoff", "Round-off"],
  ]);

  // One meeting is moved to another day and given a name of its own;
  // another is made a plain meeting; the last is longer, and says what it
  // is to bring. They are held in a room.
  fill('dialog [name="date-1"]', "2027-03-10");
  fill('dialog [name="title-1"]', "Planner sync: midway");
  $('dialog [name="type-2"]').value = "plain";
  fill('dialog [name="minutes-3"]', "90");
  fill('dialog [name="objectives-3"]', "Decide: continue, pivot or stop.");
  fill('dialog [name="place"]', "Room 4");
  // A time zone the computer does not know, or a meeting without a name
  // or a day, and nothing is made.
  fill('dialog [name="zone"]', "Nowhere/Land");
  t.assert.match(
    await refused(),
    /^That is not a time zone this computer knows\./v,
  );
  fill('dialog [name="zone"]', localZone());
  fill('dialog [name="title-2"]', "  ");
  t.assert.strictEqual(await refused(), "Meeting 3 needs a day and a name.");
  fill('dialog [name="title-2"]', "Planner sync");
  fill('dialog [name="date-0"]', "");
  t.assert.strictEqual(await refused(), "Meeting 1 needs a day and a name.");
  fill('dialog [name="date-0"]', "2027-03-01");
  t.assert.deepStrictEqual(
    [library().plans.length, project().meetings],
    [plans, ""],
  );

  await submit("dialog form");
  await until(() => project().meetings !== "");
  t.assert.strictEqual($("dialog"), null);
  // The project's page is shown, which says what was made; it goes on
  // saying so while the thread of the meetings is made behind it. Kept in
  // Central Command only, as was left chosen, nothing is asked of the
  // calendar.
  t.assert.strictEqual(project().channel, channel);
  t.assert.strictEqual(text(".sri-title"), " Planner study ");
  const madeSaid = "4 meetings planned for Planner study.";
  t.assert.strictEqual(text(".sri-status"), madeSaid);
  t.assert.strictEqual(planEventAsked.length, calendarAskedBefore);

  // The meetings are one series in the project: each of the type it was
  // given, with that type's parts on its agenda; under the name, of the
  // length and with the objectives it was given; all in the one time zone
  // and place. Everyone of the project is in each, and they are the
  // meetings of whoever planned them.
  const made = library()
    .plans.filter((one) => one.projectId === project().id)
    .toSorted((a, b) => a.date.localeCompare(b.date));
  t.assert.strictEqual(library().plans.length, plans + 4);
  t.assert.deepStrictEqual(
    made.map((one) => [
      one.title,
      one.type,
      one.date,
      one.time,
      one.minutes,
      one.objectives,
      one.parts.map((part) => [part.kind, part.title, part.minutes]),
    ]),
    [
      ["Planner sync", "kickoff", "2027-03-01", 45, "A probe that transfers."],
      [
        "Planner sync: midway",
        "checkpoint",
        "2027-03-10",
        45,
        "A probe that transfers.",
      ],
      ["Planner sync", "plain", "2027-03-15", 45, "A probe that transfers."],
      [
        "Planner sync",
        "roundoff",
        "2027-03-22",
        90,
        "Decide: continue, pivot or stop.",
      ],
    ].map(([title, type, date, minutes, objectives]) => [
      title,
      type,
      date,
      "10:30",
      minutes,
      objectives,
      planTemplate(type).map((part) => [part.kind, part.title, part.minutes]),
    ]),
  );
  t.assert.deepStrictEqual(made[2].parts, []);
  t.assert.strictEqual(new Set(made.map((one) => one.series.id)).size, 1);
  for (const one of made) {
    t.assert.deepStrictEqual(
      [
        one.zone,
        one.place,
        // A week lies between its meetings, as between the first two.
        one.series.weeks,
        one.series.slot,
        one.ownerId,
        one.people,
        one.items,
        one.held,
        one.thread,
      ],
      [
        localZone(),
        "Room 4",
        1,
        one.date,
        ada.id,
        [ada, noor, lena].map((person) => ({personId: person.id, role: ""})),
        [],
        false,
        "",
      ],
      one.title,
    );
  }

  // The project's meetings thread was made with the meetings, and no
  // topic was opened by the planner, which opens none.
  t.assert.strictEqual(text(".sri-status"), madeSaid);
  t.assert.strictEqual(library().questions.length, topics + 2);
  t.assert.deepStrictEqual(postsSince(posts + 2), [
    [
      95,
      "Meetings",
      "**The meetings of Planner study** are posted in this thread from Central Command: each as it is planned, and what it came to once it was held.",
    ],
  ]);
  t.assert.match(
    project().meetings,
    /^https:\/\/alignment-theory\.zulipchat\.com\/#narrow\/channel\/95-planner-study\/topic\/Meetings\/near\/9\d\d$/v,
  );

  // The project's page says, behind the "!" in its head, where it is
  // discussed and where its meetings are posted; it lists the four with
  // what each is, and has the topics.
  await lookAgain();
  t.assert.strictEqual($(".sri-project-channel"), null);
  await showInfo();
  t.assert.match(
    squashed($(".sri-project-info .sri-project-channel")),
    /^planner study ?; its meetings are posted in planner study › Meetings$/v,
  );
  t.assert.deepStrictEqual(
    $$(".sri-project-channel [data-act='open-thread']").map(
      (link) => link.dataset.id,
    ),
    [channel, project().meetings],
  );
  await showInfo(false);
  t.assert.deepStrictEqual(
    made.map((one) => [
      squashed(
        $(
          `.sri-plans [data-act="show-plan"][data-id="${one.id}"] .sri-row-title`,
        ),
      ),
      squashed(
        $(
          `.sri-plans [data-act="show-plan"][data-id="${one.id}"] .sri-row-meta`,
        ),
      ).split(" · ")[0],
    ]),
    [
      ["Planner sync", "Kick-off"],
      ["Planner sync: midway", "Checkpoint"],
      ["Planner sync", "0 topics"],
      ["Planner sync", "Round-off"],
    ],
  );
  t.assert.deepStrictEqual(
    $$(".sri-question .sri-question-text")
      .map((one) => one.textContent.trim())
      .filter((words) => words.startsWith("Which")),
    ["Which seeds?", "Which layers?"],
  );
  // A meeting of it says where it is held, and what it is to bring.
  await click(`.sri-plans [data-act="show-plan"][data-id="${made[3].id}"]`);
  t.assert.match(
    text(".sri-lede"),
    /^\s*Round-off · Planned · .* · Planner study · Room 4 · Ada Park's meeting ?$/v,
  );
  t.assert.strictEqual(
    $('[data-change="plan-objectives"]').value,
    "Decide: continue, pivot or stop.",
  );
  t.assert.deepStrictEqual(pills(), [
    "Ada Park (you)",
    "Noor Haddad",
    "Lena Brandt",
  ]);
});

test("in the sprint planner's second step meetings are taken out and added: those left are numbered anew, the button counts them, and what is made is the meetings as they then stand", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipTakesAll;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Third sprint");
  });
  const library = () => store.read();
  const project = () => projectNamed("Third sprint");
  store.act({type: "create-project", title: "Third sprint", description: ""});
  await lookAgain();
  await openProject("Third sprint");
  const plans = library().plans.length;
  await click('.sri-section [data-act="plan-sprint"]');
  fill('dialog [name="weeks"]', "4");
  fill('dialog [name="date"]', "2027-05-03");
  fill('dialog [name="time"]', "09:30");
  fill('dialog [name="minutes"]', "30");
  fill('dialog [name="title"]', "Third sync");
  fill('dialog [name="deliverables"]', "A plot.");
  // (The project has no channel, which the first step says, with the way
  // to give it one; it asks for none, and for no topics.)
  const topics = library().questions.length;
  t.assert.strictEqual(
    text("dialog .sri-dialog-note"),
    " The project has no Zulip channel yet, so its meetings are posted nowhere: give it one with Edit on its page. ",
  );
  t.assert.deepStrictEqual(
    ["topics", "channel", "link"].map((name) => $(`dialog [name="${name}"]`)),
    [null, null, null],
  );
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Plan sprint meetings: Third sprint (2 of 2)",
  );

  // The meetings as the dialog has them, in its order: the number each has
  // for its boxes' names, what it is called there, and what its boxes say.
  const rows = () => $$("dialog .sri-sprint-meeting");
  const laid = () =>
    rows().map((row) => {
      const {at} = row.dataset;
      return [
        at,
        squashed(row.querySelector(".sri-sprint-type")),
        ...["date", "time", "title", "type", "minutes", "objectives"].map(
          (name) => $(`dialog [name="${name}-${at}"]`).value,
        ),
      ];
    });
  const drops = () =>
    rows().map((row) => {
      const drop = row.querySelector("[data-drop]");
      return [squashed(drop), drop.type, drop.hidden];
    });
  const drop = async (at) => click(rows()[at].querySelector("[data-drop]"));
  const count = () => text("dialog [type=submit]").trim();
  const add = $("dialog [data-add]");
  const said = ["Third sync", "checkpoint", "30", "A plot."];
  const as = (type) => ["Third sync", type, "30", "A plot."];

  // Each has a × that takes it out, and under the list one more can be
  // added.
  t.assert.deepStrictEqual(laid(), [
    ["0", "1. Kick-off", "2027-05-03", "09:30", ...as("kickoff")],
    ["1", "2. Checkpoint", "2027-05-10", "09:30", ...said],
    ["2", "3. Checkpoint", "2027-05-17", "09:30", ...said],
    ["3", "4. Round-off", "2027-05-24", "09:30", ...as("roundoff")],
  ]);
  t.assert.deepStrictEqual(
    drops(),
    [0, 1, 2, 3].map(() => ["×", "button", false]),
  );
  t.assert.strictEqual(
    rows()[0].querySelector("[data-drop]").getAttribute("aria-label"),
    "Take this meeting out of the sprint",
  );
  t.assert.deepStrictEqual(
    [squashed(add), add.type, add.previousElementSibling.className, add.title],
    [
      "+ Add a meeting",
      "button",
      "sri-sprint-meetings",
      "One more checkpoint, a week after the last: before the round-off, which moves a week on",
    ],
  );
  t.assert.strictEqual(count(), "Plan 4 meetings");

  // × takes a meeting out. Those left move up and are numbered anew, each
  // keeping its day and its boxes; the button says how many will be made.
  await drop(1);
  t.assert.deepStrictEqual(laid(), [
    ["0", "1. Kick-off", "2027-05-03", "09:30", ...as("kickoff")],
    ["2", "2. Checkpoint", "2027-05-17", "09:30", ...said],
    ["3", "3. Round-off", "2027-05-24", "09:30", ...as("roundoff")],
  ]);
  t.assert.strictEqual(count(), "Plan 3 meetings");

  // One is added while the last is the round-off: a checkpoint in the
  // round-off's place, on its day and at its time, and the round-off moves
  // a week on. It is called, is as long and is to bring what the first
  // step said, whatever the others were changed to since.
  fill('dialog [name="title-0"]', "Third sync: start");
  fill('dialog [name="time-3"]', "11:00");
  await click(add);
  t.assert.deepStrictEqual(laid(), [
    [
      "0",
      "1. Kick-off",
      "2027-05-03",
      "09:30",
      "Third sync: start",
      "kickoff",
      "30",
      "A plot.",
    ],
    ["2", "2. Checkpoint", "2027-05-17", "09:30", ...said],
    ["4", "3. Checkpoint", "2027-05-24", "11:00", ...said],
    ["3", "4. Round-off", "2027-05-31", "11:00", ...as("roundoff")],
  ]);
  t.assert.strictEqual(count(), "Plan 4 meetings");
  t.assert.deepStrictEqual(
    drops().map(([, , hidden]) => hidden),
    [false, false, false, false],
  );

  // What a meeting is called beside its number follows its type.
  await change('dialog [name="type-3"]', "plain");
  t.assert.deepStrictEqual(
    laid().map(([, label]) => label),
    ["1. Kick-off", "2. Checkpoint", "3. Checkpoint", "4. Meeting"],
  );
  // One is added while the last is no round-off: after it, a week after
  // its day and at its time; the last stays where it is.
  await click(add);
  t.assert.deepStrictEqual(laid().slice(3), [
    ["3", "4. Meeting", "2027-05-31", "11:00", ...as("plain")],
    ["5", "5. Checkpoint", "2027-06-07", "11:00", ...said],
  ]);
  t.assert.strictEqual(count(), "Plan 5 meetings");

  // Taken out down to one, that one's × is hidden: a sprint has a meeting.
  // Pressed all the same, it takes nothing out.
  while (rows().length > 1) {
    // eslint-disable-next-line no-await-in-loop
    await drop(0);
  }

  t.assert.deepStrictEqual(laid(), [
    ["5", "1. Checkpoint", "2027-06-07", "11:00", ...said],
  ]);
  t.assert.deepStrictEqual(drops(), [["×", "button", true]]);
  t.assert.strictEqual(count(), "Plan 1 meeting");
  await drop(0);
  t.assert.strictEqual(rows().length, 1);
  // With a second one added, each can be taken out again.
  await click(add);
  await change('dialog [name="type-6"]', "roundoff");
  fill('dialog [name="objectives-6"]', "Decide.");
  t.assert.deepStrictEqual(laid(), [
    ["5", "1. Checkpoint", "2027-06-07", "11:00", ...said],
    [
      "6",
      "2. Round-off",
      "2027-06-14",
      "11:00",
      "Third sync",
      "roundoff",
      "30",
      "Decide.",
    ],
  ]);
  t.assert.deepStrictEqual(
    drops().map(([, , hidden]) => hidden),
    [false, false],
  );
  t.assert.strictEqual(count(), "Plan 2 meetings");
  // Nothing is made by any of this.
  t.assert.strictEqual(library().plans.length, plans);

  // What is made is the meetings as they stand: these two, in this order,
  // and none of those that were taken out. The page says how many.
  await submit("dialog form");
  await until(() => library().plans.length > plans);
  t.assert.strictEqual($("dialog"), null);
  const made = library().plans.filter((one) => one.projectId === project().id);
  t.assert.deepStrictEqual(
    made.map((one) => [
      one.title,
      one.type,
      one.date,
      one.time,
      one.minutes,
      one.objectives,
    ]),
    [
      ["Third sync", "checkpoint", "2027-06-07", "11:00", 30, "A plot."],
      ["Third sync", "roundoff", "2027-06-14", "11:00", 30, "Decide."],
    ],
  );
  t.assert.strictEqual(library().plans.length, plans + 2);
  t.assert.strictEqual(new Set(made.map((one) => one.series.id)).size, 1);
  t.assert.strictEqual(
    text(".sri-status"),
    "2 meetings planned for Third sprint.",
  );
  // The planner opens no topic.
  t.assert.strictEqual(library().questions.length, topics);
});

// What a calendar would call the first meeting of the sprint planned in
// the test below.
const sprintNamed = {name: undefined};

test("a sprint's meetings are laid out from a project's page; in a project with no channel the planner makes none and nothing is posted, which it says, and an observer is in none of them", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipTakesAll;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Second sprint");
  });
  const library = () => store.read();
  const project = () => projectNamed("Second sprint");
  const [ada, noor, lena] = ["Ada Park", "Noor Haddad", "Lena Brandt"].map(
    (name) => personCalled(name),
  );
  // A project with no channel, in which Lena only looks on.
  store.act({type: "create-project", title: "Second sprint", description: ""});
  for (const name of ["Noor Haddad", "Lena Brandt"]) {
    store.act({type: "add-member", id: project().id, name});
  }

  store.act({
    type: "member-as",
    id: project().id,
    personId: lena.id,
    as: "observer",
  });
  await lookAgain();
  await openProject("Second sprint");
  const plans = library().plans.length;
  const posts = zulipRan("zulipPost").length;
  const channels = zulipRan("zulipCreateChannel").length;

  // Given up at the first step, nothing comes of it: no second step.
  await click('.sri-section [data-act="plan-sprint"]');
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Plan sprint meetings: Second sprint (1 of 2)",
  );
  await click("dialog [data-cancel]");
  await flush();
  t.assert.strictEqual($("dialog"), null);

  // Two weeks are a kick-off and a round-off, with no checkpoint between.
  await click('.sri-section [data-act="plan-sprint"]');
  t.assert.strictEqual(
    $('dialog [name="title"]').value,
    "Second sprint: sprint sync",
  );
  fill('dialog [name="weeks"]', "2");
  fill('dialog [name="date"]', "2027-04-05");
  // The project has no channel: the first step says so and how it is given
  // one, and offers to make or to link none itself.
  t.assert.strictEqual(
    text("dialog .sri-dialog-note"),
    " The project has no Zulip channel yet, so its meetings are posted nowhere: give it one with Edit on its page. ",
  );
  t.assert.strictEqual($('dialog [name="channel"]'), null);
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Plan sprint meetings: Second sprint (2 of 2)",
  );
  t.assert.strictEqual(text("dialog [type=submit]").trim(), "Plan 2 meetings");
  t.assert.match(
    text("dialog .sri-dialog-note"),
    /^ ?A kick-off, 0 checkpoints and a round-off, a week apart\./v,
  );
  t.assert.deepStrictEqual(
    $$("dialog .sri-sprint-meeting").map((row) => [
      squashed(row.querySelector(".sri-sprint-type")),
      row.querySelector('[name^="date-"]').value,
      row.querySelector('[name^="time-"]').value,
    ]),
    [
      ["1. Kick-off", "2027-04-05", "15:00"],
      ["2. Round-off", "2027-04-12", "15:00"],
    ],
  );
  // Given up at the second step, nothing is made either, and no channel.
  await click("dialog [data-cancel]");
  await flush();
  await wait(20);
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    [
      library().plans.length,
      project().channel,
      zulipRan("zulipCreateChannel").length,
    ],
    [plans, "", channels],
  );

  // Done, with the second meeting at no time yet: the meetings are made,
  // which the page says, and the observer is in neither.
  await click('.sri-section [data-act="plan-sprint"]');
  fill('dialog [name="weeks"]', "2");
  fill('dialog [name="date"]', "2027-04-05");
  await submit("dialog form");
  fill('dialog [name="time-1"]', "");
  await submit("dialog form");
  await flush();
  const made = library()
    .plans.filter((one) => one.projectId === project().id)
    .toSorted((a, b) => a.date.localeCompare(b.date));
  t.assert.deepStrictEqual(
    made.map((one) => [
      one.title,
      one.type,
      one.date,
      one.time,
      one.minutes,
      one.objectives,
      one.place,
      one.series.weeks,
      one.people.map((person) => person.personId),
    ]),
    [
      ["kickoff", "2027-04-05", "15:00"],
      ["roundoff", "2027-04-12", null],
    ].map(([type, date, time]) => [
      "Second sprint: sprint sync",
      type,
      date,
      time,
      60,
      "",
      "",
      1,
      [ada.id, noor.id],
    ]),
  );
  t.assert.strictEqual(made[0].series.id, made[1].series.id);
  // No topic was to be opened, which the page does not speak of.
  t.assert.strictEqual(library().plans.length, plans + 2);
  // (What a calendar would call the first of them, for the test after
  // this one.)
  sprintNamed.name = planName(library(), made[0]);

  // No channel is made for it by the planner, which asks for none: no
  // dialog follows, nothing is posted, and the project has no meetings
  // thread.
  await wait(20);
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(
    text(".sri-status"),
    "2 meetings planned for Second sprint.",
  );
  t.assert.deepStrictEqual(
    [
      project().channel,
      project().meetings,
      zulipRan("zulipCreateChannel").length,
      zulipRan("zulipPost").length,
    ],
    ["", "", channels, posts],
  );

  // Its channel is made from its page, where the head says that it has
  // none: which folder it goes into is asked, as whenever a channel is made
  // for a project, and it is made with everyone of the project in it, the
  // observer too.
  t.assert.match(
    text(".sri-head .sri-project-channel"),
    /No Zulip channel yet\. Create one for it/v,
  );
  await click('[data-act="create-channel"]');
  await flush();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "A Zulip channel for the project",
  );
  $('dialog [name="folder"]').value = "5";
  await submit("dialog form");
  await until(() => project().channel !== "");
  t.assert.deepStrictEqual(zulipRan("zulipCreateChannel").slice(channels), [
    [
      undefined,
      {
        name: "Second sprint",
        description: "",
        members: [11, 12, 13],
        folder: 5,
      },
    ],
  ]);
  t.assert.strictEqual(
    project().channel,
    "https://alignment-theory.zulipchat.com/#narrow/channel/97-Second-sprint",
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Made the private channel Second sprint, with 3 people in it, in the folder Reading.",
  );

  // With its channel there, the first step says where the meetings are
  // posted, the channel by its name; it asks for none.
  await lookAgain();
  await openProject("Second sprint");
  await click('.sri-section [data-act="plan-sprint"]');
  t.assert.strictEqual($('dialog [name="channel"]'), null);
  t.assert.strictEqual($('dialog [name="link"]'), null);
  t.assert.strictEqual(
    text("dialog .sri-dialog-note"),
    " Second sprint: the meetings are posted in its meetings thread. ",
  );
  await click("dialog [data-cancel]");
});

// The channel of the project that the tests from here on share.
const coordinationChannel =
  "https://alignment-theory.zulipchat.com/#narrow/channel/96-coordination-study";

test("a sprint's meetings, under the name the planner offers for them, name their project once where a calendar shows them", (t) => {
  // In the test before this one the meetings were left under the name
  // the first step offers, which is the project's name and "sprint sync".
  // Where a meeting's name stands alone, as in Google Calendar, it has its
  // project before it and what it is of its series after it.
  t.assert.strictEqual(
    sprintNamed.name,
    "Second sprint: sprint sync, kick-off 1 of 2",
  );
});

test("a to-do is somebody's, which the page asks where one is added, and is due by the next meeting unless another day is said", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(() => {
    serviceSays = service;
  });
  const project = () => projectNamed("Coordination study");
  const [ada, noor] = ["Ada Park", "Noor Haddad"].map((name) =>
    personCalled(name),
  );
  // The project of the tests from here on, with a channel in Zulip, and
  // Noor and Lena in it. It has no meeting yet.
  store.act({
    type: "create-project",
    title: "Coordination study",
    description: "",
    channel: coordinationChannel,
  });
  for (const name of ["Noor Haddad", "Lena Brandt"]) {
    store.act({type: "add-member", id: project().id, name});
  }

  await lookAgain();
  await openProject("Coordination study");
  const form = () => $('.sri-main [data-form="add-step"]');
  const asks = () => [
    form().querySelector(".sri-step-input").placeholder,
    squashed(form().querySelector(".sri-step-by")),
    form().querySelector('[name="due"]').value,
  ];
  const todos = () =>
    project().tasks.map((step) => [
      step.text,
      step.ownerId,
      step.due,
      step.planId,
    ]);

  // Whose it is, is asked among the project's people and the person
  // themself, and has to be said: with nobody chosen the form is not one
  // the browser sends. With no meeting ahead it is to be done "by" a day
  // that the person may say.
  t.assert.deepStrictEqual(asks(), ["Add a to-do", "by", ""]);
  // (The words before the day know of no next meeting, and stay as they
  // are whatever day is typed.)
  const words = () => form().querySelector(".sri-step-by-words");
  const dueBox = '.sri-main [data-form="add-step"] [name="due"]';
  t.assert.deepStrictEqual(
    [words().tagName, words().dataset.next, squashed(words())],
    ["SPAN", "", "by"],
  );
  fill(dueBox, toDay(addDays(new Date(), 4)));
  t.assert.strictEqual(squashed(words()), "by");
  fill(dueBox, "");
  t.assert.strictEqual(squashed(words()), "by");
  const whose = () => form().querySelector('select[name="owner"]');
  t.assert.deepStrictEqual(choicesOf(whose()), [
    ["", "Whose?"],
    [ada.id, "Ada Park"],
    [noor.id, "Noor Haddad"],
    [personCalled("Lena Brandt").id, "Lena Brandt"],
  ]);
  t.assert.deepStrictEqual(
    [whose().required, whose().value, whose().getAttribute("aria-label")],
    [true, "", "Whose it is to do"],
  );
  t.assert.strictEqual(form().querySelector('[name="due"]').required, false);
  fill(".sri-main .sri-step-input", "Collect the baselines");
  t.assert.strictEqual(form().checkValidity(), false);
  t.assert.strictEqual(whose().validity.valueMissing, true);
  whose().value = noor.id;
  t.assert.strictEqual(form().checkValidity(), true);
  await submit('.sri-main [data-form="add-step"]');
  t.assert.deepStrictEqual(todos(), [
    ["Collect the baselines", noor.id, null, null],
  ]);
  // The form asks afresh for the next one.
  t.assert.deepStrictEqual(
    [$(".sri-main .sri-step-input").value, whose().value],
    ["", ""],
  );
  t.assert.strictEqual(
    $(".sri-step .sri-step-owner").selectedOptions[0].textContent.trim(),
    "Noor Haddad",
  );

  // Meetings of the project: one that was held, one whose day is past and
  // that was not held, one today, one in a week and one in three weeks.
  const day = (days) => toDay(addDays(new Date(), days));
  const meeting = (title, date, wasHeld = false) => {
    const {id} = store
      .act({
        type: "plan-meeting",
        projectId: project().id,
        questionId: null,
        title,
      })
      .plans.at(-1);
    store.act({
      type: "save-plan",
      id,
      title,
      date,
      time: "10:00",
      minutes: 30,
    });
    if (wasHeld) {
      store.act({type: "plan-held", id, held: true});
    }

    return id;
  };

  const inAWeek = meeting("In a week", day(7));
  const inThree = meeting("In three weeks", day(21));
  meeting("Forgotten", day(-3));
  await lookAgain();
  // The day offered is that of the next meeting still to be held, from
  // today on, which the form says; left as it is, the to-do is due then.
  t.assert.deepStrictEqual(asks(), [
    "Add a to-do",
    "by the next meeting,",
    day(7),
  ]);
  fill(".sri-main .sri-step-input", "Write the protocol");
  whose().value = ada.id;
  await submit('.sri-main [data-form="add-step"]');
  t.assert.deepStrictEqual(todos().at(-1), [
    "Write the protocol",
    ada.id,
    day(7),
    null,
  ]);
  // Another day is said instead, or none. The words before the day follow
  // it as it is typed: they know the next meeting's day, and say "by the
  // next meeting," only while the box holds that day; with any other day,
  // or none, they say "by", and with the meeting's day again what they
  // said at first.
  t.assert.deepStrictEqual(
    [words().dataset.next, squashed(words()), $(dueBox).value],
    [day(7), "by the next meeting,", day(7)],
  );
  fill(dueBox, day(8));
  t.assert.deepStrictEqual(asks(), ["Add a to-do", "by", day(8)]);
  fill(dueBox, "");
  t.assert.deepStrictEqual(asks(), ["Add a to-do", "by", ""]);
  fill(dueBox, day(7));
  t.assert.deepStrictEqual(asks(), [
    "Add a to-do",
    "by the next meeting,",
    day(7),
  ]);
  // (What is typed elsewhere in the form does not change them.)
  fill(".sri-main .sri-step-input", "Book the cluster");
  t.assert.strictEqual(squashed(words()), "by the next meeting,");
  whose().value = noor.id;
  fill(dueBox, day(2));
  t.assert.strictEqual(squashed(words()), "by");
  await submit('.sri-main [data-form="add-step"]');
  t.assert.deepStrictEqual(todos().at(-1), [
    "Book the cluster",
    noor.id,
    day(2),
    null,
  ]);
  // The form asks afresh for the next one, by the next meeting again.
  t.assert.deepStrictEqual(asks(), [
    "Add a to-do",
    "by the next meeting,",
    day(7),
  ]);
  // A meeting today is the next one; one that was held today is not.
  const today = meeting("Today", day(0));
  await lookAgain();
  t.assert.deepStrictEqual(asks(), [
    "Add a to-do",
    "by the next meeting,",
    day(0),
  ]);
  store.act({type: "plan-held", id: today, held: true});
  await lookAgain();
  t.assert.strictEqual(asks()[2], day(7));

  // On a meeting's page a to-do comes out of that meeting, and is due by
  // the project's next meeting after it: this one is of no series.
  await click(`.sri-plans [data-act="show-plan"][data-id="${inAWeek}"]`);
  t.assert.strictEqual(text(".sri-title"), "In a week");
  t.assert.deepStrictEqual(asks(), [
    "Add a to-do that comes out of this meeting",
    "by the next meeting,",
    day(21),
  ]);
  // (There too the words follow the day that is typed.)
  fill(dueBox, day(9));
  t.assert.strictEqual(squashed(words()), "by");
  fill(dueBox, day(21));
  t.assert.strictEqual(squashed(words()), "by the next meeting,");
  t.assert.strictEqual(whose().required, true);
  fill(".sri-main .sri-step-input", "Report the baselines");
  whose().value = noor.id;
  await submit('.sri-main [data-form="add-step"]');
  t.assert.deepStrictEqual(todos().at(-1), [
    "Report the baselines",
    noor.id,
    day(21),
    inAWeek,
  ]);
  // After the last one no meeting follows: no day is offered.
  await click('.sri-lede [data-act="show-project"]');
  await click(`.sri-plans [data-act="show-plan"][data-id="${inThree}"]`);
  t.assert.deepStrictEqual(asks(), [
    "Add a to-do that comes out of this meeting",
    "by",
    "",
  ]);

  // A meeting of a series proposes the day of the next of its series,
  // whatever else the project has before that.
  store.act({type: "plan-repeat", id: inThree, weeks: 2, count: 2});
  meeting("Between", day(25));
  await lookAgain();
  t.assert.strictEqual(text(".sri-title"), "In three weeks");
  t.assert.deepStrictEqual(asks(), [
    "Add a to-do that comes out of this meeting",
    "by the next meeting,",
    day(35),
  ]);
});

test("a to-do that is nobody's says that it is unclaimed, marked where whose it is, is chosen, until someone is", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(() => {
    serviceSays = service;
  });
  const project = () => projectNamed("Coordination study");
  const noor = personCalled("Noor Haddad");
  const words = "Find a second reader";
  const step = () => project().tasks.find((one) => one.text === words);
  t.after(async () => {
    if (step()) {
      store.act({type: "delete-task", projectId: project().id, id: step().id});
    }

    await lookAgain();
  });
  // The form of the page asks whose a to-do is. One that an agent adds, or
  // that Muse proposes, can be nobody's: it is added as theirs are, by the
  // library, with nobody said.
  store.act({
    type: "add-task",
    projectId: project().id,
    text: words,
    ownerId: null,
  });
  t.assert.strictEqual(step().ownerId, null);
  await lookAgain();
  await openProject("Coordination study");
  const box = (of) => stepIn(".sri-main", of).querySelector(".sri-step-owner");
  // Of the box that says whose a to-do is: whether it is marked, what it
  // shows, what it says of itself, and what its first choice is called.
  const shown = (of) => [
    box(of).classList.contains("sri-step-unclaimed"),
    box(of).selectedOptions[0].textContent.trim(),
    box(of).value,
    box(of).title,
    box(of).options[0].textContent.trim(),
  ];
  const unclaimed = [
    true,
    "Unclaimed",
    "",
    "Nobody has claimed this yet: choose whose it is",
    "Unclaimed",
  ];
  const noors = [
    false,
    "Noor Haddad",
    noor.id,
    "Whose this is to do",
    "Unclaimed",
  ];
  t.assert.deepStrictEqual(shown(words), unclaimed);
  // One that is somebody's is not marked: of the project's to-dos, the one
  // that is nobody's alone is.
  t.assert.deepStrictEqual(shown("Collect the baselines"), noors);
  t.assert.deepStrictEqual(
    $$(".sri-main .sri-step")
      .filter((row) =>
        row
          .querySelector(".sri-step-owner")
          .classList.contains("sri-step-unclaimed"),
      )
      .map((row) => row.querySelector(".sri-step-text").textContent),
    [words],
  );
  t.assert.deepStrictEqual(
    project()
      .tasks.filter((one) => one.ownerId === null)
      .map((one) => one.text),
    [words],
  );

  // Someone is chosen: it is theirs, and marked no more.
  await setIn(stepIn(".sri-main", words), ".sri-step-owner", noor.id);
  t.assert.strictEqual(step().ownerId, noor.id);
  t.assert.deepStrictEqual(shown(words), noors);
  t.assert.strictEqual($(".sri-main .sri-step-unclaimed"), null);
  // Given back, it is unclaimed again, and says so again.
  await setIn(stepIn(".sri-main", words), ".sri-step-owner", "");
  t.assert.strictEqual(step().ownerId, null);
  t.assert.deepStrictEqual(shown(words), unclaimed);
});

test("what someone is in a project is one of four: its manager, its scientific lead, of whom there is one, a member or an observer", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(() => {
    serviceSays = service;
  });
  const project = () => projectNamed("Coordination study");
  const [ada, noor, lena] = ["Ada Park", "Noor Haddad", "Lena Brandt"].map(
    (name) => personCalled(name),
  );
  await openProject("Coordination study");
  const seat = (person) => $(`.sri-member-role[data-id="${person.id}"]`);
  const seats = () => [ada, noor, lena].map((person) => seat(person).value);
  const kept = () =>
    project().members.map((one) => [
      store.read().people.find((person) => person.id === one.personId).name,
      one.role,
      one.as,
    ]);
  // The four are offered for everyone, under what each is called.
  t.assert.strictEqual(seat(noor).dataset.change, "member-role");
  t.assert.deepStrictEqual(choicesOf(seat(noor)), [
    ["manager", "Manager"],
    ["lead", "Scientific lead"],
    ["member", "Member"],
    ["observer", "Observer"],
  ]);
  t.assert.strictEqual(
    seat(noor).getAttribute("aria-label"),
    "What Noor Haddad is in this project",
  );
  t.assert.deepStrictEqual(seats(), ["manager", "member", "member"]);

  // A scientific lead is a member who is that as well.
  await change(`.sri-member-role[data-id="${noor.id}"]`, "lead");
  t.assert.deepStrictEqual(kept(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "lead"],
    ["Lena Brandt", "member", ""],
  ]);
  t.assert.deepStrictEqual(seats(), ["manager", "lead", "member"]);
  // There is one: with someone else made the lead, whoever was is a member
  // again, which the page shows at once.
  await change(`.sri-member-role[data-id="${lena.id}"]`, "lead");
  t.assert.deepStrictEqual(kept(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Lena Brandt", "member", "lead"],
  ]);
  t.assert.deepStrictEqual(seats(), ["manager", "member", "lead"]);
  // An observer is a member who only looks on; that takes nothing from
  // the lead.
  await change(`.sri-member-role[data-id="${noor.id}"]`, "observer");
  t.assert.deepStrictEqual(kept(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "observer"],
    ["Lena Brandt", "member", "lead"],
  ]);
  t.assert.deepStrictEqual(seats(), ["manager", "observer", "lead"]);
  // A manager is that and nothing beside it: the lead made the manager, the
  // project has no lead. And a project has one manager: Ada, who was that,
  // is a member from then on.
  await change(`.sri-member-role[data-id="${lena.id}"]`, "manager");
  const appointed = [
    ["Ada Park", "member", ""],
    ["Noor Haddad", "member", "observer"],
    ["Lena Brandt", "owner", ""],
  ];
  t.assert.deepStrictEqual(kept(), appointed);
  t.assert.deepStrictEqual(seats(), ["member", "observer", "manager"]);
  // The manager is made nothing else where she stands, the lead no more
  // than a member or an observer: the page says how a manager is changed,
  // her box is put back, and she is the manager still.
  for (const other of ["lead", "member", "observer"]) {
    // eslint-disable-next-line no-await-in-loop
    await change(`.sri-member-role[data-id="${lena.id}"]`, other);
    t.assert.strictEqual(text(".sri-status"), sriOneManager);
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      true,
    );
    t.assert.deepStrictEqual(kept(), appointed);
    t.assert.deepStrictEqual(seats(), ["member", "observer", "manager"]);
  }

  // Someone who is the lead stays the lead when someone else is appointed
  // the manager: Ada, made the lead, and then the manager again, which
  // makes Lena a member and leaves the project without a lead.
  await change(`.sri-member-role[data-id="${ada.id}"]`, "lead");
  t.assert.deepStrictEqual(kept(), [
    ["Ada Park", "member", "lead"],
    ["Noor Haddad", "member", "observer"],
    ["Lena Brandt", "owner", ""],
  ]);
  await change(`.sri-member-role[data-id="${ada.id}"]`, "manager");
  t.assert.deepStrictEqual(kept(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", "observer"],
    ["Lena Brandt", "member", ""],
  ]);
  t.assert.deepStrictEqual(seats(), ["manager", "observer", "member"]);
  t.assert.strictEqual(text(".sri-status"), "Saved.");
  // And everyone a plain member again, as the tests after this one find
  // them.
  await change(`.sri-member-role[data-id="${noor.id}"]`, "member");
  t.assert.deepStrictEqual(kept(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Lena Brandt", "member", ""],
  ]);
  t.assert.deepStrictEqual(seats(), ["manager", "member", "member"]);
  // A project from before a project had one manager may have several. One
  // of them is made something else where they stand, which is how it comes
  // to have one; that one then stays the manager like any other.
  store.change((draft) => {
    draft.projects
      .find((one) => one.id === project().id)
      .members.find((one) => one.personId === lena.id).role = "owner";
  });
  await lookAgain();
  await openProject("Coordination study");
  t.assert.deepStrictEqual(seats(), ["manager", "member", "manager"]);
  await change(`.sri-member-role[data-id="${lena.id}"]`, "member");
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    ["Saved.", false],
  );
  t.assert.deepStrictEqual(kept(), [
    ["Ada Park", "owner", ""],
    ["Noor Haddad", "member", ""],
    ["Lena Brandt", "member", ""],
  ]);
  await change(`.sri-member-role[data-id="${ada.id}"]`, "member");
  t.assert.strictEqual(text(".sri-status"), sriOneManager);
  t.assert.deepStrictEqual(seats(), ["manager", "member", "member"]);
  t.assert.deepStrictEqual(kept()[0], ["Ada Park", "owner", ""]);
  // The words under the list call the one who lets people in a manager.
  t.assert.match(
    text(".sri-members-note"),
    /The same people are in coordination study: whoever a manager puts in one is put in the other/v,
  );
  t.assert.doesNotMatch(text(".sri-members"), /Owner/v);
});

// What an observer was told who tried to give the project another name, in
// the test below.
const observerRenaming = {said: undefined};

test("an observer reads a project and changes nothing in it: its page says so, and what is tried there is refused and changes nothing", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  const project = () => projectNamed("Coordination study");
  const {id} = project();
  const members = structuredClone(project().members);
  // A meeting of the project, planned while Ada is its manager still.
  const meeting = store
    .act({
      type: "plan-meeting",
      projectId: id,
      questionId: null,
      title: "Observed sync",
    })
    .plans.at(-1).id;
  t.after(async () => {
    serviceSays = service;
    $("dialog")?.close();
    // As it was: Ada its manager, the others its members, and no such
    // meeting.
    store.change((draft) => {
      draft.projects.find((one) => one.id === id).members = members;
      draft.plans = draft.plans.filter((one) => one.id !== meeting);
    });
    await lookAgain();
  });
  const [ada, lena] = ["Ada Park", "Lena Brandt"].map((name) =>
    personCalled(name),
  );
  t.assert.strictEqual(store.read().me, ada.id);
  await openProject("Coordination study");
  // Its manager and its members are told nothing of the kind.
  t.assert.strictEqual($(".sri-observer-line"), null);

  // Lena is appointed the manager, and makes Ada, a member from then on,
  // an observer. (That arrives from Lena's computer; here it is written
  // into the library as what arrives is.)
  store.change((draft) => {
    for (const one of draft.projects.find((each) => each.id === id).members) {
      one.role = one.personId === lena.id ? "owner" : "member";
      one.as = one.personId === ada.id ? "observer" : "";
    }
  });
  await lookAgain();
  await openProject("Coordination study");
  t.assert.strictEqual(
    $(`.sri-member-role[data-id="${ada.id}"]`).value,
    "observer",
  );
  t.assert.deepStrictEqual(
    [
      $(".sri-observer-line").tagName,
      squashed($(".sri-observer-line")),
      // (It stands in the page's head, under the project's name.)
      $(".sri-observer-line").parentElement.className,
    ],
    [
      "P",
      "You are an observer of this project: you read it, and change nothing in it.",
      "sri-head-text",
    ],
  );

  // Whatever she tries in it, the library refuses, the page says why, and
  // nothing is changed: not in the project and nowhere else.
  const refusal =
    "You are an observer of Coordination study: an observer reads a project and changes nothing in it.";
  // (When a project's page was last looked at is no change to what the
  // project holds, and is the one thing that looking around here notes.)
  const held = () => {
    const now = store.read();
    return JSON.stringify({
      ...now,
      projects: now.projects.map(({openedAt: _, ...one}) => one),
    });
  };

  const before = held();
  const refused = (what) => {
    t.assert.strictEqual(text(".sri-status"), refusal, what);
    t.assert.strictEqual(
      $(".sri-status").classList.contains("sri-error"),
      true,
      what,
    );
    t.assert.strictEqual(held(), before, what);
    $(".sri-status").textContent = "";
  };

  // A to-do.
  fill(".sri-step-input", "Not hers to add");
  await submit('[data-form="add-step"]');
  refused("a to-do");
  // A topic.
  fill(".sri-ask-input", "Not hers to ask");
  await submit('[data-form="ask"]');
  refused("a topic");
  // A meeting.
  await click('.sri-section [data-act="plan-meeting"]');
  refused("a meeting");
  t.assert.strictEqual(text(".sri-title"), " Coordination study ");
  // A meeting of it posted in its channel: said before anything goes to
  // Zulip, where the library would refuse to note that it went.
  const zulip = zulipAsked.length;
  await click(`.sri-plans [data-act="show-plan"][data-id="${meeting}"]`);
  t.assert.strictEqual(text(".sri-title"), "Observed sync");
  await click('[data-act="plan-post"]');
  await flush();
  refused("a meeting posted");
  t.assert.deepStrictEqual(
    zulipAsked
      .slice(zulip)
      .map(([, script]) => ran(script).name)
      .filter((name) => name === "zulipPost" || name === "zulipUpload"),
    [],
  );
  await click('.sri-lede [data-act="show-project"]');
  t.assert.strictEqual(text(".sri-title"), " Coordination study ");
  // An artifact: nothing is copied into the library either.
  const files = await fs.readdir(path.join(store.where(), "papers"));
  await click('[data-act="upload"]');
  await until(() => text(".sri-status") !== "");
  refused("an artifact");
  t.assert.deepStrictEqual(
    await fs.readdir(path.join(store.where(), "papers")),
    files,
  );
  // What someone else is in it.
  await change(`.sri-member-role[data-id="${lena.id}"]`, "lead");
  t.assert.strictEqual(text(".sri-status"), sriOneManager);
  $(".sri-status").textContent = "";
  const noor = personCalled("Noor Haddad");
  await change(`.sri-member-role[data-id="${noor.id}"]`, "lead");
  refused("what someone is in it");
  // Its name and what it is about.
  await click('[data-act="edit-project"]');
  fill('dialog [name="title"]', "Coordination study, renamed");
  await submit("dialog form");
  // (Which name the refusal calls the project by is held against what it
  // should be in the test after this one, so that this one goes on.)
  observerRenaming.said = text("dialog .sri-dialog-error");
  t.assert.match(
    observerRenaming.said,
    /^You are an observer of Coordination study.*: an observer reads a project and changes nothing in it\.$/v,
  );
  t.assert.strictEqual(held(), before);
  await click("dialog [data-cancel]");

  // A project she does not observe is hers to change as before.
  await openProject("Attention study");
  const steps = projectNamed("Attention study").tasks.length;
  fill(".sri-step-input", "Hers to add");
  await submit('[data-form="add-step"]');
  t.assert.strictEqual(projectNamed("Attention study").tasks.length, steps + 1);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual($(".sri-observer-line"), null);
  await click($$('[data-act="delete-step"]').at(-1));
  t.assert.strictEqual(projectNamed("Attention study").tasks.length, steps);

  // And she takes herself out of the one she observes, which is hers to
  // do: the others stay in it.
  await openProject("Coordination study");
  await click(`.sri-member [data-act="drop-member"][data-id="${ada.id}"]`);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.deepStrictEqual(
    project().members.map((one) => [one.personId, one.role, one.as]),
    members
      .filter((one) => one.personId !== ada.id)
      .map((one) => [
        one.personId,
        one.personId === lena.id ? "owner" : "member",
        "",
      ]),
  );
});

test("an observer who tries to give a project another name is told so under the name the project has, not the one it was not given", (t) => {
  t.assert.strictEqual(
    observerRenaming.said,
    "You are an observer of Coordination study: an observer reads a project and changes nothing in it.",
  );
});

// The conversation a link leads to, by its name.
const topicOf = (link) =>
  decodeURIComponent(
    /\/topic\/(?<topic>[^\/]*)/v
      .exec(link)
      .groups.topic.replaceAll(/\.(?=[\dA-F]{2})/gv, "%"),
  );
// A topic of the library by its words, and its page, opened from Topics.
const topicCalled = (words) =>
  store.read().questions.find((one) => one.text === words);
const openTopic = async (words) => {
  await click('.sri-nav-item[data-go="questions"]');
  await click(
    `.sri-question [data-act="show-question"][data-id="${topicCalled(words).id}"]`,
  );
  await flush();
};

test("a topic is a conversation in Zulip: opened in a project that has a channel it gets its thread there by itself, and otherwise on request, or not at all", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipTakesAll;
  t.after(() => {
    zulipSays = () => undefined;
    serviceSays = service;
  });
  const project = () => projectNamed("Coordination study");
  const posts = () => zulipRan("zulipPost").length;
  const refused = "Not authorized for this channel";

  // On a project's page the section is the project's topics, and one is
  // opened there with a few words.
  await openProject("Coordination study");
  const headings = $$(".sri-main h2.sri-heading").map(
    (heading) => heading.textContent,
  );
  t.assert.ok(headings.includes("Topics"));
  t.assert.ok(headings.includes("To-dos"));
  t.assert.ok(!headings.includes("Questions"));
  t.assert.ok(!headings.includes("Next steps"));
  t.assert.deepStrictEqual(
    [
      $(".sri-ask-input").placeholder,
      $(".sri-ask-input").getAttribute("aria-label"),
      squashed($('[data-form="ask"] button')),
    ],
    ["Open a topic of this project", "New topic", "Add"],
  );

  // Added, it names no thread: the app makes one in the project's channel,
  // named after it, which says what it is and who opened it, and the topic
  // links to it.
  let before = posts();
  fill(".sri-ask-input", "How wide should the probe be?");
  await submit('[data-form="ask"]');
  await until(
    () => topicCalled("How wide should the probe be?").threads.length,
  );
  // The page says that it was added, and goes on saying so once its
  // thread has been made behind it.
  t.assert.strictEqual(text(".sri-status"), "Topic added.");
  t.assert.deepStrictEqual(postsSince(before), [
    [
      96,
      "How wide should the probe be?",
      "**How wide should the probe be?**\nA topic of Coordination study, opened in Central Command by Ada Park.",
    ],
  ]);
  const wide = topicCalled("How wide should the probe be?");
  t.assert.deepStrictEqual(
    [wide.projectId, wide.detail, wide.threads],
    [
      project().id,
      "",
      [
        `${coordinationChannel}/topic/How.20wide.20should.20the.20probe.20be.3F/near/${postedAs}`,
      ],
    ],
  );
  // Where it stands on the project's page it leads to its thread.
  await lookAgain();
  t.assert.deepStrictEqual(
    $$(".sri-question")
      .filter(
        (one) =>
          one.querySelector(".sri-question-text").textContent ===
          "How wide should the probe be?",
      )
      .map((one) => [
        squashed(one.querySelector('[data-act="open-thread"]')),
        one.querySelector('[data-act="open-thread"]').dataset.id,
      ]),
    [["coordination study › How wide should the probe be?", wide.threads[0]]],
  );

  // A thread's name is no longer than Zulip takes: the topic's words, cut
  // to sixty letters. The message has all of them.
  const long =
    "Which of the many layers of the residual stream carries the feature we are after, and how do we tell?";
  before = posts();
  fill(".sri-ask-input", long);
  await submit('[data-form="ask"]');
  await until(() => topicCalled(long).threads.length);
  t.assert.deepStrictEqual(postsSince(before), [
    [
      96,
      "Which of the many layers of the residual stream carries the",
      `**${long}**\nA topic of Coordination study, opened in Central Command by Ada Park.`,
    ],
  ]);
  t.assert.strictEqual(
    topicOf(topicCalled(long).threads[0]),
    "Which of the many layers of the residual stream carries the",
  );

  // Where Zulip does not take it, or no Zulip page is open, the topic is
  // added all the same, with no thread, and nothing is said of that.
  zulipSays = (script) =>
    ran(script).name === "zulipPost" ? {ok: false, error: refused} : undefined;
  before = posts();
  fill(".sri-ask-input", "Refused at first");
  await submit('[data-form="ask"]');
  await flush();
  t.assert.strictEqual(posts(), before + 1);
  t.assert.deepStrictEqual(topicCalled("Refused at first").threads, []);
  t.assert.strictEqual(text(".sri-status"), "Topic added.");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  zulipSays = () => undefined;
  fill(".sri-ask-input", "With no Zulip page");
  await submit('[data-form="ask"]');
  await flush();
  t.assert.deepStrictEqual(topicCalled("With no Zulip page").threads, []);
  t.assert.strictEqual(text(".sri-status"), "Topic added.");

  // Such a topic's page says that it has no thread yet, and makes one on
  // request, saying why not where it cannot.
  await openTopic("Refused at first");
  t.assert.strictEqual(
    squashed($('[data-act="topic-thread"]').closest(".sri-block")),
    "Zulip threads None yet. Open one in its project's channel",
  );
  before = posts();
  await click('[data-act="topic-thread"]');
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    [
      "No thread made. Open the organization in the Zulip tab and sign in there.",
      true,
    ],
  );
  zulipSays = (script) =>
    ran(script).name === "zulipPost" ? {ok: false, error: refused} : undefined;
  await click('[data-act="topic-thread"]');
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    [`No thread made. ${refused}`, true],
  );
  t.assert.deepStrictEqual(topicCalled("Refused at first").threads, []);
  t.assert.strictEqual(posts(), before + 2);
  zulipSays = zulipTakesAll;
  await click('[data-act="topic-thread"]');
  await until(() => topicCalled("Refused at first").threads.length);
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    ["Its thread is made in coordination study.", false],
  );
  t.assert.deepStrictEqual(topicCalled("Refused at first").threads, [
    `${coordinationChannel}/topic/Refused.20at.20first/near/${postedAs}`,
  ]);
  // The page has the thread now, in place of the way to make one.
  t.assert.strictEqual($('[data-act="topic-thread"]'), null);
  t.assert.deepStrictEqual(
    $$(".sri-threads [data-act='open-thread']").map((link) => [
      squashed(link),
      link.dataset.id,
    ]),
    [
      [
        "coordination study › Refused at first",
        topicCalled("Refused at first").threads[0],
      ],
    ],
  );

  // A topic that has a statement starts its thread with that, in place of
  // the line that says where it was opened.
  store.act({
    type: "ask",
    text: "With a statement",
    detail: "  Known: nothing yet.\nTried: asking around.\n",
    projectId: project().id,
    askedBy: "",
    threads: [],
    askedOn: null,
  });
  await lookAgain();
  await openTopic("With a statement");
  before = posts();
  await click('[data-act="topic-thread"]');
  await until(() => topicCalled("With a statement").threads.length);
  t.assert.deepStrictEqual(postsSince(before), [
    [
      96,
      "With a statement",
      "**With a statement**\nKnown: nothing yet.\nTried: asking around.",
    ],
  ]);

  // In a project that has no channel nothing is asked of Zulip when a
  // topic is opened, and its page says what a thread would take.
  await openProject("Attention study");
  t.assert.strictEqual(projectNamed("Attention study").channel, "");
  before = posts();
  fill(".sri-ask-input", "With nowhere to go");
  await submit('[data-form="ask"]');
  await flush();
  t.assert.strictEqual(text(".sri-status"), "Topic added.");
  t.assert.deepStrictEqual(
    [
      topicCalled("With nowhere to go").projectId,
      topicCalled("With nowhere to go").threads,
      posts(),
    ],
    [projectNamed("Attention study").id, [], before],
  );
  await openTopic("With nowhere to go");
  await click('[data-act="topic-thread"]');
  t.assert.deepStrictEqual(
    [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
    [
      "A topic's thread is made in its project's Zulip channel: give the topic a project that has one.",
      true,
    ],
  );
  t.assert.strictEqual(posts(), before);

  // Nor for a topic of no project, opened on the page of all topics.
  await click('.sri-nav-item[data-go="questions"]');
  t.assert.strictEqual(text(".sri-title"), "Topics");
  t.assert.deepStrictEqual(
    [$(".sri-ask-input").placeholder, squashed($('[data-form="ask"] button'))],
    ["Open a topic", "Add"],
  );
  t.assert.strictEqual(
    squashed($('.sri-head-actions [data-act="bundle"]')),
    "Bundle open topics",
  );
  fill(".sri-ask-input", "Of no project");
  await submit('[data-form="ask"]');
  await flush();
  t.assert.strictEqual(text(".sri-status"), "Topic added.");
  t.assert.deepStrictEqual(
    [
      topicCalled("Of no project").projectId,
      topicCalled("Of no project").threads,
      posts(),
    ],
    [null, [], before],
  );
  for (const words of ["With nowhere to go", "Of no project"]) {
    store.act({type: "delete-question", id: topicCalled(words).id});
  }

  await lookAgain();
});

test("a project's meetings are posted in one conversation of its channel: it is made with the first meeting planned, or named with Edit, and a meeting posted goes into it under its name", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipTakesAll;
  t.after(() => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
  });
  const library = () => store.read();
  const project = () => projectNamed("Coordination study");
  const posts = () => zulipRan("zulipPost").length;
  const welcome =
    "**The meetings of Coordination study** are posted in this thread from Central Command: each as it is planned, and what it came to once it was held.";

  // The project has meetings, which were not planned on the page, and
  // names no thread for them yet: behind the "!" in its head, which stays
  // pressed for this test, its page says where it is discussed and no more.
  await openProject("Coordination study");
  t.assert.strictEqual(project().meetings, "");
  t.assert.strictEqual($(".sri-project-channel"), null);
  await showInfo();
  t.assert.strictEqual(
    squashed($(".sri-project-info .sri-project-channel")),
    "coordination study",
  );

  // A meeting planned there: the thread is made at once, named Meetings,
  // with a message that says what it is for, and the project names it.
  let before = posts();
  const plans = library().plans.length;
  await click('.sri-section [data-act="plan-meeting"]');
  await until(() => project().meetings !== "");
  t.assert.strictEqual(library().plans.length, plans + 1);
  const first = library().plans.at(-1);
  t.assert.strictEqual(text(".sri-title"), first.title);
  t.assert.deepStrictEqual(postsSince(before), [[96, "Meetings", welcome]]);
  const thread = `${coordinationChannel}/topic/Meetings/near/${postedAs}`;
  t.assert.strictEqual(project().meetings, thread);
  // The meeting itself is not posted by that, which its page says, with
  // where it would go.
  t.assert.strictEqual(first.thread, "");
  await lookAgain();
  t.assert.strictEqual(
    squashed($('[data-act="plan-post"]')),
    "Post in the project's meetings thread",
  );
  t.assert.match(
    $('[data-act="plan-post"]').title,
    /in the one thread of the project's Zulip channel that its meetings are posted in/v,
  );
  t.assert.strictEqual(
    squashed($(".sri-plan-thread")),
    "The meetings thread: coordination study › Meetings",
  );
  t.assert.strictEqual(
    $(".sri-plan-thread [data-act='open-thread']").dataset.id,
    thread,
  );

  // Posted, it is one message there, which begins with its name.
  before = posts();
  await click('[data-act="plan-post"]');
  await until(
    () => library().plans.find((one) => one.id === first.id).thread !== "",
  );
  t.assert.strictEqual(posts(), before + 1);
  t.assert.deepStrictEqual(
    postsSince(before).map(([channel, topic, content]) => [
      channel,
      topic,
      content.split("\n")[0],
    ]),
    [[96, "Meetings", `**${first.title}**`]],
  );
  t.assert.strictEqual(
    library().plans.find((one) => one.id === first.id).thread,
    `${coordinationChannel}/topic/Meetings/near/${postedAs}`,
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "Posted in coordination study › Meetings.",
  );
  t.assert.strictEqual(
    squashed($(".sri-plan-thread")),
    "In the meetings thread: coordination study › Meetings",
  );

  // The project's page says where its meetings are posted. Another meeting
  // planned there makes no second thread.
  await click('.sri-lede [data-act="show-project"]');
  t.assert.match(
    squashed($(".sri-project-info .sri-project-channel")),
    /^coordination study ?; its meetings are posted in coordination study › Meetings$/v,
  );
  before = posts();
  await click('.sri-section [data-act="plan-meeting"]');
  await flush();
  const second = library().plans.at(-1);
  t.assert.notStrictEqual(second.id, first.id);
  t.assert.deepStrictEqual([posts(), project().meetings], [before, thread]);

  // With Edit on the project's page another conversation is named. No
  // link is pasted: the one it has is what is chosen, and another is found
  // by its channel and then among that channel's conversations, which
  // Zulip is asked for when the channel is chosen.
  conversationsIn.set(96, ["Sprint meetings", "Meetings"]);
  t.after(() => {
    conversationsIn.delete(96);
  });
  await click('.sri-lede [data-act="show-project"]');
  await click('[data-act="edit-project"]');
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "Edit project");
  t.assert.strictEqual($('dialog [name="meetings"]').tagName, "SELECT");
  t.assert.strictEqual($('dialog [name="meetings"]').value, thread);
  t.assert.deepStrictEqual(offeredBy($('dialog [name="meetings"]')), [
    ["", "None"],
    [thread, "coordination study › Meetings"],
  ]);
  t.assert.match(
    squashed($('dialog [name="meetings"]').closest(".sri-field")),
    /^Its meetings thread: the one conversation of the channel that its meetings are posted in\. With none chosen, one named Meetings is made with the first meeting /v,
  );
  // Its channel is the one chosen among the person's, and a new channel is
  // not among the choices.
  t.assert.deepStrictEqual(
    [
      $('dialog [name="channel"]').value,
      [...$('dialog [name="channel"]').options].some(
        (option) => option.value === "make",
      ),
    ],
    [coordinationChannel, false],
  );
  // (Who is in it, its topics and its sprint are not asked of a project
  // that is there.)
  t.assert.strictEqual($("dialog [data-person-input]"), null);
  t.assert.strictEqual($("dialog [data-topic-input]"), null);
  t.assert.strictEqual($('dialog [name="planSprint"]'), null);
  const named = `${coordinationChannel}/topic/Sprint.20meetings`;
  const topicsAsked = zulipRan("zulipTopics").length;
  await change("dialog [data-pick-channel]", "96");
  t.assert.deepStrictEqual(zulipRan("zulipTopics").slice(topicsAsked), [
    [zulipHome, 96],
  ]);
  // The thread it has stays chosen while another is looked for, as the
  // first thing offered; "None" gives it up.
  t.assert.deepStrictEqual(offeredBy($('dialog [name="meetings"]')), [
    [thread, "Keep coordination study › Meetings"],
    ["", "None"],
    [named, "Sprint meetings"],
    [`${coordinationChannel}/topic/Meetings`, "Meetings"],
  ]);
  t.assert.strictEqual($('dialog [name="meetings"]').value, thread);
  t.assert.strictEqual(project().meetings, thread);
  // Nothing but a conversation is taken for the thread: were the box to
  // hold a link to something else (nothing the person can choose does),
  // nothing is saved, and the dialog says why.
  for (const link of [
    "https://wiki.example.org/meetings",
    coordinationChannel,
  ]) {
    const stray = document.createElement("option");
    stray.value = link;
    $('dialog [name="meetings"]').append(stray);
    // eslint-disable-next-line no-await-in-loop
    await change('dialog [name="meetings"]', link);
    // eslint-disable-next-line no-await-in-loop
    await submit("dialog form");
    t.assert.strictEqual(
      text("dialog .sri-dialog-error"),
      "The meetings thread must be one conversation of a Zulip channel.",
      link,
    );
    stray.remove();
  }

  t.assert.strictEqual(project().meetings, thread);
  await change('dialog [name="meetings"]', named);
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(project().meetings, named);
  t.assert.match(
    squashed($(".sri-project-info .sri-project-channel")),
    /its meetings are posted in coordination study › Sprint meetings$/v,
  );
  // A meeting not posted yet goes there; the one posted before stays in
  // the thread it is in.
  await click(`.sri-plans [data-act="show-plan"][data-id="${second.id}"]`);
  before = posts();
  await click('[data-act="plan-post"]');
  await until(
    () => library().plans.find((one) => one.id === second.id).thread !== "",
  );
  t.assert.deepStrictEqual(
    postsSince(before).map(([channel, topic]) => [channel, topic]),
    [[96, "Sprint meetings"]],
  );
  await click('.sri-lede [data-act="show-project"]');
  await click(`.sri-plans [data-act="show-plan"][data-id="${first.id}"]`);
  before = posts();
  const was = library().plans.find((one) => one.id === first.id).thread;
  await click('[data-act="plan-post"]');
  await until(
    () => library().plans.find((one) => one.id === first.id).thread !== was,
  );
  t.assert.deepStrictEqual(
    postsSince(before).map(([channel, topic]) => [channel, topic]),
    [[96, "Meetings"]],
  );

  // With none chosen in Edit, the project names none again, and the next
  // meeting posted makes one: both are the meetings of this test, which go
  // again.
  await click('.sri-lede [data-act="show-project"]');
  await click('[data-act="edit-project"]');
  t.assert.deepStrictEqual(offeredBy($('dialog [name="meetings"]')), [
    ["", "None"],
    [named, "coordination study › Sprint meetings"],
  ]);
  await change('dialog [name="meetings"]', "");
  await submit("dialog form");
  t.assert.strictEqual(project().meetings, "");
  t.assert.strictEqual(
    squashed($(".sri-project-info .sri-project-channel")),
    "coordination study",
  );
  await showInfo(false);
  for (const one of [first, second]) {
    store.act({type: "delete-plan", id: one.id});
  }

  await lookAgain();
});

test("what a person's agent left owed while no app of theirs was open, the app does at its next bringing up to date", async (t) => {
  const service = serviceSays;
  serviceSays = asAda;
  zulipSays = zulipTakesAll;
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "sri-ui-agent-"));
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    overlay.refusePosts = undefined;
    await fs.rm(home, {recursive: true, force: true});
  });
  // The round is asked for from the project's own page.
  const sync = async () => {
    await openProject("Coordination study");
    // (The way to it is where the page says where the project is kept.)
    await showInfo();
    await click('[data-act="sync-shared"]');
    await flush();
    await flush();
    await showInfo(false);
  };

  const project = () => projectNamed("Coordination study");
  const posts = () => zulipRan("zulipPost").length;
  // The project is on the service, where Ada's agent works in it with the
  // tool, signed in as her, from somewhere else.
  await sync();
  await until(() => project().shared);
  const agent = "Claude in a test";
  await fs.writeFile(
    path.join(home, "session.json"),
    JSON.stringify({
      service: "https://service.invalid",
      token: "t",
      user_id: 11,
      agent,
    }),
  );
  const sri = async (...words) =>
    runSri(words, {
      home,
      environ: {},
      async sleep() {},
      async request(method, address, body) {
        if (address === "/people") {
          return {
            status: 200,
            body: {
              people: store
                .read()
                .people.filter((one) => one.zulipId !== null)
                .map((one) => ({user_id: one.zulipId, name: one.name})),
            },
          };
        }

        return address === "/auth/me"
          ? {status: 200, body: {user_id: 11, agent}}
          : overlay.request(11, method, address, body, agent);
      },
    });

  // It opens a topic in the project. The app would give the topic its
  // thread; the overlay's bot, asked to in its place, is not in the
  // channel. So the tool says that, and the thread is owed.
  overlay.refusePosts = "the bot is not in that channel";
  const before = posts();
  const asked = await sri(
    "act",
    "ask",
    "--projectId",
    project().id,
    "--text",
    "Left by an agent overnight",
  );
  t.assert.strictEqual(asked.code, 0, asked.stderr);
  t.assert.match(
    asked.stdout,
    /Not posted: the topic's own thread, because the bot is not in that channel\. It is noted on the project as owed/v,
  );
  t.assert.strictEqual(posts(), before);

  // The app, at its next bringing up to date, has the topic and what is
  // owed for it, opens the thread as Ada from her own Zulip, and nothing
  // is owed any more, here or on the service.
  await sync();
  await until(() => topicCalled("Left by an agent overnight")?.threads.length);
  t.assert.deepStrictEqual(postsSince(before), [
    [
      96,
      "Left by an agent overnight",
      "**Left by an agent overnight**\nA topic of Coordination study, opened in Central Command by Ada Park.",
    ],
  ]);
  t.assert.deepStrictEqual(project().owed, []);
  await sync();
  const kept = overlay
    .request(11, "GET", `/projects/${project().id}`)
    .body.docs.find((doc) => doc.kind === "project").body;
  t.assert.deepStrictEqual(kept.owed, []);
  // And it is not posted a second time by the tool.
  const due = await sri("due");
  t.assert.match(due.stdout, /Nothing is due or owed/v);
  t.assert.strictEqual(posts(), before + 1);
});

test("an agent says yes for the person only where the person has ticked that it may", async (t) => {
  const service = serviceSays;
  serviceSays = asAda;
  zulipSays = zulipTakesAll;
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "sri-ui-agent-"));
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    await fs.rm(home, {recursive: true, force: true});
  });
  const sync = async () => {
    await openProject("Coordination study");
    // (The way to it is where the page says where the project is kept.)
    await showInfo();
    await click('[data-act="sync-shared"]');
    await flush();
    await flush();
    await showInfo(false);
  };

  const tick = async (name, on) => {
    await click('.sri-nav-item[data-go="agents"]');
    const box = $(`[data-change="${name}"]`);
    box.checked = on;
    box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await flush();
    await flush();
  };

  const agent = "Claude in a test";
  await fs.writeFile(
    path.join(home, "session.json"),
    JSON.stringify({
      service: "https://service.invalid",
      token: "t",
      user_id: 11,
      agent,
    }),
  );
  const sri = async (...words) =>
    runSri(words, {
      home,
      environ: {},
      async sleep() {},
      async request(method, address, body) {
        if (address === "/people") {
          return {
            status: 200,
            body: {
              people: store
                .read()
                .people.filter((one) => one.zulipId !== null)
                .map((one) => ({user_id: one.zulipId, name: one.name})),
            },
          };
        }

        return address === "/auth/me"
          ? {status: 200, body: {user_id: 11, agent}}
          : overlay.request(11, method, address, body, agent);
      },
    });

  // The Agents page has a third box, unticked, which waits for the first
  // as the second does.
  await click('.sri-nav-item[data-go="agents"]');
  const box = () => $('[data-change="agents-approve"]');
  t.assert.strictEqual(
    squashed(box().closest("label")),
    "Let them say yes for me",
  );
  t.assert.deepStrictEqual([box().checked, box().disabled], [false, true]);
  t.assert.strictEqual(store.read().agents.approve, false);

  // Ada's agent plans a meeting and puts a proposal on it. Its yes to the
  // proposal is refused: saying yes is hers.
  await sync();
  const project = projectNamed("Coordination study");
  const planned = await sri(
    "act",
    "plan-meeting",
    "--projectId",
    project.id,
    "--questionId",
    "null",
    "--title",
    "Approval check",
    "--json",
  );
  t.assert.strictEqual(planned.code, 0, planned.stderr);
  const meeting = JSON.parse(planned.stdout).made.find(
    (one) => one.kind === "meeting",
  ).id;
  const cards = path.join(home, "cards.json");
  await fs.writeFile(
    cards,
    JSON.stringify({
      from: "the notes",
      cards: [{kind: "decision", text: "Keep the probe."}],
    }),
  );
  const put = await sri("meeting", "propose", meeting, cards, "--json");
  t.assert.strictEqual(put.code, 0, put.stderr);
  const card = JSON.parse(put.stdout).cards[0].id;
  const yes = ["act", "follow-accept", "--id", meeting, "--cardId", card];
  const refused = await sri(...yes);
  t.assert.strictEqual(refused.code, 1);
  t.assert.match(
    refused.stderr,
    /follow-accept is the person's own yes, and they have not said that an agent may give it/v,
  );

  // She ticks the first box and then the third: the app says what that
  // lets her agents do, and its next round tells them.
  await tick("agents-see", true);
  t.assert.deepStrictEqual([box().checked, box().disabled], [false, false]);
  await tick("agents-approve", true);
  t.assert.strictEqual(
    text(".sri-status"),
    "Your agents can now say yes to proposals and approve charters for you.",
  );
  t.assert.deepStrictEqual(
    [store.read().agents.approve, store.read().agents.act],
    [true, false],
  );
  await sync();
  await flush();
  const accepted = await sri(...yes);
  t.assert.strictEqual(accepted.code, 0, accepted.stderr);
  await sync();
  await until(
    () =>
      store.read().plans.find((one) => one.id === meeting)?.follow?.cards[0]
        .state === "accepted",
  );
  const plan = store.read().plans.find((one) => one.id === meeting);
  t.assert.strictEqual(
    plan.follow.cards[0].decidedBy,
    `Ada Park, through their agent ${agent}`,
  );
  t.assert.strictEqual(plan.decisions[0].text, "Keep the probe.");

  // Unticked again, an agent's yes is refused again; and with the first
  // box unticked nothing of it is left.
  await tick("agents-approve", false);
  t.assert.strictEqual(
    text(".sri-status"),
    "Saying yes to proposals and approving charters is yours alone again.",
  );
  await sync();
  await flush();
  const again = await sri("act", "plan-charter-approve", "--id", meeting);
  t.assert.strictEqual(again.code, 1);
  t.assert.match(again.stderr, /is the person's own yes/v);
  await tick("agents-approve", true);
  await tick("agents-see", false);
  t.assert.deepStrictEqual(
    [store.read().agents.see, store.read().agents.approve],
    [false, false],
  );
  // As it was for the tests after this one: the meeting gone, and the
  // project without the meetings thread that came with it.
  store.act({type: "delete-plan", id: meeting});
  store.act({type: "project-meetings", id: project.id, thread: ""});
  await lookAgain();
  await sync();
});

test("the Agents page says what each agent was let in for and what the boxes do not govern, lists the votes agents cast with a way to take each back, and keeps a yes to a held meeting's notes for the person", async (t) => {
  const service = serviceSays;
  const agent = "Claude in a test";
  serviceSays = (request) =>
    request.path === "/auth/agents"
      ? {
          status: 200,
          body: {
            agents: [
              {
                id: 1,
                agent,
                created: 1_790_000_000,
                last_used: 1_790_000_100,
                consent: 2,
                reach: "projects, votes and posts",
              },
              {
                id: 2,
                agent: "An older Claude",
                created: 1_780_000_000,
                last_used: 1_780_000_100,
                consent: 1,
                reach: "projects only",
              },
            ],
          },
        }
      : asAda(request);
  t.after(() => {
    serviceSays = service;
    overlay.votes.clear();
  });
  const open = async () => {
    await click('.sri-nav-item[data-go="agents"]');
    await flush();
    await flush();
  };

  const tick = async (name, on) => {
    await open();
    const box = $(`[data-change="${name}"]`);
    box.checked = on;
    box.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await flush();
    await flush();
  };

  // Each agent with the sentence it was let in under, and beside each the
  // way to take it out. (What agents asked of the app is listed in rows of
  // the same kind, further down.)
  const signedInRows = () =>
    $$(".sri-agent").filter((row) =>
      row.querySelector('[data-act="agent-revoke"]'),
    );
  overlay.request(11, "PUT", "/votes/topic/4242", {value: 1}, agent);
  overlay.request(11, "PUT", "/votes/message/4243", {value: -1});
  await open();
  t.assert.deepStrictEqual(
    signedInRows().map((row) => [
      row.querySelector(".sri-row-title").textContent,
      /let in for: (?<reach>.*)$/v.exec(
        squashed(row.querySelector(".sri-row-meta")),
      )?.groups.reach,
      squashed(row.querySelector('[data-act="agent-revoke"]')),
    ]),
    [
      [agent, "projects, votes and posts", "Sign out"],
      ["An older Claude", "projects only", "Sign out"],
    ],
  );
  // The box about this app says that it is not about the bot.
  t.assert.match(
    $$(".sri-agents-about")
      .map((one) => squashed(one))
      .join(" "),
    /This box is about what this app does\. It does not govern the overlay's bot: an agent that you let in with the sentence that speaks of votes and posts has the bot post in Zulip for you, marked as for you and through it, whatever is ticked here, and casts your votes\./v,
  );

  // The one vote an agent cast for the person is listed, the one they
  // cast themselves is not; withdrawn, it is the person's vote that goes.
  t.assert.deepStrictEqual(
    $$(".sri-agent-vote").map((row) => [
      squashed(row.querySelector(".sri-row-title")),
      squashed(row.querySelector(".sri-row-meta")).replace(/ · .*$/v, ""),
      row.querySelector('[data-act="agent-vote-withdraw"]').dataset.id,
    ]),
    [["Up on a topic", `through ${agent}`, "topic/4242"]],
  );
  await click('[data-act="agent-vote-withdraw"]');
  await flush();
  await flush();
  t.assert.strictEqual(text(".sri-status"), "Vote withdrawn.");
  t.assert.strictEqual(overlay.votes.get("topic/4242").size, 0);
  t.assert.strictEqual(overlay.votes.get("message/4243").size, 1);
  t.assert.strictEqual($$(".sri-agent-vote").length, 0);

  // An agent asks the app to approve a held meeting's shared notes. The
  // app acts for agents, but a yes is the person's: refused, with why,
  // until the third box is ticked.
  await tick("agents-see", true);
  await tick("agents-act", true);
  const sync = async () => {
    await openProject("Coordination study");
    // (The way to it is where the page says where the project is kept.)
    await showInfo();
    await click('[data-act="sync-shared"]');
    await flush();
    await flush();
    await showInfo(false);
  };

  await sync();
  const {space} = store.read().agents;
  const ask = (id) =>
    overlay.request(
      11,
      "POST",
      `/projects/${space}/docs`,
      {
        changes: [
          {
            kind: "request",
            id,
            body: {
              do: "held",
              about: "approve the notes",
              by: agent,
              args: {meeting: "no-such-meeting", what: "approve"},
              state: "asked",
              askedAt: "2026-12-30T12:00:00.000Z",
              result: "",
              doneAt: "",
            },
            base: 0,
          },
        ],
      },
      agent,
    );
  const answered = (id) =>
    overlay.projects.get(space).docs.get(`request/${id}`).body;
  ask("approve-1");
  await sync();
  await sync();
  await until(() => answered("approve-1").state !== "asked");
  t.assert.strictEqual(answered("approve-1").state, "refused");
  t.assert.match(
    answered("approve-1").result,
    /are the person's own yes, and they have not said that an agent may give it.*"Let them say yes for me"/v,
  );
  // Ticked, the app goes on to do it (and here finds no such meeting).
  await tick("agents-approve", true);
  ask("approve-2");
  await sync();
  await sync();
  await until(() => answered("approve-2").state !== "asked");
  t.assert.notStrictEqual(answered("approve-2").state, "refused");
  await tick("agents-see", false);
});

test("a meeting posted twice in a row, while the project's meetings thread is still being made, goes into that thread and into no thread of its own", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    await lookAgain();
  });
  const library = () => store.read();
  const project = () => projectNamed("Coordination study");
  t.assert.strictEqual(project().meetings, "");
  // A meeting of the project, with a day, which names no thread.
  const plan = library().plans.find(
    (one) => one.projectId === project().id && one.title === "In a week",
  );
  t.assert.strictEqual(plan.thread, "");
  await openProject("Coordination study");
  await click(`.sri-plans [data-act="show-plan"][data-id="${plan.id}"]`);

  // Zulip is slow to take the first message, which makes the thread.
  let taken;
  const slow = new Promise((resolve) => {
    taken = resolve;
  });
  let first = true;
  zulipSays = (script) => {
    if (ran(script).name !== "zulipPost") {
      return zulipTakesAll(script);
    }

    postedAs += 1;
    const answer = {ok: true, id: postedAs};
    if (first) {
      first = false;
      return slow.then(() => answer);
    }

    return answer;
  };

  const before = zulipRan("zulipPost").length;
  $('[data-act="plan-post"]').click();
  $('[data-act="plan-post"]').click();
  await flush();
  taken();
  await until(
    () =>
      project().meetings !== "" &&
      library().plans.find((one) => one.id === plan.id).thread !== "",
  );
  await flush();
  // Everything that was posted went into the one thread.
  t.assert.deepStrictEqual(
    [...new Set(postsSince(before).map(([, topic]) => topic))],
    ["Meetings"],
  );
  t.assert.strictEqual(
    topicOf(library().plans.find((one) => one.id === plan.id).thread),
    "Meetings",
  );
  t.assert.strictEqual(topicOf(project().meetings), "Meetings");
});

// What came of a Zulip message with many words that was made a relevant
// thread in the test below, and what its link should be called.
const wordyLink = {error: undefined, title: undefined, shouldBe: undefined};

test("a project lists the threads and pages elsewhere that bear on it: each a link, with what it is called", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(() => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
  });
  const project = () => projectNamed("Coordination study");
  const links = () => project().links.map((one) => [one.url, one.title]);
  const section = () => $("section.sri-project-links");
  const add = async (words) => {
    fill('[data-form="add-link"] input', words);
    await submit('[data-form="add-link"]');
  };

  // The rows as the page has them: what each is shown as, what a click on
  // it does and with what, and what stands beside it.
  const rows = () =>
    [...section().querySelectorAll(".sri-links > li")].map((row) => {
      const link = row.querySelector(".sri-ref");
      return [
        squashed(link),
        link.dataset.act,
        link.dataset.id,
        row.querySelector(".sri-row-meta")?.textContent.trim() ?? "",
      ];
    });

  // The section stands on the project's page, after its people; it says
  // what belongs here, since everything in the project's own channel is
  // the project's anyway. Nothing is listed yet.
  await openProject("Coordination study");
  t.assert.deepStrictEqual(
    [
      squashed(section().querySelector(".sri-heading")),
      squashed(section().querySelector(".sri-count")),
      squashed(section().querySelector("p.sri-row-meta")),
      section().querySelector(".sri-links"),
    ],
    [
      "Relevant threads and pages",
      "0",
      "Everything in coordination study is the project's; here go conversations elsewhere in Zulip, and pages elsewhere (the wiki), that bear on it.",
      null,
    ],
  );
  t.assert.deepStrictEqual(
    [
      $('[data-form="add-link"] input').placeholder,
      $('[data-form="add-link"] input').getAttribute("aria-label"),
      squashed($('[data-form="add-link"] button')),
    ],
    [
      "A link to a Zulip thread or a page, then what it is called",
      "A link that bears on this project",
      "Add",
    ],
  );
  t.assert.deepStrictEqual(project().links, []);

  // What is typed is a link, then what it is called. Something that is no
  // link is refused, and so is one that does not start with https.
  for (const words of [
    "the wiki page on probes",
    "http://wiki.example.org/probes The wiki page on probes",
  ]) {
    // eslint-disable-next-line no-await-in-loop
    await add(words);
    t.assert.deepStrictEqual(
      [text(".sri-status"), $(".sri-status").classList.contains("sri-error")],
      ["A link starts with https://", true],
      words,
    );
  }

  t.assert.deepStrictEqual(project().links, []);
  const wiki = "https://wiki.example.org/probes";
  await add(`${wiki}   The wiki page on probes `);
  t.assert.deepStrictEqual(links(), [[wiki, "The wiki page on probes"]]);
  t.assert.match(
    project().links[0].id,
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/v,
  );
  t.assert.strictEqual($('[data-form="add-link"] input').value, "");
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual(squashed(section().querySelector(".sri-count")), "1");
  // A page elsewhere is shown under what it is called, and opens in the
  // person's browser: it is no conversation for the Zulip side to show.
  t.assert.deepStrictEqual(rows(), [
    ["The wiki page on probes", "open-link", wiki, ""],
  ]);
  t.assert.strictEqual(
    section().querySelector(".sri-links .sri-ref").title,
    wiki,
  );
  const shown = shownThreads.length;
  t.assert.deepStrictEqual(openedLinks, []);
  await click(section().querySelector('[data-act="open-link"]'));
  t.assert.deepStrictEqual(openedLinks, [wiki]);
  t.assert.strictEqual(shownThreads.length, shown);
  t.assert.strictEqual($("#sri").hidden, false);

  // The same link is on the project once, whatever it is called the
  // second time; one that is called nothing is shown as the link it is.
  await add(`${wiki} Said again`);
  t.assert.deepStrictEqual(links(), [[wiki, "The wiki page on probes"]]);
  const bare = "https://wiki.example.org/untitled";
  await add(bare);
  t.assert.deepStrictEqual(links(), [
    [wiki, "The wiki page on probes"],
    [bare, ""],
  ]);
  t.assert.deepStrictEqual(rows()[1], [bare, "open-link", bare, ""]);

  // A conversation in Zulip is shown as other Zulip links are, by its
  // channel and its name, with what it was called beside it, and opens on
  // the Zulip side.
  const elsewhere =
    "https://alignment-theory.zulipchat.com/#narrow/channel/30-general/topic/probes";
  await add(`${elsewhere} What was said of probes`);
  t.assert.deepStrictEqual(rows().at(-1), [
    "general › probes",
    "open-thread",
    elsewhere,
    "What was said of probes",
  ]);
  await click(section().querySelector('.sri-links [data-act="open-thread"]'));
  t.assert.strictEqual(shownThreads.at(-1), elsewhere);
  t.assert.deepStrictEqual(openedLinks, [wiki]);
  await click('[data-workspace="sri"]');
  t.assert.strictEqual(squashed(section().querySelector(".sri-count")), "3");

  // Each is taken off the project with the × beside it.
  const off = (url) =>
    section().querySelector(
      `[data-act="project-unlink"][data-id="${
        project().links.find((one) => one.url === url).id
      }"]`,
    );
  t.assert.deepStrictEqual(
    [off(bare).textContent.trim(), off(bare).title],
    ["×", "Take off the project"],
  );
  await click(off(bare));
  t.assert.deepStrictEqual(links(), [
    [wiki, "The wiki page on probes"],
    [elsewhere, "What was said of probes"],
  ]);
  t.assert.deepStrictEqual(
    rows().map(([words]) => words),
    ["The wiki page on probes", "general › probes"],
  );

  // A message picked in Zulip can be made only that, in place of a topic:
  // a relevant thread of the project it is said to bear on, under the
  // title given. No topic is made of it then.
  const message =
    "https://alignment-theory.zulipchat.com/#narrow/channel/30-general/topic/seeds/near/300";
  const topics = store.read().questions.length;
  const picked = (draft) => {
    heard["sri-draft-question"](
      {},
      {
        draft,
        text: "What was said of seeds",
        detail: "Seed 3 again.",
        thread: message,
        askedBy: "Bob",
        muse: "none",
      },
    );
  };

  await click('[data-workspace="zulip"]');
  picked("300-1");
  await flush();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Topic from a Zulip message",
  );
  t.assert.strictEqual(squashed($("dialog [type=submit]")), "Add topic");
  t.assert.deepStrictEqual(choicesOf($('dialog [name="as"]')), [
    ["topic", "A topic, with this thread as its own"],
    ["link", "Only a relevant thread of the project chosen below"],
  ]);
  t.assert.strictEqual($('dialog [name="as"]').value, "topic");
  $('dialog [name="as"]').value = "link";
  $('dialog [name="projectId"]').value = "";
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-error"),
    "Choose the project the thread is relevant to.",
  );
  $('dialog [name="projectId"]').value = project().id;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(links().at(-1), [message, "What was said of seeds"]);
  t.assert.strictEqual(store.read().questions.length, topics);
  t.assert.strictEqual(text(".sri-title"), " Coordination study ");
  t.assert.strictEqual(
    text(".sri-status"),
    "Linked to Coordination study as a relevant thread.",
  );
  t.assert.deepStrictEqual(rows().at(-1), [
    "general › seeds",
    "open-thread",
    message,
    "What was said of seeds",
  ]);
  // Made a topic, as it is unless that is said, the message's thread is
  // the topic's own: none is made for it, in whatever project it is.
  zulipSays = zulipTakesAll;
  const posts = zulipRan("zulipPost").length;
  picked("300-2");
  await flush();
  $('dialog [name="projectId"]').value = project().id;
  await submit("dialog form");
  await flush();
  t.assert.strictEqual(text(".sri-status"), "Topic added.");
  const made = store.read().questions.at(-1);
  t.assert.deepStrictEqual(
    [made.text, made.projectId, made.threads],
    ["What was said of seeds", project().id, [message]],
  );
  t.assert.strictEqual(zulipRan("zulipPost").length, posts);
  t.assert.strictEqual(project().links.length, 3);

  // A message with many words is a relevant thread all the same, under
  // as many of them as a link's name holds.
  const wordy = "Seeds ".repeat(60).trim();
  heard["sri-draft-question"](
    {},
    {
      draft: "301-1",
      text: wordy,
      detail: "",
      thread: message.replace("/near/300", "/near/301"),
      askedBy: "Bob",
      muse: "none",
    },
  );
  await flush();
  $('dialog [name="as"]').value = "link";
  $('dialog [name="projectId"]').value = project().id;
  await submit("dialog form");
  wordyLink.error = $("dialog .sri-dialog-error")?.textContent ?? "";
  wordyLink.title = project().links.find((one) =>
    one.url.endsWith("/near/301"),
  )?.title;
  wordyLink.shouldBe = wordy.slice(0, 240).trim();
  $("dialog")?.close();

  // A project with no channel says what belongs here in fewer words.
  await openProject("Attention study");
  t.assert.strictEqual(
    squashed(section().querySelector("p.sri-row-meta")),
    "Conversations in Zulip and pages elsewhere (the wiki) that bear on this project.",
  );
});

test("a Zulip message with many words is made a relevant thread of a project under as many of them as a link's name holds", (t) => {
  // In the test before this one a message of 359 letters was picked and
  // said to be only a relevant thread: what the dialog said, and what the
  // link is called. A link typed in on the project's page is cut to 240
  // letters in the same way.
  t.assert.strictEqual(wordyLink.shouldBe.length, 239);
  t.assert.deepStrictEqual(
    [wordyLink.error, wordyLink.title],
    ["", wordyLink.shouldBe],
  );
});

test("the artifacts are listed by project, in a project by the meeting each is to be read before, and each says who added it", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(() => {
    serviceSays = service;
  });
  const library = () => store.read();
  const project = () => projectNamed("Coordination study");
  const meetingCalled = (title) =>
    library().plans.find(
      (one) => one.projectId === project().id && one.title === title,
    );
  const day = (days) => toDay(addDays(new Date(), days));

  // Two files are added on the project's page: they are the project's,
  // and whoever is at this computer added them.
  await openProject("Coordination study");
  const before = library().papers.length;
  await click('[data-act="upload"]');
  await imported(before + 1);
  await click('[data-act="upload"]');
  await imported(before + 2);
  const [older, newer] = library().papers.slice(-2);
  t.assert.deepStrictEqual(
    [older, newer].map((one) => [one.title, one.projectId, one.by, one.kind]),
    [
      ["Attention notes", project().id, "Ada Park", null],
      ["Attention notes", project().id, "Ada Park", null],
    ],
  );
  // The older one is to be read before a meeting of the project.
  await click(
    `.sri-plans [data-act="show-plan"][data-id="${meetingCalled("In a week").id}"]`,
  );
  await change('[data-change="plan-attach"]', older.id);
  t.assert.deepStrictEqual(
    meetingCalled("In a week").reading.map((one) => one.paperId),
    [older.id],
  );

  // The page of all artifacts: a part for each project that has any, in
  // the order of the projects, then those of no project.
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.strictEqual(text(".sri-title"), "Artifacts");
  t.assert.match(
    text(".sri-lede"),
    /^ ?Drop files anywhere on this page to add them\. An artifact in a project is shared with the people of that project: its file is kept on Iliad's server, and each of them can open it\. One in no project is on this computer alone\. ?$/v,
  );
  const groups = $$("section.sri-file-group").map(
    (group) => group.dataset.project,
  );
  const withFiles = library()
    .projects.filter((one) =>
      library().papers.some(
        (file) => !file.ofAnswer && file.projectId === one.id,
      ),
    )
    .map((one) => one.id);
  t.assert.deepStrictEqual(groups, [...withFiles, "none"]);
  t.assert.ok(groups.includes(project().id));
  t.assert.deepStrictEqual(
    $$("section.sri-file-group").map((group) =>
      group.classList.contains("sri-section-first"),
    ),
    groups.map((_, at) => at === 0),
  );
  t.assert.strictEqual(
    squashed($('.sri-file-group[data-project="none"] .sri-heading')),
    "In no project",
  );

  // The project's part: its name after its colour, how many it holds, and
  // under it the meeting with what is to be read before it, then what is
  // of no meeting.
  const group = () => $(`.sri-file-group[data-project="${project().id}"]`);
  // What stands under the heading, in its order: a meeting's line as its
  // words, a list as the artifacts in it.
  const laidOut = () =>
    [...group().children]
      .slice(1)
      .map((part) =>
        part.matches("h3.sri-file-meeting")
          ? squashed(part)
          : [...part.querySelectorAll(".sri-file-row")].map(
              (row) => row.dataset.id,
            ),
      );
  t.assert.deepStrictEqual(
    [
      squashed(group().querySelector(".sri-heading")),
      squashed(group().querySelector(".sri-count")),
      colorOf(group().querySelector(".sri-heading .sri-dot")),
    ],
    [
      "Coordination study",
      "2",
      asStyled(projectColor({channelColors: new Map()}, project())),
    ],
  );
  const inAWeek = `In a week of ${dayShown(day(7))} to read before the meeting`;
  t.assert.deepStrictEqual(laidOut(), [
    inAWeek,
    [older.id],
    "Of no meeting",
    [newer.id],
  ]);
  // Each says who added it, after its name, and asks what it is until
  // that is said; then it says that instead.
  const row = (file) => $(`.sri-file-row[data-id="${file.id}"]`);
  t.assert.deepStrictEqual(
    [older, newer].map((one) => [
      squashed(row(one).querySelector(".sri-tag-by")),
      row(one).querySelector(".sri-tag-by").title,
      row(one).classList.contains("sri-file-ask"),
    ]),
    [
      ["by Ada Park", "Who added it", true],
      ["by Ada Park", "Who added it", true],
    ],
  );
  await click(
    row(newer).closest("li").querySelector('[data-act="paper-context"]'),
  );
  t.assert.deepStrictEqual(
    [
      row(newer).classList.contains("sri-file-ask"),
      squashed(row(newer).querySelector(".sri-file-note")),
      squashed(row(newer).querySelector(".sri-tag-by")),
    ],
    [false, "Context", "by Ada Park"],
  );
  // One from before the app kept who added it says nothing of that.
  const unsigned = library().papers.find(
    (one) => !one.ofAnswer && one.by === "",
  );
  t.assert.notStrictEqual(unsigned, undefined);
  t.assert.strictEqual(row(unsigned).querySelector(".sri-tag-by"), null);

  // The meeting's line leads to the meeting.
  await click(
    group().querySelector('.sri-file-meeting [data-act="show-plan"]'),
  );
  t.assert.strictEqual(text(".sri-title"), "In a week");
  // To be read before two meetings, an artifact stands under each; with
  // none of the project's left over, nothing is said to be of no meeting.
  store.act({
    type: "plan-reading",
    id: meetingCalled("In three weeks").id,
    paperId: older.id,
  });
  store.act({
    type: "plan-reading",
    id: meetingCalled("In three weeks").id,
    paperId: newer.id,
  });
  await lookAgain();
  await click('.sri-nav-item[data-go="papers"]');
  t.assert.deepStrictEqual(laidOut(), [
    inAWeek,
    [older.id],
    `In three weeks of ${dayShown(day(21))} to read before the meeting`,
    [newer.id, older.id],
  ]);
  t.assert.strictEqual(squashed(group().querySelector(".sri-count")), "2");
  // Taken out of its project, one is of no project, and of no meeting
  // there: it is shared with the project's people no more, so the meeting
  // of that project no longer has it to read.
  store.act({
    type: "save-paper",
    id: newer.id,
    title: newer.title,
    tags: newer.tags,
    projectId: null,
  });
  t.assert.deepStrictEqual(
    meetingCalled("In three weeks").reading.map((one) => one.paperId),
    [older.id],
  );
  t.assert.deepStrictEqual(
    library()
      .papers.filter((one) => one.id === newer.id)
      .map((one) => [one.projectId, one.shares]),
    [[null, []]],
  );
  await lookAgain();
  t.assert.deepStrictEqual(laidOut(), [
    inAWeek,
    [older.id],
    `In three weeks of ${dayShown(day(21))} to read before the meeting`,
    [older.id],
  ]);
  t.assert.strictEqual(
    row(newer).closest(".sri-file-group").dataset.project,
    "none",
  );
  t.assert.strictEqual(
    $('.sri-file-group[data-project="none"] .sri-file-meeting'),
    null,
  );
});

test("a meeting says what it is to bring in a box above its agenda, and where it is held", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(() => {
    serviceSays = service;
    $("dialog")?.close();
  });
  const project = () => projectNamed("Coordination study");
  const plan = () =>
    store
      .read()
      .plans.find(
        (one) => one.projectId === project().id && one.title === "In a week",
      );
  const was = plan();
  t.assert.deepStrictEqual([was.objectives, was.place], ["", ""]);
  await openProject("Coordination study");
  await click(`.sri-plans [data-act="show-plan"][data-id="${was.id}"]`);

  // The box stands between who is in the meeting and its agenda, empty
  // until something is typed.
  const box = () => $('[data-change="plan-objectives"]');
  t.assert.deepStrictEqual(
    [
      box().closest("label").firstChild.textContent.trim(),
      box().tagName,
      box().placeholder,
      box().value,
      box().maxLength,
    ],
    [
      "Objectives and deliverables of this meeting",
      "TEXTAREA",
      "What it is to bring.",
      "",
      5000,
    ],
  );
  const follows = (first, second) =>
    Boolean(
      first.compareDocumentPosition(second) &
      dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
    );
  t.assert.ok(follows($(".sri-plan-pills"), box()));
  t.assert.ok(follows(box(), $("section.sri-plan-agenda")));

  // Typed and left, it is kept, without the page being drawn afresh, and
  // nothing else of the meeting is changed.
  const asDrawn = box();
  const words = "Agree on the baselines.\n  And on who runs which.";
  await change('[data-change="plan-objectives"]', words);
  t.assert.strictEqual(plan().objectives, words);
  t.assert.strictEqual(text(".sri-status"), "Saved.");
  t.assert.strictEqual(asDrawn.isConnected, true);
  t.assert.deepStrictEqual(
    {...plan(), objectives: ""},
    {...was, objectives: ""},
  );
  // It is there at the next look.
  await lookAgain();
  t.assert.strictEqual(text(".sri-title"), "In a week");
  t.assert.strictEqual(box().value, words);

  // Where it is held is said in its Edit dialog, and stands in the line
  // under its name; saving there leaves what it is to bring.
  t.assert.doesNotMatch(text(".sri-lede"), /Room/v);
  await click('[data-act="edit-plan"]');
  t.assert.deepStrictEqual(
    [
      squashed($('dialog [name="place"]').closest("label")),
      $('dialog [name="place"]').value,
      $('dialog [name="place"]').maxLength,
    ],
    ["Where: a room, or nothing for a call", "", 200],
  );
  fill('dialog [name="place"]', "  Room 12 ");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    [plan().place, plan().objectives],
    ["Room 12", words],
  );
  t.assert.match(
    text(".sri-lede"),
    / · Coordination study · Room 12 · Ada Park's meeting ?$/v,
  );
  t.assert.strictEqual(box().value, words);
  // The dialog has it the next time, and emptied there it is said no more.
  await click('[data-act="edit-plan"]');
  t.assert.strictEqual($('dialog [name="place"]').value, "Room 12");
  fill('dialog [name="place"]', "");
  await submit("dialog form");
  t.assert.deepStrictEqual([plan().place, plan().objectives], ["", words]);
  t.assert.match(
    text(".sri-lede"),
    / · Coordination study · Ada Park's meeting ?$/v,
  );
  // Emptied, the box is empty in the store too.
  await change('[data-change="plan-objectives"]', "");
  t.assert.strictEqual(plan().objectives, "");
});

test("a sign-in to Google that does not include the calendar, from before the app asked for it or with its box left unticked, says so on the Meetings page, with one button to allow the calendar too", async (t) => {
  const connected = googleConnected;
  t.after(async () => {
    calendarSays = undefined;
    googleConnected = connected;
    await lookAgain();
  });
  const line = () => $(".sri-calendar-missing");
  const shown = async () => {
    await lookAgain();
    await click('.sri-nav-item[data-go="meetings"]');
    await flush();
  };

  // Signed in, with nothing said of the calendar (as an app from before
  // says nothing) or with the calendar allowed: no such line.
  googleConnected = true;
  calendarSays = undefined;
  await shown();
  t.assert.strictEqual(text(".sri-title"), "Meetings");
  t.assert.strictEqual(line(), null);
  calendarSays = true;
  await shown();
  t.assert.strictEqual(line(), null);

  // Signed in without the calendar: the page says so, with the two ways
  // that comes about, what cannot be done yet, and that asking again
  // changes nothing else.
  calendarSays = false;
  await shown();
  t.assert.strictEqual(
    squashed(line()),
    "This sign-in to Google does not include your calendar (it is from before the app asked for it, or the box for the calendar was left unticked on Google's page), so planned meetings cannot be put there or linked to its events yet. Allow the calendar too Google asks once more, with the calendar included; you stay signed in, and what else uses this sign-in keeps working.",
  );
  t.assert.strictEqual(line().classList.contains("sri-problem"), true);
  const allow = line().querySelector("button");
  t.assert.deepStrictEqual(
    [squashed(allow), allow.dataset.act],
    ["Allow the calendar too", "google-sign-in"],
  );
  // The button signs in to Google once more, which gives the calendar:
  // the line goes, and the person is signed in as before.
  const asked = meetingsAsked.length;
  await click(allow);
  await flush();
  t.assert.deepStrictEqual(meetingsAsked.slice(asked), ["sign-in"]);
  t.assert.strictEqual(calendarSays, true);
  t.assert.strictEqual(line(), null);
  t.assert.strictEqual(googleConnected, true);

  // With nobody signed in there is nothing to add the calendar to.
  googleConnected = false;
  calendarSays = false;
  await shown();
  t.assert.strictEqual(line(), null);
});

// ------------------------------------------- channels and conversations

// The Zulip page as the tests from here on find it: five channels are the
// person's, two of them private, three of them in one of two folders, and
// one with a colour; for the rest it is as above (it takes what is posted,
// makes the channel it is asked for, and says the conversations a test has
// put there for a channel).
const toPick = {
  channels: channelsSaid(
    [
      [301, "tensor networks"],
      [302, "reading"],
      [77, "probe study"],
      [310, "Alpha lab"],
      [311, "attic"],
    ],
    {
      colors: [[301, "#112233"]],
      closed: [301, 310],
      filed: [
        [301, 7],
        [302, 5],
        [310, 7],
      ],
      folders: [
        [5, "Reading"],
        [7, "Projects"],
      ],
    },
  ),
};
const zulipToPickIn = (script) =>
  ran(script).name === "zulipColors" ? toPick.channels : zulipTakesAll(script);
// The link to one of them, as Zulip writes it; and to a conversation in it.
const linkTo = (id, name) =>
  `${zulipHome}/#narrow/channel/${id}-${name.replaceAll(" ", "-")}`;
const privateOffered = [
  "Private channels",
  [
    [linkTo(310, "Alpha lab"), "Alpha lab"],
    [linkTo(301, "tensor networks"), "tensor networks"],
  ],
];
const publicOffered = [
  "Public channels",
  [
    [linkTo(311, "attic"), "attic"],
    [linkTo(77, "probe study"), "probe study"],
    [linkTo(302, "reading"), "reading"],
  ],
];
// What a thread finder offers to find a conversation's channel among: the
// channels by the folder Zulip has each in, those in none last.
const foldersOffered = [
  ["", "Choose a channel…"],
  [
    "Projects",
    [
      ["310", "Alpha lab"],
      ["301", "tensor networks"],
    ],
  ],
  ["Reading", [["302", "reading"]]],
  [
    "Other",
    [
      ["311", "attic"],
      ["77", "probe study"],
    ],
  ],
];

// Enter pressed in a box. True if the box kept the browser from doing with
// it what it otherwise does, which in a dialog is to send the dialog's form.
const enterIn = (box) => {
  const event = new dom.window.KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
  });
  box.dispatchEvent(event);
  return event.defaultPrevented;
};

test("the conversations of a channel are asked of Zulip by the channel's number: their names, the one last written in first, three hundred at most", async (t) => {
  /* eslint-disable camelcase -- Zulip's names */
  const asked = [];
  let answer = {
    ok: true,
    json: async () => ({
      topics: [
        {name: "older", max_id: 5},
        {name: "newest", max_id: 90},
        {max_id: 70},
        {name: "never written in"},
        {name: "middle", max_id: 40},
        {name: 12, max_id: 99},
      ],
    }),
  };
  t.mock.method(globalThis, "fetch", async (address) => {
    asked.push(address);
    return answer;
  });
  // One that has no name is none; one Zulip gives no last message of is
  // last.
  t.assert.deepStrictEqual(await zulipTopics(301), {
    topics: ["newest", "middle", "older", "never written in"],
  });
  t.assert.deepStrictEqual(asked, ["/json/users/me/301/topics"]);
  // Of a channel with more than three hundred, the three hundred last
  // written in.
  answer = {
    ok: true,
    json: async () => ({
      topics: Array.from({length: 320}, (_, at) => ({
        name: `conversation ${at}`,
        max_id: at,
      })),
    }),
  };
  const many = await zulipTopics(302);
  t.assert.deepStrictEqual(
    [many.topics.length, many.topics[0], many.topics.at(-1)],
    [300, "conversation 319", "conversation 20"],
  );
  /* eslint-enable camelcase */
  // A channel with none, and an answer that names none or cannot be read.
  for (const said of [{topics: []}, {}]) {
    answer = {ok: true, json: async () => said};
    // eslint-disable-next-line no-await-in-loop
    t.assert.deepStrictEqual(await zulipTopics(302), {topics: []});
  }

  answer = {
    ok: true,
    async json() {
      throw new Error("no JSON");
    },
  };
  t.assert.deepStrictEqual(await zulipTopics(302), {topics: []});
  // Signed out, or a channel the person cannot read: Zulip refuses, and
  // nothing comes of it.
  answer = {ok: false, json: async () => ({})};
  t.assert.strictEqual(await zulipTopics(302), null);
  // It is handed to the Zulip page as its own text, with the number.
  t.assert.match(
    zulipScript(zulipTopics, 301),
    /^\(async function zulipTopics/v,
  );
  t.assert.ok(zulipScript(zulipTopics, 301).endsWith(")(301)"));
  t.assert.deepStrictEqual(ran(zulipScript(zulipTopics, 301)), {
    name: "zulipTopics",
    argument: 301,
  });
});

test("a project's Zulip channel is chosen by name among the person's channels, the private ones first and then the public, each kind by name; a new private channel is a choice for a new project alone, and a channel that is none of the person's stays the one chosen", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  const said = toPick.channels;
  t.after(async () => {
    toPick.channels = said;
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Choosing study");
  });
  const project = () => projectNamed("Choosing study");
  const select = () => $('dialog [name="channel"]');
  const none = ["", "No Zulip channel"];
  const make = ["make", "Make a new private channel, named after the project"];

  // A new project: none, which is what is chosen; a new private channel;
  // then the person's private channels and their public ones, each kind
  // under its own heading and in the order of the names, whatever order
  // Zulip says them in. What is chosen is the link to the channel.
  await lookAgain();
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  t.assert.strictEqual(select().hasAttribute("data-channel-select"), true);
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    make,
    privateOffered,
    publicOffered,
  ]);
  t.assert.strictEqual(select().value, "");
  fill('dialog [name="title"]', "Choosing study");
  // Nothing but a link to a channel is taken for one: were the box to hold
  // anything else (nothing the person can choose does), the project is not
  // made, and the dialog says what to do.
  const stray = document.createElement("option");
  stray.value = "the reading channel";
  select().append(stray);
  await change('dialog [name="channel"]', "the reading channel");
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-error"),
    "Choose the Zulip channel from those offered.",
  );
  t.assert.strictEqual(project(), undefined);
  stray.remove();
  await change('dialog [name="channel"]', linkTo(302, "reading"));
  await submit("dialog form");
  t.assert.strictEqual(project().channel, linkTo(302, "reading"));

  // A project that is there: its channel is the one chosen, and a new
  // channel is not among the choices. Saved as it stands, it keeps it.
  await click('[data-act="edit-project"]');
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    privateOffered,
    publicOffered,
  ]);
  t.assert.deepStrictEqual(
    [select().value, select().selectedOptions[0].textContent.trim()],
    [linkTo(302, "reading"), "reading"],
  );
  await submit("dialog form");
  t.assert.strictEqual(project().channel, linkTo(302, "reading"));

  // Its channel is none of the person's (they left it, or it was linked by
  // someone else): it is offered all the same, by the name its link has,
  // before the others, and is what is chosen. Saved with something else
  // changed, the project keeps it.
  const elsewhere = `${zulipHome}/#narrow/channel/999-elsewhere`;
  const {id, title, description, notes, tasks} = project();
  store.act({
    type: "save-project",
    id,
    title,
    description,
    notes,
    tasks,
    channel: elsewhere,
  });
  await lookAgain();
  await openProject("Choosing study");
  await click('[data-act="edit-project"]');
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    [elsewhere, "elsewhere"],
    privateOffered,
    publicOffered,
  ]);
  t.assert.strictEqual(select().value, elsewhere);
  fill('dialog [name="description"]', "Discussed elsewhere");
  await submit("dialog form");
  t.assert.deepStrictEqual(
    [project().channel, project().description],
    [elsewhere, "Discussed elsewhere"],
  );
  // Another chosen in its place, it is offered no more.
  await click('[data-act="edit-project"]');
  await change('dialog [name="channel"]', linkTo(310, "Alpha lab"));
  await submit("dialog form");
  t.assert.strictEqual(project().channel, linkTo(310, "Alpha lab"));
  await click('[data-act="edit-project"]');
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    privateOffered,
    publicOffered,
  ]);
  t.assert.strictEqual(select().value, linkTo(310, "Alpha lab"));
  // With none chosen the project has none, which its page says.
  await change('dialog [name="channel"]', "");
  await submit("dialog form");
  t.assert.strictEqual(project().channel, "");
  t.assert.match(
    text(".sri-head .sri-project-channel"),
    /No Zulip channel yet\. Create one for it/v,
  );

  // A kind the person has no channel of has no heading: only public
  // channels (Zulip says of none that it is private), or only private ones.
  toPick.channels = channelsSaid([[302, "reading"]]);
  await lookAgain();
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    make,
    ["Public channels", [[linkTo(302, "reading"), "reading"]]],
  ]);
  await click("dialog [data-cancel]");
  toPick.channels = channelsSaid([[301, "tensor networks"]], {closed: [301]});
  await lookAgain();
  await newProject();
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    make,
    ["Private channels", [[linkTo(301, "tensor networks"), "tensor networks"]]],
  ]);
  await click("dialog [data-cancel]");
});

test("a dialog opened before Zulip has said which channels the person has asks for them, and is filled in when the answer comes: what was chosen and typed meanwhile stays", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Early study");
  });
  // Zulip has named no channel yet, as a moment after the app has started;
  // asked again, it answers when the test says.
  const unknown = async () => {
    zulipSays = (script) =>
      ran(script).name === "zulipColors" ? {colors: []} : undefined;
    await lookAgain();
    let answer;
    const later = new Promise((resolve) => {
      answer = resolve;
    });
    zulipSays = (script) =>
      ran(script).name === "zulipColors" ? later : zulipTakesAll(script);
    return async () => {
      answer(toPick.channels);
      await flush();
    };
  };

  const select = () => $('dialog [name="channel"]');
  const finder = () => $("dialog [data-pick-channel]");
  const none = ["", "No Zulip channel"];
  const make = ["make", "Make a new private channel, named after the project"];

  // The New project dialog: Zulip is asked as it opens, and meanwhile it
  // offers no channel to choose.
  let answered = await unknown();
  await click('.sri-nav-item[data-go="projects"]');
  let asked = zulipRan("zulipColors").length;
  await newProject();
  t.assert.strictEqual(zulipRan("zulipColors").length, asked + 1);
  t.assert.deepStrictEqual(offeredBy(select()), [none, make]);
  // The person goes on with it: a name, a new channel, someone in it and a
  // topic, whose thread they begin to look for.
  fill('dialog [name="title"]', "Typed meanwhile");
  await change('dialog [name="channel"]', "make");
  typePerson("Noor Haddad");
  await addTopic("Asked meanwhile");
  await click("dialog [data-topic-link]");
  t.assert.deepStrictEqual(offeredBy(finder()), [["", "Choose a channel…"]]);
  // Zulip answers: the channels are offered, in both boxes, and nothing of
  // what the person did is lost.
  await answered();
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    make,
    privateOffered,
    publicOffered,
  ]);
  t.assert.deepStrictEqual(offeredBy(finder()), foldersOffered);
  t.assert.deepStrictEqual(
    [
      select().value,
      $('dialog [name="title"]').value,
      peopleChosen(),
      topicsLaid(),
      $("dialog [data-topic-pick]").hidden,
    ],
    [
      "make",
      "Typed meanwhile",
      ["Noor Haddad"],
      [["Asked meanwhile", true, ""]],
      false,
    ],
  );
  t.assert.strictEqual(zulipRan("zulipColors").length, asked + 1);
  await click("dialog [data-cancel]");
  // Once the channels are known a dialog asks Zulip nothing as it opens.
  asked = zulipRan("zulipColors").length;
  await newProject();
  t.assert.strictEqual(zulipRan("zulipColors").length, asked);
  t.assert.deepStrictEqual(offeredBy(select()).length, 4);
  await click("dialog [data-cancel]");

  // The Edit dialog of a project that has a channel and a meetings thread:
  // both stay chosen while Zulip is waited for and once it has answered.
  const channel = linkTo(302, "reading");
  const thread = `${channel}/topic/Meetings/near/5`;
  store.act({
    type: "create-project",
    title: "Early study",
    description: "",
    channel,
  });
  store.act({
    type: "project-meetings",
    id: projectNamed("Early study").id,
    thread,
  });
  answered = await unknown();
  await openProject("Early study");
  asked = zulipRan("zulipColors").length;
  // (A dialog that offers no channel asks Zulip for none.)
  await click('.sri-section [data-act="plan-sprint"]');
  t.assert.match(text("dialog .sri-dialog-title"), /\(1 of 2\)$/v);
  await click("dialog [data-cancel]");
  await flush();
  t.assert.strictEqual(zulipRan("zulipColors").length, asked);
  await click('[data-act="edit-project"]');
  t.assert.strictEqual(zulipRan("zulipColors").length, asked + 1);
  t.assert.deepStrictEqual(offeredBy(select()), [none, [channel, "reading"]]);
  t.assert.deepStrictEqual(offeredBy(finder()), [["", "Choose a channel…"]]);
  t.assert.deepStrictEqual(
    [select().value, $('dialog [name="meetings"]').value],
    [channel, thread],
  );
  fill('dialog [name="description"]', "Typed while waiting");
  await answered();
  t.assert.deepStrictEqual(offeredBy(select()), [
    none,
    privateOffered,
    publicOffered,
  ]);
  t.assert.deepStrictEqual(offeredBy(finder()), foldersOffered);
  t.assert.deepStrictEqual(
    [
      select().value,
      $('dialog [name="meetings"]').value,
      $('dialog [name="description"]').value,
    ],
    [channel, thread, "Typed while waiting"],
  );
  await submit("dialog form");
  const saved = projectNamed("Early study");
  t.assert.deepStrictEqual(
    [saved.channel, saved.meetings, saved.description],
    [channel, thread, "Typed while waiting"],
  );
});

test("who is in a new project is chosen one by one, each standing above the box as a pill with a cross: from the names offered, or typed and added with + or with Enter, which adds and never creates the project", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Pill study");
  });
  const [ada, noor, sam] = ["Ada Park", "Noor Haddad", "Sam Visitor"].map(
    (name) => personCalled(name),
  );
  const box = () => $("dialog [data-person-input]");
  const others = store
    .read()
    .people.filter((one) => one.id !== store.read().me)
    .map((one) => one.name);
  const without = (...names) => others.filter((name) => !names.includes(name));
  const projects = store.read().projects.length;
  const people = store.read().people.length;
  await lookAgain();
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Pill study");
  // Everyone the app knows but the person themself is offered, and nobody
  // is chosen yet.
  t.assert.deepStrictEqual(namesOffered(), others);
  t.assert.ok(others.length > 3 && !others.includes("Ada Park"));
  t.assert.deepStrictEqual(peopleChosen(), []);

  // A name chosen among those offered, which is the whole name standing in
  // the box, is added at once: a pill with a cross, the box empty again for
  // the next, and that name offered no more.
  typePerson("Noor Haddad");
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad"]);
  t.assert.strictEqual(box().value, "");
  t.assert.deepStrictEqual(namesOffered(), without("Noor Haddad"));
  const pill = $("dialog [data-people] [data-name]");
  const cross = pill.querySelector("[data-pill-x]");
  t.assert.deepStrictEqual(
    [
      squashed(pill),
      pill.className,
      squashed(cross),
      cross.type,
      cross.getAttribute("aria-label"),
    ],
    ["Noor Haddad ×", "sri-pill", "×", "button", "Take Noor Haddad out again"],
  );
  // The beginning of a name is nobody yet: it stays in the box to be typed
  // on.
  typePerson("Lena");
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad"]);
  t.assert.strictEqual(box().value, "Lena");
  // "+" adds what is typed if it is a name the app knows, however it is
  // written, under the name as the app has it.
  typePerson("  lena BRANDT ");
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad"]);
  await click("dialog [data-person-add]");
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad", "Lena Brandt"]);
  t.assert.strictEqual(box().value, "");
  // Enter does the same. It is kept from the browser, which would send the
  // dialog's form with it: no project is made by it.
  typePerson("sam visitor");
  t.assert.strictEqual(enterIn(box()), true);
  await flush();
  t.assert.deepStrictEqual(peopleChosen(), [
    "Noor Haddad",
    "Lena Brandt",
    "Sam Visitor",
  ]);
  t.assert.strictEqual(box().value, "");
  t.assert.deepStrictEqual(
    namesOffered(),
    without("Noor Haddad", "Lena Brandt", "Sam Visitor"),
  );
  t.assert.strictEqual(store.read().projects.length, projects);
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "New project");

  // A name that is nobody's is added by neither. It stays in the box to be
  // put right, nothing is said of it yet, and Enter still makes no project.
  typePerson("Nobody Known");
  t.assert.strictEqual(enterIn(box()), true);
  await click("dialog [data-person-add]");
  t.assert.strictEqual(peopleChosen().length, 3);
  t.assert.strictEqual(box().value, "Nobody Known");
  t.assert.strictEqual(text("dialog .sri-dialog-error"), "");
  t.assert.strictEqual(store.read().projects.length, projects);
  // Someone chosen already is in it once, and the person themself, who is
  // in it anyway, is not put among the others: the box is emptied for
  // either.
  typePerson("Noor Haddad");
  t.assert.strictEqual(peopleChosen().length, 3);
  t.assert.strictEqual(box().value, "");
  typePerson("Ada Park");
  t.assert.strictEqual(box().value, "Ada Park");
  await click("dialog [data-person-add]");
  t.assert.strictEqual(peopleChosen().length, 3);
  t.assert.strictEqual(box().value, "");
  // With nothing typed neither adds anyone, and Enter makes no project.
  t.assert.strictEqual(enterIn(box()), true);
  await click("dialog [data-person-add]");
  await flush();
  t.assert.strictEqual(peopleChosen().length, 3);
  t.assert.strictEqual(store.read().projects.length, projects);

  // The cross takes someone out again, who is offered again.
  await click(
    $$("dialog [data-people] [data-name]")
      .find((one) => one.dataset.name === "Lena Brandt")
      .querySelector("[data-pill-x]"),
  );
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad", "Sam Visitor"]);
  t.assert.deepStrictEqual(
    namesOffered(),
    without("Noor Haddad", "Sam Visitor"),
  );
  t.assert.ok(namesOffered().includes("Lena Brandt"));

  // A name that is nobody's, left in the box, stops the project from being
  // made, which says why; those chosen stay chosen.
  typePerson("Nobody Known");
  await submit("dialog form");
  t.assert.strictEqual(
    text("dialog .sri-dialog-error"),
    "Not a name the app knows: Nobody Known. Choose from the names offered, or add them on the project's page.",
  );
  t.assert.deepStrictEqual(
    [store.read().projects.length, store.read().people.length],
    [projects, people],
  );
  t.assert.deepStrictEqual(peopleChosen(), ["Noor Haddad", "Sam Visitor"]);
  // Taken out of the box, the project is made with those chosen, in the
  // order they were chosen in, whoever makes it being its manager.
  typePerson("");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    projectNamed("Pill study").members.map((one) => [one.personId, one.role]),
    [
      [ada.id, "owner"],
      [noor.id, "member"],
      [sam.id, "member"],
    ],
  );
  t.assert.strictEqual(store.read().people.length, people);
});

// The thread finder of a topic's row in the New project dialog: its channel
// is chosen, which has the page ask Zulip for the channel's conversations,
// and then one of those, or none.
const findIn = async (row, channel, conversation) => {
  const finder = row.querySelector("[data-pick-channel]");
  finder.value = String(channel);
  finder.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  await flush();
  if (conversation !== undefined) {
    const found = row.querySelector("[data-pick-topic]");
    found.value = conversation;
    found.dispatchEvent(new dom.window.Event("change", {bubbles: true}));
    await flush();
  }
};

// What a topic's row says of its thread: whether one is to be made, and
// whether that can be said.
const threadMade = (row) => [
  row.querySelector("[data-topic-create]").checked,
  row.querySelector("[data-topic-create]").disabled,
];

test("the topics of a new project are rows in its dialog, each with its words, a cross and what becomes of its thread: one is made in the project's channel, one that is there is found and linked, or it has none", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  conversationsIn.set(301, ["Bond dimension", "Meetings", "Gauge fixing"]);
  t.after(async () => {
    conversationsIn.delete(301);
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Row study");
  });
  const library = () => store.read();
  const project = () => projectNamed("Row study");
  const channel = linkTo(301, "tensor networks");
  const row = (at) => topicRows()[at];
  const words = (at) => row(at).querySelector("[data-topic-text]");
  const input = () => $("dialog [data-topic-input]");
  const projects = library().projects.length;
  const topics = library().questions.length;
  const posts = zulipRan("zulipPost").length;
  await lookAgain();
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Row study");
  await change('dialog [name="channel"]', channel);
  t.assert.deepStrictEqual(
    [
      squashed(input().closest(".sri-field")),
      input().placeholder,
      $("dialog [data-topic-add]").type,
      $("dialog [data-topic-add]").title,
      $("dialog [data-topics-note]").hidden,
    ],
    [
      "Its topics +",
      "A topic: what is to be found out or decided",
      "button",
      "Add this topic",
      true,
    ],
  );
  t.assert.deepStrictEqual(topicsLaid(), []);

  // A topic is typed and added with "+", or with Enter, which is kept from
  // the browser and makes no project; its words are taken without the
  // spaces around them, and the box is empty again for the next. With
  // nothing typed neither adds a row.
  await addTopic("Which bond dimension?");
  t.assert.deepStrictEqual(topicsLaid(), [["Which bond dimension?", true, ""]]);
  t.assert.strictEqual(input().value, "");
  fill("dialog [data-topic-input]", "  Which gauge?  ");
  t.assert.strictEqual(enterIn(input()), true);
  await flush();
  t.assert.deepStrictEqual(topicsLaid(), [
    ["Which bond dimension?", true, ""],
    ["Which gauge?", true, ""],
  ]);
  t.assert.strictEqual(input().value, "");
  await addTopic("   ");
  t.assert.strictEqual(enterIn(input()), true);
  await flush();
  t.assert.strictEqual(topicRows().length, 2);
  t.assert.strictEqual(library().projects.length, projects);

  // A row: its words in a box of their own, a cross, and what becomes of
  // its thread, which is to be made unless the person says otherwise; the
  // way to one that is there already is folded away.
  t.assert.deepStrictEqual(
    [
      words(0).tagName,
      words(0).getAttribute("aria-label"),
      squashed(row(0).querySelector("[data-topic-x]")),
      row(0).querySelector("[data-topic-x]").type,
      row(0).querySelector("[data-topic-x]").getAttribute("aria-label"),
      squashed(row(0).querySelector(".sri-topic-thread .sri-check")),
      row(0).querySelector("[data-topic-create]").type,
      squashed(row(0).querySelector("[data-topic-link]")),
      row(0).querySelector("[data-topic-link]").type,
      row(0).querySelector("[data-topic-pick]").hidden,
    ],
    [
      "INPUT",
      "The topic",
      "×",
      "button",
      "Take this topic out again",
      "create a Zulip thread",
      "checkbox",
      "link a Zulip thread",
      "button",
      true,
    ],
  );
  t.assert.deepStrictEqual(threadMade(row(0)), [true, false]);

  // "link a Zulip thread" opens a finder in the row: the person's channels
  // by folder, and, once one is chosen, its conversations, which Zulip is
  // asked for. A conversation chosen there is the topic's thread: none is
  // to be made, which the box says and no longer lets be ticked.
  await click(row(1).querySelector("[data-topic-link]"));
  t.assert.strictEqual(row(1).querySelector("[data-topic-pick]").hidden, false);
  t.assert.strictEqual(row(0).querySelector("[data-topic-pick]").hidden, true);
  t.assert.deepStrictEqual(
    offeredBy(row(1).querySelector("[data-pick-channel]")),
    foldersOffered,
  );
  t.assert.deepStrictEqual(
    offeredBy(row(1).querySelector("[data-pick-topic]")),
    [["", "Then a conversation…"]],
  );
  const topicsAsked = zulipRan("zulipTopics").length;
  await findIn(row(1), 301);
  t.assert.deepStrictEqual(zulipRan("zulipTopics").slice(topicsAsked), [
    [zulipHome, 301],
  ]);
  const gauge = `${channel}/topic/Gauge.20fixing`;
  t.assert.deepStrictEqual(
    offeredBy(row(1).querySelector("[data-pick-topic]")),
    [
      ["", "Choose a conversation…"],
      [`${channel}/topic/Bond.20dimension`, "Bond dimension"],
      [`${channel}/topic/Meetings`, "Meetings"],
      [gauge, "Gauge fixing"],
    ],
  );
  t.assert.deepStrictEqual(threadMade(row(1)), [true, false]);
  await findIn(row(1), 301, gauge);
  t.assert.deepStrictEqual(threadMade(row(1)), [false, true]);
  // The other rows are as they were.
  t.assert.deepStrictEqual(threadMade(row(0)), [true, false]);
  // With no conversation chosen after all, one is to be made again.
  row(1).querySelector("[data-pick-topic]").value = "";
  row(1)
    .querySelector("[data-pick-topic]")
    .dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  t.assert.deepStrictEqual(threadMade(row(1)), [true, false]);
  row(1).querySelector("[data-pick-topic]").value = gauge;
  row(1)
    .querySelector("[data-pick-topic]")
    .dispatchEvent(new dom.window.Event("change", {bubbles: true}));
  t.assert.deepStrictEqual(threadMade(row(1)), [false, true]);
  // Folded away again, the finder keeps what was found.
  await click(row(1).querySelector("[data-topic-link]"));
  t.assert.strictEqual(row(1).querySelector("[data-topic-pick]").hidden, true);
  t.assert.deepStrictEqual(topicsLaid()[1], ["Which gauge?", false, gauge]);

  // A third is to have no thread; a fourth is worded anew where it stands;
  // a fifth is taken out with its cross; a sixth has its words emptied,
  // which makes it none; a seventh is longer than a topic may be, and is to
  // have no thread either. One more is typed and not added.
  await addTopic("Which truncation?");
  row(2).querySelector("[data-topic-create]").checked = false;
  await addTopic("Which sweep");
  words(3).value = "Which sweep order?";
  await addTopic("Not a topic after all");
  t.assert.strictEqual(topicRows().length, 5);
  await click(row(4).querySelector("[data-topic-x]"));
  t.assert.deepStrictEqual(
    topicsLaid().map(([said]) => said),
    [
      "Which bond dimension?",
      "Which gauge?",
      "Which truncation?",
      "Which sweep order?",
    ],
  );
  await addTopic("Emptied");
  words(4).value = "   ";
  await addTopic("Too long");
  words(5).value = "seed ".repeat(60);
  row(5).querySelector("[data-topic-create]").checked = false;
  fill("dialog [data-topic-input]", "Typed last");
  // Nothing is made or posted by any of this.
  t.assert.deepStrictEqual(
    [
      library().projects.length,
      library().questions.length,
      zulipRan("zulipPost").length,
    ],
    [projects, topics, posts],
  );

  // At Create each row is a topic of the new project, in the order of the
  // rows and under the words it then has; what was typed and not added is
  // one too, as if added.
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(project().channel, channel);
  const opened = () => library().questions.slice(topics);
  t.assert.deepStrictEqual(
    opened().map((one) => [one.text, one.detail, one.projectId]),
    [
      "Which bond dimension?",
      "Which gauge?",
      "Which truncation?",
      "Which sweep order?",
      // (The first 240 characters, less the space they end on.)
      "seed ".repeat(48).trim(),
      "Typed last",
    ].map((said) => [said, "", project().id]),
  );
  // Those whose box was left ticked are conversations in the project's
  // channel, each named after its topic, which the app makes at once; the
  // one that was found has the conversation found, and nothing is posted
  // for it; those unticked have none.
  await until(
    () => opened().filter((one) => one.threads.length === 1).length === 4,
  );
  const opener = (said) =>
    `**${said}**\nA topic of Row study, opened in Central Command by Ada Park.`;
  t.assert.deepStrictEqual(postsSince(posts), [
    [301, "Which bond dimension?", opener("Which bond dimension?")],
    [301, "Which sweep order?", opener("Which sweep order?")],
    [301, "Typed last", opener("Typed last")],
  ]);
  t.assert.deepStrictEqual(
    opened().map((one) =>
      one.threads.map((link) => link.replace(/\d+$/v, "N")),
    ),
    [
      [`${channel}/topic/Which.20bond.20dimension.3F/near/N`],
      [gauge],
      [],
      [`${channel}/topic/Which.20sweep.20order.3F/near/N`],
      [],
      [`${channel}/topic/Typed.20last/near/N`],
    ],
  );
  // None is made for the others later either: not at the next look, and
  // not at the page's next round.
  await lookAgain();
  await Promise.all(quarterMinutes.map(async (run) => run()));
  await wait(30);
  await flush();
  t.assert.strictEqual(postsSince(posts).length, 3);
  t.assert.deepStrictEqual(
    opened().map((one) => one.threads.length),
    [1, 1, 0, 1, 0, 1],
  );
});

test("the topics of a new project whose channel is to be made wait for the channel: once it is there each gets its thread in it, but for one that is linked or is to have none; given up, or with no channel chosen, none is made", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  conversationsIn.set(302, ["Paper of the week"]);
  t.after(async () => {
    conversationsIn.delete(302);
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    for (const title of ["Made study", "Given up study", "Bare study"]) {
      // eslint-disable-next-line no-await-in-loop
      await dropProject(title);
    }
  });
  const library = () => store.read();
  const row = (at) => topicRows()[at];
  const topics = library().questions.length;
  const posts = zulipRan("zulipPost").length;
  const channels = zulipRan("zulipCreateChannel").length;
  const opened = (title) =>
    library().questions.filter(
      (one) => one.projectId === projectNamed(title).id,
    );
  const paper = `${linkTo(302, "reading")}/topic/Paper.20of.20the.20week`;
  await lookAgain();

  // A new project with a new channel, Noor in it, and three topics: one
  // whose thread is to be made, one that is to have none, and one linked
  // to a conversation that is there, in another channel.
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Made study");
  await change('dialog [name="channel"]', "make");
  typePerson("Noor Haddad");
  await addTopic("To be made");
  await addTopic("To have none");
  row(1).querySelector("[data-topic-create]").checked = false;
  await addTopic("Linked");
  await click(row(2).querySelector("[data-topic-link]"));
  await findIn(row(2), 302, paper);
  t.assert.deepStrictEqual(topicsLaid(), [
    ["To be made", true, ""],
    ["To have none", false, ""],
    ["Linked", false, paper],
  ]);
  await submit("dialog form");
  // The project is made, with its topics and no channel yet: nothing is
  // made or posted in Zulip, and no topic but the linked one has a thread.
  t.assert.deepStrictEqual(
    [
      projectNamed("Made study").channel,
      zulipRan("zulipCreateChannel").length,
      zulipRan("zulipPost").length,
    ],
    ["", channels, posts],
  );
  t.assert.deepStrictEqual(
    opened("Made study").map((one) => [one.text, one.threads]),
    [
      ["To be made", []],
      ["To have none", []],
      ["Linked", [paper]],
    ],
  );
  // Once its page is drawn the channel's folder is asked, as whenever a
  // channel is made for a project; still nothing is posted.
  await wait(20);
  await flush();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "A Zulip channel for the project",
  );
  t.assert.deepStrictEqual(
    [zulipRan("zulipCreateChannel").length, zulipRan("zulipPost").length],
    [channels, posts],
  );
  await submit("dialog form");
  await until(() => opened("Made study")[0].threads.length === 1);
  // The channel is made, with the project's people in it, and then the
  // thread of the one topic that waited for it, in that channel.
  const made = `${zulipHome}/#narrow/channel/97-Made-study`;
  t.assert.strictEqual(projectNamed("Made study").channel, made);
  t.assert.deepStrictEqual(zulipRan("zulipCreateChannel").slice(channels), [
    [
      undefined,
      {name: "Made study", description: "", members: [11, 12], folder: null},
    ],
  ]);
  t.assert.deepStrictEqual(postsSince(posts), [
    [
      97,
      "To be made",
      "**To be made**\nA topic of Made study, opened in Central Command by Ada Park.",
    ],
  ]);
  t.assert.deepStrictEqual(
    opened("Made study").map((one) =>
      one.threads.map((link) => link.replace(/\d+$/v, "N")),
    ),
    [[`${made}/topic/To.20be.20made/near/N`], [], [paper]],
  );
  // Its sprint was not to be planned: nothing more is asked.
  await wait(20);
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(library().questions.length, topics + 3);

  // The channel given up where its folder is asked: the project has none,
  // its topic no thread, and nothing is posted. Its sprint, which was to
  // be planned, is gone on to, and says that the project has no channel.
  await click('.sri-nav-item[data-go="projects"]');
  await click('[data-act="new-project"]');
  fill('dialog [name="title"]', "Given up study");
  await change('dialog [name="channel"]', "make");
  await addTopic("Waits in vain");
  await submit("dialog form");
  await wait(20);
  await flush();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "A Zulip channel for the project",
  );
  await click("dialog [data-cancel]");
  await wait(20);
  await flush();
  t.assert.deepStrictEqual(
    [
      projectNamed("Given up study").channel,
      opened("Given up study").map((one) => [one.text, one.threads]),
      zulipRan("zulipCreateChannel").length,
      zulipRan("zulipPost").length,
    ],
    ["", [["Waits in vain", []]], channels + 1, posts + 1],
  );
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Plan sprint meetings: Given up study (1 of 2)",
  );
  t.assert.match(
    text("dialog .sri-dialog-note"),
    /^ The project has no Zulip channel yet, so its meetings are posted nowhere/v,
  );
  await click("dialog [data-cancel]");
  await flush();

  // A project with no channel: its topic is opened, and no thread is made
  // for it, though its box was left ticked; nothing more is asked.
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Bare study");
  t.assert.strictEqual($('dialog [name="channel"]').value, "");
  await addTopic("No channel, no thread");
  t.assert.deepStrictEqual(threadMade(row(0)), [true, false]);
  await submit("dialog form");
  await wait(20);
  await flush();
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    [
      projectNamed("Bare study").channel,
      opened("Bare study").map((one) => [one.text, one.threads]),
      zulipRan("zulipCreateChannel").length,
      zulipRan("zulipPost").length,
    ],
    ["", [["No channel, no thread", []]], channels + 1, posts + 1],
  );
});

test("a project made of a Zulip channel starts with a topic for each of the channel's conversations, which is its thread, but for the one its meetings are posted in: any of them is taken out before the project is made, and where Zulip cannot be asked there are none", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    conversationsIn.delete(302);
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("reading");
  });
  const library = () => store.read();
  const channel = linkTo(302, "reading");
  const threadOf = (name) =>
    `${channel}/topic/${encodeURIComponent(name).replaceAll("%", ".")}`;
  const note = () => $("dialog [data-topics-note]");
  const row = (at) => topicRows()[at];
  // The channel is picked on the Zulip side: Ada and Noor are in it.
  const drafted = async () => {
    await click('[data-workspace="zulip"]');
    heard["sri-draft-project"](
      {},
      {
        title: "reading",
        description: "What we read",
        channel,
        members: [11, 12],
      },
    );
    await flush();
  };

  const projects = library().projects.length;
  const topics = library().questions.length;
  const posts = zulipRan("zulipPost").length;
  await lookAgain();

  // Zulip cannot be asked (no tab of the organization is open, or it
  // refuses): the dialog says so under where its topics are, and has none;
  // one is added by hand all the same.
  let topicsAsked = zulipRan("zulipTopics").length;
  await drafted();
  t.assert.strictEqual(
    text("dialog .sri-dialog-title"),
    "Project from a Zulip channel",
  );
  t.assert.deepStrictEqual(zulipRan("zulipTopics").slice(topicsAsked), [
    [zulipHome, 302],
  ]);
  t.assert.deepStrictEqual(
    [note().hidden, note().textContent, topicsLaid()],
    [
      false,
      "Zulip could not be asked for the channel's conversations: add topics by hand, or later.",
      [],
    ],
  );
  await addTopic("Added by hand");
  t.assert.deepStrictEqual(topicsLaid(), [["Added by hand", true, ""]]);
  await click("dialog [data-cancel]");
  zulipSays = (script) => {
    if (ran(script).name === "zulipTopics") {
      throw new Error("The Zulip page went away.");
    }

    return zulipToPickIn(script);
  };

  await drafted();
  t.assert.deepStrictEqual(
    [note().textContent, topicsLaid()],
    [
      "Zulip could not be asked for the channel's conversations: add topics by hand, or later.",
      [],
    ],
  );
  await click("dialog [data-cancel]");

  // A channel with no conversation yet, or with none but the one its
  // meetings are posted in: the dialog says that it has none.
  zulipSays = zulipToPickIn;
  for (const none of [[], ["Meetings"]]) {
    conversationsIn.set(302, none);
    // eslint-disable-next-line no-await-in-loop
    await drafted();
    t.assert.deepStrictEqual(
      [note().hidden, note().textContent, topicsLaid()],
      [false, "The channel has no conversations yet.", []],
    );
    // eslint-disable-next-line no-await-in-loop
    await click("dialog [data-cancel]");
  }

  // While Zulip is asked the dialog says so, and the person goes on with
  // it: what they add meanwhile stays, and the channel's conversations
  // follow it.
  conversationsIn.set(302, [
    "Paper of the week",
    "Meetings",
    "Scheduling",
    "Old business",
  ]);
  let answer;
  const later = new Promise((resolve) => {
    answer = resolve;
  });
  zulipSays = (script) =>
    ran(script).name === "zulipTopics" ? later : zulipToPickIn(script);
  await drafted();
  t.assert.deepStrictEqual(
    [note().hidden, note().textContent, topicsLaid()],
    [false, "Asking Zulip for the channel's conversations…", []],
  );
  await addTopic("Who presents next?");
  answer({topics: conversationsIn.get(302)});
  await flush();
  // A topic for each conversation, under the conversation's name, in
  // Zulip's order: it has that conversation as its thread, which the row
  // says in place of the choice of making or linking one. The one named
  // Meetings is the project's meetings thread, and no topic.
  t.assert.deepStrictEqual(topicsLaid(), [
    ["Who presents next?", true, ""],
    ["Paper of the week", undefined, threadOf("Paper of the week")],
    ["Scheduling", undefined, threadOf("Scheduling")],
    ["Old business", undefined, threadOf("Old business")],
  ]);
  t.assert.strictEqual(
    note().textContent,
    "A topic for each of the channel's 3 conversations, which is its thread: take out with × what is no topic of the project.",
  );
  t.assert.deepStrictEqual(
    [1, 2, 3].map((at) => [
      squashed(row(at).querySelector(".sri-topic-thread")),
      row(at).querySelector("[data-topic-link]"),
      row(at).querySelector("[data-thread-pick]"),
    ]),
    [
      ["its thread: reading › Paper of the week", null, null],
      ["its thread: reading › Scheduling", null, null],
      ["its thread: reading › Old business", null, null],
    ],
  );
  // The channel is the one chosen where a project's channel is, and the
  // channel's people who are known here are said to be put in the project.
  t.assert.strictEqual($('dialog [name="channel"]').value, channel);
  t.assert.match(
    text(".sri-draft-note"),
    /^ From the channel reading\. Nothing is made until you choose Create\. .* the 1 person in the channel is put in the project/v,
  );
  // (The channel, which is the person's, is named in its colour, if Zulip
  // gives it one: this one has none.)
  t.assert.strictEqual(
    $(".sri-draft-note .sri-channel-name").getAttribute("style"),
    "",
  );
  // One conversation is no topic of the project and is taken out; another
  // is worded anew. Nothing is made until the person says so.
  await click(row(3).querySelector("[data-topic-x]"));
  row(1).querySelector("[data-topic-text]").value = "What we read this week";
  t.assert.deepStrictEqual(
    [library().projects.length, library().questions.length],
    [projects, topics],
  );
  $('dialog [name="planSprint"]').checked = false;
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  const made = projectNamed("reading");
  t.assert.deepStrictEqual(
    [
      made.channel,
      made.description,
      made.members.map(
        (one) => library().people.find((each) => each.id === one.personId).name,
      ),
    ],
    [channel, "What we read", ["Ada Park", "Noor Haddad"]],
  );
  // The topics are opened in it: each of the channel's with its
  // conversation, for which nothing is posted; the one added by hand gets
  // a thread of its own in the channel.
  const opened = () => library().questions.slice(topics);
  await until(() => opened()[0]?.threads.length === 1);
  t.assert.deepStrictEqual(
    opened().map((one) => [
      one.text,
      one.projectId,
      one.threads.map((link) => link.replace(/\/near\/\d+$/v, "/near/N")),
    ]),
    [
      [
        "Who presents next?",
        made.id,
        [`${threadOf("Who presents next?")}/near/N`],
      ],
      ["What we read this week", made.id, [threadOf("Paper of the week")]],
      ["Scheduling", made.id, [threadOf("Scheduling")]],
    ],
  );
  t.assert.deepStrictEqual(postsSince(posts), [
    [
      302,
      "Who presents next?",
      "**Who presents next?**\nA topic of reading, opened in Central Command by Ada Park.",
    ],
  ]);
  // The project names no meetings thread of its own by this.
  t.assert.strictEqual(made.meetings, "");
  await dropProject("reading");

  // The dialog given up while Zulip is still asked: what comes back goes
  // nowhere, and a dialog opened after it has none of it.
  let late;
  const lost = new Promise((resolve) => {
    late = resolve;
  });
  zulipSays = (script) =>
    ran(script).name === "zulipTopics" ? lost : zulipToPickIn(script);
  await drafted();
  await click("dialog [data-cancel]");
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  late({topics: ["Paper of the week"]});
  await flush();
  t.assert.deepStrictEqual(topicsLaid(), []);
  t.assert.strictEqual($("dialog [data-topics-note]").hidden, true);
  await click("dialog [data-cancel]");

  // Of a channel with many conversations, the sixty last written in are
  // offered as topics, which the dialog counts.
  zulipSays = zulipToPickIn;
  conversationsIn.set(
    302,
    Array.from({length: 70}, (_, at) => `Conversation ${at + 1}`),
  );
  topicsAsked = zulipRan("zulipTopics").length;
  await drafted();
  t.assert.strictEqual(zulipRan("zulipTopics").length, topicsAsked + 1);
  t.assert.deepStrictEqual(
    [topicRows().length, topicsLaid()[0][0], topicsLaid().at(-1)[0]],
    [60, "Conversation 1", "Conversation 60"],
  );
  t.assert.match(
    note().textContent,
    /^A topic for each of the channel's 60 conversations, /v,
  );
  await click("dialog [data-cancel]");
  t.assert.strictEqual(library().projects.length, projects);
});

test("Enter in the words of a topic that stands in the New project dialog does not create the project either", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Entered study");
  });
  await lookAgain();
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Entered study");
  await addTopic("Which seeds");
  // The topic is worded anew where it stands, and Enter is pressed there,
  // as it is in the box the topic was typed into: the browser, which sends
  // a dialog's form at Enter in one of its one-line boxes, is kept from it.
  const words = $("dialog [data-topic-text]");
  words.value = "Which seeds first?";
  t.assert.strictEqual(enterIn(words), true);
  await flush();
  t.assert.strictEqual(projectNamed("Entered study"), undefined);
  t.assert.deepStrictEqual(topicsLaid(), [["Which seeds first?", true, ""]]);
});

// What the calendar was asked to call the one event that the sprint's
// meetings of the test below are in it as.
const sprintInvited = {name: undefined};

test("the sprint planner's invitations are asked of the calendar once, after its dialog is shut: for the first of the meetings made, and with it all of them as one event that repeats, or for a single meeting that meeting's own event; kept in Central Command only, or given up, nothing is asked", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    if (projectNamed("Invited sprint")) {
      await cleared();
    }

    await dropProject("Invited sprint");
  });
  const library = () => store.read();
  const project = () => projectNamed("Invited sprint");
  const made = () =>
    library()
      .plans.filter((one) => one.projectId === project().id)
      .toSorted((a, b) => a.date.localeCompare(b.date));
  const day = (days) => toDay(addDays(new Date(), days));
  // The second step of the planner, for a sprint of so many weeks that
  // begins in two weeks.
  const laidOut = async (weeks) => {
    await openProject("Invited sprint");
    await click('.sri-section [data-act="plan-sprint"]');
    fill('dialog [name="weeks"]', weeks);
    fill('dialog [name="date"]', day(14));
    await submit("dialog form");
    t.assert.match(text("dialog .sri-dialog-title"), /\(2 of 2\)$/v);
  };

  const after = () =>
    $$('dialog [name="after"]').map((radio) => [radio.value, radio.checked]);
  const settled = async () => {
    await wait(30);
    await flush();
  };

  // (They go again between the parts of this test, whether or not they
  // are in the calendar, which here is nobody's.)
  const cleared = async () => {
    const {id} = project();
    store.change((draft) => {
      draft.plans = draft.plans.filter((one) => one.projectId !== id);
    });
    await lookAgain();
  };

  store.act({type: "create-project", title: "Invited sprint", description: ""});
  store.act({type: "add-member", id: project().id, name: "Noor Haddad"});
  await lookAgain();
  const plans = library().plans.length;

  // One of the two is chosen, never both. With invitations chosen and the
  // planner given up, nothing is made and the calendar is asked nothing.
  await laidOut("2");
  t.assert.deepStrictEqual(after(), [
    ["google", false],
    ["keep", true],
  ]);
  await click('dialog [name="after"][value="google"]');
  t.assert.deepStrictEqual(after(), [
    ["google", true],
    ["keep", false],
  ]);
  let asked = planEventAsked.length;
  await click("dialog [data-cancel]");
  await settled();
  t.assert.deepStrictEqual(
    [library().plans.length, planEventAsked.length],
    [plans, asked],
  );

  // Kept in Central Command only, which is what is chosen unless the
  // person says otherwise: the meetings are made, none has an event, and
  // the calendar is asked nothing.
  await laidOut("2");
  await submit("dialog form");
  await settled();
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(
    [made().map((one) => one.event), planEventAsked.length],
    [[null, null], asked],
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "2 meetings planned for Invited sprint.",
  );
  await cleared();

  // With invitations, three meetings: the calendar is asked once, for the
  // first of them and as for a series, when the dialog is shut and not
  // while it stands open. They are then one event that repeats, which the
  // page says.
  await laidOut("3");
  await click('dialog [name="after"][value="google"]');
  asked = planEventAsked.length;
  const events = calendarAsked.length;
  await submit("dialog form");
  await until(() => made().every((one) => one.event !== null));
  await settled();
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(made().length, 3);
  t.assert.deepStrictEqual(planEventAsked.slice(asked), [
    [made()[0].id, "send-series"],
  ]);
  t.assert.deepStrictEqual(planEventBehindDialog.slice(asked), [false]);
  t.assert.strictEqual(new Set(made().map((one) => one.series.id)).size, 1);
  t.assert.strictEqual(new Set(made().map((one) => one.event.master)).size, 1);
  t.assert.notStrictEqual(made()[0].event.master, "");
  // One event was made in the calendar, not one for each meeting. (What
  // it is called there is held against what it should be in the test after
  // this one, so that this one goes on.)
  const masters = calendarAsked
    .slice(events)
    .filter(([kind, id]) => kind === "save" && id === null);
  t.assert.strictEqual(masters.length, 1);
  [[, , sprintInvited.name]] = masters;
  t.assert.match(sprintInvited.name, /Invited sprint: sprint sync$/v);
  t.assert.strictEqual(
    text(".sri-status"),
    "The series is in Google Calendar as one event that repeats. Google tells those invited.",
  );
  await cleared();

  // With invitations, one meeting, the others taken out: the calendar is
  // asked once for that meeting's own event.
  await laidOut("2");
  await click($("dialog .sri-sprint-meeting [data-drop]"));
  t.assert.strictEqual(text("dialog [type=submit]").trim(), "Plan 1 meeting");
  await click('dialog [name="after"][value="google"]');
  asked = planEventAsked.length;
  const saved = calendarAsked.length;
  await submit("dialog form");
  await until(() => made().length === 1 && made()[0].event !== null);
  await settled();
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(planEventAsked.slice(asked), [
    [made()[0].id, "send"],
  ]);
  t.assert.deepStrictEqual(planEventBehindDialog.slice(asked), [false]);
  t.assert.deepStrictEqual(
    [made()[0].series, made()[0].date, made()[0].type],
    [null, day(21), "roundoff"],
  );
  t.assert.deepStrictEqual(
    calendarAsked.slice(saved).map(([kind, id]) => [kind, id]),
    [["save", null]],
  );
  t.assert.strictEqual(
    text(".sri-status"),
    "In Google Calendar. Google tells those invited.",
  );
});

test("a sprint's meetings that go into the calendar from the planner, under the name the planner offers for them, are one event there that names their project once", (t) => {
  // The planner offers "Invited sprint: sprint sync" as what the meetings
  // are called, which was left as it was: the event that repeats is called
  // that, and not the project's name before it a second time.
  t.assert.strictEqual(sprintInvited.name, "Invited sprint: sprint sync");
});

test('a project\'s page says where the project is discussed and kept once the round "!" in its head is pressed, and what its parts are for once the "?" is: each stays pressed, from page to page, until it is pressed again', async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    await dropProject("Round study");
    await dropProject("Plain study");
  });
  const channel = linkTo(301, "tensor networks");
  const thread = `${channel}/topic/Meetings/near/7`;
  store.act({
    type: "create-project",
    title: "Round study",
    description: "",
    channel,
  });
  store.act({
    type: "project-meetings",
    id: projectNamed("Round study").id,
    thread,
  });
  store.act({type: "create-project", title: "Plain study", description: ""});
  await lookAgain();
  await openProject("Round study");
  const round = (act) => $(`.sri-head-actions [data-act="${act}"]`);
  const pressed = (act) => [
    round(act).getAttribute("aria-pressed"),
    round(act).classList.contains("sri-round-on"),
  ];
  const colored = (color) => {
    const probe = document.createElement("span");
    probe.style.color = color;
    return probe.style.color;
  };

  // Two round buttons stand before the others in the page's head, and say
  // what each is for; neither is pressed.
  t.assert.deepStrictEqual(
    [...$(".sri-head-actions").children]
      .slice(0, 3)
      .map((button) => [
        squashed(button),
        button.dataset.act,
        button.classList.contains("sri-round"),
        button.getAttribute("aria-label"),
      ]),
    [
      ["!", "project-info", true, "Where this project is discussed and kept"],
      ["?", "page-help", true, "What the parts of this page are for"],
      ["Edit", "edit-project", false, null],
    ],
  );
  t.assert.deepStrictEqual(
    [round("project-info").title, round("page-help").title],
    [
      "Where this project is discussed and kept",
      "What the parts of this page are for",
    ],
  );
  t.assert.deepStrictEqual(pressed("project-info"), ["false", false]);
  t.assert.deepStrictEqual(pressed("page-help"), ["false", false]);
  // Nothing of its channel, its meetings thread or where it is kept is
  // said.
  for (const part of [
    ".sri-project-info",
    ".sri-project-channel",
    ".sri-share-line",
    ".sri-channel-name",
  ]) {
    t.assert.strictEqual($(part), null, part);
  }

  // "!" pressed: under the head a note says it. The channel by its name,
  // in the colour Zulip gives it and leading to it, with nothing before
  // the name; the conversation its meetings are posted in; and where the
  // project is kept, with the way to bring it up to date.
  await click(round("project-info"));
  t.assert.deepStrictEqual(pressed("project-info"), ["true", true]);
  t.assert.deepStrictEqual(pressed("page-help"), ["false", false]);
  const info = () => $(".sri-project-info");
  t.assert.deepStrictEqual(
    [
      info().getAttribute("role"),
      info().previousElementSibling.className,
      [...info().children].map((line) => line.className),
    ],
    [
      "note",
      "sri-head",
      ["sri-lede sri-project-channel", "sri-lede sri-share-line"],
    ],
  );
  t.assert.match(
    squashed(info().querySelector(".sri-project-channel")),
    /^tensor networks ?; its meetings are posted in tensor networks › Meetings$/v,
  );
  t.assert.doesNotMatch(info().textContent, /Discussed in/v);
  const name = info().querySelector(".sri-channel-name");
  t.assert.deepStrictEqual(
    [squashed(name), colorOf(name, "color")],
    ["tensor networks", colored("#112233")],
  );
  t.assert.deepStrictEqual(
    $$(".sri-project-channel [data-act='open-thread']").map(
      (link) => link.dataset.id,
    ),
    [channel, thread],
  );
  t.assert.match(
    squashed(info().querySelector(".sri-share-line")),
    /^Not on Iliad's server yet\. .* Try now$/v,
  );
  // It stays pressed on another project's page. One with no channel has
  // only where it is kept there; that it has no channel, and the way to
  // make one, is said in its head, pressed or not.
  await openProject("Plain study");
  t.assert.deepStrictEqual(pressed("project-info"), ["true", true]);
  t.assert.deepStrictEqual(
    [...info().children].map((line) => line.className),
    ["sri-lede sri-share-line"],
  );
  const noChannel = () => $(".sri-head .sri-project-channel");
  t.assert.match(
    squashed(noChannel()),
    /^No Zulip channel yet\. Create one for it$/v,
  );
  t.assert.strictEqual($(".sri-channel-name"), null);
  // Pressed again, the note goes, there and on the other project's page.
  await click(round("project-info"));
  t.assert.deepStrictEqual(pressed("project-info"), ["false", false]);
  t.assert.strictEqual(info(), null);
  t.assert.match(squashed(noChannel()), /^No Zulip channel yet\./v);
  await openProject("Round study");
  t.assert.deepStrictEqual(pressed("project-info"), ["false", false]);
  t.assert.strictEqual(info(), null);

  // What the parts of the page are for (who the people are, what the
  // threads and pages are) is written on it and not shown: the stylesheet
  // hides it until the page is marked as asked.
  const main = () => $(".sri-main");
  const helps = () =>
    $$(".sri-main .sri-help").map((one) => [
      one.tagName,
      one.closest("section").querySelector(".sri-heading").textContent,
      squashed(one),
    ]);
  const ofPeople =
    /^Names are the organization's Zulip accounts\. The project is not on Iliad's server yet; once it is, everyone in it has it\./v;
  t.assert.strictEqual(main().hasAttribute("data-help"), false);
  t.assert.deepStrictEqual(
    helps().map(([tag, part]) => [tag, part]),
    [
      ["P", "People"],
      ["P", "Relevant threads and pages"],
    ],
  );
  t.assert.match(helps()[0][2], ofPeople);
  t.assert.strictEqual(
    helps()[1][2],
    "Everything in tensor networks is the project's; here go conversations elsewhere in Zulip, and pages elsewhere (the wiki), that bear on it.",
  );
  const sheet = await fs.readFile(
    new URL("../app/renderer/css/sri.css", import.meta.url),
    "utf8",
  );
  t.assert.match(
    sheet,
    /\.sri-main:not\(\[data-help\]\) \.sri-help \{\s*display: none;\s*\}/v,
  );
  // "?" pressed: the page is marked, and the button says that it is.
  await click(round("page-help"));
  t.assert.strictEqual(main().hasAttribute("data-help"), true);
  t.assert.deepStrictEqual(pressed("page-help"), ["true", true]);
  t.assert.deepStrictEqual(pressed("project-info"), ["false", false]);
  t.assert.match(helps()[0][2], ofPeople);
  // It stays so on the other pages and on another project's, whose parts
  // are explained in its own words.
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.strictEqual(text(".sri-title"), "Projects");
  t.assert.strictEqual(main().hasAttribute("data-help"), true);
  await openProject("Plain study");
  t.assert.strictEqual(main().hasAttribute("data-help"), true);
  t.assert.deepStrictEqual(pressed("page-help"), ["true", true]);
  t.assert.strictEqual(
    helps()[1][2],
    "Conversations in Zulip and pages elsewhere (the wiki) that bear on this project.",
  );
  // Pressed again, the page is marked no more, on any page.
  await click(round("page-help"));
  t.assert.strictEqual(main().hasAttribute("data-help"), false);
  t.assert.deepStrictEqual(pressed("page-help"), ["false", false]);
  await click('.sri-nav-item[data-go="projects"]');
  t.assert.strictEqual(main().hasAttribute("data-help"), false);
});

test("where a project's channel is named in its colour, what Zulip gives for a colour that is none is not put in the page", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  const said = toPick.channels;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    toPick.channels = said;
    zulipSays = () => undefined;
    serviceSays = service;
    if ($('[data-act="project-info"]')) {
      await showInfo(false);
    }

    await dropProject("Colour study");
  });
  store.act({
    type: "create-project",
    title: "Colour study",
    description: "",
    channel: linkTo(301, "tensor networks"),
  });
  // A project's own marks take a colour of Zulip's only if it is one (see
  // "a project is shown in the colour of its Zulip channel, or in one of
  // its own"): the channel's name where the page says where the project is
  // discussed is held to the same.
  toPick.channels = {
    ...said,
    colors: [[301, "red; background: url(https://example.org/x)"]],
  };
  await lookAgain();
  await openProject("Colour study");
  await showInfo();
  const name = $(".sri-project-info .sri-channel-name");
  t.assert.strictEqual(squashed(name), "tensor networks");
  t.assert.doesNotMatch(name.getAttribute("style"), /url|background|;/v);
  t.assert.strictEqual(name.style.background, "");
});

// The project whose meetings the two tests below look at, on its line and
// in its month: the meetings, by what each is in the tests.
const timeline = {};

test("a project's dated meetings stand on a line from the first to the last, with today marked: one of them is chosen, the next one unless another is clicked, and shows the to-dos due by it, the person's own apart from the others'", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    await dropProject("Past study");
    await dropProject("Undated study");
  });
  const [ada, noor] = ["Ada Park", "Noor Haddad"].map((name) =>
    personCalled(name),
  );
  const day = (days) => toDay(addDays(new Date(), days));
  const shown = (date) => shortDay(...date.split("-").map(Number));
  const meeting = (project, title, date, time, planType, wasHeld = false) => {
    const {id} = store
      .act({
        type: "plan-meeting",
        projectId: projectNamed(project).id,
        questionId: null,
        title,
        ...(planType !== undefined && {planType}),
      })
      .plans.at(-1);
    if (date !== null) {
      store.act({type: "save-plan", id, title, date, time, minutes: 30});
    }

    if (wasHeld) {
      store.act({type: "plan-held", id, held: true});
    }

    return id;
  };

  // A project in a channel that Zulip gives a colour, with Noor in it and
  // seven meetings, planned in no order: a kick-off that was held ten days
  // ago, a checkpoint three days ago that was not, a checkpoint in four
  // days, a round-off and a plain meeting in eleven, a meeting in eighteen
  // that has no time, and one that has no day.
  store.act({
    type: "create-project",
    title: "Timeline study",
    description: "",
    channel: linkTo(301, "tensor networks"),
  });
  const {id: projectId} = projectNamed("Timeline study");
  store.act({type: "add-member", id: projectId, name: "Noor Haddad"});
  Object.assign(timeline, {
    close: meeting(
      "Timeline study",
      "Sprint end",
      day(11),
      "10:00",
      "roundoff",
    ),
    last: meeting("Timeline study", "Next sprint", day(18), null),
    past: meeting("Timeline study", "Midway", day(-3), "10:00", "checkpoint"),
    undated: meeting("Timeline study", "Some day", null),
    again: meeting("Timeline study", "Afterthoughts", day(11), "16:00"),
    kickoff: meeting(
      "Timeline study",
      "Sprint start",
      day(-10),
      "10:00",
      "kickoff",
      true,
    ),
    next: meeting(
      "Timeline study",
      "Nearly there",
      day(4),
      "14:30",
      "checkpoint",
    ),
  });
  // Its to-dos: the person's own and Noor's, with a day or none, one done,
  // and one that is nobody's yet and came out of the next meeting.
  const todo = (words, ownerId, due, planId = null) =>
    store
      .act({type: "add-task", projectId, text: words, ownerId, planId, due})
      .projects.find((one) => one.id === projectId)
      .tasks.at(-1).id;
  todo("Mine by the next", ada.id, day(2));
  todo("Noor's on the day", noor.id, day(4));
  todo("Out of the meeting", null, null, timeline.next);
  todo("Mine by the end", ada.id, day(9));
  todo("Noor's, long due", noor.id, day(-8));
  todo("Mine, with no day", ada.id, null);
  store.act({
    type: "set-task",
    projectId,
    id: todo("Mine, done by midway", ada.id, day(-3)),
    status: "done",
  });
  todo("Noor's for the new sprint", noor.id, day(15));
  await lookAgain();
  await openProject("Timeline study");

  // The line stands between the project's to-dos and the list of its
  // meetings, and counts those that have a day.
  const section = () => $(".sri-track-section");
  t.assert.deepStrictEqual(
    [
      section().previousElementSibling.querySelector(".sri-heading")
        .textContent,
      squashed(section().querySelector(".sri-section-head")),
      section().nextElementSibling.querySelector(".sri-heading").textContent,
    ],
    ["To-dos", "Timeline 6 meetings", "Meetings"],
  );
  // Each is a dot on it, in the order of their days and times, as far
  // along as its day lies between the first and the last (of twenty-eight
  // days here, with today on the tenth); it says its day and what kind of
  // meeting it is, and its name where the pointer rests. One that was held
  // is marked so, every other one has its words under the line, and the
  // dots are the project's colour.
  const dots = () => $$(".sri-track .sri-track-dot");
  const placed = (mark) =>
    /left: (?<at>[\d.]+%)/v.exec(mark.getAttribute("style")).groups.at;
  const dotsShown = () =>
    dots().map((dot) => [
      dot.dataset.id,
      squashed(dot.querySelector(".sri-track-label")),
      dot.title,
      placed(dot),
      ["sri-track-held", "sri-track-chosen", "sri-track-low"]
        .filter((mark) => dot.classList.contains(mark))
        .join(" "),
    ]);
  const line = (chosen) =>
    [
      [
        "kickoff",
        `${shown(day(-10))} · Kick-off`,
        "Sprint start",
        "4.00%",
        "sri-track-held",
      ],
      [
        "past",
        `${shown(day(-3))} · Checkpoint`,
        "Midway",
        "27.00%",
        "sri-track-low",
      ],
      ["next", `${shown(day(4))} · Checkpoint`, "Nearly there", "50.00%", ""],
      [
        "close",
        `${shown(day(11))} · Round-off`,
        "Sprint end",
        "73.00%",
        "sri-track-low",
      ],
      ["again", shown(day(11)), "Afterthoughts", "73.00%", ""],
      ["last", shown(day(18)), "Next sprint", "96.00%", "sri-track-low"],
    ].map(([which, label, title, at, marks]) => [
      timeline[which],
      label,
      title,
      at,
      which === chosen
        ? [
            ...marks.split(" ").filter((mark) => mark === "sri-track-held"),
            "sri-track-chosen",
            ...marks.split(" ").filter((mark) => mark === "sri-track-low"),
          ].join(" ")
        : marks,
    ]);
  t.assert.deepStrictEqual(dotsShown(), line("next"));
  t.assert.deepStrictEqual(
    [
      $(".sri-track").getAttribute("role"),
      $(".sri-track .sri-track-line").tagName,
      new Set(dots().map((dot) => dot.tagName)).size,
      dots()[0].tagName,
      dots()[0].dataset.act,
      dots()[0].getAttribute("role"),
    ],
    ["list", "SPAN", 1, "BUTTON", "timeline-pick", "listitem"],
  );
  for (const dot of dots()) {
    t.assert.match(dot.getAttribute("style"), /--sri-dot: #112233$/v);
  }

  // Today is marked on the line, where it lies among them.
  t.assert.deepStrictEqual(
    $$(".sri-track .sri-track-today").map((mark) => [mark.title, placed(mark)]),
    [["Today", "36.86%"]],
  );

  // One meeting is chosen: unless the person chooses, the next one from
  // today on. Under the line it is named, which leads to its page, with
  // when it is and what kind it is, and then the to-dos due by it: those
  // due on its day or since the meeting before it, and those that came out
  // of it; the person's own first, then the others', each with whose it
  // is, its day and where it stands.
  const chosen = () => {
    const link = $(".sri-track-chosen-meeting .sri-track-title button");
    return [
      link.dataset.act,
      link.dataset.id,
      squashed(link),
      squashed($(".sri-track-chosen-meeting .sri-track-title .sri-row-meta")),
    ];
  };

  const dueShown = () =>
    [...$(".sri-track-chosen-meeting").children]
      .slice(1)
      .map((one) =>
        one.tagName === "UL"
          ? [...one.children].map((todoShown) => [
              squashed(todoShown.querySelector(".sri-row-title")),
              squashed(todoShown.querySelector(".sri-row-meta")),
              todoShown.classList.contains("sri-step-done"),
            ])
          : [one.className, squashed(one)],
      );
  const pick = async (which) =>
    click(dots().find((dot) => dot.dataset.id === timeline[which]));
  t.assert.deepStrictEqual(chosen(), [
    "show-plan",
    timeline.next,
    "Nearly there",
    `${shown(day(4))}, 14:30 · Checkpoint`,
  ]);
  t.assert.deepStrictEqual(dueShown(), [
    ["sri-track-whose", "Your to-dos by then"],
    [["Mine by the next", `Ada Park · due ${shown(day(2))} · open`, false]],
    ["sri-track-whose", "The others'"],
    [
      ["Noor's on the day", `Noor Haddad · due ${shown(day(4))} · open`, false],
      ["Out of the meeting", "unclaimed · open", false],
    ],
  ]);

  // A dot clicked chooses its meeting, which the line shows. One that is
  // past and was not held: what was due between the meeting before it and
  // its own day, a to-do that is done being struck through.
  await pick("past");
  t.assert.deepStrictEqual(dotsShown(), line("past"));
  t.assert.deepStrictEqual(chosen(), [
    "show-plan",
    timeline.past,
    "Midway",
    `${shown(day(-3))}, 10:00 · Checkpoint`,
  ]);
  t.assert.deepStrictEqual(dueShown(), [
    ["sri-track-whose", "Your to-dos by then"],
    [["Mine, done by midway", `Ada Park · due ${shown(day(-3))} · done`, true]],
    ["sri-track-whose", "The others'"],
    [["Noor's, long due", `Noor Haddad · due ${shown(day(-8))} · open`, false]],
  ]);
  // One by which only the person has something to do names no others.
  await pick("close");
  t.assert.deepStrictEqual(dotsShown(), line("close"));
  t.assert.deepStrictEqual(chosen().slice(1), [
    timeline.close,
    "Sprint end",
    `${shown(day(11))}, 10:00 · Round-off`,
  ]);
  t.assert.deepStrictEqual(dueShown(), [
    ["sri-track-whose", "Your to-dos by then"],
    [["Mine by the end", `Ada Park · due ${shown(day(9))} · open`, false]],
  ]);
  // One by which only others have, says so under one heading; a plain
  // meeting with no time says its day alone.
  await pick("last");
  t.assert.deepStrictEqual(chosen().slice(1), [
    timeline.last,
    "Next sprint",
    shown(day(18)),
  ]);
  t.assert.deepStrictEqual(dueShown(), [
    ["sri-track-whose", "To-dos by then"],
    [
      [
        "Noor's for the new sprint",
        `Noor Haddad · due ${shown(day(15))} · open`,
        false,
      ],
    ],
  ]);
  // One by which nothing is due says that; that it was held is said.
  await pick("kickoff");
  t.assert.deepStrictEqual(dotsShown(), line("kickoff"));
  t.assert.deepStrictEqual(chosen().slice(1), [
    timeline.kickoff,
    "Sprint start",
    `${shown(day(-10))}, 10:00 · Kick-off · held`,
  ]);
  t.assert.deepStrictEqual(dueShown(), [
    ["sri-row-meta", "No to-do is due by this meeting."],
  ]);
  // A to-do with no day that came out of no meeting is due by none of
  // them.
  for (const which of ["past", "next", "close", "again", "last"]) {
    // eslint-disable-next-line no-await-in-loop
    await pick(which);
    t.assert.doesNotMatch(
      $(".sri-track-chosen-meeting").textContent,
      /Mine, with no day/v,
      which,
    );
  }

  // The one chosen stays chosen while the page is drawn afresh, and its
  // name leads to its page.
  await pick("past");
  await lookAgain();
  t.assert.deepStrictEqual(dotsShown(), line("past"));
  await click(".sri-track-chosen-meeting .sri-track-title button");
  t.assert.strictEqual(text(".sri-title"), "Midway");
  await click('.sri-lede [data-act="show-project"]');
  t.assert.deepStrictEqual(chosen().slice(1, 3), [timeline.past, "Midway"]);

  // With no meeting from today on, the last one is chosen; today is then
  // where the line ends.
  store.act({type: "create-project", title: "Past study", description: ""});
  const older = meeting("Past study", "Long ago", day(-30), "09:00");
  const newer = meeting("Past study", "Not so long ago", day(-20), "09:00");
  await lookAgain();
  await openProject("Past study");
  t.assert.deepStrictEqual(
    dots().map((dot) => [
      dot.dataset.id,
      placed(dot),
      dot.classList.contains("sri-track-chosen"),
    ]),
    [
      [older, "4.00%", false],
      [newer, "34.67%", true],
    ],
  );
  t.assert.strictEqual(placed($(".sri-track-today")), "96.00%");
  t.assert.deepStrictEqual(chosen().slice(1), [
    newer,
    "Not so long ago",
    `${shown(day(-20))}, 09:00`,
  ]);
  t.assert.strictEqual(
    squashed(section().querySelector(".sri-count")),
    "2 meetings",
  );

  // A project none of whose meetings has a day has no line and no month:
  // the page says so where they would stand.
  store.act({type: "create-project", title: "Undated study", description: ""});
  const someDay = meeting("Undated study", "Some day", null);
  await lookAgain();
  await openProject("Undated study");
  t.assert.deepStrictEqual(
    [
      squashed(section().querySelector(".sri-section-head")),
      squashed(section().querySelector("p.sri-row-meta")),
      section().querySelector(".sri-track"),
      section().querySelector(".sri-calendar"),
      $(".sri-track-dot"),
    ],
    [
      "Timeline",
      "No meeting of this project has a day yet: once one has, it stands on a line here and in the calendar beside it.",
      null,
      null,
      null,
    ],
  );
  // (The meeting is in the list of the project's meetings all the same.)
  t.assert.notStrictEqual(
    $(`.sri-plans [data-act="show-plan"][data-id="${someDay}"]`),
    null,
  );
});

// A month as the calendar beside a project's line names it, and the month
// so many months from it.
const monthNamed = (month) => {
  const [year, at] = month.split("-").map(Number);
  return new Date(Date.UTC(year, at - 1, 1)).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
};

const monthFrom = (month, by) => {
  const [year, at] = month.split("-").map(Number);
  const moved = new Date(Date.UTC(year, at - 1 + by, 1));
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}`;
};

// The month that calendar shows now: the one after the month its "‹"
// leads to.
const monthShown = () =>
  monthFrom($('.sri-calendar-head [data-act="calendar-month"]').dataset.id, 1);

test("beside a project's line a month shows the days that have a meeting, with today marked: the month of the meeting chosen, or the one before or after it that is asked for, and a meeting's day clicked there chooses the meeting", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(() => {
    zulipSays = () => undefined;
    serviceSays = service;
  });
  const day = (days) => toDay(addDays(new Date(), days));
  // The project's dated meetings, in the order of the line.
  const dated = [
    ["kickoff", day(-10), "Sprint start"],
    ["past", day(-3), "Midway"],
    ["next", day(4), "Nearly there"],
    ["close", day(11), "Sprint end"],
    ["again", day(11), "Afterthoughts"],
    ["last", day(18), "Next sprint"],
  ];
  const dayOf = (which) => dated.find(([name]) => name === which)[1];
  const cells = () => [...$(".sri-calendar-grid").children];
  const days = () => $$(".sri-calendar-grid .sri-cal-day");
  const marked = (mark) =>
    days()
      .filter((one) => one.classList.contains(mark))
      .map((one) => Number(one.textContent));
  const dotChosen = () => $(".sri-track-dot.sri-track-chosen").dataset.id;
  // The month as it is to stand there: its name between the ways to the
  // months before and after; the days of the week, from Monday; the first
  // of the month under its day of the week; every day of it, those with a
  // meeting as buttons in the project's colour that say which meetings
  // (the first of a day being the one a click chooses), the others not;
  // today outlined if it is in that month, and the chosen meeting's day
  // marked if it is.
  const stands = (month, chosen) => {
    const [year, at] = month.split("-").map(Number);
    const length = new Date(Date.UTC(year, at, 0)).getUTCDate();
    const before = (new Date(Date.UTC(year, at - 1, 1)).getUTCDay() + 6) % 7;
    t.assert.deepStrictEqual(
      [...$(".sri-calendar-head").children].map((one) => [
        squashed(one),
        one.dataset.act,
        one.dataset.id,
        one.getAttribute("aria-label"),
      ]),
      [
        ["‹", "calendar-month", monthFrom(month, -1), "The month before"],
        [monthNamed(month), undefined, undefined, null],
        ["›", "calendar-month", monthFrom(month, 1), "The month after"],
      ],
      month,
    );
    t.assert.deepStrictEqual(
      cells()
        .slice(0, 7)
        .map((one) => [one.className, one.textContent]),
      ["M", "T", "W", "T", "F", "S", "S"].map((name) => ["sri-cal-name", name]),
    );
    t.assert.deepStrictEqual(
      cells()
        .slice(7, 7 + before)
        .map((one) => [one.tagName, one.className, one.textContent]),
      Array.from({length: before}, () => ["SPAN", "", ""]),
      month,
    );
    t.assert.strictEqual(cells().length, 7 + before + length, month);
    t.assert.deepStrictEqual(
      days().map((one) => Number(one.textContent)),
      Array.from({length}, (_, index) => index + 1),
    );
    const held = new Map();
    for (const [which, date, title] of dated) {
      if (date.startsWith(month)) {
        const number = Number(date.slice(8));
        held.set(number, [
          number,
          "BUTTON",
          "timeline-pick",
          held.get(number)?.[3] ?? timeline[which],
          [held.get(number)?.[4], title].filter(Boolean).join(", "),
          asStyled("#112233"),
        ]);
      }
    }

    t.assert.deepStrictEqual(
      days()
        .filter((one) => one.classList.contains("sri-cal-meeting"))
        .map((one) => [
          Number(one.textContent),
          one.tagName,
          one.dataset.act,
          one.dataset.id,
          one.title,
          colorOf(one),
        ]),
      [...held.values()],
      month,
    );
    t.assert.deepStrictEqual(
      days()
        .filter((one) => !one.classList.contains("sri-cal-meeting"))
        .map((one) => [one.tagName, one.dataset.act, colorOf(one)]),
      Array.from({length: length - held.size}, () => ["SPAN", undefined, ""]),
    );
    t.assert.deepStrictEqual(
      marked("sri-cal-today"),
      day(0).startsWith(month) ? [Number(day(0).slice(8))] : [],
      month,
    );
    t.assert.deepStrictEqual(
      marked("sri-cal-chosen"),
      dayOf(chosen).startsWith(month) ? [Number(dayOf(chosen).slice(8))] : [],
      month,
    );
    t.assert.strictEqual(dotChosen(), timeline[chosen]);
  };

  const step = async (label) =>
    click(`.sri-calendar-head [aria-label="${label}"]`);
  // (The month the calendar shows, brought to another by its own ways.)
  const turnTo = async (month) => {
    for (let turns = 0; turns < 30 && monthShown() !== month; turns++) {
      // eslint-disable-next-line no-await-in-loop
      await step(monthShown() < month ? "The month after" : "The month before");
    }
  };

  const pick = async (which) =>
    click(
      $$(".sri-track .sri-track-dot").find(
        (dot) => dot.dataset.id === timeline[which],
      ),
    );

  // It stands beside the line, and shows the month of the meeting chosen.
  await lookAgain();
  await openProject("Timeline study");
  await pick("next");
  t.assert.deepStrictEqual(
    [...$(".sri-track-row").children].map((one) => one.className),
    ["sri-track-side", "sri-calendar"],
  );
  const month = dayOf("next").slice(0, 7);
  stands(month, "next");
  // The month before, and the one after: the meeting chosen stays chosen,
  // whether or not its day is in the month shown.
  await step("The month before");
  stands(monthFrom(month, -1), "next");
  await step("The month after");
  await step("The month after");
  stands(monthFrom(month, 1), "next");
  // A year on, the year is the next one's.
  for (let months = 0; months < 12; months++) {
    // eslint-disable-next-line no-await-in-loop
    await step("The month after");
  }

  stands(monthFrom(month, 13), "next");
  t.assert.notStrictEqual(
    monthNamed(monthFrom(month, 13)),
    monthNamed(monthFrom(month, 1)),
  );
  // The month asked for stays while the page is drawn afresh.
  await lookAgain();
  stands(monthFrom(month, 13), "next");

  // A meeting's day clicked in the month chooses that meeting, as its dot
  // does: the line and what is due by it follow. On a day with two
  // meetings, the first of them.
  await turnTo(dayOf("kickoff").slice(0, 7));
  await click(
    days().find(
      (one) =>
        one.dataset.id === timeline.kickoff &&
        Number(one.textContent) === Number(dayOf("kickoff").slice(8)),
    ),
  );
  stands(dayOf("kickoff").slice(0, 7), "kickoff");
  t.assert.strictEqual(
    squashed($(".sri-track-chosen-meeting .sri-track-title button")),
    "Sprint start",
  );
  await turnTo(dayOf("close").slice(0, 7));
  const double = days().find(
    (one) => Number(one.textContent) === Number(dayOf("close").slice(8)),
  );
  t.assert.deepStrictEqual(
    [double.dataset.id, double.title],
    [timeline.close, "Sprint end, Afterthoughts"],
  );
  await click(double);
  stands(dayOf("close").slice(0, 7), "close");
  // A meeting chosen on the line while another month is shown brings the
  // month of that meeting back.
  await turnTo(monthFrom(month, -4));
  stands(monthFrom(month, -4), "close");
  await pick("last");
  stands(dayOf("last").slice(0, 7), "last");
});

test("the month a project's calendar shows is that project's: another project's page shows the month of its own meeting, whatever month was asked for before", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    await dropProject("Timeline study");
    await dropProject("Other months study");
  });
  const day = (days) => toDay(addDays(new Date(), days));
  store.act({
    type: "create-project",
    title: "Other months study",
    description: "",
  });
  const {id} = store
    .act({
      type: "plan-meeting",
      projectId: projectNamed("Other months study").id,
      questionId: null,
      title: "Its own meeting",
    })
    .plans.at(-1);
  store.act({
    type: "save-plan",
    id,
    title: "Its own meeting",
    date: day(5),
    time: "11:00",
    minutes: 30,
  });
  await lookAgain();
  // On one project's page a meeting that is past is chosen, and a month
  // half a year back is asked for.
  await openProject("Timeline study");
  await click(
    $$(".sri-track .sri-track-dot").find(
      (dot) => dot.dataset.id === timeline.past,
    ),
  );
  const asked = monthFrom(monthShown(), -6);
  for (let months = 0; months < 6; months++) {
    // eslint-disable-next-line no-await-in-loop
    await click('.sri-calendar-head [aria-label="The month before"]');
  }

  t.assert.strictEqual(monthShown(), asked);
  t.assert.strictEqual(
    $(".sri-track-dot.sri-track-chosen").dataset.id,
    timeline.past,
  );
  // The other project's page shows the month its own meeting is in.
  await openProject("Other months study");
  t.assert.strictEqual($(".sri-track-dot.sri-track-chosen").dataset.id, id);
  t.assert.deepStrictEqual(
    [monthShown(), squashed($(".sri-calendar-month"))],
    [day(5).slice(0, 7), monthNamed(day(5).slice(0, 7))],
  );
  // And the first project's page, come back to, starts afresh: its next
  // meeting is the one chosen, and the month is that meeting's.
  await openProject("Timeline study");
  t.assert.strictEqual(
    $(".sri-track-dot.sri-track-chosen").dataset.id,
    timeline.next,
  );
  t.assert.strictEqual(monthShown(), day(4).slice(0, 7));
});

test("a conversation in Zulip is found without a link being pasted: by its channel, among the person's channels by the folder each is in, and then among that channel's conversations, which Zulip is asked for; found on a project's page it is added to the threads and pages that bear on the project", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  conversationsIn.set(301, ["Bond dimension", "Gauge & fixing: why?"]);
  conversationsIn.set(311, []);
  t.after(async () => {
    conversationsIn.delete(301);
    conversationsIn.delete(311);
    zulipSays = () => undefined;
    serviceSays = service;
    await dropProject("Finder study");
  });
  const project = () => projectNamed("Finder study");
  const channel = linkTo(301, "tensor networks");
  const finder = () => $(".sri-link-pick [data-pick-channel]");
  const found = () => $(".sri-link-pick [data-pick-topic]");
  const find = async (number) =>
    change(".sri-link-pick [data-pick-channel]", String(number));
  const links = () => project().links.map((one) => [one.url, one.title]);
  store.act({
    type: "create-project",
    title: "Finder study",
    description: "",
    channel: linkTo(310, "Alpha lab"),
  });
  await lookAgain();
  await openProject("Finder study");

  // Under the box a link is pasted into stands a second way to add one:
  // two boxes to choose from, and Add.
  const forms = $$('.sri-project-links [data-form="add-link"]');
  t.assert.deepStrictEqual(
    forms.map((form) => [
      form.className,
      [...form.children].map((one) => one.tagName),
    ]),
    [
      ["sri-inline-form", ["INPUT", "BUTTON"]],
      ["sri-inline-form sri-link-pick", ["SPAN", "SPAN", "BUTTON"]],
    ],
  );
  t.assert.deepStrictEqual(
    [
      squashed(forms[1].querySelector(".sri-row-meta")),
      forms[1].querySelector("[data-thread-pick]").className,
      squashed(forms[1].querySelector("button")),
      finder().getAttribute("aria-label"),
      found().getAttribute("aria-label"),
      found().name,
    ],
    [
      "or find a Zulip thread:",
      "sri-thread-pick",
      "Add",
      "The channel the conversation is in",
      "The conversation",
      "text",
    ],
  );
  // The first offers the person's channels under the folder Zulip has each
  // in, the folders by name and the channels in each by name, those in no
  // folder last under "Other"; each is chosen by its number, and knows the
  // link to it. The second offers nothing until a channel is chosen.
  t.assert.deepStrictEqual(offeredBy(finder()), foldersOffered);
  t.assert.deepStrictEqual(
    [...finder().options].slice(1).map((one) => one.dataset.link),
    [
      linkTo(310, "Alpha lab"),
      linkTo(301, "tensor networks"),
      linkTo(302, "reading"),
      linkTo(311, "attic"),
      linkTo(77, "probe study"),
    ],
  );
  t.assert.deepStrictEqual(offeredBy(found()), [["", "Then a conversation…"]]);
  // Add with nothing found adds nothing, and says nothing.
  let asked = zulipRan("zulipTopics").length;
  await submit(".sri-link-pick");
  t.assert.deepStrictEqual(links(), []);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.strictEqual(zulipRan("zulipTopics").length, asked);

  // A channel chosen: Zulip is asked for its conversations, in the
  // organization the channel is in and by the channel's number, and they
  // are offered by name in the order Zulip says them in. What is chosen
  // with one of them is the link to it.
  await find(301);
  t.assert.deepStrictEqual(zulipRan("zulipTopics").slice(asked), [
    [zulipHome, 301],
  ]);
  const gauge = `${channel}/topic/Gauge.20.26.20fixing.3A.20why.3F`;
  t.assert.deepStrictEqual(offeredBy(found()), [
    ["", "Choose a conversation…"],
    [`${channel}/topic/Bond.20dimension`, "Bond dimension"],
    [gauge, "Gauge & fixing: why?"],
  ]);
  t.assert.strictEqual(found().value, "");
  t.assert.strictEqual(finder().value, "301");
  // Chosen and added, it is one of the project's threads, listed by what
  // it is: the channel and the conversation.
  await change(".sri-link-pick [data-pick-topic]", gauge);
  await submit(".sri-link-pick");
  t.assert.deepStrictEqual(links(), [[gauge, ""]]);
  t.assert.strictEqual($(".sri-status").classList.contains("sri-error"), false);
  t.assert.deepStrictEqual(
    $$(".sri-project-links li [data-act='open-thread']").map((link) => [
      link.dataset.id,
      squashed(link),
    ]),
    [[gauge, "tensor networks › Gauge & fixing: why?"]],
  );
  // The finder is as at first again, for the next.
  t.assert.deepStrictEqual(
    [finder().value, offeredBy(found())],
    ["", [["", "Then a conversation…"]]],
  );

  // A channel with no conversation says so; with no channel chosen after
  // all, Zulip is asked nothing and the second box waits again.
  await find(311);
  t.assert.deepStrictEqual(offeredBy(found()), [
    ["", "No conversation in it yet"],
  ]);
  asked = zulipRan("zulipTopics").length;
  await find("");
  t.assert.deepStrictEqual(offeredBy(found()), [["", "Then a conversation…"]]);
  t.assert.strictEqual(zulipRan("zulipTopics").length, asked);
  // Where Zulip cannot be asked (it says nothing, or the Zulip page is
  // gone), the box says so and how that is put right, and nothing can be
  // added.
  await find(302);
  t.assert.deepStrictEqual(offeredBy(found()), [
    ["", "Zulip could not be asked: open the organization in the Zulip tab"],
  ]);
  zulipSays = (script) => {
    if (ran(script).name === "zulipTopics") {
      throw new Error("The Zulip page went away.");
    }

    return zulipToPickIn(script);
  };

  await find(301);
  t.assert.deepStrictEqual(offeredBy(found()), [
    ["", "Zulip could not be asked: open the organization in the Zulip tab"],
  ]);
  await submit(".sri-link-pick");
  t.assert.deepStrictEqual(links(), [[gauge, ""]]);

  // While Zulip is asked the box says so. Another channel chosen
  // meanwhile is the one whose conversations are offered, whenever the
  // answer for the first comes.
  let answer;
  const slow = new Promise((resolve) => {
    answer = resolve;
  });
  zulipSays = (script) =>
    ran(script).name === "zulipTopics" && ran(script).argument === 301
      ? slow
      : zulipToPickIn(script);
  await find(301);
  t.assert.deepStrictEqual(offeredBy(found()), [["", "Asking Zulip…"]]);
  await find(311);
  t.assert.deepStrictEqual(offeredBy(found()), [
    ["", "No conversation in it yet"],
  ]);
  answer({topics: ["Bond dimension"]});
  await flush();
  t.assert.deepStrictEqual(offeredBy(found()), [
    ["", "No conversation in it yet"],
  ]);
  t.assert.strictEqual(finder().value, "311");
});

test("a topic's threads are found the same way in its Edit dialog: a conversation chosen there is added to its threads as a line, once, and the choice is empty again for the next", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  conversationsIn.set(301, ["Bond dimension", "Gauge fixing"]);
  t.after(async () => {
    conversationsIn.delete(301);
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    const asked = topicCalled("Which thread was it?");
    if (asked) {
      store.act({type: "delete-question", id: asked.id});
    }

    await lookAgain();
  });
  const channel = linkTo(301, "tensor networks");
  const first = `${zulipHome}/#narrow/channel/30-plans/topic/earlier`;
  const bond = `${channel}/topic/Bond.20dimension`;
  const gauge = `${channel}/topic/Gauge.20fixing`;
  store.act({
    type: "ask",
    text: "Which thread was it?",
    detail: "",
    projectId: null,
    askedBy: "",
    threads: [first],
    askedOn: null,
  });
  await lookAgain();
  await openTopic("Which thread was it?");
  await click('[data-act="edit-question"]');
  t.assert.strictEqual(text("dialog .sri-dialog-title"), "Edit topic");
  const box = () => $('dialog textarea[name="threads"]');
  const found = () => $("dialog [data-pick-topic]");
  const choose = async (link) => change("dialog [data-pick-topic]", link);
  // Under the box its threads are pasted into, one link a line, stands a
  // finder that says where what it finds goes.
  const into = $("dialog [data-pick-into]");
  t.assert.deepStrictEqual(
    [
      into.dataset.pickInto,
      into.previousElementSibling.contains(box()),
      squashed(into),
      found().name,
    ],
    [
      "threads",
      true,
      "Or find one, by its channel: it is added to the lines above Choose a channel… Alpha lab tensor networks reading attic probe study Then a conversation…",
      "foundThread",
    ],
  );
  t.assert.deepStrictEqual(
    offeredBy($("dialog [data-pick-channel]")),
    foldersOffered,
  );
  t.assert.strictEqual(box().value, first);
  // (The project it is in is asked as "Project" there.)
  t.assert.match(
    squashed($('dialog [name="projectId"]').closest("label")),
    /^Project /v,
  );

  // A channel chosen and then a conversation: its link is a new line
  // under what was there, and the choice is empty again, the channel's
  // conversations still being offered.
  await change("dialog [data-pick-channel]", "301");
  t.assert.strictEqual(box().value, first);
  await choose(bond);
  t.assert.strictEqual(box().value, `${first}\n${bond}`);
  t.assert.strictEqual(found().value, "");
  t.assert.deepStrictEqual(offeredBy(found()), [
    ["", "Choose a conversation…"],
    [bond, "Bond dimension"],
    [gauge, "Gauge fixing"],
  ]);
  // Chosen again it is not added twice; none chosen adds nothing.
  await choose(bond);
  await choose("");
  t.assert.strictEqual(box().value, `${first}\n${bond}`);
  // Another is one more line; what the person typed among them, with
  // spaces and empty lines, is kept, each line tidied.
  box().value = `  ${first}  \n\n${bond}\n   `;
  await choose(gauge);
  t.assert.strictEqual(box().value, `${first}\n${bond}\n${gauge}`);
  // Nothing is saved until the person says so.
  t.assert.deepStrictEqual(topicCalled("Which thread was it?").threads, [
    first,
  ]);
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.deepStrictEqual(topicCalled("Which thread was it?").threads, [
    first,
    bond,
    gauge,
  ]);
});

test("a topic of a new project whose linked conversation is given up, by looking in another channel and choosing none there, is to have its thread made again, and gets one", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  conversationsIn.set(301, ["Bond dimension"]);
  conversationsIn.set(302, ["Paper of the week"]);
  t.after(async () => {
    conversationsIn.delete(301);
    conversationsIn.delete(302);
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Relinked study");
  });
  const channel = linkTo(301, "tensor networks");
  const posts = zulipRan("zulipPost").length;
  await lookAgain();
  await click('.sri-nav-item[data-go="projects"]');
  await newProject();
  fill('dialog [name="title"]', "Relinked study");
  await change('dialog [name="channel"]', channel);
  await addTopic("Which conversation?");
  const [row] = topicRows();
  // A conversation is found for it: none is to be made, which the box says
  // and does not let be changed.
  await click(row.querySelector("[data-topic-link]"));
  await findIn(row, 301, `${channel}/topic/Bond.20dimension`);
  t.assert.deepStrictEqual(threadMade(row), [false, true]);
  // The person looks in another channel instead, whose conversations are
  // offered, and chooses none of them: the topic is linked to nothing now.
  await findIn(row, 302);
  t.assert.deepStrictEqual(offeredBy(row.querySelector("[data-pick-topic]")), [
    ["", "Choose a conversation…"],
    [
      `${linkTo(302, "reading")}/topic/Paper.20of.20the.20week`,
      "Paper of the week",
    ],
  ]);
  t.assert.deepStrictEqual(
    topicsLaid().map(([said, , linked]) => [said, linked]),
    [["Which conversation?", ""]],
  );
  // So a thread is to be made for it again, as for any topic that is
  // linked to none, and the box can be unticked by whoever wants none.
  t.assert.deepStrictEqual(threadMade(row), [true, false]);
  await submit("dialog form");
  const asked = () => topicCalled("Which conversation?");
  await until(() => asked().threads.length === 1);
  t.assert.deepStrictEqual(postsSince(posts), [
    [
      301,
      "Which conversation?",
      "**Which conversation?**\nA topic of Relinked study, opened in Central Command by Ada Park.",
    ],
  ]);
  t.assert.strictEqual(asked().threads.length, 1);
});

test("a project keeps its meetings thread when, in its Edit dialog, a channel is looked in for another and Zulip cannot be asked", async (t) => {
  const service = serviceSays;
  serviceSays = () => undefined;
  zulipSays = zulipToPickIn;
  t.after(async () => {
    zulipSays = () => undefined;
    serviceSays = service;
    $("dialog")?.close();
    await dropProject("Kept thread study");
  });
  const channel = linkTo(302, "reading");
  const thread = `${channel}/topic/Meetings/near/5`;
  const project = () => projectNamed("Kept thread study");
  store.act({
    type: "create-project",
    title: "Kept thread study",
    description: "",
    channel,
  });
  store.act({type: "project-meetings", id: project().id, thread});
  await lookAgain();
  await openProject("Kept thread study");
  await click('[data-act="edit-project"]');
  t.assert.strictEqual($('dialog [name="meetings"]').value, thread);
  // The person looks in the channel for another conversation; no tab of
  // the organization answers, which the box says. No other was chosen, and
  // "None" was not.
  await change("dialog [data-pick-channel]", "302");
  t.assert.deepStrictEqual(offeredBy($('dialog [name="meetings"]')).at(-1), [
    "",
    "Zulip could not be asked: open the organization in the Zulip tab",
  ]);
  fill('dialog [name="description"]', "Saved all the same");
  await submit("dialog form");
  t.assert.strictEqual($("dialog"), null);
  t.assert.strictEqual(project().description, "Saved all the same");
  // The thread its meetings are posted in is the one it was.
  t.assert.strictEqual(project().meetings, thread);
});

test("the projects of these tests go again", async (t) => {
  for (const title of [
    "Planner study",
    "Second sprint",
    "Coordination study",
  ]) {
    // eslint-disable-next-line no-await-in-loop
    await dropProject(title);
    t.assert.strictEqual(projectNamed(title), undefined);
  }

  t.assert.deepStrictEqual(
    store.read().projects.map((one) => one.title),
    ["Attention study", "Probe study, renamed", "Saved by itself"],
  );
  // Their meetings went with them.
  const kept = new Set(store.read().projects.map((one) => one.id));
  t.assert.ok(store.read().plans.every((one) => kept.has(one.projectId)));
});

test("Zulip comes back as it was", async (t) => {
  await click('[data-workspace="zulip"]');
  // The find bar goes with SRI, and its keys are Zulip's again.
  t.assert.strictEqual($(".sri-find").hidden, true);
  t.assert.strictEqual(shortcut("f", {ctrlKey: true}).defaultPrevented, false);
  t.assert.strictEqual($(".sri-find").hidden, true);
  t.assert.strictEqual($("#sri").hidden, true);
  t.assert.strictEqual($("#content").hasAttribute("inert"), false);
  t.assert.strictEqual($("#content").textContent, "Zulip stays here");
});
