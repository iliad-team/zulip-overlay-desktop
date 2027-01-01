// SRI: a research workspace beside Zulip, kept on this computer. The page is
// a command line over a column of panels (an overview, questions and their
// answers, meetings, projects, artifacts, events), and a status bar across
// the top of the window that counts down to the next event and to the end
// of the sprint.
//
// Everything is stored by the main process (app/main/sri-store.ts); this file
// only draws the library it is handed back after each change. Two looks share
// one page structure: the plain one, and a console look switched on with the
// "Command panel style" box (see sri.css).

import {webUtils} from "electron/renderer";
import process from "node:process";

import {z} from "zod";

import {type Html, html} from "../../../common/html.ts";
import {
  overlayServiceUrl,
  overlayTestBuild,
  overlayTestServiceUrl,
} from "../../../common/overlay-config.ts";
import {
  type SriAction,
  type SriEvent,
  type SriFollowCard,
  type SriLibrary,
  type SriMeeting,
  type SriMeetingDownload,
  type SriMeetingsStep,
  type SriOtherLibrary,
  type SriPlan,
  type SriPlanType,
  type SriPerson,
  type SriProject,
  type SriProjectDraft,
  type SriQuestionDraft,
  type SriSchedule,
  answeredDay,
  addDays,
  artifactsOf,
  askedDay,
  emptyLibrary,
  daysBetween,
  eventText,
  isZone,
  knownPeople,
  libraryIsEmpty,
  localZone,
  parseThreads,
  personNamed,
  planPeople,
  zulipChannelLink,
  planMarkdown,
  planTopic,
  sprintStatus,
  sriDestinations,
  sriActionSchema,
  sriVerdicts,
  planTimes,
  memoDue,
  seriesOf,
  sriCharterParts,
  zonePlace,
  clockIn,
  seriesScope,
  sriFollowKinds,
  sriPlanTypes,
  sriStepStatuses,
  sriApprovals,
  threadLabel,
  paperProjects,
  sriOneManager,
  throughAgent,
  workspaceName,
  toDay,
  upcomingEvents,
  zulipChannel,
  zulipTopic,
  zulipTopicLink,
} from "../../../common/sri.ts";
import {
  type AgentRequest,
  type ShareStepAsked,
  type ShareStepDone,
  heldApprovals,
  mergeText,
} from "../../../common/sri-share.ts";
import {
  type Effect,
  effectDone,
  effectPost,
  effectsOf,
  memoReminder,
  owedFor,
} from "../../../common/sri-due.ts";
import {
  memberOnService,
  putOnService,
  shareRound,
} from "../../../common/sri-round.ts";
import {
  followAnswerSchema,
  followCards,
  followPost,
  followRequest,
  museSignInRefused,
} from "../../../common/sri-follow.ts";
import {ipcRenderer} from "../typed-ipc-renderer.ts";

import {SriFind, findBar} from "./sri-find.ts";
import {
  type Filter,
  type Page,
  type AgentsView,
  type View,
  bundleText,
  choices,
  filters,
  foldSections,
  foldedAtFirst,
  followSources,
  join,
  none,
  notesState,
  panels,
  channelName,
  channelSelect,
  plural,
  questionState,
  threadPick,
  readBrief,
  soleProject,
  summaryMarkdown,
} from "./sri-views.ts";
import {
  zulipChannelMembers,
  zulipChannelPeople,
  zulipColors,
  zulipCreateChannel,
  zulipDirect,
  zulipSchedule,
  zulipTopics,
  zulipScheduled,
  zulipUnschedule,
  zulipMuse,
  zulipUpload,
  zulipMe,
  zulipPeople,
  zulipPost,
  zulipScript,
  zulipService,
  zulipToken,
} from "./sri-zulip.ts";

// Artifacts are "papers" inside the code and the library file, from when
// that was all they were.
const pages = [
  ["home", "Overview"],
  ["meetings", "Meetings"],
  ["projects", "Projects"],
  ["questions", "Topics"],
  ["papers", "Artifacts"],
  ["agents", "Agents"],
] as const;

// How long Muse is waited for while it drafts what follows from a meeting,
// and how long between the looks at how far it is (then every ten
// seconds), as for Ask Muse.
const followDelays = [2000, 3000, 5000];
const followLimit = 5 * 60_000;
// What saying yes to a card did, in words.
const followDone = {
  outcome: "noted on the agenda as what was agreed",
  todo: "added to the to-dos",
  answer: "added to the topic as an answer",
  meeting: "the follow-up meeting is planned",
  post: "kept as the meeting's summary",
  status: "the to-do stands as proposed",
  decision: "noted among the meeting's decisions",
  charter: "the sprint's charter is set, approved by you",
} as const;

// The largest file that is put in Zulip as something to read before a
// meeting; Zulip itself takes no more than about this.
const readingLimit = 20_000_000;
// More people of a channel than this are not put in a project unasked: a
// channel with that many more was never the project's own. Keeping channel
// and project the same people stops there and says so; a project made of
// a channel takes them in only once the person has said that all of them
// are meant.
const channelPeopleUnasked = 40;

// What the page asks of the window around it.
type Hooks = {
  onChange: () => void; // The library changed.
  // Shows a Zulip conversation; false if no tab is open on its organization.
  openThread: (url: string) => Promise<boolean>;
  // Runs a script of sri-zulip.ts in the Zulip page of the organization at
  // `origin`, or of the first there is; undefined if no tab is open on one.
  inZulip: InZulip;
};
export type InZulip = (
  origin: string | undefined,
  script: string,
) => Promise<unknown>;

// What Zulip says of the organization's accounts, as far as it is usable:
// an account without a number or a name is left out.
const zulipPeopleSchema = z.object({
  me: z.number().int().positive().nullable().catch(null),
  people: z.array(z.unknown()).transform((accounts) =>
    accounts.flatMap((account) => {
      const read = z
        .object({
          zulipId: z.number().int().positive(),
          name: z.string().trim().min(1).max(120),
          email: z.string().max(320).catch(""),
        })
        .safeParse(account);
      return read.success ? [read.data] : [];
    }),
  ),
});

type Command = {title: string; detail: string; run: () => void};

// Somewhere in SRI that can be gone back to.
type Place = {
  page: Page;
  projectId: string | undefined;
  questionId: string | undefined;
  planId: string | undefined;
  meetingId: string | undefined;
  eventId: string | undefined;
  reader: View["reader"];
};

// Whether Zulip took a message, as zulipPost says it.
const zulipPostedSchema = z.union([
  z.object({ok: z.literal(true), id: z.number().int().positive()}),
  z.object({ok: z.literal(false), error: z.string().catch("")}),
]);
type Values = Record<string, string>;

function field(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value.trim() : "";
}

// What a planned meeting says of each of its questions, in boxes typed into.
const planFields = ["goal", "success", "toTry", "tried", "outcome"] as const;

// An event that is in the person's Google Calendar already, as the main
// process lists it.
type CalendarFound = {
  id: string;
  master: string;
  title: string;
  start: string;
  end: string;
  zone: string;
  url: string;
  meet: string;
  organiser: string;
  mine: boolean;
  attendees: string[];
};

// When such an event is, as this computer says it.
function eventWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Such an event as a meeting takes it: its day and time as its own time
// zone says them, and its length.
function occurrenceOf(one: CalendarFound): {
  id: string;
  date: string;
  time: string;
  zone: string;
  minutes: number;
  url: string;
  meet: string;
} {
  const zone = isZone(one.zone) ? one.zone : localZone();
  const at = new Date(one.start);
  return {
    id: one.id,
    date: new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(at),
    time: clockIn(at, zone),
    zone,
    minutes: Math.max(
      5,
      Math.min(
        1440,
        Math.round((new Date(one.end).getTime() - at.getTime()) / 60_000),
      ),
    ),
    url: one.url,
    meet: one.meet,
  };
}

// The events as choices: one that repeats is one choice, with the times it
// is held.
function eventGroups(found: CalendarFound[]): Map<string, CalendarFound[]> {
  const groups = new Map<string, CalendarFound[]>();
  for (const one of found) {
    const key = one.master === "" ? one.id : one.master;
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }

  return groups;
}

function eventOptions(groups: Map<string, CalendarFound[]>): Html {
  return join(
    [...groups].map(
      ([key, all]) =>
        html`<option value="${key}">
          ${all[0]!.title} ·
          ${eventWhen(all[0]!.start)}${
            all.length > 1 ? ` · repeats, ${all.length} times` : ""
          }
          · ${all[0]!.mine ? "yours" : `of ${all[0]!.organiser}`}
        </option>`,
    ),
  );
}

// For a meeting of a series: which of its meetings a change is for.
function scopeChoice(what: string): Html {
  return html`<label class="sri-field"
    >${what}
    <select class="sri-select" name="scope">
      <option value="one">This meeting</option>
      <option value="following">This and the following meetings</option>
      <option value="all">All meetings of the series</option>
    </select>
  </label>`;
}

function scopeField(data: FormData): "one" | "following" | "all" {
  const chosen = field(data, "scope");
  return chosen === "following" || chosen === "all" ? chosen : "one";
}

// The type of meeting chosen in a form.
function typeField(data: FormData): SriPlanType {
  return (
    (Object.keys(sriPlanTypes) as SriPlanType[]).find(
      (one) => one === field(data, "planType"),
    ) ?? "plain"
  );
}

// A day chosen in a form, or null if the box was left empty.
function dayField(data: FormData, name: string): string | null {
  const value = field(data, name);
  return /^\d{4}-\d{2}-\d{2}$/v.test(value) ? value : null;
}

// Who gave an answer and how far it gets, as chosen in a form.
function answerSource(
  data: FormData,
): Pick<Extract<SriAction, {type: "answer"}>, "from" | "verdict"> {
  const from = field(data, "from");
  const verdict = field(data, "verdict");
  return {
    from:
      (["anthropic", "swarm"] as const).find((who) => who === from) ?? "self",
    verdict:
      (["solved", "letter", "partial"] as const).find(
        (kind) => kind === verdict,
      ) ?? null,
  };
}

// Electron wraps what the main process threw; show only what it said.
function reason(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(
        /^Error invoking remote method '[^']+': (?:Error: )?/v,
        "",
      )
    : "Something went wrong. Please try again.";
}

// What the dialog of a question made from a Zulip message says about its
// wording, by how far Muse has got with it.
// Where projects are kept, in the few words under the column of panels:
// Iliad's server, its test copy for a copy of the app built to try a
// branch, or whatever service the app was pointed at.
const keptWhere = `Projects are kept on ${
  overlayServiceUrl === "https://mcp.iliad.ac/overlay"
    ? "Iliad's server"
    : overlayServiceUrl === overlayTestServiceUrl
      ? "the test copy of Iliad's server"
      : (URL.parse(overlayServiceUrl)?.host ?? overlayServiceUrl)
}`;

const draftNotes = {
  none: "These are the message's own words. Shape them into a topic before adding it.",
  asked:
    "These are the message's own words. Muse is phrasing them as a topic; its wording replaces what you have not changed, usually within a minute or two.",
  done: "Phrased by Muse from the message. Check it against the message before adding it.",
  failed: "Muse gave no wording, so these are the message's own words.",
} as const;

function readSkin(): boolean {
  try {
    return localStorage.getItem("sri-console") === "1";
  } catch {
    return false;
  }
}

// Where the caret belongs after the text of a box was changed around it:
// in front of what followed it, or behind what came before it.
function caretAfter(before: string, caret: number, after: string): number {
  if (after.startsWith(before.slice(0, caret))) {
    return caret;
  }

  const rest = before.slice(caret);
  if (after.endsWith(rest)) {
    return after.length - rest.length;
  }

  // Its line was moved by lines added above: the same place in that line.
  const lineStart = before.lastIndexOf("\n", caret - 1) + 1;
  const lineEnd = before.indexOf("\n", caret);
  const line = before.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  const found = line === "" ? -1 : after.indexOf(line);
  return found === -1
    ? Math.min(caret, after.length)
    : found + (caret - lineStart);
}

// Why a project cannot be put on the service yet: the app has not been told
// by Zulip which account is the person's.
const noZulipAccount =
  "open the organization in the Zulip tab once, so that the app knows which account is yours";

export class SriWorkspace {
  private library: SriLibrary = emptyLibrary();
  // What was owed and has been tried since the app started (see doOwed).
  private readonly owedTried = new Set<string>();
  private page: Page = "home";
  private projectId: string | undefined;
  private filter: Filter = "all";
  private verdict: View["verdict"] = "all";
  // The projects ("none": no project) and the people the list of questions
  // is narrowed to; nothing chosen shows all.
  private readonly inProjects = new Set<string>();
  private readonly ofPeople = new Set<string>();
  // What is typed into the page's one-line boxes (a next step, a question,
  // a name) and not yet added, by the box's data-draft: the page is drawn
  // afresh for many reasons, and none of them may empty a box.
  private readonly drafts = new Map<string, string>();
  private peopleAsked = 0; // When Zulip was last asked who there is
  // Who is signed in to Zulip, as far as Zulip has said: their number;
  // null, nobody, and then SRI shows nothing; undefined before it said.
  private account: number | null | undefined;
  // Other libraries on this computer that hold something, looked for while
  // the library of whoever is signed in holds nothing.
  private otherLibraries: SriOtherLibrary[] = [];
  // Shared projects. Whether the overlay service keeps them, once it has
  // said; how the last bringing up to date went, in words; and that one is
  // under way, is asked for again meanwhile, or has changed the library
  // while a box was being typed into, so that the page is drawn afresh
  // only once the box is left.
  private shareable: boolean | undefined;
  private shareState = "";
  // The Agents page: who is signed in as the person, why that could not
  // be asked, and what agents asked this app to do since it was opened.
  private agentList: AgentsView["list"];
  private agentVotes: AgentsView["votes"];
  private agentProblem = "";
  private readonly agentLog: AgentsView["log"] = [];
  // The library's own place on the service was made, or found made.
  private spaceMade: string | undefined;
  // The most bytes the service takes for a file; undefined if it keeps none.
  private fileLimit: number | undefined;
  private syncing = false;
  private syncOwed = false;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private redrawOwed = false;
  // The question being made from a Zulip message: its dialog, and what its
  // fields were given, so that only untouched ones are filled in again.
  private drafting:
    | {
        id: string;
        dialog: HTMLDialogElement;
        given: {text: string; detail: string; askedBy: string};
      }
    | undefined;

  private commands: Command[] = [];
  private offering = false; // The command line's list is showing
  private queue: Promise<unknown> = Promise.resolve();
  // Notes typed but not yet sent, and the timer that will send them.
  private notes:
    | {id: string; text: string; timer: ReturnType<typeof setTimeout>}
    | undefined;

  // The library's notes as they were when the notes box was last brought
  // in line with them. What the box holds beyond that is what was typed
  // here; what the library holds beyond that is what the others wrote
  // meanwhile (see reconcileNotes).
  private notesSeen: {id: string; text: string} | undefined;

  private readonly expanded = new Set<string>(); // Questions shown open
  private questionId: string | undefined; // The question whose page is open
  private planId: string | undefined; // The planned meeting whose page is open
  private planBusy = false; // Google is being asked about its event
  // Who is in the Zulip channel of the open meeting's project.
  private channelMembers: Set<number> | undefined;
  // Whether a planned meeting's people are shown in full, with the ways to
  // add to them, or as the names across its top alone.
  private planPeopleOpen = false;
  // What follows from a held meeting: which notes Muse is to read ("" the
  // first there are, "paste" what is typed there, or a held meeting's id),
  // and how far Muse is while it drafts, "" when it is not asked.
  private followSource = "";
  private followBusy = "";
  // The colour Zulip gives each channel for whoever is signed in.
  private channelColors = new Map<number, string>();
  // The organization's channel folders by number, and for each channel the
  // name of the folder Zulip has it in (none: Zulip lists it under Other).
  private folderNames = new Map<number, string>();
  private channelFolders = new Map<number, string>();
  // The projects the person is taking themselves out of just now.
  private readonly leaving = new Set<string>();
  // The channels only those invited can read; undefined until Zulip said.
  private closedChannels: Set<number> | undefined;
  // What each of the person's channels is called, and where the
  // organization is, for choosing a channel or a conversation by name.
  private channelNames = new Map<number, string>();
  private zulipOrigin = "";
  // On a project's page: whether where it is discussed and kept is shown,
  // the meeting chosen on its timeline and the month of its calendar; and,
  // on any page, whether what its parts are for is shown.
  private projectInfo = false;
  private helpOpen = false;
  private timelinePlan: string | undefined;
  private calendarMonth: string | undefined;
  // The project these two are of: another project's page starts afresh.
  private timelineOf: string | undefined;
  private channelSyncing = false;
  // The projects whose meetings thread is being made just now.
  private readonly threadsMaking = new Map<
    string,
    Promise<string | undefined>
  >();
  private reminding = false; // The memos' reminders are being sent
  private scheduling = false; // And those not due yet put in Zulip
  private scheduleTimer: ReturnType<typeof setTimeout> | undefined;
  // People Zulip took no scheduled message for, by Zulip number.
  private readonly unschedulable = new Set<number>();
  // Whom this window has reminded of a meeting's memo already, by meeting and
  // Zulip number, while the meeting is not yet noted as reminded: a reminder
  // that stopped half-way is finished, not sent again to those who have it.
  private readonly memoTold = new Map<string, Set<number>>();
  // Meetings whose memo nobody else was there to be reminded of, as said once
  private readonly nobodyToRemind = new Set<string>();
  private announcing = false; // Drafts are being said in their threads
  private shareableAsked = 0; // When the service last said what it keeps
  // Whom Zulip would not put in a channel or take out of it, so that it is
  // not asked again every minute: "project/account/in" or ".../out".
  private readonly channelRefused = new Set<string>();
  private reader: View["reader"]; // The artifact whose page is open
  private editingNotes = false;
  private eventId: string | undefined; // The event whose page is open
  // The open event's details, or the open artifact's description, are
  // being typed.
  private editingText = false;
  private meetings: View["meetings"]; // The meetings, once read
  private waiting: number | undefined; // Meetings not finished with
  // Whether new meetings arrive without anything more to set up, once known.
  private meetingsSetUp: boolean | undefined;
  private googleClient: View["googleClient"];
  private meetingFilter: View["meetingFilter"] = "waiting";
  private meetingQuery = ""; // What the meetings are searched for
  private meetingHits: View["meetingHits"]; // The meetings found for it
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private searches = 0; // Searches asked for: only the last one is shown
  // The open meeting's notes being read.
  private opened: Promise<void> = Promise.resolve();
  private meetingId: string | undefined; // The meeting whose page is open
  private meetingNotes: View["meetingNotes"]; // Its notes, once read
  private meetingTab: View["meetingTab"] = "brief";
  private meetingTranscript: View["meetingTranscript"];
  private transcriptOriginal = false; // The transcript is shown as said
  private meetingBusy = ""; // What is being done that takes a while
  private selected = ""; // Words selected in the transcript, to censor
  // Notes typed into a meeting's page and not saved yet, and the timer that
  // will save them. `summaryShown` is those notes as they are saved, so that
  // only a real change is sent; `digests` holds each meeting's latest
  // version, which a save must name.
  private summaryTyped: {id: string; text: string} | undefined;
  private summaryTimer: ReturnType<typeof setTimeout> | undefined;
  private summaryShown = "";
  // Changes to a brief that are on their way to being kept.
  private briefSaves = 0;
  private summaryState = ""; // Whether what was typed is saved, in words
  private readonly digests = new Map<string, string>();
  // The parts of meetings' notes that the person folded or unfolded, by
  // meeting and heading; any other part is as foldedAtFirst says.
  private readonly folds = new Map<string, boolean>();
  private saving: Promise<void> = Promise.resolve();
  // Where "Back" leads: the places looked at before this one, latest last.
  private readonly trail: Place[] = [];

  // What a button does, by its data-act, given its data-id.
  private readonly actions: Record<string, (id: string) => void> = {
    upload: () => {
      void this.upload();
    },
    // An artifact's own page, which says what it is.
    "open-paper": (id) => {
      this.leave();
      this.reader = {id, url: null};
      this.page = "artifact";
      this.notify("");
      this.render();
      this.main.scrollTop = 0;
    },
    // The artifact itself, shown here if it is of a kind the app can show.
    "read-paper": (id) => {
      void this.run(async () => {
        if (!(await this.haveFile(id))) {
          return;
        }

        const url = await ipcRenderer.invoke("sri-view", id);
        if (url === null) {
          this.library = await ipcRenderer.invoke("sri-open", id);
          this.notify("Opened in its default app.");
          return;
        }

        this.leave();
        this.reader = {id, url};
        this.page = "reading";
        this.notify("");
        this.render();
      });
    },
    "open-outside": (id) => {
      void this.run(async () => {
        if (!(await this.haveFile(id))) {
          return;
        }

        this.library = await ipcRenderer.invoke("sri-open", id);
        this.notify("Opened in its default app.");
      });
    },
    back: () => {
      this.back();
    },
    // Reads the meetings, after looking at Google, connecting it or
    // disconnecting it if that is what was asked.
    meetings: (id) => {
      void this.openMeetings(
        (
          [
            "check",
            "connect",
            "disconnect",
            "client",
            "codex",
            "codex-page",
          ] as const
        ).find((first) => first === id) ?? "list",
      );
    },
    "meeting-tab": (id) => {
      void this.flushSummary();
      this.meetingTab =
        (["notes", "transcript"] as const).find((side) => side === id) ??
        "brief";
      this.render();
      if (
        this.meetingTab === "transcript" &&
        this.meetingId !== undefined &&
        this.meetingTranscript?.id !== this.meetingId
      ) {
        void this.loadTranscript(this.meetingId);
      }
    },
    "transcript-version": (id) => {
      this.transcriptOriginal = id === "original";
      this.selected = "";
      this.render();
    },
    "censor-keep": (id) => {
      void this.censor({flag: Number(id), removed: false});
    },
    "censor-remove": (id) => {
      void this.censor({flag: Number(id), removed: true});
    },
    "censor-selection": () => {
      if (this.selected !== "") {
        void this.censor({quote: this.selected});
      }
    },
    // Asks for the open meeting's brief to be written (anew).
    "meeting-brief": () => {
      const id = this.meetingId;
      if (id !== undefined) {
        void this.run(async () => {
          this.took(id, await ipcRenderer.invoke("sri-meeting-brief", id));
          this.render();
        });
      }
    },
    "meeting-shorten": () => {
      void this.notesChanged(
        "shorten",
        "Shortened. The notes as they were are kept, and can be put back.",
        async (id, digest) =>
          ipcRenderer.invoke("sri-meeting-shorten", id, digest, false),
      );
    },
    "meeting-rewrite": () => {
      void this.notesChanged(
        "rewrite",
        "Written again. The notes as they were are kept, and can be put back.",
        async (id, digest) =>
          ipcRenderer.invoke("sri-meeting-rewrite", id, digest),
      );
    },
    "meeting-longer": () => {
      void this.notesChanged(
        "longer",
        "The earlier notes are back.",
        async (id, digest) =>
          ipcRenderer.invoke("sri-meeting-shorten", id, digest, true),
      );
    },
    // Saves the side of the meeting's page that is open, as it stands:
    // the brief, the notes, or the transcript as it is shown.
    "meeting-download": () => {
      const id = this.meetingId;
      if (id === undefined) {
        return;
      }

      const tab = this.meetingTab;
      const shared =
        this.meetingTranscript?.shared !== null &&
        this.meetingTranscript?.shared !== undefined &&
        !this.transcriptOriginal;
      const what: SriMeetingDownload =
        tab === "transcript"
          ? shared
            ? "transcript-shared"
            : "transcript"
          : tab;
      void this.run(async () => {
        // What was just typed is kept first, so that it is in the file.
        await this.flushSummary();
        if (tab === "brief") {
          await this.saveBrief();
        }

        const saved = await ipcRenderer.invoke(
          "sri-meeting-download",
          id,
          what,
        );
        if (saved !== null) {
          this.notify(`Saved as ${saved.split(/[\/\\]/v).at(-1) ?? saved}.`);
        }
      });
    },
    "meeting-drive": (id) => {
      void this.publish(id, "drive");
    },
    "meeting-sri": (id) => {
      void this.publish(id, "sri");
    },
    "meeting-retry": (id) => {
      void this.run(async () => {
        this.listed(await ipcRenderer.invoke("sri-meeting-retry", id));
        this.notify("Being prepared again.");
      });
    },
    "meeting-filter": (id) => {
      this.meetingFilter = id === "all" ? "all" : "waiting";
      // Choosing which meetings to list ends a search.
      this.typedSearch("");
      this.render();
    },
    "show-meeting": (id) => {
      this.showMeeting(id);
    },
    "meeting-research": (id) => {
      void this.chooseResearch(id, true);
    },
    "meeting-private": (id) => {
      void this.chooseResearch(id, false);
    },
    "meeting-done": (id) => {
      void this.closeMeeting(id, "done");
    },
    "meeting-skip": (id) => {
      void this.closeMeeting(id, "skipped");
    },
    "edit-notes": () => {
      this.editingNotes = true;
      this.render();
      this.main.querySelector<HTMLElement>(".sri-notes")?.focus();
    },
    "paper-own": (id) => {
      void this.markPaper(id, "own");
    },
    "paper-context": (id) => {
      void this.markPaper(id, "context");
    },
    "delete-paper": (id) => {
      if (this.page === "artifact") {
        this.restore(this.trail.pop());
      }

      void this.send({type: "delete-paper", id}, "Artifact removed.");
    },
    "show-event": (id) => {
      this.navigate("event", id);
    },
    "new-event": () => {
      this.eventDialog();
    },
    "edit-event": (id) => {
      this.eventDialog(this.library.events.find((item) => item.id === id));
    },
    "delete-event": (id) => {
      this.page = "meetings";
      void this.send({type: "delete-event", id}, "Event deleted.");
    },
    "edit-event-detail": () => {
      this.editingText = true;
      this.render();
      this.main.querySelector<HTMLElement>("[data-event-detail]")?.focus();
    },
    "edit-description": () => {
      this.editingText = true;
      this.render();
      this.main.querySelector<HTMLElement>("[data-description]")?.focus();
    },
    sprint: () => {
      this.editSprint();
    },
    "new-project": () => {
      this.projectDialog();
    },
    "show-project": (id) => {
      this.navigate("project", id);
    },
    "edit-project": (id) => {
      this.projectDialog(this.library.projects.find((item) => item.id === id));
    },
    "delete-project": (id) => {
      const project = this.library.projects.find((one) => one.id === id);
      const manager = project?.members.some(
        (member) =>
          member.personId === this.library.me && member.role === "owner",
      );
      // Refused before anything is asked, of the person or of the
      // service (as `deleteProject` refuses it too).
      if (
        !project?.shared ||
        manager !== true ||
        this.library.plans.some(
          (plan) => plan.projectId === id && plan.event !== null,
        )
      ) {
        void this.deleteProject(id);
        return;
      }

      // Its manager deletes it for everyone, which is asked first.
      const others = project.members.length - 1;
      let sure = false;
      const dialog = this.showDialog({
        title: "Delete project",
        submit: "Delete for everyone",
        body: html`<p class="sri-dialog-note">
          ${project.title} is deleted for everyone:
          ${
            others === 0
              ? "nobody else is in it."
              : `${plural(others, "other person", "other people")} ${others === 1 ? "is" : "are"} taken out of it, and it goes from their ${workspaceName} too.`
          }
          Its meetings, topics, to-dos and notes go, and the files of its
          artifacts go from Iliad's server (each person keeps the artifacts they
          added themselves, unshared). Its Zulip channel and what was posted
          there stay as they are. This cannot be undone.
        </p>`,
        values: {},
        onSubmit: async () => {
          sure = true;
        },
      });
      dialog.addEventListener("close", () => {
        if (sure) {
          void this.deleteProject(id);
        }
      });
    },
    // A copy of another library on this computer becomes this account's.
    "adopt-library": (id) => {
      void this.run(async () => {
        this.library = await ipcRenderer.invoke(
          "sri-adopt-library",
          id === "old" ? null : Number(id),
        );
        this.otherLibraries = [];
        this.peopleAsked = 0;
        this.changed();
        this.notify(
          "This account now has a copy of that library. The other one is as it was.",
        );
        void this.syncPeople();
        void this.syncShared();
      });
    },
    "share-project": (id) => {
      void this.shareProject(id);
    },
    "sync-shared": () => {
      void this.syncShared();
    },
    "agent-revoke": (id) => {
      void this.revokeAgent(id);
    },
    "agent-vote-withdraw": (id) => {
      void this.withdrawVote(id);
    },
    "show-plan": (id) => {
      this.navigate("plan", id);
    },
    // While Google's sign-in is waited for: open its page again, copy its
    // link, or give it up.
    "google-waiting": (id) => {
      const what =
        (["again", "copy", "cancel"] as const).find((one) => one === id) ??
        "again";
      void ipcRenderer.invoke("sri-google-sign-in", what).then((waiting) => {
        if (waiting && what === "copy") {
          this.notify("The link to Google's sign-in is copied.");
        }
      });
    },
    "create-channel": (id) => {
      void this.createChannel(id);
    },
    "plan-add": (name) => {
      if (this.planId !== undefined) {
        void this.send({type: "plan-person", id: this.planId, name});
      }
    },
    "plan-add-all": () => {
      void this.addChannelPeople();
    },
    "plan-drop-guest": (email) => {
      if (this.planId !== undefined) {
        void this.send({
          type: "plan-guest",
          id: this.planId,
          email,
          on: false,
        });
      }
    },
    "google-sign-in": () => {
      void this.openMeetings("sign-in");
    },
    // A meeting is planned about a question, in that question's project,
    // or with no question named in the project whose page is open.
    "plan-meeting": (id) => {
      const question = this.library.questions.find((item) => item.id === id);
      const projectId = question ? question.projectId : this.projectId;
      if (projectId !== null && projectId !== undefined) {
        void this.planMeeting(projectId, question?.id ?? null);
      }
    },
    "new-plan": () => {
      this.planDialog();
    },
    "edit-plan": (id) => {
      this.planDialog(this.library.plans.find((item) => item.id === id));
    },
    "delete-plan": (id) => {
      const plan = this.library.plans.find((one) => one.id === id);
      if (plan) {
        // Asked first: which meetings of a series go, and whether what is
        // in Google Calendar goes too.
        this.deletePlanDialog(plan);
      }
    },
    "plan-event": (id) => {
      void this.planEvent(id, "send");
    },
    "plan-event-cancel": (id) => {
      void this.planEvent(id, "cancel");
    },
    "plan-event-series": (id) => {
      void this.planEvent(id, "send-series");
    },
    "plan-event-cancel-series": (id) => {
      void this.planEvent(id, "cancel-series");
    },
    "plan-drop-part": (id) => {
      if (this.planId !== undefined) {
        void this.send({type: "plan-part-drop", id: this.planId, partId: id});
      }
    },
    "plan-people-copy": (scope) => {
      if (this.planId !== undefined) {
        void this.send(
          {
            type: "plan-people-copy",
            id: this.planId,
            scope: scope === "all" ? "all" : "following",
          },
          scope === "all"
            ? "These are now the people of every meeting of the series that was not held yet."
            : "These are now the people of the meetings after this one.",
        );
      }
    },
    "plan-drop-question": (id) => {
      if (this.planId !== undefined) {
        void this.send({
          type: "plan-question",
          id: this.planId,
          questionId: id,
          on: false,
        });
      }
    },
    "plan-drop-person": (id) => {
      if (this.planId !== undefined) {
        void this.send({
          type: "plan-drop-person",
          id: this.planId,
          personId: id,
        });
      }
    },
    "plan-held": (id) => {
      void this.send(
        {type: "plan-held", id, held: true},
        "Marked as held. Each topic now has a box for what was agreed.",
      );
    },
    "plan-unheld": (id) => {
      void this.send({type: "plan-held", id, held: false});
    },
    "plan-post": (id) => {
      void this.postPlan(id);
    },
    "drop-member": (id) => {
      if (this.project()?.shared) {
        void this.shareMember(this.projectId ?? "", id, null);
      } else if (this.projectId !== undefined) {
        void this.send({
          type: "drop-member",
          id: this.projectId,
          personId: id,
        });
      }
    },
    "delete-step": (id) => {
      const project = this.library.projects.find((one) =>
        one.tasks.some((task) => task.id === id),
      );
      if (project) {
        void this.flushNotes().then(async () =>
          this.send({type: "delete-task", projectId: project.id, id}),
        );
      }
    },
    // The people of a planned meeting, with what each is there as and the
    // ways to add to them, are shown or folded away again.
    "plan-people": () => {
      this.planPeopleOpen = !this.planPeopleOpen;
      this.render();
      if (this.planPeopleOpen) {
        this.main.querySelector<HTMLElement>(".sri-plan-person-input")?.focus();
      }
    },
    "plan-drop-reading": (id) => {
      if (this.planId !== undefined) {
        void this.send({
          type: "plan-drop-reading",
          id: this.planId,
          readingId: id,
        });
      }
    },
    "plan-upload": () => {
      void this.uploadReading();
    },
    "memo-clear": (id) => {
      void this.send(
        {type: "plan-memo", id, memo: null},
        "The memo is taken away.",
      );
    },
    "charter-start": (id) => {
      void this.send(
        {
          type: "plan-charter",
          id,
          charter: {
            object: "",
            hypothesis: "",
            success: "",
            deliverables: "",
            criteria: "",
          },
          fromNotes: true,
          by: this.myName(),
        },
        "The charter is started from what was noted here. Change it where it stands, then approve it.",
      );
    },
    "charter-approve": (id) => {
      void this.send(
        {type: "plan-charter-approve", id, by: this.myName()},
        "The sprint's charter is approved.",
      );
    },
    "charter-clear": (id) => {
      void this.send(
        {type: "plan-charter", id, charter: null},
        "The charter is taken away.",
      );
    },
    "plan-undecide": (id) => {
      if (this.planId !== undefined) {
        void this.send({
          type: "plan-undecided",
          id: this.planId,
          decisionId: id,
        });
      }
    },
    // A meeting is made of an event that is in Google Calendar already
    // (in the project given, from a project's page), or one that is here
    // is linked to such an event.
    // A page elsewhere opens in the person's browser.
    "open-link": (url) => {
      void ipcRenderer.invoke("sri-open-link", url).catch((error: unknown) => {
        this.notify(reason(error), true);
      });
    },
    "link-event": (id) => {
      void this.linkDialog(id === "" ? undefined : id);
    },
    "plan-attach": (id) => {
      void this.attachDialog(id);
    },
    // A sprint's meetings are laid out for a project, in two steps.
    "plan-sprint": (id) => {
      this.sprintDialog(id === "" ? (this.projectId ?? "") : id);
    },
    "topic-thread": (id) => {
      void this.topicThread(id, true);
    },
    // An artifact is taken out of one of the further projects it is
    // shared in; `id` is the project, the artifact the one whose page it is.
    "paper-unshare": (id) => {
      if (this.reader !== undefined) {
        void this.send(
          {type: "paper-share", id: this.reader.id, projectId: id, on: false},
          "Taken out of that project.",
        );
      }
    },
    // On a project's page: where it is discussed and kept, shown or not;
    // what the parts of the page are for, shown or not; a meeting chosen
    // on the timeline or in the calendar; another month of the calendar.
    "project-info": () => {
      this.projectInfo = !this.projectInfo;
      this.render();
    },
    "page-help": () => {
      this.helpOpen = !this.helpOpen;
      this.render();
    },
    "timeline-pick": (id) => {
      this.timelinePlan = id;
      this.calendarMonth = undefined;
      this.render();
    },
    "calendar-month": (id) => {
      this.calendarMonth = id;
      this.render();
    },
    "project-unlink": (id) => {
      if (this.projectId !== undefined) {
        void this.send({
          type: "project-unlink",
          id: this.projectId,
          linkId: id,
        });
      }
    },
    // What follows from a held meeting: drafted, and each card of the
    // draft said yes or no to, changed first, or put back.
    "follow-draft": (id) => {
      void this.draftFollow(id);
    },
    "follow-yes": (id) => {
      void this.acceptCard(id);
    },
    "follow-all": () => {
      void this.acceptAllCards();
    },
    "follow-no": (id) => {
      this.decideCard(id, "rejected");
    },
    "follow-back": (id) => {
      this.decideCard(id, "proposed");
    },
    "follow-edit": (id) => {
      this.followDialog(id);
    },
    "follow-clear": (id) => {
      void this.send(
        {type: "plan-follow", id, follow: null},
        "The draft is taken off. What was said yes to stays done.",
      );
    },
    filter: (id) => {
      this.filter = filters.find(([name]) => name === id)?.[0] ?? "all";
      this.render();
    },
    // A project or a person is chosen or let go; "All" lets all of them go.
    "in-project": (id) => {
      this.choose(this.inProjects, id);
    },
    "of-person": (id) => {
      this.choose(this.ofPeople, id);
    },
    "drop-person": (name) => {
      const question = this.library.questions.find(
        (item) => item.id === this.questionId,
      );
      if (question) {
        void this.send({
          type: "question-people",
          id: question.id,
          people: question.people.filter((one) => one !== name),
        });
      }
    },
    "show-question": (id) => {
      this.navigate("question", id);
    },
    "write-answer": (id) => {
      this.answerDialog(undefined, id);
    },
    "edit-question": (id) => {
      this.questionDialog(id);
    },
    "delete-question": (id) => {
      this.expanded.delete(id);
      void this.send({type: "delete-question", id}, "Topic deleted.");
    },
    "edit-answer": (id) => {
      this.answerDialog(id);
    },
    "delete-answer": (id) => {
      void this.send({type: "delete-answer", id}, "Answer removed.");
    },
    bundle: () => {
      this.bundleDialog();
    },
    verdict: (id) => {
      this.verdict =
        (["solved", "letter", "partial"] as const).find(
          (kind) => kind === id,
        ) ?? "all";
      this.render();
    },
    "unsend-question": (id) => {
      void this.send({type: "send-questions", ids: [id], to: null});
    },
    // The button's id is the conversation's address.
    "open-thread": (url) => {
      void this.hooks.openThread(url).then((shown) => {
        if (!shown) {
          ipcRenderer.send("copy-text", url);
          this.notify(
            "No Zulip tab is open on that organization, so the link was copied instead.",
          );
        }
      });
    },
  };

  private readonly root: HTMLElement;
  private readonly hooks: Hooks;
  private readonly nav: HTMLElement;
  private readonly main: HTMLElement;
  private readonly status: HTMLElement;
  private readonly command: HTMLInputElement;
  private readonly results: HTMLElement;
  private readonly finder: SriFind; // Finds words on the page that is open

  constructor(root: HTMLElement, hooks: Hooks) {
    this.root = root;
    this.hooks = hooks;
    root.innerHTML = html`
      <aside class="sri-rail">
        <div class="sri-rail-head"></div>
        <nav class="sri-nav" aria-label="Panels"></nav>
        <div class="sri-rail-fill"></div>
        <p class="sri-local">${keptWhere}</p>
      </aside>
      <div class="sri-body">
        <header class="sri-top">
          <div class="sri-command">
            <label class="sri-command-field">
              <span class="sri-prompt" aria-hidden="true">›</span>
              <input
                class="sri-command-input"
                id="sri-command"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="Type a command or search: upload, new project, ask…"
                aria-label="Command"
                aria-controls="sri-command-results"
                aria-expanded="false"
              />
              <kbd class="sri-kbd"
                >${process.platform === "darwin" ? "⌘K" : "Ctrl K"}</kbd
              >
            </label>
            <div class="sri-results" id="sri-command-results" hidden></div>
          </div>
          ${findBar}
        </header>
        <main class="sri-main" tabindex="-1"></main>
        <p class="sri-status" role="status" aria-live="polite"></p>
      </div>
      <div class="sri-drop-overlay" aria-hidden="true"></div>
    `.html;
    this.nav = root.querySelector(".sri-nav")!;
    this.main = root.querySelector(".sri-main")!;
    this.status = root.querySelector(".sri-status")!;
    this.command = root.querySelector(".sri-command-input")!;
    this.results = root.querySelector(".sri-results")!;
    this.finder = new SriFind(
      root.querySelector(".sri-find")!,
      this.main,
      (words, step) => {
        void ipcRenderer.invoke("sri-reader-find", words, step);
      },
    );
    const skin = readSkin();
    document.body.classList.toggle("sri-console", skin);
    this.listen();
    this.render();
    void this.countMeetings();
    // While the app runs, whichever side of it is looked at, shared
    // projects are brought up to date every quarter of a minute; with
    // none, the service is asked every minute whether the person was put
    // in one. What an owner's app does for a meeting (the reminder of its
    // memo) is done from here too, so it does not wait for this side to be
    // looked at.
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      const shared = this.library.projects.some(
        (one) => one.shared || !one.left,
      );

      // Once a minute: who is in each project's Zulip channel, and the
      // colours Zulip gives the channels.
      if (ticks % 4 === 0) {
        void this.syncChannelPeople();
        void this.loadColors();
        // What the owner of a meeting's app does for it: the reminders of
        // memos not due yet are kept waiting in Zulip, which sends them
        // also while no app is open, and one that is due and waits
        // nowhere is sent from here.
        void this.scheduleReminders().then(async () => this.remindMemos());
        void this.announceDrafts();
      }

      // Signed out of Zulip, or in as someone else: SRI follows.
      void this.whoIsSignedIn().then((changed) => {
        if (changed) {
          void this.load();
        }
      });
      if (this.shareable !== false && (shared || ticks % 4 === 0)) {
        void this.syncShared();
      }
    }, 15_000);
    // In the tests' stand-in for a window this timer must not keep it open.
    if (typeof timer === "object") {
      (timer as {unref?: () => void}).unref?.();
    }
  }

  // ------------------------------------------------------------ plumbing

  // One change at a time, in the order asked for, so none is dropped or
  // built on a library that is about to be replaced.
  private async enqueue<Result>(
    operation: () => Promise<Result>,
  ): Promise<Result> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  // Like enqueue, but a failure is said in the status line. True if it ran.
  private async run(operation: () => Promise<void>): Promise<boolean> {
    try {
      await this.enqueue(operation);
      return true;
    } catch (error) {
      this.notify(reason(error), true);
      return false;
    }
  }

  private async apply(action: SriAction, effects = true): Promise<void> {
    this.library = await ipcRenderer.invoke("sri-action", action);
    // What the change brings with it outside the library (sri-due.ts): a
    // project's first meeting gives it its meetings thread, and a topic
    // that was just opened in a project gets its own. Not where whoever
    // made the change said that it is to bring nothing (a topic that is
    // to have no thread).
    for (const effect of effects ? effectsOf(action, this.library) : []) {
      void this.doEffect(effect);
    }

    // A change to a meeting may call for another reminder to wait in
    // Zulip, or for the one that waits to be taken back (its memo was
    // written, it was moved, held or deleted): seen to in a moment, not at
    // the next full minute, since the app may be closed by then.
    if (
      (action.type.startsWith("plan-") ||
        action.type === "save-plan" ||
        action.type === "delete-plan") &&
      action.type !== "plan-scheduled" &&
      action.type !== "plan-reminded"
    ) {
      clearTimeout(this.scheduleTimer);
      this.scheduleTimer = setTimeout(() => {
        void this.scheduleReminders();
      }, 2000);
      (this.scheduleTimer as {unref?: () => void}).unref?.();
    }
    // What was changed in a project is sent on a moment later, and a
    // project that was just made is put on the service.
    if (this.library.projects.some((one) => one.shared || !one.left)) {
      clearTimeout(this.syncTimer);
      this.syncTimer = setTimeout(() => {
        void this.syncShared();
      }, 1200);
    }
  }

  // ------------------------------------------------------ shared projects

  // Asks the overlay service something, through the Zulip page of the
  // organization, where the sign-in to the service is. A status below 1
  // says why it could not be asked.
  private async service(
    method: "GET" | "POST" | "PUT",
    path: string,
    body?: unknown,
  ): Promise<{status: number; body: unknown}> {
    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        undefined,
        zulipScript(zulipService, {method, path, body: body ?? null}),
      );
    } catch {
      return {status: 0, body: undefined};
    }

    const read = z
      .object({status: z.number(), body: z.unknown()})
      .safeParse(said);
    return read.success ? read.data : {status: -2, body: undefined};
  }

  // Why the service did not do what was asked, in words.
  private refusal(answer: {status: number; body: unknown}): string {
    const detail = z.object({detail: z.string()}).safeParse(answer.body);
    switch (answer.status) {
      case -2: {
        return "open the organization in the Zulip tab and sign in there";
      }

      case -1:
      case 401: {
        return "the app is not signed in to the overlay service yet";
      }

      case 0: {
        return "the overlay service cannot be reached";
      }

      default: {
        return detail.success
          ? detail.data.detail
          : `the overlay service refused (${answer.status})`;
      }
    }
  }

  private async shareStep(step: ShareStepAsked): Promise<ShareStepDone> {
    return this.enqueue(async () => {
      const done = await ipcRenderer.invoke("sri-share", step);
      this.library = done.library;
      return done;
    });
  }

  // Brings every shared project up to date: what the others changed is
  // fetched and brought together with what is here, and what was changed
  // here is sent. Projects the person was put in meanwhile arrive, and one
  // they are no longer in stays as a project of their own.
  private async syncShared(): Promise<void> {
    if (this.syncing) {
      this.syncOwed = true;
      return;
    }

    this.syncing = true;
    const before = JSON.stringify(this.library);
    const stateBefore = this.shareState;
    try {
      this.shareState = await this.syncOnce();
    } catch (error) {
      this.shareState = `Not up to date: ${reason(error)}`;
    } finally {
      this.syncing = false;
    }

    if (
      JSON.stringify(this.library) !== before ||
      this.shareState !== stateBefore
    ) {
      // The page waits while a box is typed into; the notes do not.
      this.reconcileNotes();
      this.redrawWhenIdle();
    }

    if (this.syncOwed) {
      this.syncOwed = false;
      void this.syncShared();
    }
  }

  // One round of it; says in words how it went.
  private async syncOnce(): Promise<string> {
    // A service that kept no projects may have been replaced by one that
    // does: it is asked again every ten minutes.
    if (
      this.shareable === false &&
      Date.now() - this.shareableAsked > 10 * 60_000
    ) {
      this.shareable = undefined;
    }

    if (this.shareable === undefined) {
      this.shareableAsked = Date.now();
      const health = await this.service("GET", "/health");
      if (health.status !== 200) {
        return `Not up to date: ${this.refusal(health)}.`;
      }

      this.shareable = z
        .object({projects: z.literal(true)})
        .safeParse(health.body).success;
      // A service that keeps files says how large one may be.
      const files = z
        .object({files: z.number().int().positive()})
        .safeParse(health.body);
      this.fileLimit = files.success ? files.data.files : undefined;
    }

    if (!this.shareable) {
      return "The overlay service does not keep projects yet, so none can be shared.";
    }

    await this.keepForAgents();
    // A project is kept on the service from when it is made: one that is
    // not there yet is put there now, with the people in it. The round
    // itself is the one the tool for agents runs too (sri-round.ts). One
    // the person is deleting here just now (`leaving`) is theirs to finish.
    const {problem, put, gone} = await shareRound(
      this.service.bind(this),
      this.shareStep.bind(this),
      this.refusal.bind(this),
      noZulipAccount,
      this.leaving,
    );
    // Taken out of it, or the project is gone there: it has left this
    // computer too (the step `gone`), and the person is told.
    for (const one of gone) {
      if (this.projectId === one.id) {
        this.projectId = undefined;
        this.page = this.page === "project" ? "projects" : this.page;
      }

      this.notify(
        `${one.title} is no longer yours on Iliad's server (you were taken out of it, or it was deleted), so it is gone from here too.`,
      );
    }

    for (const one of put) {
      if (one.without > 0) {
        this.notify(
          `${one.title} is saved on Iliad's server. ${plural(one.without, "person", "people")} without a Zulip account ${
            one.without === 1 ? "is" : "are"
          } not in it there.`,
        );
      }
    }

    await this.sendFiles();
    await this.answerAgents();
    void this.doOwed();
    return problem === ""
      ? `Up to date at ${new Date().toLocaleTimeString(undefined, {
          hour: "2-digit",
          minute: "2-digit",
        })}.`
      : `Not up to date: ${problem}.`;
  }

  // ------------------------------------------------------------- agents

  // Where the person lets their agents see all of their SRI, the library
  // has a place of its own on the service (`spaceDocs` in sri-share.ts),
  // and every project that only they are in is kept there too, shared with
  // nobody. One with other people in it is left alone: sharing it would
  // give it to them, which is the person's own to do, from its page.
  private async keepForAgents(): Promise<void> {
    const {see, space} = this.library.agents;
    const me = this.library.people.find((one) => one.id === this.library.me);
    if (!see || space === null || me?.zulipId === null || me === undefined) {
      return;
    }

    if (this.spaceMade !== space) {
      const made = await this.service("POST", "/projects", {id: space});
      // 409: made already, at an earlier start of the app.
      if (made.status !== 200 && made.status !== 409) {
        return;
      }

      this.spaceMade = space;
    }

    // The projects are on the service whatever this says: every project
    // is kept there from when it is made (see syncOnce).
  }

  // The sign-in to the overlay service, from the Zulip page.
  private async serviceToken(): Promise<string | undefined> {
    try {
      const said = await this.hooks.inZulip(undefined, zulipScript(zulipToken));
      return typeof said === "string" && said !== "" ? said : undefined;
    } catch {
      return undefined;
    }
  }

  // The files of the library go to its place on the service, a few at each
  // bringing up to date, for the agents that see everything.
  private async sendFiles(): Promise<void> {
    if (this.fileLimit === undefined) {
      return;
    }

    // The files of artifacts shared in projects, for the people of each:
    // sent from here, and on the service taken away again where the
    // artifact is in the project no more. Asked wherever a project is
    // on the service; the main process keeps it from being asked often.
    const shared = this.library.projects.some((project) => project.shared);
    // Also with no file left here: those still there are then taken away.
    if (!this.library.agents.see && !shared) {
      return;
    }

    const token = await this.serviceToken();
    if (token === undefined) {
      return;
    }

    if (shared) {
      const sent = await ipcRenderer.invoke(
        "sri-project-files",
        token,
        this.fileLimit,
      );
      if (sent.sent > 0 && sent.left > 0) {
        this.syncOwed = true;
      }
    }

    if (!this.library.agents.see) {
      return;
    }

    const done = await ipcRenderer.invoke(
      "sri-files-mirror",
      token,
      this.fileLimit,
    );
    if (done.sent > 0 && done.left > 0) {
      this.syncOwed = true;
    }
  }

  // The file of an artifact that someone else shared is fetched from the
  // service before it is first opened here. False, with the reason said,
  // if it could not be.
  private async haveFile(id: string): Promise<boolean> {
    const paper = this.library.papers.find((one) => one.id === id);
    if (!paper || paper.here) {
      return true;
    }

    const token = await this.serviceToken();
    if (token === undefined) {
      this.notify(
        "Its file is on Iliad's server and not on this computer yet: open the organization in the Zulip tab and sign in there, and it is fetched.",
        true,
      );
      return false;
    }

    this.notify("Fetching its file from Iliad's server…");
    try {
      this.library = await ipcRenderer.invoke("sri-paper-fetch", token, id);
      this.notify("");
      return true;
    } catch (error) {
      this.notify(reason(error), true);
      return false;
    }
  }

  // What agents asked this app to do is done, and each is told how it
  // went: the answer goes with the next bringing up to date.
  private async answerAgents(): Promise<void> {
    if (!this.library.agents.see) {
      return;
    }

    let asked = await ipcRenderer.invoke("sri-agent-requests");
    for (const {id, request, via} of asked) {
      // eslint-disable-next-line no-await-in-loop
      const done = await this.carryOut(request);
      const at = new Date().toISOString();
      // eslint-disable-next-line no-await-in-loop
      asked = await ipcRenderer.invoke("sri-agent-requests", {
        id,
        request: {...request, ...done, doneAt: at},
      });
      this.agentLog.unshift({
        at,
        via: via === "" ? request.by : via,
        what:
          request.about === ""
            ? `${request.do} ${JSON.stringify(request.args).slice(0, 160)}`
            : request.about,
        ...done,
      });
      this.syncOwed = true;
    }
  }

  // Does one thing an agent asked for, with the same code as the button a
  // person would press, and says how it went in the words the page says
  // it in.
  private async carryOut(
    request: AgentRequest,
  ): Promise<{state: "done" | "failed" | "refused"; result: string}> {
    if (!this.library.agents.act) {
      return {
        state: "refused",
        result:
          'Acting through the app is switched off. The person switches it on in SRI, under Agents: "Let them act through this app".',
      };
    }

    const refused = (result: string) => ({state: "refused" as const, result});
    const went = (ok: boolean, otherwise?: string) => ({
      state: ok ? ("done" as const) : ("failed" as const),
      result:
        (ok ? undefined : otherwise) ??
        (this.status.textContent === "" || this.status.textContent === null
          ? ok
            ? "Done."
            : "It did not go through."
          : this.status.textContent),
    });
    const failed = (): boolean => this.status.classList.contains("sri-error");
    switch (request.do) {
      // Puts a planned meeting in Google Calendar or brings its event up
      // to date ("send"), or cancels the event.
      case "calendar": {
        const args = z
          .object({meeting: z.uuid(), what: z.enum(["send", "cancel"])})
          .safeParse(request.args);
        if (!args.success) {
          return refused(
            'It needs "meeting" (an id) and "what" (send, cancel).',
          );
        }

        if (!this.library.plans.some((one) => one.id === args.data.meeting)) {
          return went(false, "No such meeting in this library.");
        }

        return went(await this.planEvent(args.data.meeting, args.data.what));
      }

      // Posts a planned meeting as a thread in its project's Zulip channel.
      case "post-meeting": {
        const args = z.object({meeting: z.uuid()}).safeParse(request.args);
        if (!args.success) {
          return refused('It needs "meeting" (an id).');
        }

        if (!this.library.plans.some((one) => one.id === args.data.meeting)) {
          return went(false, "No such meeting in this library.");
        }

        this.notify("");
        await this.postPlan(args.data.meeting);
        return went(!failed());
      }

      case "delete-project": {
        const args = z.object({project: z.uuid()}).safeParse(request.args);
        if (!args.success) {
          return refused('It needs "project" (an id).');
        }

        const {project} = args.data;
        if (!this.library.projects.some((one) => one.id === project)) {
          return went(false, "No such project in this library.");
        }

        // The person's own page stays where it is, unless it was that
        // project's.
        const {page, projectId} = this;
        await this.deleteProject(project);
        const gone = !this.library.projects.some((one) => one.id === project);
        if (projectId !== project && this.page !== page) {
          this.page = page;
          this.render();
        }

        return went(gone);
      }

      // A file an agent put in the library's place on the service becomes
      // an artifact, or an answer's file.
      case "add-artifact": {
        const args = z
          .object({
            upload: z.string().max(80),
            fileName: z.string().min(1).max(200),
            title: z.string().max(240).optional(),
            description: z.string().max(5000).optional(),
            tags: z.array(z.string().max(40)).max(30).optional(),
            kind: z.enum(["own", "context"]).nullable().optional(),
            project: z.uuid().nullable().optional(),
            answer: z.uuid().optional(),
          })
          .safeParse(request.args);
        if (!args.success) {
          return refused(
            'It needs "upload" (the id the file was put under) and "fileName".',
          );
        }

        const about = args.data;
        const answer = this.library.answers.find(
          (one) => one.id === about.answer,
        );
        if (about.answer !== undefined && !answer) {
          return went(false, "No such answer in this library.");
        }

        const token = await this.serviceToken();
        if (token === undefined) {
          return went(
            false,
            "The app is not signed in to the overlay service: open the organization in the Zulip tab.",
          );
        }

        let paper: string;
        try {
          const added = await this.enqueue(async () =>
            ipcRenderer.invoke("sri-file-add", token, {
              upload: about.upload,
              fileName: about.fileName,
              projectId: answer ? null : (about.project ?? null),
              ofAnswer: answer !== undefined,
            }),
          );
          this.library = added.library;
          paper = added.paper;
        } catch (error) {
          return went(false, reason(error));
        }

        const kept = this.library.papers.find((one) => one.id === paper)!;
        this.notify("");
        const ok = answer
          ? await this.send({
              type: "save-answer",
              id: answer.id,
              text: answer.text,
              paperId: paper,
              title: answer.title,
              from: answer.from,
              verdict: answer.verdict,
              summary: answer.summary,
            })
          : await this.send({
              type: "save-paper",
              id: paper,
              title:
                about.title === undefined || about.title.trim() === ""
                  ? kept.title
                  : about.title,
              tags: about.tags ?? [],
              projectId: kept.projectId,
              ...(about.kind !== undefined && {kind: about.kind}),
              ...(about.description !== undefined && {
                description: about.description,
              }),
            });
        return ok
          ? {
              state: "done",
              result: answer
                ? `Attached to the answer as its file (${paper}).`
                : `Added as an artifact (${paper}).`,
            }
          : went(false);
      }

      // A meeting that was held: what kind it is, where it stands, its
      // notes, and the review of what a research meeting shares: which
      // marked passages are taken out, the approval, and saving the
      // approved notes to Drive or to the collection. An approval names
      // the person and the agent that gave it for them.
      case "held": {
        const args = z
          .object({
            meeting: z.string().min(1).max(200),
            what: z.enum([
              "research",
              "private",
              "undecided",
              "done",
              "skipped",
              "retry",
              "notes",
              "keep",
              "remove",
              "approve",
              "drive",
              "collection",
            ]),
            notes: z.string().max(200_000).optional(),
            passage: z.number().int().nonnegative().optional(),
          })
          .safeParse(request.args);
        if (!args.success) {
          return refused(
            'It needs "meeting" (an id) and "what": research, private, undecided, done, skipped, retry, notes with "notes" (the text), keep or remove with "passage" (its number), approve, drive, or collection.',
          );
        }

        const {meeting, what, notes, passage} = args.data;
        if (heldApprovals.has(what) && !this.library.agents.approve) {
          return refused(
            "Approving a research meeting's shared notes and publishing them are the person's own yes, and they have not said that an agent may give it. They say so in SRI, under Agents: \"Let them say yes for me\".",
          );
        }

        let told: string | undefined;
        try {
          if (what === "keep" || what === "remove") {
            if (passage === undefined) {
              return refused('It needs "passage": the number of the passage.');
            }

            const now = await ipcRenderer.invoke("sri-meeting-notes", meeting);
            await ipcRenderer.invoke(
              "sri-meeting-censor",
              meeting,
              now.digest,
              {
                flag: passage,
                removed: what === "remove",
              },
            );
          } else if (what === "approve") {
            const me = this.library.people.find(
              (one) => one.id === this.library.me,
            );
            const now = await ipcRenderer.invoke("sri-meeting-notes", meeting);
            const reviewer = throughAgent(me?.name ?? "", request.by);
            const after = await ipcRenderer.invoke(
              "sri-meeting-approve",
              meeting,
              now.digest,
              reviewer,
            );
            told = `Approved; the review is recorded as by ${after.reviewer}.`;
          } else if (what === "drive" || what === "collection") {
            const now = await ipcRenderer.invoke("sri-meeting-notes", meeting);
            const after = await ipcRenderer.invoke(
              "sri-meeting-publish",
              meeting,
              now.digest,
              what === "drive" ? "drive" : "sri",
            );
            told =
              what === "drive"
                ? `Saved to Drive: ${after.driveUrl ?? "no link was given"}`
                : `Added to the collection: ${after.sriUrl ?? "no link was given"}`;
          } else if (what === "done" || what === "skipped") {
            await ipcRenderer.invoke("sri-meeting-status", meeting, what);
          } else if (what === "retry") {
            await ipcRenderer.invoke("sri-meeting-retry", meeting);
          } else if (what === "notes") {
            if (notes === undefined) {
              return refused('Changing the notes needs "notes" (the text).');
            }

            const now = await ipcRenderer.invoke("sri-meeting-notes", meeting);
            await ipcRenderer.invoke(
              "sri-meeting-save",
              meeting,
              now.digest,
              notes,
            );
          } else {
            await ipcRenderer.invoke(
              "sri-meeting-research",
              meeting,
              what === "undecided" ? null : what === "research",
            );
          }
        } catch (error) {
          return went(false, reason(error));
        }

        void this.countMeetings();
        return told === undefined
          ? went(true, undefined)
          : {state: "done", result: told};
      }

      // Anything else a person does in the library, as the page itself
      // would ask for it.
      case "act": {
        const action = sriActionSchema.safeParse(request.args.action);
        if (!action.success) {
          return refused(
            `"action" is not something the library does: ${action.error.issues
              .slice(0, 3)
              .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
              .join("; ")}`,
          );
        }

        if (action.data.type === "agents") {
          return refused("What agents may do is the person's own to say.");
        }

        if (
          sriApprovals.includes(action.data.type) &&
          !this.library.agents.approve
        ) {
          return refused(
            'This is the person\'s own yes, and they have not said that an agent may give it. They say so in SRI, under Agents: "Let them say yes for me".',
          );
        }

        this.notify("");
        return went(await this.send(action.data));
      }

      default: {
        return refused(
          `This app does not know the request "${request.do}". It knows: calendar, post-meeting, delete-project, add-artifact, held, act.`,
        );
      }
    }
  }

  // The agents signed in as the person, for the Agents page.
  private async loadAgents(): Promise<void> {
    const asked = await this.service("GET", "/auth/agents");
    const read = z
      .object({
        agents: z.array(
          z.object({
            id: z.number(),
            agent: z.string(),
            created: z.number(),
            last_used: z.number(),
            // Which sentence of consent it was let in under, in words; a
            // service from before that was kept says nothing.
            reach: z.string().max(200).optional(),
          }),
        ),
      })
      .safeParse(asked.body);
    if (asked.status === 200 && read.success) {
      this.agentList = read.data.agents;
      this.agentProblem = "";
      // The person's votes that an agent cast for them. A service that
      // does not let agents vote has none to list.
      const cast = z
        .object({
          votes: z.array(
            z.object({
              kind: z.enum(["topic", "message"]),
              target_id: z.number(),
              value: z.number(),
              via: z.string(),
              updated: z.number(),
              stream_id: z.number(),
            }),
          ),
        })
        .safeParse((await this.service("GET", "/votes/agents")).body);
      this.agentVotes = cast.success ? cast.data.votes : undefined;
    } else {
      this.agentList = undefined;
      this.agentProblem =
        asked.status === 404
          ? "This overlay service does not let agents sign in yet."
          : `Not known: ${this.refusal(asked)}.`;
    }

    if (this.page === "agents") {
      this.render();
    }
  }

  // Takes back a vote that an agent cast for the person: it is the
  // person's own vote, withdrawn as from the Zulip side.
  private async withdrawVote(id: string): Promise<void> {
    const [kind, target] = id.split("/");
    const done = await this.service("PUT", `/votes/${kind}/${target}`, {
      value: 0,
    });
    this.notify(
      done.status === 200
        ? "Vote withdrawn."
        : `Not withdrawn: ${this.refusal(done)}.`,
      done.status !== 200,
    );
    await this.loadAgents();
  }

  private async revokeAgent(id: string): Promise<void> {
    const done = await this.service("POST", `/auth/agents/${id}/revoke`);
    this.notify(
      done.status === 200
        ? "Signed out: that agent can do nothing as you any more."
        : `Not signed out: ${this.refusal(done)}.`,
      done.status !== 200,
    );
    await this.loadAgents();
  }

  // The person says what their agents may see and have done. Seeing
  // switched off, the library's place on the service is left, which
  // deletes it there, and so is every project that was kept there for
  // agents alone; what is here stays.
  private async setAgents(
    which: "agents-see" | "agents-act" | "agents-approve",
    on: boolean,
  ): Promise<void> {
    const before = this.library.agents;
    const see = which === "agents-see" ? on : before.see;
    const act = see && (which === "agents-act" ? on : before.act);
    const approve = see && (which === "agents-approve" ? on : before.approve);
    const me = this.library.people.find((one) => one.id === this.library.me);
    if (see && (me?.zulipId === null || me === undefined)) {
      this.notify(
        "Open the organization in the Zulip tab once, so that the app knows which account is yours.",
        true,
      );
      this.render();
      return;
    }

    if (before.see && !see && me?.zulipId) {
      if (before.space !== null) {
        await this.service(
          "PUT",
          `/projects/${before.space}/members/${me.zulipId}`,
          {role: null},
        );
        await this.shareStep({step: "end", id: before.space});
        this.spaceMade = undefined;
      }

      // The projects stay where they are: every project is kept on the
      // service, for the people in it, whatever agents may see.
    }

    await this.send(
      {type: "agents", see, act, approve},
      see
        ? before.see
          ? which === "agents-approve"
            ? approve
              ? "Your agents can now say yes to proposals and approve charters for you."
              : "Saying yes to proposals and approving charters is yours alone again."
            : act
              ? "Your agents can now act through this app."
              : "Your agents can no longer act through this app."
          : `Your agents now see everything in your ${workspaceName}.`
        : "Taken off the server again: your agents see only the projects you are in.",
    );
    void this.syncShared();
  }

  // The page is drawn afresh for what the others changed, but not under
  // someone's typing: then it waits until the box is left.
  private redrawWhenIdle(): void {
    const active = document.activeElement;
    const typing =
      (active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement) &&
      this.main.contains(active) &&
      active.dataset.draft === undefined;
    if (typing || this.root.querySelector("dialog") !== null) {
      this.redrawOwed = true;
      return;
    }

    this.redrawOwed = false;
    this.changed();
  }

  // Puts a project on the overlay service for the people in it: the
  // service is told of it and of them, and everything of it is sent with
  // the next bringing up to date. Says why it could not be (`problem`), and
  // how many of its people have no Zulip account and so are not in it
  // there.
  private async putOnServer(
    id: string,
  ): Promise<{problem: string; without: number}> {
    return putOnService(
      this.service.bind(this),
      this.shareStep.bind(this),
      this.refusal.bind(this),
      id,
      noZulipAccount,
    );
  }

  // The same, asked for by the person: of a project that is on this
  // computer only because they were taken out of it there, or it was gone.
  private async shareProject(id: string): Promise<void> {
    const put = await this.putOnServer(id);
    if (put.problem !== "") {
      this.notify(`Not saved on Iliad's server: ${put.problem}.`, true);
      return;
    }

    await this.syncShared();
    // Drawn afresh whatever the bringing up to date found: its page has to
    // say where the project is now.
    this.redrawOwed = false;
    this.changed();
    const there =
      this.library.projects.find((one) => one.id === id)?.shared === true;
    this.notify(
      there
        ? `Saved on Iliad's server for the people in it.${
            put.without > 0
              ? ` ${plural(put.without, "person", "people")} without a Zulip account ${
                  put.without === 1 ? "is" : "are"
                } not in it there.`
              : ""
          }`
        : "Not saved on Iliad's server: a project of this name is there, and you are not in it; ask its manager to put you in.",
      !there,
    );
  }

  // Who is in a shared project is the service's to say: an owner puts
  // someone in, changes what they are, or takes them out (`role` null),
  // and anyone takes themselves out. True if the service did it.
  private async shareMember(
    projectId: string,
    personId: string,
    role: "owner" | "member" | null,
  ): Promise<boolean> {
    const done = await memberOnService(
      this.service.bind(this),
      this.library,
      projectId,
      personId,
      role,
    );
    if (done === undefined) {
      this.notify(
        "Only someone with a Zulip account can be in a shared project: choose one of the names offered.",
        true,
      );
      return false;
    }

    if (done.status !== 200) {
      this.notify(`Not changed: ${this.refusal(done)}.`, true);
    }

    await this.syncShared();
    this.redrawOwed = false;
    this.changed();
    // Whoever was put in or taken out is put in the project's Zulip
    // channel or taken out of it.
    void this.syncChannelPeople();
    return done.status === 200;
  }

  // A project is deleted here. From a shared one the person first takes
  // themselves out, so that it does not come back; the others keep it.
  private async deleteProject(id: string): Promise<void> {
    const project = this.library.projects.find((one) => one.id === id);
    // What the library refuses is said before the service is asked, or the
    // person would be out of the project there and still have it here.
    if (
      this.library.plans.some(
        (plan) => plan.projectId === id && plan.event !== null,
      )
    ) {
      this.notify(
        "A meeting of this project is in Google Calendar. Delete that meeting first: you are then asked whether its calendar event goes too.",
        true,
      );
      return;
    }

    if (project?.shared && this.library.me !== null) {
      // A project that is on the service is deleted there, for everyone,
      // by its manager alone: everyone else is taken out of it, then the
      // manager, and the service keeps nothing of a project nobody is in.
      // Anyone else leaves it: it goes from their computer and stays for
      // the others. Either way it leaves this computer as a project does
      // that the service no longer has for the person (a copy of what it
      // held is kept beside the library).
      const zulip = (personId: string): number | null =>
        this.library.people.find((one) => one.id === personId)?.zulipId ?? null;
      const mine = zulip(this.library.me);
      const manager = project.members.some(
        (member) =>
          member.personId === this.library.me && member.role === "owner",
      );
      if (mine === null) {
        this.notify(
          "Open the organization in the Zulip tab once, so that the app knows which account is yours.",
          true,
        );
        return;
      }

      this.leaving.add(id);
      try {
        const out = [
          ...(manager
            ? project.members.flatMap((member) => {
                const one = zulip(member.personId);
                return one === null || one === mine ? [] : [one];
              })
            : []),
          mine,
        ];
        const taken: number[] = [];
        for (const one of out) {
          // eslint-disable-next-line no-await-in-loop
          const done = await this.service(
            "PUT",
            `/projects/${id}/members/${one}`,
            {role: null},
          );
          if (done.status !== 200) {
            // Refused half-way: whoever was taken out already is put back,
            // so that the project is as it was, and its channel's people
            // are not taken out of the channel for it afterwards.
            for (const back of taken) {
              // eslint-disable-next-line no-await-in-loop
              await this.service("PUT", `/projects/${id}/members/${back}`, {
                role: "member",
              });
            }

            this.notify(
              `${manager ? "Not deleted" : "Not left"}: ${this.refusal(done)}.`,
              true,
            );
            // eslint-disable-next-line no-await-in-loop
            await this.syncShared();
            return;
          }

          taken.push(one);
        }

        await this.shareStep({step: "gone", id});
      } finally {
        this.leaving.delete(id);
      }

      this.page = "projects";
      this.projectId = undefined;
      this.changed();
      this.notify(
        manager
          ? `${project.title} is deleted, for everyone who was in it.`
          : `You left ${project.title}. It stays for the others in it.`,
      );
      return;
    }

    this.page = "projects";
    await this.send({type: "delete-project", id}, "Project deleted.");
  }

  // `form` is the one-line form the change was typed into: once the change
  // is made, what was typed has been used, and its box starts empty again.
  private async send(
    action: SriAction,
    message = "",
    form?: HTMLFormElement,
  ): Promise<boolean> {
    return this.run(async () => {
      await this.apply(action);
      this.used(form);
      this.changed();
      this.notify(message);
    });
  }

  // A change made in a box of the page that is not drawn afresh for it,
  // because that would take the caret out of the box clicked into next.
  // True if it was made.
  private async quietly(action: SriAction): Promise<boolean> {
    return this.run(async () => {
      await this.apply(action);
      this.hooks.onChange();
      this.notify("Saved.");
    });
  }

  // The page may have been drawn afresh since the form was sent, so the box
  // is emptied wherever it stands now.
  private used(form: HTMLFormElement | undefined): void {
    const name =
      form?.querySelector<HTMLElement>("[data-draft]")?.dataset.draft;
    if (name === undefined) {
      return;
    }

    this.drafts.delete(name);
    for (const box of this.main.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >("input[data-draft], textarea[data-draft]")) {
      if (box.dataset.draft === name) {
        box.value = "";
      }
    }
  }

  private changed(): void {
    this.render();
    this.hooks.onChange();
  }

  private notify(message: string, error = false): void {
    this.status.textContent = message;
    this.status.classList.toggle("sri-error", error);
  }

  private listen(): void {
    const {root} = this;
    ipcRenderer.on("sri-meetings-changed", () => {
      void this.meetingsChanged();
    });
    // Words selected in the shared transcript can be censored. They are
    // remembered while the button that does it is being pressed.
    document.addEventListener("selectionchange", () => {
      const button = this.main.querySelector<HTMLButtonElement>(
        ".sri-censor-selection",
      );
      const selection = document.getSelection();
      const transcript = this.main.querySelector(".sri-transcript");
      if (!button || !selection || !transcript) {
        return;
      }

      const within =
        !selection.isCollapsed &&
        transcript.contains(selection.anchorNode) &&
        transcript.contains(selection.focusNode);
      if (within) {
        this.selected = selection.toString().trim();
      } else if (document.activeElement !== button) {
        this.selected = "";
      }

      button.disabled = this.selected === "";
    });
    root.addEventListener("mousedown", (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".sri-censor-selection, [data-fold]")
      ) {
        // Pressing the button must not take the selection away, nor the
        // mark that folds a part of the notes take the caret out of them.
        event.preventDefault();
      }
    });
    root.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) {
        return;
      }

      const add = event.target.closest<HTMLElement>("[data-add]");
      if (add) {
        // A point without words, at the end of the part the word stands
        // at, or of the part it names.
        const part =
          add.dataset.add === ""
            ? add.closest<HTMLElement>(".sri-brief-part")
            : [...(add.closest(".sri-brief")?.children ?? [])].find(
                (one): one is HTMLElement =>
                  one instanceof HTMLElement &&
                  one.dataset.part === add.dataset.add,
              );
        if (part) {
          this.addBriefPoint(part);
        }

        return;
      }

      const drop = event.target.closest<HTMLElement>("[data-drop]");
      if (drop) {
        // A point of the brief is taken away.
        const point = drop.closest<HTMLElement>(".sri-brief-point");
        const part = point?.closest<HTMLElement>(".sri-brief-part");
        point?.remove();
        if (part) {
          this.tidyBriefPart(part);
        }

        void this.saveBrief();
        return;
      }

      const more = event.target.closest<HTMLElement>("[data-more]");
      if (more) {
        // The point of the notes a point of the brief was taken from.
        more.parentElement?.classList.toggle("sri-open");
        return;
      }

      const clamp = event.target.closest<HTMLElement>("[data-clamp]");
      if (clamp) {
        // A point of the brief, cut off at the end of its line: shown
        // whole, or cut off again.
        clamp.classList.toggle("sri-open");
        return;
      }

      const fold = event.target.closest<HTMLElement>("[data-fold]");
      const go = event.target.closest<HTMLElement>("[data-go]");
      const act = event.target.closest<HTMLElement>("[data-act]");
      const command = event.target.closest<HTMLElement>("[data-command]");
      if (fold) {
        this.toggleFold(fold);
      } else if (go) {
        const asked = go.dataset.go === "events" ? "meetings" : go.dataset.go;
        const page = pages.find(([name]) => name === asked)?.[0];
        this.navigate(page ?? "home");
      } else if (act) {
        this.act(act);
      } else if (command) {
        this.runCommand(Number(command.dataset.command));
      }
    });
    root.addEventListener("submit", (event) => {
      if (
        event.target instanceof HTMLFormElement &&
        event.target.dataset.form !== undefined
      ) {
        event.preventDefault();
        this.submit(event.target);
      }
    });
    root.addEventListener("change", (event) => {
      const {target} = event;
      if (
        target instanceof HTMLTextAreaElement &&
        target.dataset.change === "plan-item"
      ) {
        this.changePlanItem(target);
        return;
      }

      // A meeting's memo, its sprint's charter, its summary and whose it is.
      const kept = (target as {dataset?: {change?: string}}).dataset?.change;
      if (
        this.planId !== undefined &&
        (target instanceof HTMLTextAreaElement ||
          target instanceof HTMLInputElement ||
          target instanceof HTMLSelectElement) &&
        (kept === "plan-memo" ||
          kept === "plan-charter" ||
          kept === "plan-charter-day" ||
          kept === "plan-summary" ||
          kept === "plan-objectives" ||
          kept === "plan-whose")
      ) {
        this.changePlanRecord(kept, target.value, target.dataset.field);
        return;
      }

      // What is noted under a part of the agenda, its name and its minutes.
      const part = (target as {dataset?: {change?: string; id?: string}})
        .dataset;
      if (
        (target instanceof HTMLTextAreaElement ||
          target instanceof HTMLInputElement) &&
        part?.id !== undefined &&
        this.planId !== undefined &&
        (part.change === "part-notes" ||
          part.change === "part-title" ||
          part.change === "part-minutes")
      ) {
        const typed = target.value;
        if (part.change === "part-title" && typed.trim() === "") {
          this.render();
          return;
        }

        void this.quietly({
          type: "plan-part",
          id: this.planId,
          partId: part.id,
          ...(part.change === "part-notes" && {notes: typed}),
          ...(part.change === "part-title" && {title: typed}),
          ...(part.change === "part-minutes" && {
            minutes:
              typed.trim() === ""
                ? null
                : Math.max(0, Math.min(600, Math.round(Number(typed)) || 0)),
          }),
        });
        return;
      }

      if (
        !(target instanceof HTMLInputElement) &&
        !(target instanceof HTMLSelectElement)
      ) {
        return;
      }

      const {change, id} = target.dataset;
      if (
        (change === "agents-see" ||
          change === "agents-act" ||
          change === "agents-approve") &&
        target instanceof HTMLInputElement
      ) {
        void this.setAgents(change, target.checked);
      } else if (
        id !== undefined &&
        (change === "step" ||
          change === "step-owner" ||
          change === "step-due" ||
          change === "step-status")
      ) {
        const project = this.library.projects.find((one) =>
          one.tasks.some((task) => task.id === id),
        );
        const {checked, value} = target as HTMLInputElement;
        if (
          project &&
          change === "step-status" &&
          (value === "renegotiated" || value === "renegotiated-again")
        ) {
          // Renegotiated: its new words and its new day are asked for.
          this.renegotiateDialog(project.id, id);
        } else if (project) {
          const status = Object.keys(sriStepStatuses).find(
            (one) => one === value,
          ) as keyof typeof sriStepStatuses | undefined;
          void this.flushNotes().then(async () =>
            this.send({
              type: "set-task",
              projectId: project.id,
              id,
              by: this.myName(),
              // On a meeting's page, it is at that meeting that it was set.
              at: this.page === "plan" ? (this.planId ?? null) : null,
              ...(change === "step" && {done: checked}),
              ...(change === "step-owner" && {
                ownerId: value === "" ? null : value,
              }),
              ...(change === "step-due" && {
                due: /^\d{4}-\d{2}-\d{2}$/v.test(value) ? value : null,
              }),
              ...(change === "step-status" && status && {status}),
            }),
          );
        }
      } else if (change === "plan-decision" && this.planId !== undefined) {
        const decision = (["", "continue", "pivot", "stop"] as const).find(
          (one) => one === target.value,
        );
        void this.send({
          type: "plan-decision",
          id: this.planId,
          decision: decision ?? "",
        });
      } else if (change === "follow-source") {
        this.followSource = target.value;
        this.render();
      } else if (change === "plan-attach" && target.value !== "") {
        void this.send({
          type: "plan-reading",
          id: this.planId ?? "",
          paperId: target.value,
        });
      } else if (id !== undefined && change === "paper-share") {
        // Shared in one more project: with its people from the next
        // bringing up to date, when its file goes to the service.
        if (target.value !== "") {
          void this.send(
            {type: "paper-share", id, projectId: target.value, on: true},
            "Shared in that project as well: its people can open it once its file is on Iliad's server.",
          );
        }
      } else if (id !== undefined && change?.startsWith("paper-")) {
        void this.changePaper(id, change, target);
      } else if (change === "plan-add-question" && target.value !== "") {
        void this.send({
          type: "plan-question",
          id: this.planId ?? "",
          questionId: target.value,
          on: true,
        });
      } else if (id !== undefined && change === "plan-owner") {
        // Drawn afresh: whoever owns a goal is in the meeting.
        void this.send({
          type: "plan-item",
          id: this.planId ?? "",
          questionId: id,
          ownerId: target.value === "" ? null : target.value,
        });
      } else if (id !== undefined && change === "plan-role") {
        void this.quietly({
          type: "plan-role",
          id: this.planId ?? "",
          personId: id,
          role: target.value.trim().slice(0, 40),
        });
      } else if (id !== undefined && change === "member-role") {
        void this.setSeat(id, target.value);
      } else if (id !== undefined && change === "member-google") {
        // An address, or nothing to take the link away.
        const google = target.value.trim();
        const valid = google === "" || z.email().safeParse(google).success;
        target.setAttribute("aria-invalid", String(!valid));
        if (valid) {
          void this.quietly({type: "link-google", personId: id, google});
        } else {
          this.notify("That is not an address of a Google account.", true);
        }
      }
    });
    // A conversation is chosen by its channel and then among that
    // channel's conversations, which are asked of Zulip when the channel is
    // chosen (`threadPick` in sri-views.ts).
    root.addEventListener("change", (event) => {
      if (
        event.target instanceof HTMLSelectElement &&
        event.target.dataset.pickChannel !== undefined
      ) {
        void this.pickChannel(event.target);
      }

      const into =
        event.target instanceof HTMLSelectElement &&
        event.target.dataset.pickTopic !== undefined &&
        event.target.value !== ""
          ? event.target.closest<HTMLElement>("[data-pick-into]")
          : null;
      const box = into
        ?.closest("form")
        ?.querySelector<HTMLTextAreaElement>(
          `textarea[name="${into.dataset.pickInto}"]`,
        );
      if (box && event.target instanceof HTMLSelectElement) {
        const lines = box.value
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        if (!lines.includes(event.target.value)) {
          box.value = [...lines, event.target.value].join("\n");
        }

        event.target.value = "";
      }
    });
    root.addEventListener("input", (event) => {
      const {target} = event;
      // A to-do's day says that it is the next meeting's only while it is.
      if (target instanceof HTMLInputElement && target.name === "due") {
        const words = target
          .closest("label")
          ?.querySelector<HTMLElement>(".sri-step-by-words");
        if (words && (words.dataset.next ?? "") !== "") {
          words.textContent =
            target.value === words.dataset.next ? "by the next meeting," : "by";
        }
      }

      const summary =
        target instanceof Element
          ? target.closest<HTMLElement>("[data-summary]")
          : null;
      if (summary) {
        this.typedSummary(summary);
      } else if (target === this.command) {
        this.renderCommands();
      } else if (
        target instanceof HTMLInputElement &&
        target.dataset.search !== undefined
      ) {
        this.typedSearch(target.value);
      } else if (!(target instanceof HTMLTextAreaElement)) {
        // Only the notes and the answer boxes are kept as they are typed.
      } else if (target.dataset.notes !== undefined) {
        this.typedNotes(target.dataset.notes, target.value);
      }
    });
    root.addEventListener("focusin", (event) => {
      // A box that several people write in (a memo, a charter, the notes
      // of a part of the agenda) is typed into: what the others wrote is
      // fetched from the service now, not at the next quarter minute.
      const change =
        event.target instanceof HTMLElement
          ? event.target.dataset.change
          : undefined;
      if (
        (change === "plan-memo" ||
          change === "plan-charter" ||
          change === "part-notes") &&
        this.shareable !== false &&
        this.library.projects.some((one) => one.shared)
      ) {
        void this.syncShared();
      }
    });
    root.addEventListener("focusout", () => {
      // What the others changed in a shared project while a box was being
      // typed into is shown once the box is left.
      if (this.redrawOwed) {
        setTimeout(() => {
          if (this.redrawOwed) {
            this.redrawWhenIdle();
          }
        }, 300);
      }
    });
    root.addEventListener("focusout", (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".sri-brief-terse [data-field]")
      ) {
        // Leaving a piece of the brief keeps the brief as it now stands.
        const point = event.target.closest(".sri-brief-point");
        const part = point?.closest<HTMLElement>(".sri-brief-part");
        point?.classList.remove("sri-brief-fresh");
        if (
          part &&
          !(
            event.relatedTarget instanceof Node &&
            part.contains(event.relatedTarget)
          )
        ) {
          this.tidyBriefPart(part);
        }

        void this.saveBrief();
        return;
      }

      if (
        event.target instanceof Element &&
        event.target.closest("[data-summary]")
      ) {
        // Leaving a meeting's notes saves them. They are drawn afresh, so
        // that new headings and bold words show as such, unless the click
        // that took the focus is on something that would be drawn over.
        const control =
          event.relatedTarget instanceof Element &&
          event.relatedTarget.closest("button, a, input, select, summary") !==
            null;
        void this.flushSummary();
        if (!control && this.page === "meeting") {
          this.render();
        }

        return;
      }

      if (
        event.target instanceof HTMLTextAreaElement &&
        event.target.dataset.eventDetail !== undefined
      ) {
        // Leaving an event's details saves them and shows them as text.
        void this.saveEventDetail(
          event.target.dataset.eventDetail,
          event.target.value,
        );
        return;
      }

      if (
        event.target instanceof HTMLTextAreaElement &&
        event.target.dataset.description !== undefined
      ) {
        // And so does leaving an artifact's description.
        void this.saveDescription(
          event.target.dataset.description,
          event.target.value,
        );
        return;
      }

      if (
        event.target instanceof HTMLTextAreaElement &&
        event.target.dataset.notes !== undefined
      ) {
        // Leaving the notes saves them and shows them as text again, with
        // their links as references.
        void this.flushNotes().then(() => {
          if (this.editingNotes) {
            this.editingNotes = false;
            this.render();
          }
        });
      }
    });
    // A details element's toggle does not bubble; capture it on the way down.
    root.addEventListener(
      "toggle",
      (event) => {
        const {target} = event;
        if (
          target instanceof HTMLDetailsElement &&
          target.dataset.expand !== undefined
        ) {
          if (target.open) {
            this.expanded.add(target.dataset.expand);
          } else {
            this.expanded.delete(target.dataset.expand);
          }
        }
      },
      {capture: true},
    );

    root.addEventListener("dragover", (event) => {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
        root.classList.add("sri-dragging");
      }
    });
    root.addEventListener("dragleave", (event) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !root.contains(event.relatedTarget)
      ) {
        root.classList.remove("sri-dragging");
      }
    });
    root.addEventListener("drop", (event) => {
      event.preventDefault();
      root.classList.remove("sri-dragging");
      const files = Array.from(event.dataTransfer?.files ?? [], (file) =>
        webUtils.getPathForFile(file),
      );
      if (files.length > 0) {
        void this.upload(files);
      }
    });

    this.command.addEventListener("click", () => {
      this.renderCommands();
    });
    this.command.addEventListener("keydown", (event) => {
      switch (event.key) {
        case "Escape": {
          this.command.value = "";
          this.closeCommands();
          break;
        }

        // The first Enter lists what is offered; the next runs the first.
        case "Enter": {
          event.preventDefault();
          if (this.offering) {
            this.runCommand(0);
          } else {
            this.renderCommands();
          }

          break;
        }

        case "ArrowDown": {
          event.preventDefault();
          if (!this.offering) {
            this.renderCommands();
          }

          this.results.querySelector<HTMLElement>(".sri-result")?.focus();
          break;
        }

        default: {
          break;
        }
      }
    });
    this.main.addEventListener("keydown", (event) => {
      if (
        event.target instanceof HTMLInputElement &&
        event.target.dataset.search !== undefined
      ) {
        // In the meetings' search, Enter opens the first meeting found and
        // Escape empties it.
        if (event.key === "Enter") {
          event.preventDefault();
          void this.openFirstHit();
        } else if (event.key === "Escape" && event.target.value !== "") {
          event.preventDefault();
          event.target.value = "";
          this.typedSearch("");
        }

        return;
      }

      if (
        event.target instanceof HTMLElement &&
        event.target.closest(".sri-brief-terse [data-field]") &&
        (event.key === "Enter" || event.key === "Backspace")
      ) {
        this.briefKey(event, event.target);
        return;
      }

      if (
        event.key === "Enter" &&
        event.target instanceof HTMLInputElement &&
        event.target.dataset.change !== undefined
      ) {
        // Enter in a box that is saved when left: leave it.
        event.target.blur();
      } else if (
        (event.key === "Enter" || event.key === "Backspace") &&
        this.notesKey(event)
      ) {
        // A point of the notes was added, ended, joined or taken away.
      } else if (event.key === "Enter" || event.key === "Tab") {
        this.tableKey(event);
      }
    });
    this.results.addEventListener("keydown", (event) => {
      const buttons = [
        ...this.results.querySelectorAll<HTMLElement>("[data-command]"),
      ];
      const active = document.activeElement;
      const index =
        active instanceof HTMLElement ? buttons.indexOf(active) : -1;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
      } else if (event.key === "Escape") {
        this.closeCommands();
        this.command.focus();
      }
    });
    root
      .querySelector(".sri-command")!
      .addEventListener("focusout", (event) => {
        if (
          !(event instanceof FocusEvent) ||
          !(event.relatedTarget instanceof Node) ||
          !root.querySelector(".sri-command")!.contains(event.relatedTarget)
        ) {
          this.closeCommands();
        }
      });
  }

  private setSkin(on: boolean): void {
    document.body.classList.toggle("sri-console", on);
    try {
      localStorage.setItem("sri-console", on ? "1" : "0");
    } catch {
      // The look still changes; it is just not remembered.
    }
  }

  // Remembers the place being left, so Back can return to it.
  private leave(): void {
    void this.flushNotes();
    this.closeCommands();
    this.editingNotes = false;
    this.editingText = false;
    void this.flushSummary();
    // Notes left empty were not saved; what is saved shows again.
    if (this.summaryTyped?.text === "") {
      this.summaryTyped = undefined;
    }

    this.trail.push({
      page: this.page,
      projectId: this.projectId,
      questionId: this.questionId,
      planId: this.planId,
      meetingId: this.meetingId,
      eventId: this.eventId,
      reader: this.reader,
    });
    if (this.trail.length > 50) {
      this.trail.shift();
    }
  }

  // Reads the meetings, first doing what was asked (see SriMeetingsStep).
  private async openMeetings(first: SriMeetingsStep = "list"): Promise<void> {
    // Google is also signed in to from a planned meeting's page.
    const listed = (): boolean =>
      this.page === "meetings" ||
      this.page === "meeting" ||
      this.page === "plan";
    if (first !== "list") {
      this.meetingBusy = first;
      if (listed()) {
        this.render();
      }
    }

    try {
      this.meetings = await ipcRenderer.invoke("sri-meetings-open", first);
    } catch (error) {
      this.meetings = {state: "error", message: reason(error)};
    }

    if (first !== "list") {
      this.meetingBusy = "";
    }

    if (this.meetings.state === "ready") {
      this.googleClient = this.meetings.setup.client;
      // Away from the Meetings page there is nowhere else to say why a
      // sign-in did not work.
      if (this.page === "plan" && this.meetings.problem !== "") {
        this.notify(this.meetings.problem, true);
      }
    }

    if (listed() && !this.typingNotes()) {
      this.render();
    }

    // What was searched for is searched for again among the meetings as
    // they now are.
    if (this.meetingQuery.trim() !== "" && this.searchTimer === undefined) {
      void this.searchMeetings();
    }

    void this.countMeetings();
  }

  // Words typed into the meetings' search: the meetings are searched once
  // typing pauses, and listed as before once it is empty.
  private typedSearch(value: string): void {
    clearTimeout(this.searchTimer);
    this.searchTimer = undefined;
    const before = this.meetingQuery.trim();
    this.meetingQuery = value;
    if (value.trim() === "") {
      this.searches += 1;
      this.meetingHits = undefined;
      if (before !== "" && this.page === "meetings") {
        this.render();
      }

      return;
    }

    this.searchTimer = setTimeout(() => {
      this.searchTimer = undefined;
      void this.searchMeetings();
    }, 200);
  }

  private async searchMeetings(): Promise<void> {
    const query = this.meetingQuery.trim();
    if (query === "") {
      return;
    }

    this.searches += 1;
    const asked = this.searches;
    try {
      const hits = await ipcRenderer.invoke("sri-meeting-search", query);
      if (asked === this.searches) {
        this.meetingHits = hits;
        if (this.page === "meetings") {
          this.render();
        }
      }
    } catch (error) {
      this.notify(reason(error), true);
    }
  }

  // Enter in the search: the first meeting found, once it is.
  private async openFirstHit(): Promise<void> {
    if (this.searchTimer !== undefined) {
      clearTimeout(this.searchTimer);
      this.searchTimer = undefined;
      await this.searchMeetings();
    }

    const first = this.meetingHits?.[0];
    if (
      first !== undefined &&
      this.meetingQuery.trim() !== "" &&
      this.page === "meetings"
    ) {
      this.showMeeting(first.id);
    }
  }

  // Opens a meeting. One found by a search opens on the side its words
  // are on, as said for the transcript, with the find bar looking for them.
  private showMeeting(id: string): void {
    const hit =
      this.meetingQuery.trim() === ""
        ? undefined
        : this.meetingHits?.find((one) => one.id === id);
    this.navigate("meeting", id);
    if (hit === undefined) {
      return;
    }

    if (hit.side !== "brief") {
      this.meetingTab = hit.side;
      this.transcriptOriginal = hit.side === "transcript";
      this.render();
    }

    // The notes are read, and then for the transcript side the transcript.
    void this.opened.then(() => {
      if (this.page === "meeting" && this.meetingId === id) {
        this.unfoldNotes();
        this.finder.show(hit.find);
      }
    });
  }

  // Whether the caret is in a meeting's notes, which must then not be
  // drawn afresh under the person typing.
  private typingNotes(): boolean {
    const active = document.activeElement;
    return (
      active !== null &&
      this.main.contains(active) &&
      active.closest("[data-summary], .sri-brief-terse") !== null
    );
  }

  // A meeting was fetched or prepared without this window asking.
  private async meetingsChanged(): Promise<void> {
    await this.openMeetings();
    if (
      this.page === "meeting" &&
      this.meetingId !== undefined &&
      this.summaryTyped === undefined &&
      !this.typingNotes()
    ) {
      await this.loadNotes(this.meetingId);
    }
  }

  // Notes as the main process gives them, kept as the open meeting's.
  private took(id: string, notes: NonNullable<View["meetingNotes"]>): void {
    this.digests.set(id, notes.digest);
    if (this.meetingId === id) {
      this.meetingNotes = notes;
    }
  }

  private async loadNotes(id: string): Promise<void> {
    try {
      this.took(id, await ipcRenderer.invoke("sri-meeting-notes", id));
    } catch (error) {
      this.notify(reason(error), true);
      this.took(id, {
        id,
        summary: "",
        digest: "",
        shared: false,
        draft: false,
        approved: false,
        approvable: false,
        reason: "",
        reviewer: "",
        locked: true,
        censored: [],
        driveUrl: null,
        sriUrl: null,
        artifactId: null,
        longer: false,
        brief: null,
        briefStale: false,
        briefing: false,
        briefEdited: false,
      });
    }

    if (this.meetingId === id && this.page === "meeting") {
      this.render();
      if (this.meetingTab === "transcript") {
        await this.loadTranscript(id);
      }
    }
  }

  private async loadTranscript(id: string): Promise<void> {
    try {
      const transcript = await ipcRenderer.invoke("sri-meeting-transcript", id);
      if (this.meetingId === id) {
        this.meetingTranscript = transcript;
        if (this.page === "meeting") {
          this.render();
        }
      }
    } catch (error) {
      this.notify(reason(error), true);
    }
  }

  // Changes what a research meeting's shared version leaves out: one
  // marked passage kept or removed, or the selected words censored.
  private async censor(
    change: {flag: number; removed: boolean} | {quote: string},
  ): Promise<void> {
    const id = this.meetingId;
    if (id === undefined) {
      return;
    }

    await this.flushSummary();
    try {
      this.took(
        id,
        await ipcRenderer.invoke(
          "sri-meeting-censor",
          id,
          this.digests.get(id) ?? "",
          change,
        ),
      );
      this.selected = "";
      this.meetingTranscript = undefined;
      await this.openMeetings();
      if (this.meetingTab === "transcript") {
        await this.loadTranscript(id);
      }

      this.notify(
        "quote" in change
          ? "Censored wherever it occurs. Check that the notes do not mention it."
          : change.removed
            ? "Removed again."
            : "Kept after all.",
      );
    } catch (error) {
      this.notify(reason(error), true);
    }
  }

  // Something about the open meeting that takes a moment and then gives
  // its notes as they are afterwards.
  private async review(
    busy: string,
    done: string,
    change: (id: string, digest: string) => Promise<View["meetingNotes"]>,
  ): Promise<boolean> {
    const id = this.meetingId;
    if (id === undefined || this.meetingBusy !== "") {
      return false;
    }

    await this.flushSummary();
    this.meetingBusy = busy;
    this.render();
    let worked = false;
    try {
      const notes = await change(id, this.digests.get(id) ?? "");
      if (notes !== undefined) {
        this.took(id, notes);
      }

      worked = true;
    } catch (error) {
      this.notify(reason(error), true);
    }

    this.meetingBusy = "";
    await this.openMeetings();
    if (worked) {
      this.notify(done);
    }

    return worked;
  }

  // The model wrote the notes again, or the earlier ones were put back.
  // The notes are then read again, which has the brief written anew for
  // them, unless a person changed it.
  private async notesChanged(
    busy: string,
    done: string,
    change: (id: string, digest: string) => Promise<View["meetingNotes"]>,
  ): Promise<void> {
    const id = this.meetingId;
    const worked = await this.review(busy, done, change);
    if (worked && id !== undefined && this.meetingId === id) {
      await this.loadNotes(id);
      this.render();
    }
  }

  private async approve(name: string): Promise<void> {
    await this.review(
      "approve",
      "Approved. Nothing has been saved anywhere yet.",
      async (id, digest) =>
        ipcRenderer.invoke("sri-meeting-approve", id, digest, name),
    );
  }

  private async publish(id: string, to: "drive" | "sri"): Promise<void> {
    if (id !== this.meetingId) {
      return;
    }

    const worked = await this.review(
      to,
      to === "drive"
        ? "Saved to your Google Drive, where only you can open it."
        : "Added to Artifacts.",
      async (meeting, digest) =>
        ipcRenderer.invoke("sri-meeting-publish", meeting, digest, to),
    );
    if (worked && to === "sri") {
      await this.run(async () => {
        this.library = await ipcRenderer.invoke("sri-read");
        this.changed();
      });
    }
  }

  // The meetings as they are after a change, drawn where listed.
  private listed(meetings: SriMeeting[]): void {
    if (this.meetings?.state === "ready") {
      this.meetings = {...this.meetings, meetings};
    }

    if (this.page === "meetings" || this.page === "meeting") {
      this.render();
    }

    void this.countMeetings();
  }

  // Says whether a meeting is a research meeting. Choosing again what was
  // already chosen takes the choice back.
  private async chooseResearch(id: string, research: boolean): Promise<void> {
    const now =
      this.meetings?.state === "ready"
        ? this.meetings.meetings.find((meeting) => meeting.id === id)?.research
        : undefined;
    const undo = now?.by === "person" && now.value === research;
    try {
      this.listed(
        await ipcRenderer.invoke(
          "sri-meeting-research",
          id,
          undo ? null : research,
        ),
      );
      this.notify(
        undo
          ? "Choice taken back."
          : research
            ? "Research meeting: its shared version is censored."
            : "Not a research meeting: kept as your private notes.",
      );
      if (this.page === "meeting" && this.meetingId === id) {
        this.meetingTranscript = undefined;
        this.transcriptOriginal = false;
        await this.loadNotes(id);
      }
    } catch (error) {
      this.notify(reason(error), true);
    }
  }

  private async closeMeeting(
    id: string,
    status: "done" | "skipped",
  ): Promise<void> {
    try {
      const meetings = await ipcRenderer.invoke(
        "sri-meeting-status",
        id,
        status,
      );
      if (this.page === "meeting") {
        this.page = "meetings";
        this.trail.pop();
      }

      this.listed(meetings);
      this.notify(
        status === "done" ? "Kept private and done." : "Meeting skipped.",
      );
    } catch (error) {
      this.notify(reason(error), true);
    }
  }

  // Notes are typed into the page itself. What stands there is read back as
  // Markdown and, if it differs from what is saved, sent a moment later.
  private typedSummary(box: HTMLElement): void {
    const text = summaryMarkdown(box);
    clearTimeout(this.summaryTimer);
    if (text === this.summaryShown) {
      this.summaryTyped = undefined;
      return;
    }

    this.summaryTyped = {id: box.dataset.summary ?? "", text};
    this.summaryTimer = setTimeout(() => {
      void this.flushSummary();
    }, 900);
  }

  // Saves typed notes: one save after another, each naming the version it
  // follows, and none for text that has since been typed over.
  private async flushSummary(): Promise<void> {
    clearTimeout(this.summaryTimer);
    const typed = this.summaryTyped;
    if (typed === undefined) {
      return;
    }

    if (typed.text === "") {
      this.noteSaved("Not saved: notes cannot be empty");
      return;
    }

    this.noteSaved("Saving…");
    this.saving = this.saving.then(async () => {
      if (this.summaryTyped !== typed) {
        return;
      }

      try {
        const notes = await ipcRenderer.invoke(
          "sri-meeting-save",
          typed.id,
          this.digests.get(typed.id) ?? "",
          typed.text,
        );
        this.digests.set(typed.id, notes.digest);
        if (this.summaryTyped === typed) {
          this.summaryTyped = undefined;
        }

        if (this.meetingId === typed.id) {
          this.meetingNotes = notes;
          this.summaryShown = typed.text;
          this.noteSaved("Saved");
        }
      } catch (error) {
        this.notify(reason(error), true);
        this.noteSaved("Not saved");
      }
    });
    await this.saving;
  }

  // Enter and Backspace in a line of a meeting's notes; true if the key was
  // dealt with here. A line is a piece of the page of its own (see
  // sri-views.ts), so a new point has to be a new piece: Enter cuts the
  // line at the caret, and after a point comes a point. Enter in a point
  // without words ends the list instead. Backspace at the start of a line
  // joins it to the line before; in a point without words it takes the
  // point away. Tables have keys of their own (tableKey).
  private notesKey(event: KeyboardEvent): boolean {
    const selection = document.getSelection();
    const at = selection?.anchorNode;
    const line = (
      at instanceof Element ? at : at?.parentElement
    )?.closest<HTMLElement>("[data-summary] > :not(.sri-md-table)");
    const box = line?.parentElement;
    if (
      !selection ||
      !at ||
      !line ||
      !box ||
      !selection.isCollapsed ||
      event.isComposing ||
      event.shiftKey
    ) {
      return false;
    }

    const caret = (within: Node, offset: number): void => {
      const range = document.createRange();
      range.setStart(within, offset);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    };

    // A line without words keeps its height by a line break.
    const hold = (one: HTMLElement): void => {
      if ((one.textContent ?? "") === "" && !one.querySelector("br")) {
        one.append(document.createElement("br"));
      }
    };

    const before = document.createRange();
    before.selectNodeContents(line);
    before.setEnd(at, selection.anchorOffset);
    const head = before.toString();
    const words = line.textContent ?? "";
    const heading = line.classList.contains("sri-md-heading");
    const point = heading ? null : /^(?<mark>\s*[*\-] )/v.exec(words);
    const mark = point?.groups?.mark ?? "";
    const bare = mark !== "" && words.trim() === mark.trim();

    if (event.key === "Enter") {
      event.preventDefault();
      if (bare) {
        // A point without words: the list ends here.
        line.replaceChildren(document.createElement("br"));
        line.classList.remove("sri-md-bullet");
        caret(line, 0);
        this.typedSummary(box);
        return true;
      }

      const next = document.createElement("span");
      next.className = "sri-md-line";
      next.dataset.marks = (line.dataset.marks ?? "").startsWith(">")
        ? "> "
        : "";
      if (head === "") {
        // At the start of a line: an empty line above it. The line stays
        // whole, so a heading keeps the mark that folds its part.
        next.append(document.createElement("br"));
        line.before(next);
        this.typedSummary(box);
        return true;
      }

      const rest = document.createRange();
      rest.selectNodeContents(line);
      rest.setStart(at, selection.anchorOffset);
      // After a point, with the caret past its mark, comes a point.
      const lead = head.length >= mark.length ? mark : "";
      if (lead !== "") {
        next.classList.add("sri-md-bullet");
        next.append(lead);
      }

      const moved = rest.extractContents();
      // A point cut in two at a space: the space is not carried over.
      const start = moved.firstChild;
      if (lead !== "" && start?.nodeType === Node.TEXT_NODE) {
        start.textContent = (start.textContent ?? "").trimStart();
      }

      next.append(moved);

      hold(line);
      hold(next);
      line.after(next);
      const first = next.firstChild;
      if (lead !== "" && first) {
        caret(first, lead.length);
      } else {
        caret(next, 0);
      }

      this.typedSummary(box);
      return true;
    }

    if (event.key !== "Backspace" || (head !== "" && !bare)) {
      return false;
    }

    // At the start of a line, or in a point without words. A heading
    // stays a line of its own; so does a line under a table, or under
    // lines that are folded away.
    event.preventDefault();
    const above = line.previousElementSibling;
    if (
      heading ||
      !(above instanceof HTMLElement) ||
      above.classList.contains("sri-md-table") ||
      above.classList.contains("sri-md-folded") ||
      above.classList.contains("sri-md-gap")
    ) {
      if (bare) {
        line.replaceChildren(document.createElement("br"));
        line.classList.remove("sri-md-bullet");
        caret(line, 0);
        this.typedSummary(box);
      }

      return true;
    }

    if (bare) {
      line.remove();
      for (const filler of above.querySelectorAll("br")) {
        filler.remove();
      }

      caret(above, above.childNodes.length);
      hold(above);
    } else if ((above.textContent ?? "") === "") {
      // An empty line above: it goes, and this line moves up.
      above.remove();
    } else {
      for (const filler of above.querySelectorAll("br")) {
        filler.remove();
      }

      const joint = above.childNodes.length;
      above.append(
        ...[...line.childNodes].filter(
          (child) =>
            !(child instanceof Element) ||
            (!child.classList.contains("sri-md-fold") &&
              child.nodeName !== "BR"),
        ),
      );
      line.remove();
      caret(above, joint);
      hold(above);
    }

    this.typedSummary(box);
    return true;
  }

  // Inside a table in a meeting's notes the keys do what they do in a
  // table: Enter starts a row below, Tab goes to the next cell and after
  // the last one starts a row, Shift+Tab goes back. A row left empty is
  // not kept.
  private tableKey(event: KeyboardEvent): void {
    const at = document.getSelection()?.anchorNode;
    const cell = (
      at instanceof Element ? at : at?.parentElement
    )?.closest<HTMLElement>("[data-summary] .sri-md-cell");
    const row = cell?.parentElement;
    const table = row?.parentElement;
    if (!cell || !row || !table || event.isComposing) {
      return;
    }

    event.preventDefault();
    const cells = [...table.querySelectorAll<HTMLElement>(".sri-md-cell")];
    const back = event.key === "Tab" && event.shiftKey;
    let target =
      event.key === "Tab"
        ? cells[cells.indexOf(cell) + (back ? -1 : 1)]
        : undefined;
    if (target === undefined && !back) {
      const added = document.createElement("span");
      added.className = "sri-md-row";
      added.append(
        ...Array.from(row.children, () => {
          const empty = document.createElement("span");
          empty.className = "sri-md-cell";
          empty.append(document.createElement("br"));
          return empty;
        }),
      );
      row.after(added);
      target = added.querySelector<HTMLElement>(".sri-md-cell") ?? undefined;
    }

    if (target) {
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(target.textContent === "");
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }

  // Keeps the brief as it stands on the page, if typing changed it.
  private async saveBrief(): Promise<void> {
    const id = this.meetingId;
    const shown = this.main.querySelector(":scope > .sri-brief-terse");
    const before = this.meetingNotes?.brief;
    if (id === undefined || !shown || !before) {
      return;
    }

    const brief = readBrief(shown);
    if (JSON.stringify(brief) === JSON.stringify(before)) {
      return;
    }

    this.briefSaves += 1;
    try {
      this.took(
        id,
        await ipcRenderer.invoke("sri-meeting-brief-save", id, brief),
      );
      this.notify("Brief saved.");
    } catch (error) {
      this.notify(reason(error), true);
      return;
    } finally {
      this.briefSaves -= 1;
    }

    // A later change is on its way: the page is seen to once that is kept.
    if (this.briefSaves > 0) {
      return;
    }

    // The page must show what was kept, or the next change would be read
    // off a page that lacks this one: it may have been drawn afresh, from
    // what was known before, while the brief was on its way. It is not
    // drawn under a caret that is still in the brief, where the page is
    // the later of the two; nor under one in some other box, unless the
    // page is behind. The page itself, which takes the focus when empty
    // space is clicked, is no such box.
    const now = this.main.querySelector(":scope > .sri-brief-terse");
    const behind =
      now !== null &&
      JSON.stringify(readBrief(now)) !==
        JSON.stringify(this.meetingNotes?.brief);
    const active = document.activeElement;
    const elsewhere = active !== this.main && this.main.contains(active);
    if (
      this.meetingId === id &&
      !this.typingNotes() &&
      (behind || !elsewhere)
    ) {
      this.render();
    }
  }

  // Enter in a point of the brief starts a point under it, and in what
  // the meeting came to it ends the typing; Backspace in a point with
  // nothing in it takes the point away.
  private briefKey(event: KeyboardEvent, piece: HTMLElement): void {
    const row = piece.closest<HTMLElement>(".sri-brief-point");
    const part = row?.closest<HTMLElement>(".sri-brief-part");
    if (event.key === "Enter") {
      event.preventDefault();
      if (row && part) {
        this.addBriefPoint(part, row);
      } else {
        piece.blur();
      }

      return;
    }

    const empty =
      row !== null &&
      [...row.querySelectorAll(":scope > [data-field]")].every(
        (one) => (one.textContent ?? "").trim() === "",
      );
    if (row && empty) {
      event.preventDefault();
      const before = row.previousElementSibling;
      row.remove();
      const last = before
        ? [
            ...before.querySelectorAll<HTMLElement>(":scope > [data-field]"),
          ].findLast((one) => (one.textContent ?? "") !== "")
        : undefined;
      if (last) {
        last.focus();
        document.getSelection()?.selectAllChildren(last);
        document.getSelection()?.collapseToEnd();
      } else {
        if (part) {
          this.tidyBriefPart(part);
        }

        void this.saveBrief();
      }
    }
  }

  // A point without words in a part of the brief, under the given point or
  // at the end of the part, with the caret in it. It is made of the point
  // without words that comes with every part (see writtenBrief). A point
  // without words is not shown; this one is, until it is left, or the
  // caret could not be put in it.
  private addBriefPoint(part: HTMLElement, under?: HTMLElement): void {
    const blank = part
      .querySelector<HTMLTemplateElement>(":scope > template")
      ?.content.firstElementChild?.cloneNode(true);
    const list = part.querySelector(":scope > .sri-brief-points");
    if (!list || !(blank instanceof HTMLElement)) {
      return;
    }

    blank.classList.add("sri-brief-fresh");
    part.classList.remove("sri-brief-none");
    if (under) {
      under.after(blank);
    } else {
      list.append(blank);
    }

    blank.querySelector<HTMLElement>(":scope > [data-field]")?.focus();
  }

  // A part of the brief is shown while one of its points has words.
  private tidyBriefPart(part: HTMLElement): void {
    part.classList.toggle(
      "sri-brief-none",
      [
        ...part.querySelectorAll(
          ":scope > .sri-brief-points :is(.sri-brief-what, .sri-brief-topic)",
        ),
      ].every((one) => (one.textContent ?? "").trim() === ""),
    );
  }

  // The name a part of a meeting's notes is remembered under.
  private foldName(part: {title: string; isTitle: boolean}): string {
    return `${this.meetingId}\n${part.isTitle ? "" : part.title.trim().toLowerCase()}`;
  }

  // Folds the open meeting's notes as the person left them, where they
  // stand: nothing is drawn afresh, so typing is not disturbed.
  private foldNotes(): void {
    const shown = this.main.querySelector("[data-summary]");
    if (shown) {
      foldSections(
        shown,
        (part) => this.folds.get(this.foldName(part)) ?? foldedAtFirst(part),
      );
    }
  }

  // The mark beside a heading of the notes was clicked.
  private toggleFold(mark: HTMLElement): void {
    const heading = mark.parentElement;
    if (heading) {
      this.folds.set(
        this.foldName({
          title: heading.textContent ?? "",
          isTitle: heading.dataset.part === "title",
        }),
        heading.dataset.folded !== "true",
      );
      this.foldNotes();
    }
  }

  // Unfolds every part of the open meeting's notes, for words to be found
  // in them.
  private unfoldNotes(): void {
    for (const heading of this.main.querySelectorAll<HTMLElement>(
      ":scope [data-summary] > .sri-md-heading",
    )) {
      this.folds.set(
        this.foldName({
          title: heading.textContent ?? "",
          isTitle: heading.dataset.part === "title",
        }),
        false,
      );
    }

    this.foldNotes();
  }

  // Says beside "Notes" whether what was typed is saved, and where the
  // notes now stand, without drawing the page under the person typing.
  private noteSaved(state: string): void {
    this.summaryState = state;
    const saved = this.main.querySelector(".sri-notes-saved");
    const where = this.main.querySelector(".sri-notes-where");
    if (saved && where) {
      saved.textContent = state;
      where.textContent = notesState(this.meetingNotes);
    }
  }

  // The count beside "Meetings", put in place without drawing the page.
  private async countMeetings(): Promise<void> {
    const before = [this.waiting, this.meetingsSetUp];
    try {
      const {count, ready} = await ipcRenderer.invoke("sri-meetings-waiting");
      this.waiting = count ?? undefined;
      this.meetingsSetUp = ready;
    } catch {
      this.waiting = undefined;
    }

    const count = this.nav.querySelector(
      ':scope > [data-go="meetings"] > .sri-nav-count',
    );
    if (count) {
      count.textContent = String(this.waiting ?? "");
    }

    // The overview says how many meetings wait, or that they are to be set
    // up; draw it with what is new.
    // A planned meeting's page says whether Google is signed in to, too.
    if (
      (this.page === "home" || this.page === "plan") &&
      (this.waiting !== before[0] || this.meetingsSetUp !== before[1])
    ) {
      this.render();
    }
  }

  private navigate(to: Page, id?: string): void {
    this.leave();
    // Events are on the page of the meetings.
    const page = to === "events" ? "meetings" : to;
    if (page === "meetings") {
      void this.openMeetings();
    } else if (page === "meeting" && id !== undefined) {
      this.meetingId = id;
      this.meetingNotes = undefined;
      this.meetingTranscript = undefined;
      this.meetingTab = "brief";
      this.transcriptOriginal = false;
      this.selected = "";
      this.summaryState = "";
      this.opened = this.loadNotes(id);
    }

    if (page === "agents") {
      void this.loadAgents();
    }

    if (page === "project" && id !== undefined) {
      this.projectId = id;
      void this.run(async () => this.apply({type: "visit-project", id}));
    } else if (page === "question") {
      this.questionId = id;
    } else if (page === "plan") {
      this.planId = id;
      this.planPeopleOpen = false;
      this.followSource = "";
      // Whether Google is signed in to is asked afresh for its page, and
      // who is in the project's Zulip channel.
      void this.openMeetings();
      if (id !== undefined) {
        void this.loadChannelMembers(id);
      }
    } else if (page === "event") {
      this.eventId = id;
    }

    this.page = page;
    this.notify("");
    this.render();
    this.main.scrollTop = 0;
  }

  // Makes a place looked at earlier the one in view, without drawing it.
  private restore(place: Place | undefined): void {
    void this.flushNotes();
    this.editingNotes = false;
    this.editingText = false;
    void this.flushSummary();
    this.page = place?.page ?? "home";
    this.projectId = place?.projectId ?? this.projectId;
    this.questionId = place?.questionId;
    this.planId = place?.planId;
    this.meetingId = place?.meetingId ?? this.meetingId;
    this.eventId = place?.eventId ?? this.eventId;
    this.reader = place?.reader;
  }

  private back(): void {
    this.restore(this.trail.pop());
    this.notify("");
    this.render();
  }

  // A destructive button asks once more before it acts: the first click
  // changes its label, the second goes ahead.
  private confirmed(button: HTMLElement): boolean {
    if (button.dataset.confirm === undefined || "armed" in button.dataset) {
      return true;
    }

    const label = button.textContent;
    const disarm = (): void => {
      delete button.dataset.armed;
      button.textContent = label;
    };

    button.dataset.armed = "";
    button.textContent = button.dataset.confirm;
    button.addEventListener("blur", disarm, {once: true});
    button.addEventListener("pointerleave", disarm, {once: true});
    return false;
  }

  private act(button: HTMLElement): void {
    if (this.confirmed(button)) {
      this.actions[button.dataset.act ?? ""]?.(button.dataset.id ?? "");
    }
  }

  private submit(form: HTMLFormElement): void {
    const data = new FormData(form);
    const text = field(data, "text");
    if (text === "") {
      return;
    }

    switch (form.dataset.form) {
      case "ask": {
        void this.ask(text, form);
        break;
      }

      case "approve-meeting": {
        void this.approve(text);
        break;
      }

      // A next step: of the project named on the form, and where the form
      // stands on a planned meeting's page, come out of that meeting.
      case "add-step": {
        const projectId = form.dataset.project ?? this.projectId ?? "";
        const owner = field(data, "owner");
        const again = form.dataset.plan
          ? ".sri-plan-todos .sri-step-input"
          : ".sri-step-input";
        void this.flushNotes()
          .then(async () =>
            this.send(
              {
                type: "add-task",
                projectId,
                text,
                ownerId: owner === "" ? null : owner,
                planId: form.dataset.plan ?? null,
                due: dayField(data, "due"),
              },
              "",
              form,
            ),
          )
          .then(() => {
            this.main.querySelector<HTMLElement>(again)?.focus();
          });
        break;
      }

      // A conversation in Zulip or a page elsewhere that bears on the
      // project: a link, with what it is called if that is said after it.
      case "add-link": {
        const [url = "", ...rest] = text.split(/\s+/v);
        if (this.projectId !== undefined) {
          if (parseThreads(url).length === 1) {
            void this.send(
              {
                type: "project-link",
                id: this.projectId,
                url,
                title: rest.join(" ").slice(0, 240),
              },
              "",
              form,
            );
          } else {
            this.notify("A link starts with https://", true);
          }
        }

        break;
      }

      case "add-decision": {
        if (this.planId !== undefined) {
          void this.send(
            {
              type: "plan-decided",
              id: this.planId,
              text,
              by: this.myName(),
            },
            "",
            form,
          );
        }

        break;
      }

      case "add-part": {
        if (this.planId !== undefined) {
          void this.send(
            {type: "plan-part-add", id: this.planId, title: text},
            "",
            form,
          );
        }

        break;
      }

      case "add-member": {
        if (this.project()?.shared) {
          // The person the library knows under that name; the service is
          // asked to put their Zulip account in the project.
          void this.shareMember(
            this.projectId ?? "",
            personNamed(this.library, text)?.id ?? "",
            "member",
          ).then((added) => {
            if (added) {
              this.used(form);
              this.changed();
            }

            this.main.querySelector<HTMLElement>(".sri-member-input")?.focus();
          });
        } else if (this.projectId !== undefined) {
          void this.send(
            {type: "add-member", id: this.projectId, name: text},
            "",
            form,
          ).then(() => {
            this.main.querySelector<HTMLElement>(".sri-member-input")?.focus();
          });
        }

        break;
      }

      case "plan-person": {
        if (this.planId !== undefined) {
          // An address is a guest of this meeting; anything else a name.
          void this.send(
            z.email().safeParse(text).success
              ? {type: "plan-guest", id: this.planId, email: text, on: true}
              : {type: "plan-person", id: this.planId, name: text},
            "",
            form,
          ).then(() => {
            this.main
              .querySelector<HTMLElement>(".sri-plan-person-input")
              ?.focus();
          });
        }

        break;
      }

      case "add-person": {
        const question = this.library.questions.find(
          (item) => item.id === this.questionId,
        );
        if (question) {
          void this.send(
            {
              type: "question-people",
              id: question.id,
              people: [...question.people, text],
            },
            "",
            form,
          ).then(() => {
            this.main.querySelector<HTMLElement>(".sri-person-input")?.focus();
          });
        }

        break;
      }

      default: {
        break;
      }
    }
  }

  // Asked from the Questions panel, a project page, or the command line.
  // On a project's page the question is that project's, and so it is when
  // the list of questions is narrowed to one project.
  private async ask(text: string, form?: HTMLFormElement): Promise<void> {
    const projectId =
      this.page === "project"
        ? (this.projectId ?? null)
        : this.page === "questions"
          ? (soleProject(this.view())?.id ?? null)
          : null;
    if (this.page !== "project") {
      this.page = "questions";
      this.showNewQuestions();
    }

    await this.send(
      {
        type: "ask",
        text,
        detail: "",
        projectId,
        askedBy: "",
        threads: [],
        askedOn: null,
      },
      "Topic added.",
      form,
    );
    this.main.querySelector<HTMLElement>(".sri-ask-input")?.focus();
  }

  // Chooses `id` among what a list is narrowed to, or lets it go if it was
  // chosen; "" lets everything go.
  private choose(chosen: Set<string>, id: string): void {
    if (id === "") {
      chosen.clear();
    } else if (!chosen.delete(id)) {
      chosen.add(id);
    }

    this.render();
  }

  // A question just added is neither sent nor answered: list those that
  // are not, if the list shows only ones that are.
  private showNewQuestions(): void {
    if (this.filter === "sent" || this.filter === "answered") {
      this.filter = "all";
    }
  }

  private async upload(paths: string[] = []): Promise<void> {
    const projectId = this.page === "project" ? (this.projectId ?? null) : null;
    await this.run(async () => {
      const before = artifactsOf(this.library).length;
      this.library = await ipcRenderer.invoke("sri-import", paths, projectId);
      const added = artifactsOf(this.library).length - before;
      if (added > 0 && this.page !== "project") {
        this.page = "papers";
      }

      this.changed();
      this.notify(added > 0 ? `${plural(added, "artifact")} added.` : "");
    });
  }

  // ------------------------------------------------------- project edits

  private project(): SriProject | undefined {
    return this.library.projects.find((item) => item.id === this.projectId);
  }

  private hasNotes(): boolean {
    return this.notes !== undefined;
  }

  // Notes typed for this project and not yet sent, taken off the waiting
  // list: whoever calls this is about to save them.
  private takeNotes(id: string): string | undefined {
    if (this.notes?.id !== id) {
      return undefined;
    }

    const {text, timer} = this.notes;
    clearTimeout(timer);
    this.notes = undefined;
    return text;
  }

  // The notes box holds the notes as they were when it was opened, with
  // what was typed since. When someone else (another person in a shared
  // project, or an agent working for one) changed the notes meanwhile, the
  // library has their change and the box does not, and saving the box as
  // it stands would take their change out again. So their change is
  // brought into the box around what was typed, line by line, and into the
  // typed notes still waiting to be saved; the caret stays in its text.
  private reconcileNotes(): void {
    const seen = this.notesSeen;
    const kept = this.library.projects.find((one) => one.id === seen?.id);
    if (!seen || !kept || kept.notes === seen.text) {
      return;
    }

    this.notesSeen = {id: seen.id, text: kept.notes};
    const box = [
      ...this.main.querySelectorAll<HTMLTextAreaElement>("[data-notes]"),
    ].find((one) => one.dataset.notes === seen.id);
    const typed = this.notes?.id === seen.id ? this.notes : undefined;
    const held = box?.value ?? typed?.text;
    if (held === undefined) {
      return;
    }

    const merged = mergeText(seen.text, held, kept.notes);
    if (typed) {
      typed.text = merged;
    }

    if (box && box.value !== merged) {
      const caret = caretAfter(held, box.selectionStart, merged);
      box.value = merged;
      if (document.activeElement === box) {
        box.setSelectionRange(caret, caret);
      }
    }
  }

  // Saves a project with `change` applied. The change is worked out when
  // its turn comes, from the library as it is then, and carries any notes
  // still waiting to be sent, so quick edits never undo one another.
  private async saveProject(
    id: string | undefined,
    change: (project: SriProject) => Partial<SriProject>,
    redraw = true,
    form?: HTMLFormElement,
  ): Promise<boolean> {
    return this.run(async () => {
      const project = this.library.projects.find((item) => item.id === id);
      if (!project) {
        return;
      }

      this.reconcileNotes();
      const typed = this.takeNotes(project.id);
      const next = {
        ...project,
        notes: typed ?? project.notes,
        ...change(project),
      };
      await this.apply({
        type: "save-project",
        id: next.id,
        title: next.title,
        description: next.description,
        notes: next.notes,
        tasks: next.tasks,
      });
      if (typed !== undefined && this.notesSeen?.id === next.id) {
        // The library now holds what the box held when this was typed.
        this.notesSeen = {id: next.id, text: next.notes};
      }

      this.used(form);
      if (redraw) {
        this.changed();
      }
    });
  }

  private typedNotes(id: string, text: string): void {
    if (this.notes) {
      clearTimeout(this.notes.timer);
    }

    this.notes = {
      id,
      text,
      timer: setTimeout(() => {
        void this.flushNotes();
      }, 700),
    };
    this.notesState("Saving…");
  }

  // Sends typed notes now. The page is left as it is: a redraw would take
  // the caret out of the notes.
  private async flushNotes(): Promise<void> {
    if (!this.notes) {
      return;
    }

    const saved = await this.saveProject(this.notes.id, () => ({}), false);
    // More may have been typed while that was on its way.
    if (!this.hasNotes()) {
      this.notesState(saved ? "Saved" : "Not saved");
    }
  }

  private notesState(text: string): void {
    const state = this.main.querySelector(".sri-notes-state");
    if (state) {
      state.textContent = text;
    }
  }

  // ------------------------------------------------------------- drawing

  // The meetings' search keeps the caret where it was as the list under it
  // is drawn again: where it is before, and put back after.
  private searchCaret():
    {start: number | null; end: number | null} | undefined {
    const active = document.activeElement;
    return active instanceof HTMLInputElement &&
      active.dataset.search !== undefined &&
      this.main.contains(active)
      ? {start: active.selectionStart, end: active.selectionEnd}
      : undefined;
  }

  // What stands in the page's one-line boxes is remembered before the page
  // is drawn afresh and put back after, wherever the same box is shown
  // again; the box being typed into also gets the caret back where it was.
  private keepDrafts():
    {draft: string; start: number | null; end: number | null} | undefined {
    for (const box of this.main.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >("input[data-draft], textarea[data-draft]")) {
      const name = box.dataset.draft ?? "";
      if (box.value === "") {
        this.drafts.delete(name);
      } else {
        this.drafts.set(name, box.value);
      }
    }

    const active = document.activeElement;
    return (active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement) &&
      active.dataset.draft !== undefined &&
      this.main.contains(active)
      ? {
          draft: active.dataset.draft,
          start: active.selectionStart,
          end: active.selectionEnd,
        }
      : undefined;
  }

  private putDrafts(
    typing:
      {draft: string; start: number | null; end: number | null} | undefined,
  ): void {
    for (const box of this.main.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >("input[data-draft], textarea[data-draft]")) {
      const name = box.dataset.draft ?? "";
      box.value = this.drafts.get(name) ?? "";
      if (typing?.draft === name) {
        box.focus();
        box.setSelectionRange(typing.start, typing.end);
      }
    }
  }

  private putSearch(
    caret: {start: number | null; end: number | null} | undefined,
  ): void {
    const search = this.main.querySelector<HTMLInputElement>("[data-search]");
    if (search) {
      search.value = this.meetingQuery;
      if (caret) {
        search.focus();
        search.setSelectionRange(caret.start, caret.end);
      }
    }
  }

  private render(): void {
    // Nobody is signed in to Zulip: nothing of anyone's library is shown.
    this.root.toggleAttribute("data-signed-out", this.account === null);
    if (this.account === null) {
      this.nav.innerHTML = "";
      this.main.innerHTML = html`<div class="sri-head">
          <h1 class="sri-title">Signed out</h1>
        </div>
        <p class="sri-empty sri-signed-out">
          Nobody is signed in to Zulip. ${workspaceName} shows the topics,
          projects and meetings of whoever is signed in there: sign in on the
          Zulip side, and yours are here again.
        </p>`.html;
      this.root.dataset.page = "signed-out";
      return;
    }

    if (this.page === "project" && !this.project()) {
      this.page = "projects";
    }

    const view = this.view();
    const searching = this.searchCaret();
    const typing = this.keepDrafts();
    this.main.innerHTML = panels[this.page](view).html;
    this.putSearch(searching);
    this.putDrafts(typing);
    const summary = this.main.querySelector<HTMLElement>("[data-summary]");
    if (summary && this.summaryTyped?.id !== summary.dataset.summary) {
      this.summaryShown = summaryMarkdown(summary);
    }

    this.foldNotes();

    this.root.dataset.page = this.page;
    this.main.classList.toggle("sri-main-reader", this.page === "reading");
    // What the parts of a page are for is shown only when asked for.
    this.main.toggleAttribute("data-help", this.helpOpen);

    // Text that must survive exactly as typed is put in after the markup.
    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      "[data-notes]",
    )) {
      const typed = this.notes;
      const id = box.dataset.notes!;
      const kept = this.project()?.notes ?? "";
      if (typed && typed.id === id) {
        box.value = typed.text;
        if (this.notesSeen?.id !== id) {
          this.notesSeen = {id, text: kept};
        }
      } else {
        box.value = kept;
        this.notesSeen = {id, text: kept};
      }
    }

    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      "[data-description]",
    )) {
      box.value =
        this.library.papers.find((item) => item.id === box.dataset.description)
          ?.description ?? "";
    }

    const plan = this.library.plans.find((item) => item.id === this.planId);
    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      '[data-change="plan-item"]',
    )) {
      const item = plan?.items.find((one) => one.questionId === box.dataset.id);
      const name = planFields.find((one) => one === box.dataset.field);
      box.value = item && name ? item[name] : "";
    }

    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      '[data-change="plan-memo"], [data-change="plan-charter"]',
    )) {
      const from =
        box.dataset.change === "plan-memo" ? plan?.memo : plan?.charter;
      const value = (from as Record<string, unknown> | null | undefined)?.[
        box.dataset.field ?? ""
      ];
      box.value = typeof value === "string" ? value : "";
    }

    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      '[data-change="plan-summary"]',
    )) {
      box.value = plan?.summary ?? "";
    }

    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      '[data-change="plan-objectives"]',
    )) {
      box.value = plan?.objectives ?? "";
    }

    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      '[data-change="part-notes"]',
    )) {
      box.value =
        plan?.parts.find((one) => one.id === box.dataset.id)?.notes ?? "";
    }

    for (const box of this.main.querySelectorAll<HTMLTextAreaElement>(
      "[data-event-detail]",
    )) {
      box.value =
        this.library.events.find((item) => item.id === box.dataset.eventDetail)
          ?.detail ?? "";
    }

    this.renderNav();
    this.root.querySelector(".sri-drop-overlay")!.textContent =
      `Drop files to add them to ${
        this.page === "project" ? "this project" : "Artifacts"
      }`;
  }

  // The column of panels, with what each holds.
  private renderNav(): void {
    // The panel a page belongs to, for marking it in the column.
    const owners: Partial<Record<Page, string>> = {
      project: "projects",
      question: "questions",
      plan: "meetings",
      artifact: "papers",
      reading: "papers",
      meeting: "meetings",
      event: "meetings",
      events: "meetings",
    };
    const current = owners[this.page] ?? this.page;
    const {projects, questions, events} = this.library;
    const papers = artifactsOf(this.library);
    const counts: Record<string, number | string> = {
      home: "",
      papers: papers.length,
      projects: projects.length,
      questions: questions.length,
      meetings: this.waiting ?? "",
      events: upcomingEvents(events, toDay(new Date())).length,
      agents: this.agentList?.length ?? "",
    };
    const focused =
      document.activeElement instanceof HTMLElement &&
      this.nav.contains(document.activeElement)
        ? document.activeElement.dataset.go
        : undefined;
    this.nav.innerHTML = join(
      pages.map(
        ([page, label]) =>
          html`<button
            class="sri-nav-item"
            data-go="${page}"
            aria-current="${current === page ? "page" : "false"}"
          >
            <span class="sri-nav-label">${label}</span>
            <span class="sri-nav-count">${counts[page]}</span>
          </button>`,
      ),
    ).html;
    if (focused !== undefined) {
      [...this.nav.querySelectorAll<HTMLElement>(".sri-nav-item")]
        .find((item) => item.dataset.go === focused)
        ?.focus();
    }
  }

  // Every name to offer when one is typed: those the library has, and who
  // was in the meetings kept on this computer.
  private knownPeople(): string[] {
    return [
      ...new Set([
        ...knownPeople(this.library),
        ...(this.meetings?.state === "ready"
          ? this.meetings.meetings.flatMap((meeting) => meeting.participants)
          : []),
      ]),
    ].toSorted((a, b) => a.localeCompare(b));
  }

  private view(): View {
    // The meeting chosen on a project's timeline and the month of its
    // calendar are that project's.
    if (this.timelineOf !== this.projectId) {
      this.timelineOf = this.projectId;
      this.timelinePlan = undefined;
      this.calendarMonth = undefined;
    }

    const typed = this.summaryTyped;
    return {
      library: this.library,
      projectId: this.projectId,
      filter: this.filter,
      inProjects: this.inProjects,
      ofPeople: this.ofPeople,
      people: this.knownPeople(),
      verdict: this.verdict,
      expanded: this.expanded,
      questionId: this.questionId,
      planId: this.planId,
      planBusy: this.planBusy,
      planPeopleOpen: this.planPeopleOpen,
      followSource: this.followSource,
      followBusy: this.followBusy,
      channelColors: this.channelColors,
      channelFolders: this.channelFolders,
      fileLimit: this.fileLimit,
      closedChannels: this.closedChannels,
      zulipChannels: this.zulipChannels(),
      projectInfo: this.projectInfo,
      helpOpen: this.helpOpen,
      timelinePlan: this.timelinePlan,
      calendarMonth: this.calendarMonth,
      otherLibraries: this.otherLibraries,
      channelMembers: this.channelMembers,
      shareState: this.shareState,
      shareable: this.shareable,
      agents: {
        list: this.agentList,
        votes: this.agentVotes,
        problem: this.agentProblem,
        log: this.agentLog,
      },
      reader: this.reader,
      editingNotes: this.editingNotes,
      eventId: this.eventId,
      editingText: this.editingText,
      waiting: this.waiting,
      meetingsSetUp: this.meetingsSetUp,
      googleClient: this.googleClient,
      meetings: this.meetings,
      meetingFilter: this.meetingFilter,
      meetingQuery: this.meetingQuery,
      meetingHits: this.meetingHits,
      meetingId: this.meetingId,
      meetingTab: this.meetingTab,
      meetingNotes: this.meetingNotes,
      meetingTranscript:
        this.meetingTranscript?.id === this.meetingId
          ? this.meetingTranscript
          : undefined,
      transcriptOriginal: this.transcriptOriginal,
      meetingBusy: this.meetingBusy,
      meetingTyped: typed?.id === this.meetingId ? typed?.text : undefined,
      meetingSaved: this.summaryState,
    };
  }

  // -------------------------------------------------------- command line

  // What the command line offers for what has been typed: places, actions,
  // and everything in the library, then two ways to make something new out
  // of the typed words themselves.
  private renderCommands(): void {
    const typed = this.command.value.trim();
    const words = typed.toLowerCase().split(/\s+/v).filter(Boolean);
    const consoleOn = document.body.classList.contains("sri-console");
    const {projects, questions, events} = this.library;
    const papers = artifactsOf(this.library);
    const offered: Command[] = [
      ...pages.map(([page, label]) => ({
        title: label,
        detail: "Go to",
        run: () => {
          this.navigate(page);
        },
      })),
      {
        title: "Upload artifacts",
        detail: "Add papers, notes, data or figures",
        run: () => {
          void this.upload();
        },
      },
      {
        title: "New project",
        detail: "Create",
        run: () => {
          this.projectDialog();
        },
      },
      {
        title: "Open a topic",
        detail: "Go to Topics",
        run: () => {
          this.navigate("questions");
          this.main.querySelector<HTMLElement>(".sri-ask-input")?.focus();
        },
      },
      {
        title: "Bundle open topics",
        detail: "Send to Anthropic or our swarm",
        run: () => {
          this.bundleDialog();
        },
      },
      {
        title: "New event",
        detail: "A retreat, a deadline, a talk",
        run: () => {
          this.eventDialog();
        },
      },
      {
        title: "Edit sprint",
        detail: "Its name and dates",
        run: () => {
          this.editSprint();
        },
      },
      {
        title: "Command panel style",
        detail: consoleOn ? "Turn off" : "Turn on",
        run: () => {
          this.setSkin(!consoleOn);
        },
      },
      ...papers.map((item) => ({
        title: item.title,
        detail: ["Artifact", ...item.tags].join(" · "),
        run: () => {
          this.actions["open-paper"]?.(item.id);
        },
      })),
      ...projects.map((item) => ({
        title: item.title,
        detail: "Project",
        run: () => {
          this.navigate("project", item.id);
        },
      })),
      ...questions.map((item) => ({
        title: item.text,
        detail: "Topic",
        run: () => {
          this.navigate("question", item.id);
        },
      })),
      ...events.map((item) => ({
        title: item.label,
        detail: "Event",
        run: () => {
          this.navigate("event", item.id);
        },
      })),
    ]
      .filter((item) => {
        const text = `${item.title} ${item.detail}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .slice(0, 8);
    if (typed !== "") {
      offered.push(
        {
          title: `Ask “${typed}”`,
          detail: "New topic",
          run: () => {
            void this.ask(typed.slice(0, 240));
          },
        },
        {
          title: `New project “${typed}”`,
          detail: "Create",
          run: () => {
            void this.send({
              type: "create-project",
              title: typed.slice(0, 240),
              description: "",
              channel: "",
            }).then((created) => {
              if (created) {
                this.navigate("project", this.library.projects.at(-1)?.id);
              }
            });
          },
        },
      );
    }

    this.commands = offered;
    this.offering = true;
    this.results.hidden = false;
    this.command.setAttribute("aria-expanded", "true");
    this.results.innerHTML = join(
      offered.map(
        (item, index) =>
          html`<button class="sri-result" data-command="${index}">
            <span class="sri-result-title">${item.title}</span>
            <span class="sri-result-detail">${item.detail}</span>
          </button>`,
      ),
    ).html;
  }

  private runCommand(index: number): void {
    const command = this.commands[index];
    if (!command) {
      return;
    }

    this.command.value = "";
    this.closeCommands();
    command.run();
  }

  private closeCommands(): void {
    this.offering = false;
    this.results.hidden = true;
    this.command.setAttribute("aria-expanded", "false");
  }

  // -------------------------------------------------------------- dialogs

  private showDialog(options: {
    title: string;
    submit: string;
    body: Html;
    values: Values;
    onSubmit: (data: FormData) => Promise<void>;
  }): HTMLDialogElement {
    this.root.querySelector("dialog")?.remove();
    const dialog = document.createElement("dialog");
    dialog.className = "sri-dialog";
    dialog.innerHTML = html`<form class="sri-dialog-form">
      <h2 class="sri-dialog-title">${options.title}</h2>
      ${options.body}
      <p class="sri-dialog-error" role="alert"></p>
      <div class="sri-dialog-actions">
        <button type="button" class="sri-button" data-cancel>Cancel</button>
        <button type="submit" class="sri-button sri-primary">
          ${options.submit}
        </button>
      </div>
    </form>`.html;
    const form = dialog.querySelector("form")!;
    for (const [name, value] of Object.entries(options.values)) {
      const control = form.elements.namedItem(name);
      if (
        control instanceof HTMLInputElement ||
        control instanceof HTMLTextAreaElement ||
        control instanceof HTMLSelectElement
      ) {
        control.value = value;
      }
    }

    this.root.append(dialog);
    // What a dialog offers of Zulip's channels is asked for now if it is
    // not known yet, and filled in when Zulip has answered.
    if (
      this.channelNames.size === 0 &&
      dialog.querySelector("[data-channel-select], [data-pick-channel]")
    ) {
      void this.loadColors();
    }

    dialog.querySelector("[data-cancel]")!.addEventListener("click", () => {
      dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const button = dialog.querySelector<HTMLButtonElement>("[type=submit]")!;
      button.disabled = true;
      void this.enqueue(async () => options.onSubmit(new FormData(form)))
        .then(() => {
          dialog.close();
          this.changed();
        })
        .catch((error: unknown) => {
          dialog.querySelector(".sri-dialog-error")!.textContent =
            reason(error);
          button.disabled = false;
        });
    });
    dialog.showModal();
    return dialog;
  }

  private projectOptions(): Html {
    return html`<option value="">No project</option>
      ${join(
        this.library.projects.map(
          (project) =>
            html`<option value="${project.id}">${project.title}</option>`,
        ),
      )}`;
  }

  // `from` is a Zulip channel the project is being made of: its name,
  // description and link fill the dialog, and its people who are known
  // here are put in the project once it is made.
  private projectDialog(project?: SriProject, from?: SriProjectDraft): void {
    // Whom a project made of a channel takes in: the channel's people who
    // are known here, the person making it apart. Each of them is given
    // the project and is written to by what the project sends by itself.
    const inChannel = new Set(from?.members);
    const joining = this.library.people.filter(
      (person) =>
        person.zulipId !== null &&
        person.id !== this.library.me &&
        inChannel.has(person.zulipId),
    ).length;
    const many = joining > channelPeopleUnasked;
    const view = this.view();
    const others = this.library.people.filter(
      (one) => one.id !== this.library.me,
    );
    const dialog = this.showDialog({
      title: project
        ? "Edit project"
        : from
          ? "Project from a Zulip channel"
          : "New project",
      submit: project ? "Save" : "Create",
      body: html`
        ${
          from
            ? html`<p class="sri-draft-note" role="status">
                  From the channel ${channelName(view, from.channel, true)}.
                  Nothing is made until you choose Create. The project is linked
                  to the channel, and the ${plural(joining, "person", "people")}
                  in the channel ${joining === 1 ? "is" : "are"} put in the
                  project: each of them is given the project, and is sent the
                  direct messages the project sends by itself in your name or
                  another member's (the reminder of a weekly memo).
                </p>
                ${
                  many
                    ? html`<label class="sri-check">
                        <input type="checkbox" name="manyPeople" />
                        Yes, put all ${joining} people of the channel in the
                        project
                      </label>`
                    : none
                }`
            : none
        }
        <label class="sri-field"
          >Name
          <input
            class="sri-input"
            name="title"
            required
            maxlength="240"
            autofocus
        /></label>
        <label class="sri-field"
          >What it is about
          <textarea
            class="sri-textarea"
            name="description"
            maxlength="2000"
            rows="3"
          ></textarea>
        </label>
        <label class="sri-field"
          >Its Zulip channel, where it is discussed
          ${channelSelect(
            view,
            "channel",
            project?.channel ?? from?.channel ?? "",
            !project && !from,
          )}
        </label>
        ${
          project
            ? html`<div class="sri-field">
                Its meetings thread: the one conversation of the channel that
                its meetings are posted in. With none chosen, one named Meetings
                is made with the first meeting
                ${threadPick(view, "meetings", project.meetings)}
              </div>`
            : html`<div class="sri-field">
                  Who is in it besides you
                  <div class="sri-pills" data-people></div>
                  <span class="sri-form-row">
                    <input
                      class="sri-input"
                      data-person-input
                      maxlength="120"
                      list="sri-new-project-people"
                      autocomplete="off"
                      placeholder="A name: choose from those offered"
                      aria-label="Someone to put in the project"
                    />
                    <button
                      type="button"
                      class="sri-button"
                      data-person-add
                      aria-label="Put this person in the project"
                      title="Put this person in the project"
                    >
                      +
                    </button>
                  </span>
                  <datalist id="sri-new-project-people">
                    ${join(
                      others.map(
                        (one) => html`<option value="${one.name}"></option>`,
                      ),
                    )}
                  </datalist>
                </div>
                <div class="sri-field">
                  Its topics
                  <div class="sri-topic-rows" data-topics></div>
                  <span class="sri-form-row">
                    <input
                      class="sri-input"
                      data-topic-input
                      maxlength="240"
                      placeholder="A topic: what is to be found out or decided"
                      aria-label="A topic to open in the project"
                    />
                    <button
                      type="button"
                      class="sri-button"
                      data-topic-add
                      aria-label="Add this topic"
                      title="Add this topic"
                    >
                      +
                    </button>
                  </span>
                  <p class="sri-row-meta" data-topics-note hidden></p>
                </div>
                <label class="sri-check">
                  <input type="checkbox" name="planSprint" checked />
                  Then plan its sprint meetings: a kick-off, weekly checkpoints
                  and a round-off
                </label>`
        }
      `,
      values: {
        title: project?.title ?? from?.title ?? "",
        description: project?.description ?? from?.description ?? "",
      },
      onSubmit: async (data) => {
        const title = field(data, "title");
        const description = field(data, "description");
        const chosen = field(data, "channel");
        const channel = chosen === "make" ? "" : chosen;
        if (channel !== "" && parseThreads(channel).length !== 1) {
          throw new Error("Choose the Zulip channel from those offered.");
        }

        const meetings = field(data, "meetings");
        if (meetings !== "" && zulipTopic(meetings) === undefined) {
          throw new Error(
            "The meetings thread must be one conversation of a Zulip channel.",
          );
        }

        // Someone typed and not yet added counts as added; a name that is
        // nobody's stops it.
        addPerson();
        if (personInput && personInput.value.trim() !== "") {
          throw new Error(
            `Not a name the app knows: ${personInput.value.trim()}. Choose from the names offered, or add them on the project's page.`,
          );
        }

        const named = [
          ...dialog.querySelectorAll<HTMLElement>("[data-people] [data-name]"),
        ].map((pill) => pill.dataset.name ?? "");
        // A topic typed and not yet added counts as added too.
        addTopic();
        const topics = [
          ...dialog.querySelectorAll<HTMLElement>("[data-topics] [data-topic]"),
        ].flatMap((row) => {
          const text =
            row
              .querySelector<HTMLInputElement>("[data-topic-text]")
              ?.value.trim() ?? "";
          const thread =
            row.querySelector<HTMLSelectElement>("[data-pick-topic]")?.value ||
            (row.dataset.thread ?? "");
          return text === ""
            ? []
            : [
                {
                  text: text.slice(0, 240),
                  thread,
                  create:
                    thread === "" &&
                    row.querySelector<HTMLInputElement>("[data-topic-create]")
                      ?.checked === true,
                },
              ];
        });
        if (many && !data.has("manyPeople")) {
          throw new Error(
            `The channel has ${joining} people, and every one of them would be in the project and get its reminders. If that is meant, tick "Yes, put all ${joining} people of the channel in the project".`,
          );
        }

        if (project) {
          // By now any earlier change to this project has been applied.
          const current =
            this.library.projects.find((item) => item.id === project.id) ??
            project;
          await this.apply({
            type: "save-project",
            id: project.id,
            title,
            description,
            notes: this.takeNotes(project.id) ?? current.notes,
            tasks: current.tasks,
            channel,
          });
          if (meetings !== current.meetings) {
            await this.apply({
              type: "project-meetings",
              id: project.id,
              thread: meetings,
            });
          }
        } else {
          await this.apply({
            type: "create-project",
            title,
            description,
            channel,
          });
          this.projectId = this.library.projects.at(-1)!.id;
          this.page = "project";
          const made = this.projectId;
          // Whoever is in the channel and known here is in the project.
          for (const person of this.library.people) {
            if (person.zulipId !== null && inChannel.has(person.zulipId)) {
              // eslint-disable-next-line no-await-in-loop
              await this.apply({
                type: "add-member",
                id: made,
                name: person.name,
              });
            }
          }

          for (const name of named) {
            // eslint-disable-next-line no-await-in-loop
            await this.apply({type: "add-member", id: made, name});
          }

          // Its topics. One that is linked to a conversation has that; one
          // that is to have a conversation made gets it now where the
          // project has its channel, and once the channel is made where
          // it is still to be; any other has none.
          const waiting: string[] = [];
          for (const topic of topics) {
            // eslint-disable-next-line no-await-in-loop
            await this.apply(
              {
                type: "ask",
                text: topic.text,
                detail: "",
                projectId: made,
                askedBy: "",
                threads: topic.thread === "" ? [] : [topic.thread],
                askedOn: null,
              },
              topic.create && channel !== "",
            );
            if (topic.create && chosen === "make") {
              waiting.push(this.library.questions.at(-1)!.id);
            }
          }

          // After the dialog has closed and the project's page is drawn:
          // its channel is made, if it is to be, and then its sprint's
          // meetings are laid out, if that was asked for.
          const sprintToo = data.get("planSprint") !== null;
          setTimeout(() => {
            void (async () => {
              if (chosen === "make") {
                await this.createChannel(made);
                for (const id of waiting) {
                  // eslint-disable-next-line no-await-in-loop
                  await this.topicThread(id);
                }
              }

              if (sprintToo) {
                this.sprintDialog(made);
              }
            })();
          }, 0);
        }
      },
    });
    // The people of a new project: each one chosen becomes a pill with a
    // cross, and the box is empty again for the next, with the names not
    // yet chosen offered.
    const personInput = dialog.querySelector<HTMLInputElement>(
      "[data-person-input]",
    );
    const people = dialog.querySelector<HTMLElement>("[data-people]");
    const offered = dialog.querySelector<HTMLElement>(
      "#sri-new-project-people",
    );
    const offer = (): void => {
      const taken = new Set(
        [...(people?.querySelectorAll<HTMLElement>("[data-name]") ?? [])].map(
          (pill) => pill.dataset.name,
        ),
      );
      if (offered) {
        offered.innerHTML = join(
          others
            .filter((one) => !taken.has(one.name))
            .map((one) => html`<option value="${one.name}"></option>`),
        ).html;
      }
    };

    const addPerson = (): void => {
      const typed = personInput?.value.trim() ?? "";
      const person =
        typed === "" ? undefined : personNamed(this.library, typed);
      if (!personInput || !people || !person) {
        return;
      }

      if (
        person.id !== this.library.me &&
        ![...people.querySelectorAll<HTMLElement>("[data-name]")].some(
          (pill) => pill.dataset.name === person.name,
        )
      ) {
        people.insertAdjacentHTML(
          "beforeend",
          html`<span class="sri-pill" data-name="${person.name}"
            >${person.name}
            <button
              type="button"
              class="sri-pill-x"
              data-pill-x
              aria-label="Take ${person.name} out again"
              title="Take out again"
            >
              ×
            </button></span
          >`.html,
        );
      }

      personInput.value = "";
      offer();
      personInput.focus();
    };

    // Its topics: each a row with its words, whether a conversation is to
    // be made for it in the project's channel, and the way to link one
    // that is there already instead, found by its channel.
    const topicInput =
      dialog.querySelector<HTMLInputElement>("[data-topic-input]");
    const topicRows = dialog.querySelector<HTMLElement>("[data-topics]");
    let topicCount = 0;
    const topicRow = (text: string, thread = ""): void => {
      if (!topicRows) {
        return;
      }

      topicCount += 1;
      topicRows.insertAdjacentHTML(
        "beforeend",
        html`<div class="sri-topic-row" data-topic data-thread="${thread}">
          <span class="sri-topic-line">
            <input
              class="sri-input"
              data-topic-text
              maxlength="240"
              value="${text}"
              aria-label="The topic"
            />
            <button
              type="button"
              class="sri-pill-x"
              data-topic-x
              aria-label="Take this topic out again"
              title="Take out again"
            >
              ×
            </button>
          </span>
          <span class="sri-topic-thread">
            ${
              thread === ""
                ? html`<label class="sri-check"
                      ><input type="checkbox" data-topic-create checked />
                      create a Zulip thread</label
                    >
                    <button type="button" class="sri-link" data-topic-link>
                      link a Zulip thread
                    </button>
                    <span data-topic-pick hidden
                      >${threadPick(this.view(), `topic-thread-${topicCount}`)}</span
                    >`
                : html`<span class="sri-row-meta"
                    >its thread: ${threadLabel(thread)}</span
                  >`
            }
          </span>
        </div>`.html,
      );
    };

    const addTopic = (): void => {
      const typed = topicInput?.value.trim() ?? "";
      if (!topicInput || typed === "") {
        return;
      }

      topicRow(typed);
      topicInput.value = "";
      topicInput.focus();
    };

    dialog
      .querySelector("[data-person-add]")
      ?.addEventListener("click", addPerson);
    dialog
      .querySelector("[data-topic-add]")
      ?.addEventListener("click", addTopic);
    for (const [input, add] of [
      [personInput, addPerson],
      [topicInput, addTopic],
    ] as const) {
      input?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          // Enter adds what is typed; it does not create the project.
          event.preventDefault();
          add();
        }
      });
    }

    // Chosen from the names offered, a person is added at once.
    personInput?.addEventListener("input", () => {
      if (others.some((one) => one.name === personInput.value)) {
        addPerson();
      }
    });
    // Nor does Enter in the words of a topic that stands there.
    dialog.addEventListener("keydown", (event) => {
      if (
        event.key === "Enter" &&
        event.target instanceof HTMLInputElement &&
        event.target.dataset.topicText !== undefined
      ) {
        event.preventDefault();
      }
    });
    dialog.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[data-pill-x]")) {
        target.closest("[data-name]")?.remove();
        offer();
      } else if (target?.closest("[data-topic-x]")) {
        target.closest("[data-topic]")?.remove();
      } else if (target?.closest("[data-topic-link]")) {
        const pick = target
          .closest("[data-topic]")
          ?.querySelector<HTMLElement>("[data-topic-pick]");
        if (pick) {
          pick.hidden = !pick.hidden;
        }
      }
    });
    // A conversation chosen for a topic is its thread: none is made for it.
    dialog.addEventListener("change", (event) => {
      const chosen =
        event.target instanceof HTMLSelectElement &&
        event.target.dataset.pickTopic !== undefined
          ? event.target
          : null;
      const make = chosen
        ?.closest("[data-topic]")
        ?.querySelector<HTMLInputElement>("[data-topic-create]");
      if (chosen && make) {
        make.checked = chosen.value === "";
        make.disabled = chosen.value !== "";
      }
    });
    // A project made of a channel starts with a topic for each of the
    // channel's conversations, each with that conversation as its thread;
    // any that is no topic of the project is taken out with its cross.
    const drafted = zulipChannel(from?.channel ?? "");
    const note = dialog.querySelector<HTMLElement>("[data-topics-note]");
    if (!project && drafted && note) {
      note.hidden = false;
      note.textContent = "Asking Zulip for the channel's conversations…";
      void (async () => {
        let said: unknown;
        try {
          said = await this.hooks.inZulip(
            drafted.origin,
            zulipScript(zulipTopics, drafted.id),
          );
        } catch {
          said = undefined;
        }

        const read = z.object({topics: z.array(z.string())}).safeParse(said);
        if (!dialog.isConnected) {
          return;
        }

        // The conversation its meetings are posted in is no topic.
        const names = read.success
          ? read.data.topics.filter((name) => name !== "Meetings").slice(0, 60)
          : [];
        for (const name of names) {
          topicRow(name, zulipTopicLink(drafted, name));
        }

        note.textContent = read.success
          ? names.length === 0
            ? "The channel has no conversations yet."
            : `A topic for each of the channel's ${plural(names.length, "conversation")}, which is its thread: take out with × what is no topic of the project.`
          : "Zulip could not be asked for the channel's conversations: add topics by hand, or later.";
      })();
    }
  }

  // Says whether an artifact is self-made or context. Saying again what it
  // already is takes that back.
  private async markPaper(id: string, kind: "own" | "context"): Promise<void> {
    const paper = this.library.papers.find((item) => item.id === id);
    if (!paper) {
      return;
    }

    const next = paper.kind === kind ? null : kind;
    await this.changeArtifact(
      {type: "mark-paper", id, kind: next},
      next === null
        ? "No longer marked."
        : next === "own"
          ? "Marked self-made."
          : "Marked as context.",
    );
  }

  // A box on an artifact's page was changed: its name, project or tags.
  private async changePaper(
    id: string,
    change: string,
    box: HTMLInputElement | HTMLSelectElement,
  ): Promise<void> {
    const paper = this.library.papers.find((item) => item.id === id);
    if (!paper) {
      return;
    }

    const {title, tags, projectId} = paper;
    const value = box.value.trim();
    if (change === "paper-title" && value === "") {
      box.value = title; // A name cannot be empty; the old one stays.
      return;
    }

    await this.changeArtifact(
      {
        type: "save-paper",
        id,
        title: change === "paper-title" ? value : title,
        tags:
          change === "paper-tags"
            ? [
                ...new Set(
                  value
                    .split(",")
                    .map((tag) => tag.trim())
                    .filter(Boolean),
                ),
              ]
            : tags,
        projectId:
          change === "paper-project"
            ? value === ""
              ? null
              : value
            : projectId,
      },
      "Saved.",
    );
  }

  // A change to an artifact. On its own page the page is left as it is,
  // because drawing it afresh would take the caret out of the box that was
  // clicked into next; only what the change shows itself in is brought up
  // to date.
  private async changeArtifact(
    action: SriAction,
    message: string,
  ): Promise<void> {
    if (this.page !== "artifact") {
      await this.send(action, message);
      return;
    }

    await this.run(async () => {
      await this.apply(action);
      const paper = this.library.papers.find(
        (item) => item.id === this.reader?.id,
      );
      for (const button of this.main.querySelectorAll<HTMLElement>(
        ":scope .sri-facts .sri-segment",
      )) {
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.act === `paper-${paper?.kind}`),
        );
      }

      this.renderNav();
      this.hooks.onChange();
      this.notify(message);
    });
  }

  private async saveDescription(id: string, text: string): Promise<void> {
    const paper = this.library.papers.find((item) => item.id === id);
    this.editingText = false;
    if (!paper || paper.description === text) {
      this.render();
      return;
    }

    const {title, tags, projectId} = paper;
    await this.send(
      {type: "save-paper", id, title, tags, projectId, description: text},
      "Saved.",
    );
  }

  private async saveEventDetail(id: string, detail: string): Promise<void> {
    const event = this.library.events.find((item) => item.id === id);
    this.editingText = false;
    if (!event || event.detail === detail) {
      this.render();
      return;
    }

    const {label, date, end, place} = event;
    await this.send(
      {type: "save-event", id, label, date, end, place, detail},
      "Saved.",
    );
  }

  // ------------------------------------------------------ planned meetings

  private async planMeeting(
    projectId: string,
    questionId: string | null,
    title?: string,
  ): Promise<void> {
    const made = await this.send({
      type: "plan-meeting",
      projectId,
      questionId,
      ...(title !== undefined && {title}),
    });
    const plan = this.library.plans.at(-1);
    if (made && plan) {
      this.navigate("plan", plan.id);
      this.notify(
        "Meeting planned. Say when it is and what it is to bring; from there it can be made to repeat.",
      );
    }
  }

  // Everyone in the project's Zulip channel who is not in the meeting yet
  // is put in it.
  private async addChannelPeople(): Promise<void> {
    const plan = this.library.plans.find((one) => one.id === this.planId);
    if (!plan || !this.channelMembers) {
      return;
    }

    const inIt = new Set(
      planPeople(this.library, plan).map((one) => one.person.id),
    );
    const names = this.library.people
      .filter(
        (one) =>
          one.zulipId !== null &&
          this.channelMembers?.has(one.zulipId) === true &&
          !inIt.has(one.id),
      )
      .map((one) => one.name);
    await this.run(async () => {
      for (const name of names) {
        // eslint-disable-next-line no-await-in-loop
        await this.apply({type: "plan-person", id: plan.id, name});
      }

      this.changed();
      this.notify(`${plural(names.length, "person", "people")} added.`);
    });
  }

  // Puts a planned meeting in Google Calendar or brings its event up to
  // date, or cancels the event. True if Google did it.
  private async planEvent(
    id: string,
    what: "send" | "cancel" | "send-series" | "cancel-series",
  ): Promise<boolean> {
    if (this.planBusy) {
      return false;
    }

    // An event that was only linked to, and is someone else's, is let go
    // of: nothing is cancelled, and nobody is told.
    const foreign =
      this.library.plans.find((one) => one.id === id)?.event?.foreign === true;
    this.planBusy = true;
    this.render();
    const done = await this.run(async () => {
      this.library = await ipcRenderer.invoke("sri-plan-event", id, what);
    });
    this.planBusy = false;
    this.changed();
    if (done && foreign && (what === "cancel" || what === "cancel-series")) {
      this.notify(
        what === "cancel"
          ? "Unlinked. The event stays in the calendar as it is, and nobody is told."
          : "The series is unlinked. Its event stays in the calendar as it is, and nobody is told.",
      );
    } else if (done) {
      this.notify(
        {
          send: "In Google Calendar. Google tells those invited.",
          cancel:
            "The calendar event is cancelled. Google tells those who were invited.",
          "send-series":
            "The series is in Google Calendar as one event that repeats. Google tells those invited.",
          "cancel-series":
            "The series' calendar event is cancelled. Google tells those who were invited.",
        }[what],
      );
    }

    return done;
  }

  // Deletes a meeting, or those of its series that go with it. What is in
  // Google Calendar is left there ("keep") or taken out of it first
  // ("delete"); if Google cannot be asked then, the meeting stays.
  private async deletePlan(
    id: string,
    scope: "one" | "following" | "all" = "one",
    calendar: "keep" | "delete" = "keep",
  ): Promise<void> {
    const plan = this.library.plans.find((item) => item.id === id);
    if (!plan) {
      return;
    }

    const gone = seriesScope(this.library, plan, scope);
    const kept = gone.some((one) => one.event !== null && !one.event.foreign);
    if (calendar === "delete") {
      // The whole repeating event where every meeting of it goes,
      // otherwise each meeting's own.
      const master = plan.event?.master ?? "";
      const whole =
        master !== "" &&
        this.library.plans
          .filter((one) => one.event?.master === master)
          .every((one) => gone.some((each) => each.id === one.id));
      if (whole) {
        if (!(await this.planEvent(id, "cancel-series"))) {
          return;
        }
      } else {
        for (const one of gone) {
          if (
            one.event !== null &&
            // eslint-disable-next-line no-await-in-loop
            !(await this.planEvent(one.id, "cancel"))
          ) {
            return;
          }
        }
      }
    }

    this.restore(this.trail.pop());
    await this.send(
      {type: "delete-plan", id, scope, events: "keep"},
      `${
        gone.length === 1
          ? "Meeting deleted."
          : `${gone.length} meetings deleted.`
      }${
        kept
          ? calendar === "delete"
            ? " Its event is deleted from Google Calendar, and Google tells those invited."
            : " Google Calendar was not touched: the event stays there."
          : ""
      }`,
    );
  }

  // A meeting is deleted once the person has said so: which meetings of a
  // series go with it, and, where any of them is in Google Calendar as an
  // event of the person's own, whether that event goes too. It stays
  // unless they say otherwise.
  private deletePlanDialog(plan: SriPlan): void {
    const all = seriesScope(this.library, plan, "all");
    const own = all.filter((one) => one.event !== null && !one.event.foreign);
    const foreign = all.some((one) => one.event?.foreign === true);
    const invited = Math.max(
      0,
      ...own.map((one) => one.event?.invited.length ?? 0),
    );
    let chosen:
      | {scope: "one" | "following" | "all"; calendar: "keep" | "delete"}
      | undefined;
    const dialog = this.showDialog({
      title: "Delete meeting",
      submit: "Delete",
      body: html`
        <p class="sri-dialog-note">
          ${plan.title} is deleted for everyone in its project, and that cannot
          be undone. Its to-dos stay in the project.
          ${
            plan.series === null
              ? ""
              : "It is one of a series: meetings that were held are kept unless they are the one deleted here."
          }
        </p>
        ${plan.series === null ? none : scopeChoice("Delete")}
        ${
          own.length === 0
            ? none
            : html`<fieldset class="sri-fieldset sri-delete-calendar">
                <legend class="sri-legend">
                  ${plan.series === null ? "It is" : "Meetings of it are"} in
                  Google Calendar
                </legend>
                <label class="sri-check"
                  ><input type="radio" name="calendar" value="keep" checked />
                  <span
                    >Delete here only. Google Calendar is not touched: the event
                    stays there as it is, and nobody is told.</span
                  ></label
                >
                <label class="sri-check"
                  ><input type="radio" name="calendar" value="delete" />
                  <span
                    >Also delete the event from Google Calendar.
                    <strong
                      >Google emails
                      ${
                        invited === 0
                          ? "everyone invited"
                          : `the ${plural(invited, "person", "people")} invited`
                      }
                      that it is cancelled.</strong
                    >
                    ${
                      plan.series === null
                        ? ""
                        : "Where every meeting of a repeating event is deleted, the whole repeating event is deleted, with every time it is held."
                    }</span
                  ></label
                >
              </fieldset>`
        }
        ${
          foreign
            ? html`<p class="sri-dialog-note">
                An event in someone else's calendar that a meeting was linked to
                stays there as it is.
              </p>`
            : none
        }
      `,
      values: {scope: "one"},
      onSubmit: async (data) => {
        chosen = {
          scope: plan.series === null ? "one" : scopeField(data),
          calendar: field(data, "calendar") === "delete" ? "delete" : "keep",
        };
      },
    });
    // Done once the dialog is shut: deleting waits its own turn.
    dialog.addEventListener("close", () => {
      if (chosen !== undefined) {
        void this.deletePlan(plan.id, chosen.scope, chosen.calendar);
      }
    });
  }

  // A next step is renegotiated: its new words and the day it is now to be
  // done by. What it said before is kept in its history.
  private renegotiateDialog(projectId: string, id: string): void {
    const step = this.library.projects
      .find((one) => one.id === projectId)
      ?.tasks.find((one) => one.id === id);
    if (!step) {
      return;
    }

    const dialog = this.showDialog({
      title: "Renegotiated",
      submit: "Save",
      body: html`
        <p class="sri-dialog-note">
          What it says now and when it is now due. What it said before, and its
          day, are kept in its history.
        </p>
        <label class="sri-field"
          >What is to be done
          <input
            class="sri-input"
            name="text"
            required
            maxlength="240"
            autofocus
        /></label>
        <label class="sri-field"
          >To be done by
          <input class="sri-input" name="due" type="date" max="9999-12-31"
        /></label>
      `,
      values: {text: step.text, due: step.due ?? ""},
      onSubmit: async (data) => {
        await this.apply({
          type: "set-task",
          projectId,
          id,
          status: "renegotiated",
          text: field(data, "text"),
          due: dayField(data, "due"),
          by: this.myName(),
          at: this.page === "plan" ? (this.planId ?? null) : null,
        });
      },
    });
    // Given up, the choice goes back to what the step is.
    dialog.addEventListener("close", () => {
      this.render();
    });
  }

  // A box of a planned meeting was typed into and left: what it says is
  // kept, and the page is left as it is.
  // What the boxes of a memo or of a charter hold, by their names.
  private boxes(change: string): Record<string, string> {
    return Object.fromEntries(
      [
        ...this.main.querySelectorAll<HTMLTextAreaElement>(
          `[data-change="${change}"]`,
        ),
      ].map((box) => [box.dataset.field ?? "", box.value]),
    );
  }

  // A meeting's memo, charter, summary or owner was changed where it
  // stands: kept at once, without drawing the page afresh under the typing.
  private changePlanRecord(what: string, value: string, box?: string): void {
    const id = this.planId;
    const plan = this.library.plans.find((one) => one.id === id);
    if (id === undefined || !plan) {
      return;
    }

    switch (what) {
      case "plan-memo": {
        // The box that was typed into, over the memo as it is now: what
        // someone else wrote in another box meanwhile has come from the
        // service and is kept, though this page may not show it yet. Two
        // writing in the same box at once: the later one stands.
        const typed = this.boxes("plan-memo");
        const now = plan.memo;
        const from = (
          name: "state" | "changed" | "blockers" | "next",
        ): string =>
          box === undefined || box === name || now === null
            ? (typed[name] ?? "")
            : now[name];
        const memo = {
          state: from("state"),
          changed: from("changed"),
          blockers: from("blockers"),
          next: from("next"),
        };
        const empty = Object.values(memo).every((one) => one.trim() === "");
        if (empty && plan.memo === null) {
          return;
        }

        // The first words of a memo change what the page says of it.
        void (plan.memo === null || empty
          ? this.send({
              type: "plan-memo",
              id,
              memo: empty ? null : memo,
              by: this.myName(),
            })
          : this.quietly({type: "plan-memo", id, memo, by: this.myName()}));
        break;
      }

      case "plan-charter":
      case "plan-charter-day": {
        // As with a memo: only the box that was typed into is laid over
        // the charter as it is now.
        const typed = this.boxes("plan-charter");
        const day =
          this.main.querySelector<HTMLInputElement>(
            '[data-change="plan-charter-day"]',
          )?.value ?? "";
        const approved = plan.charter?.approvedBy !== "";
        const has = plan.charter;
        const words = (
          name:
            "object" | "hypothesis" | "success" | "deliverables" | "criteria",
        ): string =>
          what === "plan-charter-day" && has
            ? has[name]
            : box === undefined || box === name || !has
              ? (typed[name] ?? "")
              : has[name];
        const action = {
          type: "plan-charter" as const,
          id,
          charter: {
            object: words("object"),
            hypothesis: words("hypothesis"),
            success: words("success"),
            deliverables: words("deliverables"),
            criteria: words("criteria"),
            decisionDay:
              what === "plan-charter" && has
                ? has.decisionDay
                : /^\d{4}-\d{2}-\d{2}$/v.test(day)
                  ? day
                  : null,
          },
          by: this.myName(),
        };
        // Changed after it was approved, it says that it is to be approved
        // again, so the page is drawn afresh.
        void (approved ? this.send(action) : this.quietly(action));
        break;
      }

      case "plan-summary": {
        void this.quietly({type: "plan-summary", id, summary: value});
        break;
      }

      case "plan-objectives": {
        void this.quietly({
          type: "save-plan",
          id,
          title: plan.title,
          date: plan.date,
          time: plan.time,
          minutes: plan.minutes,
          objectives: value,
        });
        break;
      }

      case "plan-whose": {
        void this.send({
          type: "plan-owner",
          id,
          ownerId: value === "" ? null : value,
        });
        break;
      }

      default: {
        break;
      }
    }
  }

  // Reminds the people of a project that its checkpoint has no memo yet: a
  // day before the meeting, from the app of whoever the meeting is, as a
  // direct message from them in Zulip, once. An app that was closed at
  // that moment does it when it is next open, as long as the meeting has
  // not begun.
  private async remindMemos(): Promise<void> {
    const {me} = this.library;
    if (me === null || this.reminding) {
      return;
    }

    this.reminding = true;
    try {
      for (const {id} of this.library.plans) {
        // eslint-disable-next-line no-await-in-loop
        await this.remindMemo(id, me);
      }
    } finally {
      this.reminding = false;
    }
  }

  // Whom the reminder of a meeting's memo goes to, and what it says: sent
  // now, or written `ahead` for Zulip to send when the memo is due.
  // Undefined where nobody is reminded.
  private memoReminder(
    plan: SriPlan,
    me: string,
    ahead: boolean,
  ):
    | {project: SriProject | undefined; people: SriPerson[]; content: string}
    | undefined {
    const project = this.library.projects.find(
      (one) => one.id === plan.projectId,
    );
    // Only the people of a private channel are reminded: a project whose
    // channel anyone can join may hold very many people, and one with no
    // channel says nothing of who reads it. Until Zulip has said which
    // channels are private, nobody is. Only this app can know that, which
    // is why the reminder is this app's alone (the tool for agents and the
    // overlay's bot never send it).
    const channel = zulipChannel(project?.channel ?? "");
    if (!channel || this.closedChannels?.has(channel.id) !== true) {
      return undefined;
    }

    // Who is told and in what words: sri-due.ts.
    return {project, ...memoReminder(this.library, plan, me, ahead)};
  }

  // The reminders of memos that are not due yet are put in Zulip as
  // scheduled direct messages, from the account of whoever each meeting
  // is: Zulip sends them when the memo is due, whether or not an app is
  // open then. This keeps what waits there the same as what the meetings
  // call for: scheduled once a checkpoint has its time, taken back when
  // its memo is written, it is held, moved or deleted, or other people
  // are to be written to, and noted as sent once its time has come.
  private async scheduleReminders(): Promise<void> {
    const {me} = this.library;
    const mine =
      this.library.people.find((one) => one.id === me)?.zulipId ?? null;
    if (me === null || mine === null || this.scheduling) {
      return;
    }

    this.scheduling = true;
    try {
      if (!(await this.unscheduleStrays(mine))) {
        return; // No Zulip tab to ask through: in a minute.
      }

      for (const {id} of this.library.plans) {
        // eslint-disable-next-line no-await-in-loop
        await this.scheduleReminder(id, me, mine);
      }
    } finally {
      this.scheduling = false;
    }
  }

  // Asks Zulip, through its page, about messages that wait to be sent.
  private async askZulip(script: string): Promise<unknown> {
    try {
      return await this.hooks.inZulip(undefined, script);
    } catch {
      return undefined;
    }
  }

  private async notePlanScheduled(
    id: string,
    scheduled: SriPlan["scheduled"],
  ): Promise<void> {
    await this.enqueue(async () =>
      this.apply({type: "plan-scheduled", id, scheduled}),
    ).catch(() => undefined);
  }

  private async scheduleReminder(
    id: string,
    me: string,
    mine: number,
  ): Promise<void> {
    const plan = this.library.plans.find((one) => one.id === id);
    if (!plan) {
      return;
    }

    const now = Date.now();
    const due = memoDue(plan);
    const times = planTimes(plan);
    const open =
      plan.ownerId === me &&
      due !== undefined &&
      times !== undefined &&
      !plan.held &&
      plan.memo === null &&
      plan.reminded === "";
    // Scheduled only while the memo is not due for a minute and a half
    // yet: nearer than that, it is sent from here as it always was.
    const near = due !== undefined && due.getTime() <= now + 90_000;
    const wanted =
      open && !near ? this.memoReminder(plan, me, true) : undefined;
    // Until Zulip has said which channels are private, it is not known
    // whether a reminder is called for: what waits is left as it is.
    if (open && !near && this.closedChannels === undefined) {
      return;
    }

    const to = (wanted?.people ?? []).flatMap((one) =>
      one.zulipId === null || this.unschedulable.has(one.zulipId)
        ? []
        : [one.zulipId],
    );
    let has = plan.scheduled;
    if (has && has.by !== mine) {
      if (plan.ownerId !== me) {
        return; // Neither the meeting nor what waits is this person's.
      }

      // Scheduled from the account of whoever the meeting was before, who
      // alone can take it back, and whose app does when it next runs. If
      // they are in the project no more, that has happened (their app took
      // back what it had scheduled when the project left it) or cannot be
      // known: what they scheduled is not relied on, and the reminder is
      // scheduled from here.
      const by = has.by;
      const theirs = this.library.projects
        .find((one) => one.id === plan.projectId)
        ?.members.some(
          (member) =>
            this.library.people.find((one) => one.id === member.personId)
              ?.zulipId === by,
        );
      if (theirs !== true) {
        await this.notePlanScheduled(id, null);
        has = null;
      } else {
        // Still in the project: once its time is past it is taken as sent.
        if (Date.parse(has.at) < now - 120_000) {
          if (open) {
            await this.enqueue(async () =>
              this.apply({type: "plan-reminded", id}),
            ).catch(() => undefined);
          }

          await this.notePlanScheduled(id, null);
        }

        return;
      }
    }

    if (has) {
      if (
        wanted &&
        due !== undefined &&
        has.at === due.toISOString() &&
        has.ids.length === to.length &&
        has.ids.every((one) => to.includes(one.to))
      ) {
        return; // What waits in Zulip is what is called for.
      }

      if (open && near && has.at === due.toISOString()) {
        // Its time has come, or is about to: Zulip sends it.
        if (due.getTime() > now) {
          return;
        }

        const said = z
          .object({
            waiting: z.array(z.object({id: z.number(), failed: z.boolean()})),
          })
          .safeParse(await this.askZulip(zulipScript(zulipScheduled)));
        if (!said.success) {
          return; // Zulip could not be asked: in a minute.
        }

        const waiting = new Map(
          said.data.waiting.map((one) => [one.id, one.failed]),
        );
        const failed = has.ids.filter((one) => waiting.get(one.id) === true);
        if (
          has.ids.some((one) => waiting.get(one.id) === false) &&
          now < due.getTime() + 600_000
        ) {
          return; // Zulip has not sent them yet.
        }

        const own = new Set(Object.values(this.readScheduled(mine)).flat());
        for (const one of failed) {
          if (own.has(one.id)) {
            // eslint-disable-next-line no-await-in-loop
            await this.askZulip(zulipScript(zulipUnschedule, one.id));
          }
        }

        // Sent to someone: the meeting's people were reminded. Where Zulip
        // could send none of them, they are written to from here instead.
        if (failed.length < has.ids.length) {
          await this.enqueue(async () =>
            this.apply({type: "plan-reminded", id}),
          ).catch(() => undefined);
        }

        await this.notePlanScheduled(id, null);
        this.forgetScheduled(
          mine,
          has.ids.map((one) => one.id),
        );
        this.redrawWhenIdle();
        return;
      }

      // Not what is called for any more (the memo is written, the meeting
      // was held or moved or is someone else's now, or other people are to
      // be written to): taken back, and scheduled anew below if need be.
      // Only what this computer scheduled itself is taken back: the
      // meeting's note of what waits is shared with its project, and is
      // not trusted to name messages of the person's that are no
      // reminders. What another computer of theirs scheduled is that
      // computer's to take back.
      const own = new Set(Object.values(this.readScheduled(mine)).flat());
      if (has.ids.some((one) => !own.has(one.id))) {
        return;
      }

      for (const one of has.ids) {
        const back = z
          .object({ok: z.boolean()})
          // eslint-disable-next-line no-await-in-loop
          .safeParse(await this.askZulip(zulipScript(zulipUnschedule, one.id)));
        if (!back.success || !back.data.ok) {
          return; // No Zulip tab to ask through: in a minute.
        }

        this.forgetScheduled(mine, [one.id]);
      }

      await this.notePlanScheduled(id, null);
      this.redrawWhenIdle();
    }

    if (!wanted || due === undefined || to.length === 0) {
      return;
    }

    const ids: Array<{to: number; id: number}> = [];
    for (const person of to) {
      // eslint-disable-next-line no-await-in-loop
      const said = await this.askZulip(
        zulipScript(zulipSchedule, {
          to: person,
          content: wanted.content,
          at: due.getTime() / 1000,
        }),
      );
      if (said === undefined) {
        break; // No Zulip tab to schedule through.
      }

      const made = zulipPostedSchema.safeParse(said);
      if (made.success && made.data.ok) {
        ids.push({to: person, id: made.data.id});
        // Known on this computer at once, before the meeting names it:
        // if that cannot be noted (the meeting was deleted meanwhile, the
        // app is closed just now), it is a stray and is taken back.
        this.keepScheduled(mine, id, [made.data.id]);
      } else {
        // Zulip does not take a message for them: not tried every minute.
        this.unschedulable.add(person);
      }
    }

    if (ids.length > 0) {
      await this.notePlanScheduled(id, {
        by: mine,
        at: due.toISOString(),
        ids,
      });
      this.redrawWhenIdle();
    }
  }

  // What this computer knows to wait in Zulip, by meeting: kept outside
  // the library, so that a message whose meeting is gone from it (deleted
  // by someone, or its project left) can still be taken back.
  private scheduledKey(mine: number): string {
    return `sri-scheduled:${mine}`;
  }

  private readScheduled(mine: number): Record<string, number[]> {
    try {
      return z
        .record(z.string(), z.array(z.number()))
        .catch({})
        .parse(
          JSON.parse(
            globalThis.localStorage.getItem(this.scheduledKey(mine)) ?? "{}",
          ),
        );
    } catch {
      return {};
    }
  }

  private writeScheduled(mine: number, known: Record<string, number[]>): void {
    try {
      globalThis.localStorage.setItem(
        this.scheduledKey(mine),
        JSON.stringify(known),
      );
    } catch {
      // No place to keep it: strays are then not found after a restart.
    }
  }

  // Adds to what is known to wait for a meeting.
  private keepScheduled(mine: number, planId: string, ids: number[]): void {
    const known = this.readScheduled(mine);
    known[planId] = [...new Set([...(known[planId] ?? []), ...ids])];
    this.writeScheduled(mine, known);
  }

  // What was taken back or sent waits no more, and is known no more.
  private forgetScheduled(mine: number, ids: number[]): void {
    const known = this.readScheduled(mine);
    for (const [planId, kept] of Object.entries(known)) {
      const left = kept.filter((one) => !ids.includes(one));
      if (left.length === 0) {
        delete known[planId];
      } else {
        known[planId] = left;
      }
    }

    this.writeScheduled(mine, known);
  }

  // Takes back what waits in Zulip for a meeting that no longer names it:
  // its meeting was deleted or left this computer with its project, it
  // was taken back or sent already (Zulip then says it is not there, which
  // is as good), or it could never be noted on its meeting. False if
  // Zulip could not be asked to.
  private async unscheduleStrays(mine: number): Promise<boolean> {
    const known = this.readScheduled(mine);
    const named = new Set(
      this.library.plans.flatMap((plan) =>
        plan.scheduled?.by === mine
          ? plan.scheduled.ids.map((one) => one.id)
          : [],
      ),
    );
    let asked = true;
    for (const [planId, ids] of Object.entries(known)) {
      const kept: number[] = [];
      for (const id of ids) {
        if (named.has(id) || !asked) {
          kept.push(id);
          continue;
        }

        const back = z
          .object({ok: z.boolean()})
          // eslint-disable-next-line no-await-in-loop
          .safeParse(await this.askZulip(zulipScript(zulipUnschedule, id)));
        if (!back.success || !back.data.ok) {
          asked = false;
          kept.push(id);
        }
      }

      if (kept.length === 0) {
        delete known[planId];
      } else {
        known[planId] = kept;
      }
    }

    this.writeScheduled(mine, known);
    return asked;
  }

  private async remindMemo(id: string, me: string): Promise<void> {
    // When it is due: sri-due.ts, which also says that one that waits in
    // Zulip is Zulip's to send (`scheduleReminders`) and not due from here.
    const plan = this.library.plans.find((one) => one.id === id);
    const post = effectPost(
      this.library,
      {what: "memo-reminder", about: id},
      new Date(),
    );
    if (!plan || plan.ownerId !== me || post?.to !== "people") {
      return;
    }

    const reminder = this.memoReminder(plan, me, false);
    if (!reminder) {
      return;
    }

    const {project, people, content} = reminder;
    let sent = 0;
    const refused: string[] = [];
    // A direct message cannot be sent twice as one: whoever Zulip took it
    // for is remembered, so that trying again writes only to the others.
    const told = this.memoTold.get(id) ?? new Set<number>();
    this.memoTold.set(id, told);
    for (const person of people) {
      if (told.has(person.zulipId!)) {
        sent += 1;
        continue;
      }

      let said: unknown;
      try {
        // eslint-disable-next-line no-await-in-loop
        said = await this.hooks.inZulip(
          undefined,
          zulipScript(zulipDirect, {to: person.zulipId!, content}),
        );
      } catch {
        said = undefined;
      }

      if (said === undefined) {
        // No Zulip tab to send from: tried again in a minute, for those
        // who were not written to yet.
        return;
      }

      if (zulipPostedSchema.safeParse(said).data?.ok === true) {
        told.add(person.zulipId!);
        sent += 1;
      } else {
        refused.push(person.name);
      }
    }

    if (people.length === 0) {
      // Nobody was reminded, so the meeting is not noted as reminded: whoever
      // joins the project before it starts still is. Said once, not every
      // minute.
      if (!this.nobodyToRemind.has(id)) {
        this.nobodyToRemind.add(id);
        this.notify(
          `Nobody else is in ${project?.title ?? "the project"} to remind of the memo for ${plan.title}.`,
        );
      }

      return;
    }

    if (sent > 0) {
      await this.enqueue(async () =>
        this.apply({type: "plan-reminded", id}),
      ).catch(() => undefined);
      this.notify(
        `${plural(sent, "person", "people")} of ${project?.title ?? "the project"} reminded of the memo for ${plan.title}.${
          refused.length === 0
            ? ""
            : ` Zulip did not take the message for ${refused.join(", ")}: tell them yourself.`
        }`,
        refused.length > 0,
      );
      this.redrawWhenIdle();
    }
  }

  // Says in a meeting's thread that proposals for what follows from it are
  // there to be decided, once for each draft: from the app of whoever the
  // meeting is, where the meeting has a thread.
  private async announceDrafts(): Promise<void> {
    const {me} = this.library;
    if (me === null || this.announcing) {
      return;
    }

    this.announcing = true;
    try {
      for (const plan of this.library.plans) {
        // When it is due, where it is said and in what words: sri-due.ts.
        const post = effectPost(
          this.library,
          {what: "proposals-ready", about: plan.id},
          new Date(),
        );
        if (plan.ownerId !== me || post?.to !== "channel") {
          continue;
        }

        let said: unknown;
        try {
          // eslint-disable-next-line no-await-in-loop
          said = await this.hooks.inZulip(
            post.channel.origin,
            zulipScript(zulipPost, {
              channel: post.channel.id,
              topic: post.topic,
              content: post.content,
            }),
          );
        } catch {
          said = undefined;
        }

        if (zulipPostedSchema.safeParse(said).data?.ok === true) {
          // eslint-disable-next-line no-await-in-loop
          await this.enqueue(async () =>
            this.apply({type: "follow-announced", id: plan.id}),
          ).catch(() => undefined);
        }
      }
    } finally {
      this.announcing = false;
    }
  }

  // The events in the person's Google Calendar in the coming ten weeks
  // that no meeting here is linked to yet; or why they could not be had.
  private async calendarEvents(): Promise<
    {found: CalendarFound[]; problem: ""} | {found: undefined; problem: string}
  > {
    let found: CalendarFound[];
    try {
      found = await this.calendarUpcoming();
    } catch (error) {
      return {found: undefined, problem: reason(error)};
    }

    const linked = new Set(
      this.library.plans.flatMap((one) => (one.event ? [one.event.id] : [])),
    );
    found = found.filter((one) => !linked.has(one.id));
    return found.length === 0
      ? {
          found: undefined,
          problem:
            "Nothing in your Google Calendar in the coming ten weeks that is not linked already (events with a time; whole-day ones are left out).",
        }
      : {found, problem: ""};
  }

  // Makes a meeting of an event that is in the calendar already, or of one
  // that repeats a series, one meeting for each of its occurrences, and
  // goes to the first. Nothing is sent to anyone.
  private async linkEvents(
    projectId: string,
    all: CalendarFound[],
    title: string,
    planType?: SriPlanType,
  ): Promise<void> {
    const first = all[0];
    if (!first) {
      throw new Error("Choose the event.");
    }

    await this.apply({
      type: "plan-link",
      projectId,
      title: (title === "" ? first.title : title).slice(0, 240),
      ...(planType !== undefined && {planType}),
      mine: first.mine,
      organiser: first.organiser,
      master: first.master,
      people: [...new Set(all.flatMap((one) => one.attendees))].slice(0, 200),
      occurrences: all.slice(0, 60).map((one) => occurrenceOf(one)),
    });
    const made = this.library.plans.find((one) => one.event?.id === first.id);
    if (made) {
      this.leave();
      this.planId = made.id;
      this.planPeopleOpen = false;
      this.page = "plan";
      void this.loadChannelMembers(made.id);
    }

    this.notify(
      all.length > 1
        ? `${all.length} meetings made of the event's occurrences; nobody was invited again.`
        : "A meeting made of the event; nobody was invited again.",
    );
  }

  // Makes a meeting, or a series of them, of an event that is in the
  // person's Google Calendar already, in the project given or chosen.
  private async linkDialog(projectId?: string): Promise<void> {
    const {found, problem} = await this.calendarEvents();
    const {projects} = this.library;
    if (found === undefined || projects.length === 0) {
      this.notify(
        projects.length === 0
          ? "A meeting lives in a project: make the project first."
          : problem,
        true,
      );
      return;
    }

    const groups = eventGroups(found);
    this.showDialog({
      title: "Meeting from Google Calendar",
      submit: "Link",
      body: html`
        <p class="sri-dialog-note">
          Makes a meeting here of an event that is in your Google Calendar
          already, or a series of an event that repeats, one meeting for each
          time it is held in the coming ten weeks. Nobody is invited again and
          nothing is sent. The people invited to it whose Google account the app
          knows are put in the meeting.
        </p>
        <label class="sri-field"
          >The event
          <select class="sri-select" name="event" required>
            ${eventOptions(groups)}
          </select>
        </label>
        <label class="sri-field"
          >Project
          <select class="sri-select" name="projectId" required>
            ${join(
              projects.map(
                (project) =>
                  html`<option value="${project.id}">${project.title}</option>`,
              ),
            )}
          </select>
        </label>
      `,
      values: {
        event: [...groups.keys()][0]!,
        projectId:
          projects.find((one) => one.id === projectId)?.id ??
          (this.project() ?? projects[0])!.id,
      },
      onSubmit: async (data) => {
        await this.linkEvents(
          field(data, "projectId"),
          groups.get(field(data, "event")) ?? [],
          "",
        );
      },
    });
  }

  // Links a meeting that is planned here to an event that is in Google
  // Calendar already: the meeting takes the event's day, time and length,
  // and those invited to it are put in the meeting. Nothing is sent.
  private async attachDialog(planId: string): Promise<void> {
    const plan = this.library.plans.find((one) => one.id === planId);
    const {found, problem} = await this.calendarEvents();
    if (!plan || found === undefined) {
      this.notify(problem, true);
      return;
    }

    // Each time an event is held is a choice of its own: one meeting is
    // linked to one of them. Those nearest the meeting's day come first.
    const near = (one: CalendarFound): number =>
      plan.date === null
        ? 0
        : Math.abs(daysBetween(plan.date, occurrenceOf(one).date));
    const choices = found.toSorted((a, b) => near(a) - near(b));
    this.showDialog({
      title: "Link to an event in Google Calendar",
      submit: "Link",
      body: html`
        <p class="sri-dialog-note">
          This meeting takes the event's day, time and length, and the people
          invited to it whose Google account the app knows are put in the
          meeting. Nobody is invited again and nothing is sent. Everything else
          of the meeting stays as it is, to be filled in.
        </p>
        <label class="sri-field"
          >The event
          <select class="sri-select" name="event" required>
            ${join(
              choices.map(
                (one) =>
                  html`<option value="${one.id}">
                    ${one.title} · ${eventWhen(one.start)} ·
                    ${one.mine ? "yours" : `of ${one.organiser}`}
                  </option>`,
              ),
            )}
          </select>
        </label>
      `,
      values: {event: choices[0]!.id},
      onSubmit: async (data) => {
        const one = choices.find((each) => each.id === field(data, "event"));
        if (!one) {
          throw new Error("Choose the event.");
        }

        await this.apply({
          type: "plan-attach",
          id: planId,
          mine: one.mine,
          organiser: one.organiser,
          people: one.attendees.slice(0, 200),
          occurrence: occurrenceOf(one),
        });
        // A meeting that had only a made-up name takes the event's.
        const now = this.library.plans.find((each) => each.id === planId);
        if (now && now.title.trim() === "Meeting") {
          await this.apply({
            type: "save-plan",
            id: planId,
            title: one.title.slice(0, 240),
            date: now.date,
            time: now.time,
            minutes: now.minutes,
            zone: now.zone,
          });
        }

        this.notify(
          "Linked. The meeting has the event's day, time and length; nobody was invited again.",
        );
      },
    });
  }

  private async calendarUpcoming(): Promise<CalendarFound[]> {
    return ipcRenderer.invoke("sri-calendar-upcoming");
  }

  private changePlanItem(box: HTMLTextAreaElement): void {
    const name = planFields.find((one) => one === box.dataset.field);
    const {id} = box.dataset;
    if (name !== undefined && id !== undefined && this.planId !== undefined) {
      void this.quietly({
        type: "plan-item",
        id: this.planId,
        questionId: id,
        [name]: box.value,
      });
    }
  }

  // The time zones a meeting's time may be said in: this computer's first,
  // then those the project's meetings use, then a few that people here are
  // in; any other can be typed.
  private zoneChoices(projectId: string): Array<[string, string]> {
    const here = localZone();
    const common: Array<[string, string]> = [
      ["America/Los_Angeles", "Bay Area"],
      ["America/New_York", "US East"],
      ["Europe/London", "UK"],
      ["Europe/Berlin", "Central Europe"],
    ];
    const used = this.library.plans
      .filter((one) => one.projectId === projectId && one.zone !== "")
      .map((one) => one.zone);
    const label = (zone: string): string => {
      const known = common.find(([name]) => name === zone)?.[1];
      return [
        known ?? zonePlace(zone),
        zone === here ? "yours" : "",
        used.includes(zone) ? "used in this project" : "",
      ]
        .filter(Boolean)
        .join(" · ");
    };

    return [...new Set([here, ...used, ...common.map(([name]) => name)])].map(
      (zone) => [zone, `${label(zone)} (${zone})`],
    );
  }

  // A new meeting, which needs its project said (or made, where there is
  // none or a new one is wanted), or a planned one's name, time and zone.
  private planDialog(plan?: SriPlan): void {
    const {projects} = this.library;
    // The events of the calendar that a new meeting can be connected to,
    // once they were asked for.
    let connected = new Map<string, CalendarFound[]>();
    const dialog = this.showDialog({
      title: plan ? "Edit meeting" : "New meeting",
      submit: plan ? "Save" : "Plan",
      body: html`
        <label class="sri-field"
          >Name
          <input
            class="sri-input"
            name="title"
            maxlength="240"
            placeholder="${plan ? "" : "Meeting"}"
            ${plan ? html`required` : none}
        /></label>
        <label class="sri-field"
          >Type, which says how its agenda starts out
          <select class="sri-select" name="planType">
            ${choices(sriPlanTypes, plan?.type ?? "plain")}
          </select>
        </label>
        ${
          plan
            ? html`<div class="sri-field-pair">
                  <label class="sri-field"
                    >Day
                    <input
                      class="sri-input"
                      name="date"
                      type="date"
                      max="9999-12-31"
                  /></label>
                  <label class="sri-field"
                    >Starts at <input class="sri-input" name="time" type="time"
                  /></label>
                </div>
                <div class="sri-field-pair">
                  <label class="sri-field"
                    >Time zone of that time
                    <input
                      class="sri-input"
                      name="zone"
                      list="sri-zones"
                      maxlength="60"
                      required
                    />
                    <datalist id="sri-zones">
                      ${join(
                        this.zoneChoices(plan.projectId).map(
                          ([zone, label]) =>
                            html`<option value="${zone}">${label}</option>`,
                        ),
                      )}
                    </datalist>
                  </label>
                  <label class="sri-field"
                    >Minutes
                    <input
                      class="sri-input"
                      name="minutes"
                      type="number"
                      min="5"
                      max="1440"
                      step="5"
                      required
                  /></label>
                </div>
                <label class="sri-field"
                  >Where: a room, or nothing for a call
                  <input class="sri-input" name="place" maxlength="200"
                /></label>
                ${
                  plan.series === null
                    ? html`<label class="sri-field"
                          >Repeats
                          <select class="sri-select" name="repeat">
                            <option value="">Does not repeat</option>
                            <option value="1">Every week</option>
                            <option value="2">Every 2 weeks</option>
                            <option value="custom">Every … weeks</option>
                          </select>
                        </label>
                        <div data-repeat hidden>
                          <label class="sri-field" data-repeat-custom hidden
                            >Every how many weeks
                            <input
                              class="sri-input"
                              name="weeks"
                              type="number"
                              min="1"
                              max="52"
                          /></label>
                          <div class="sri-field-pair">
                            <label class="sri-field"
                              >Ends
                              <select class="sri-select" name="ends">
                                <option value="count">
                                  After so many meetings
                                </option>
                                <option value="date">On a day</option>
                              </select>
                            </label>
                            <label class="sri-field" data-ends="count"
                              >Meetings in all
                              <input
                                class="sri-input"
                                name="count"
                                type="number"
                                min="2"
                                max="52"
                            /></label>
                            <label class="sri-field" data-ends="date" hidden
                              >The last day it may be on
                              <input
                                class="sri-input"
                                name="until"
                                type="date"
                                max="9999-12-31"
                            /></label>
                          </div>
                          <p class="sri-dialog-note">
                            Each time it is held is a meeting of its own, with
                            the same name and type and its own agenda and
                            to-dos. A sprint's kick-off, checkpoints and
                            round-off are laid out with "Plan sprint meetings"
                            on the project's page.
                          </p>
                        </div>`
                    : scopeChoice(
                        "Its name, time and length are changed for, and a change of day moves",
                      )
                }`
            : html`<label class="sri-field"
                  >Project
                  <select class="sri-select" name="projectId">
                    ${join(
                      projects.map(
                        (project) =>
                          html`<option value="${project.id}">
                            ${project.title}
                          </option>`,
                      ),
                    )}
                    <option value="">A new project…</option>
                  </select>
                </label>
                <label class="sri-field" data-new-project>
                  ${
                    projects.length === 0
                      ? "A meeting lives in a project, and there is none yet. Name of the project to make for it"
                      : "Name of the new project"
                  }
                  <input class="sri-input" name="project" maxlength="240"
                /></label>
                <div class="sri-field sri-plan-connect">
                  <button
                    type="button"
                    class="sri-button sri-small"
                    data-connect
                  >
                    Connect to an event in Google Calendar…
                  </button>
                  <select class="sri-select" name="event" hidden>
                    <option value="">Not connected to an event</option>
                  </select>
                  <p class="sri-dialog-note" data-connected hidden></p>
                </div>`
        }
      `,
      values: plan
        ? {
            title: plan.title,
            date: plan.date ?? "",
            time: plan.time ?? "",
            // The zone it has, or this computer's for one that has none.
            zone: plan.zone === "" ? localZone() : plan.zone,
            minutes: String(plan.minutes),
            place: plan.place,
            planType: plan.type,
            repeat: "",
            weeks: "3",
            ends: "count",
            count: "5",
            until: "",
            scope: "one",
          }
        : {
            title: "",
            planType: "plain",
            // The project last looked at, if it is still there.
            projectId: (this.project() ?? projects[0])?.id ?? "",
            project: "",
          },
      onSubmit: async (data) => {
        const title = field(data, "title");
        if (!plan) {
          let projectId = field(data, "projectId");
          let madeProject: string | undefined;
          if (projectId === "") {
            const name = field(data, "project");
            if (name === "") {
              throw new Error("Name the project the meeting is to live in.");
            }

            await this.apply({
              type: "create-project",
              title: name,
              description: "",
              channel: "",
            });
            projectId = this.library.projects.at(-1)!.id;
            madeProject = projectId;
          }

          // Connected to an event that is in the calendar already, the
          // meeting is made of it: its day, time, length and people.
          const event = connected.get(field(data, "event"));
          if (event) {
            const planType = typeField(data);
            try {
              await this.linkEvents(
                projectId,
                event,
                title,
                event.length === 1 && planType !== "plain"
                  ? planType
                  : undefined,
              );
            } catch (error) {
              // No meeting was made: the project that was made for it
              // goes again, so that trying once more makes no second one.
              if (madeProject !== undefined) {
                await this.apply({type: "delete-project", id: madeProject});
              }

              throw error;
            }

            return;
          }

          await this.apply({
            type: "plan-meeting",
            projectId,
            questionId: null,
            ...(title !== "" && {title}),
            planType: typeField(data),
          });
          this.leave();
          this.planId = this.library.plans.at(-1)?.id;
          this.page = "plan";
          if (this.planId !== undefined) {
            void this.loadChannelMembers(this.planId);
          }

          return;
        }

        const date = dayField(data, "date");
        const time = field(data, "time");
        const zone = field(data, "zone");
        if (date === null && time !== "") {
          throw new Error("Say the day as well as the time.");
        }

        if (!isZone(zone)) {
          throw new Error(
            "That is not a time zone this computer knows. Choose one of those offered, or type one like Europe/Amsterdam.",
          );
        }

        // How it repeats, if it is to: every so many weeks, so many times
        // or up to a day.
        const repeat = field(data, "repeat");
        const weeks = Math.round(
          Number(repeat === "custom" ? field(data, "weeks") : repeat),
        );
        let count = 0;
        if (repeat !== "") {
          if (date === null) {
            throw new Error("A series starts on a day: say the day.");
          }

          if (!(weeks >= 1 && weeks <= 52)) {
            throw new Error("Say every how many weeks, from 1 to 52.");
          }

          const until = dayField(data, "until");
          count =
            field(data, "ends") === "date"
              ? until === null
                ? 0
                : Math.floor(daysBetween(date, until) / (weeks * 7)) + 1
              : Math.round(Number(field(data, "count")));
          if (!(count >= 2 && count <= 52)) {
            throw new Error(
              "A series has from 2 to 52 meetings: say how many, or a last day that leaves room for a second one.",
            );
          }
        }

        await this.apply({
          type: "save-plan",
          id: plan.id,
          title,
          date,
          time: /^\d{2}:\d{2}$/v.test(time) ? time : null,
          minutes: Number(field(data, "minutes")),
          zone,
          planType: typeField(data),
          scope: scopeField(data),
          place: field(data, "place"),
        });
        if (repeat !== "") {
          await this.apply({type: "plan-repeat", id: plan.id, weeks, count});
          this.notify(
            `${count} meetings planned, one every ${weeks === 1 ? "week" : `${weeks} weeks`}, each named ${title}.`,
          );
        }
      },
    });
    // What a series needs to know is asked only when it is to repeat.
    const repeats = dialog.querySelector<HTMLSelectElement>('[name="repeat"]');
    const ends = dialog.querySelector<HTMLSelectElement>('[name="ends"]');
    const showRepeat = (): void => {
      const how = dialog.querySelector<HTMLElement>("[data-repeat]");
      const custom = dialog.querySelector<HTMLElement>("[data-repeat-custom]");
      if (repeats && how && custom) {
        how.hidden = repeats.value === "";
        custom.hidden = repeats.value !== "custom";
      }

      for (const one of dialog.querySelectorAll<HTMLElement>("[data-ends]")) {
        one.hidden = one.dataset.ends !== (ends?.value ?? "count");
      }
    };

    repeats?.addEventListener("change", showRepeat);
    ends?.addEventListener("change", showRepeat);
    showRepeat();
    // A new meeting is connected to an event that is in Google Calendar
    // already: the events are asked for, one is chosen, and the dialog
    // says what the meeting takes from it while the rest is filled in.
    const connect = dialog.querySelector<HTMLButtonElement>("[data-connect]");
    const events = dialog.querySelector<HTMLSelectElement>('[name="event"]');
    const says = dialog.querySelector<HTMLElement>("[data-connected]");
    const name = dialog.querySelector<HTMLInputElement>('[name="title"]');
    let filled = "";
    const showConnected = (): void => {
      const all = connected.get(events?.value ?? "");
      if (!says || !name) {
        return;
      }

      // The name is the event's, unless the person typed one of their own.
      if (name.value === filled) {
        name.value = all?.[0]?.title.slice(0, 240) ?? "";
        filled = name.value;
      }

      says.hidden = all === undefined;
      const first = all?.[0];
      if (first) {
        const one = occurrenceOf(first);
        says.textContent = `Connected to “${first.title}”: ${eventWhen(first.start)}, ${one.minutes} minutes${
          first.meet === "" ? "" : ", with its Google Meet link"
        }, ${plural(first.attendees.length, "person", "people")} invited. ${
          all.length > 1
            ? `It repeats: planning it makes a series of ${all.length} meetings, one for each time it is held in the coming ten weeks.`
            : "The meeting takes its day, time and length from it."
        } Nobody is invited again. ${
          first.mine
            ? ""
            : `It is in the calendar of ${first.organiser}, whose it stays to change.`
        }`;
      }
    };

    connect?.addEventListener("click", () => {
      connect.disabled = true;
      void this.calendarEvents().then(({found, problem}) => {
        connect.disabled = false;
        if (!events || !says) {
          return;
        }

        if (found === undefined) {
          says.hidden = false;
          says.textContent = problem;
          return;
        }

        connected = eventGroups(found);
        events.innerHTML = html`<option value="">
            Not connected to an event
          </option>
          ${eventOptions(connected)}`.html;
        events.hidden = false;
        connect.hidden = true;
        // Nothing is chosen for the person: the event is theirs to pick.
        events.value = "";
        showConnected();
        events.focus();
      });
    });
    events?.addEventListener("change", showConnected);

    // The name of a new project is asked for only when one is to be made.
    const chosen =
      dialog.querySelector<HTMLSelectElement>('[name="projectId"]');
    const fresh = dialog.querySelector<HTMLElement>("[data-new-project]");
    const show = (): void => {
      if (chosen && fresh) {
        fresh.hidden = chosen.value !== "";
      }
    };

    chosen?.addEventListener("change", show);
    show();
  }

  // Makes a private Zulip channel for a project, named after it, with the
  // people of the project who have a Zulip account in it, and links the
  // project to it. Where a channel of that name is there already, nothing
  // is made, nobody is put in it and the project is not linked to it: which
  // channel that is, and whether it is public, is said, and the person
  // gives the project another name.
  private async createChannel(id: string): Promise<void> {
    const project = this.library.projects.find((one) => one.id === id);
    if (!project || project.channel !== "") {
      return;
    }

    // Which of the organization's channel folders it goes into is asked;
    // given up, no channel is made.
    const folder = await this.chooseFolder(project.title);
    if (folder === undefined) {
      return;
    }

    const me = this.library.people.find((one) => one.id === this.library.me);
    const members = [
      ...new Set(
        [
          me,
          ...project.members.map((member) =>
            this.library.people.find((one) => one.id === member.personId),
          ),
        ].flatMap((one) => (one?.zulipId ? [one.zulipId] : [])),
      ),
    ];
    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        undefined,
        zulipScript(zulipCreateChannel, {
          name: project.title.slice(0, 60),
          description: project.description.slice(0, 1024),
          members: me?.zulipId ? members : [],
          folder: folder.id,
        }),
      );
    } catch {
      said = {ok: false, error: "Zulip could not be asked."};
    }

    if (said === undefined) {
      this.notify(
        "No channel made: open the organization in the Zulip tab and sign in there.",
        true,
      );
      return;
    }

    const made = z
      .union([
        z.object({
          ok: z.literal(true),
          id: z.number().int().positive(),
          origin: z.url(),
          existed: z.boolean().catch(false),
          filed: z.boolean().catch(false),
        }),
        z.object({
          ok: z.literal(false),
          error: z.string().catch(""),
          taken: z
            .object({name: z.string(), open: z.boolean().nullable()})
            .optional()
            .catch(undefined),
        }),
      ])
      .safeParse(said);
    if (made.success && !made.data.ok && made.data.taken) {
      const {name, open} = made.data.taken;
      this.notify(
        `No channel made: a channel named ${name} is there already${
          open === null
            ? ""
            : open
              ? ", and it is public: everyone in the organization can read it"
              : ", a private one"
        }. Nobody was put in it and the project is not linked to it. Give the project another name (Edit), then make its channel.`,
        true,
      );
      return;
    }

    if (!made.success || !made.data.ok) {
      this.notify(
        `No channel made. ${made.success && !made.data.ok ? made.data.error : ""}`.trim(),
        true,
      );
      return;
    }

    const current =
      this.library.projects.find((one) => one.id === id) ?? project;
    const name = project.title.slice(0, 60);
    await this.send(
      {
        type: "save-project",
        id,
        title: current.title,
        description: current.description,
        notes: this.takeNotes(id) ?? current.notes,
        tasks: current.tasks,
        channel: zulipChannelLink(made.data.origin, made.data.id, name),
      },
      made.data.existed
        ? `A channel named ${name} was there already: the project is linked to it.`
        : `Made the private channel ${name}, with ${plural(Math.max(1, members.length), "person", "people")} in it, ${
            made.data.filed && folder.id !== null
              ? `in the folder ${folder.name}.`
              : "in no folder: Zulip lists it under Other."
          }`,
    );
    void this.loadColors();
    if (this.library.plans.some((plan) => plan.projectId === id)) {
      void this.meetingsThread(id);
    }
  }

  // The person's Zulip channels, for choosing one by name.
  private zulipChannels(): View["zulipChannels"] {
    return [...this.channelNames].map(([id, name]) => ({
      id,
      name,
      folder: this.channelFolders.get(id) ?? "",
      closed: this.closedChannels?.has(id) === true,
      link:
        this.zulipOrigin === ""
          ? ""
          : zulipChannelLink(this.zulipOrigin, id, name),
    }));
  }

  // The channels offered in a dialog that is open are brought up to date
  // once Zulip has said what they are: a dialog opened a moment after the
  // app started has none to offer yet. What was chosen stays chosen.
  private refreshPickers(): void {
    const dialog = this.root.querySelector("dialog[open]");
    if (!dialog) {
      return;
    }

    const view = this.view();
    const fresh = document.createElement("div");
    for (const select of dialog.querySelectorAll<HTMLSelectElement>(
      "[data-channel-select]",
    )) {
      fresh.innerHTML = channelSelect(
        view,
        select.name,
        select.value,
        [...select.options].some((one) => one.value === "make"),
      ).html;
      const chosen = select.value;
      select.innerHTML = fresh.querySelector("select")?.innerHTML ?? "";
      select.value = chosen;
    }

    fresh.innerHTML = threadPick(view, "fresh").html;
    const channels =
      fresh.querySelector("[data-pick-channel]")?.innerHTML ?? "";
    for (const select of dialog.querySelectorAll<HTMLSelectElement>(
      "[data-pick-channel]",
    )) {
      if (select.value === "") {
        select.innerHTML = channels;
      }
    }
  }

  // A channel was chosen where a conversation is being chosen: its
  // conversations are asked of Zulip and offered in the box beside it, each
  // by its name with the link to it as what is chosen.
  private async pickChannel(chosen: HTMLSelectElement): Promise<void> {
    const topics = chosen
      .closest("[data-thread-pick]")
      ?.querySelector<HTMLSelectElement>("[data-pick-topic]");
    const channel = zulipChannel(chosen.selectedOptions[0]?.dataset.link ?? "");
    if (!topics) {
      return;
    }

    // The conversation that was chosen when the finder was drawn (a
    // project's meetings thread) stays chosen while another is looked for:
    // looking, or Zulip not answering, does not take it away. And whoever
    // listens to the choice is told each time what is offered changes,
    // since what was chosen may be offered no more.
    const kept = topics.dataset.kept ?? "";
    const keep =
      kept === ""
        ? none
        : html`<option value="${kept}" selected>
            Keep ${threadLabel(kept)}
          </option>`;
    const offer = (options: Html): void => {
      topics.innerHTML = options.html;
      // (The window's own kind of event, which is what its listeners take.)
      const ChangeEvent = topics.ownerDocument.defaultView?.Event ?? Event;
      topics.dispatchEvent(new ChangeEvent("change", {bubbles: true}));
    };

    if (!channel) {
      offer(
        html`${keep}
          <option value="">
            ${kept === "" ? "Then a conversation…" : "None"}
          </option>`,
      );
      return;
    }

    offer(
      html`${keep}
        <option value="">Asking Zulip…</option>`,
    );
    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        channel.origin,
        zulipScript(zulipTopics, channel.id),
      );
    } catch {
      said = undefined;
    }

    const read = z.object({topics: z.array(z.string())}).safeParse(said);
    // Another channel may have been chosen meanwhile.
    if (
      chosen.selectedOptions[0]?.dataset.link !==
      zulipChannelLink(
        channel.origin,
        channel.id,
        this.channelNames.get(channel.id) ?? "",
      )
    ) {
      return;
    }

    offer(
      read.success
        ? html`${keep}
            <option value="">
              ${
                read.data.topics.length === 0
                  ? "No conversation in it yet"
                  : kept === ""
                    ? "Choose a conversation…"
                    : "None"
              }
            </option>
            ${join(
              read.data.topics
                .filter((topic) => zulipTopicLink(channel, topic) !== kept)
                .map(
                  (topic) =>
                    html`<option value="${zulipTopicLink(channel, topic)}">
                      ${topic}
                    </option>`,
                ),
            )}`
        : html`${keep}
            <option value="">
              Zulip could not be asked: open the organization in the Zulip tab
            </option>`,
    );
  }

  // Asks which of the organization's channel folders a new channel goes
  // into: none unless another is chosen, which Zulip lists under "Other".
  // Undefined if the person gave it up.
  private async chooseFolder(
    title: string,
  ): Promise<{id: number | null; name: string} | undefined> {
    await this.loadColors();
    const folders = [...this.folderNames].toSorted((a, b) =>
      a[1].localeCompare(b[1]),
    );
    return new Promise((resolve) => {
      let chosen: {id: number | null; name: string} | undefined;
      const dialog = this.showDialog({
        title: "A Zulip channel for the project",
        submit: "Make the channel",
        body: html`
          <p class="sri-dialog-note">
            Makes a private channel named ${title.slice(0, 60)}, with the people
            of the project who have a Zulip account in it.
          </p>
          <label class="sri-field"
            >The folder it goes into in Zulip's list of channels
            <select class="sri-select" name="folder">
              <option value="">Other (no folder)</option>
              ${join(
                folders.map(
                  ([id, name]) => html`<option value="${id}">${name}</option>`,
                ),
              )}
            </select>
          </label>
        `,
        values: {folder: ""},
        onSubmit: async (data) => {
          const id = field(data, "folder");
          chosen =
            id === ""
              ? {id: null, name: "Other"}
              : {id: Number(id), name: this.folderNames.get(Number(id)) ?? ""};
        },
      });
      dialog.addEventListener("close", () => {
        resolve(chosen);
      });
    });
  }

  // The colour Zulip gives each channel for whoever is signed in, which a
  // project discussed in that channel is shown in.
  private async loadColors(): Promise<void> {
    let said: unknown;
    try {
      said = await this.hooks.inZulip(undefined, zulipScript(zulipColors));
    } catch {
      return;
    }

    const read = z
      .object({
        colors: z.array(z.tuple([z.number(), z.string()])),
        filed: z.array(z.tuple([z.number(), z.number()])).catch([]),
        folders: z.array(z.tuple([z.number(), z.string()])).catch([]),
        closed: z.array(z.number()).optional().catch(undefined),
        names: z.array(z.tuple([z.number(), z.string()])).catch([]),
        origin: z.string().catch(""),
      })
      .safeParse(said);
    if (!read.success) {
      return;
    }

    if (read.data.closed !== undefined) {
      this.closedChannels = new Set(read.data.closed);
    }

    const named = JSON.stringify([...this.channelNames]);
    this.channelNames = new Map(read.data.names);
    this.zulipOrigin = read.data.origin;
    const renamed = JSON.stringify([...this.channelNames]) !== named;

    const before = JSON.stringify([
      [...this.channelColors],
      [...this.channelFolders],
    ]);
    // A colour is a colour: anything else Zulip may say for one is not
    // put into the page.
    this.channelColors = new Map(
      read.data.colors.filter(([, colour]) => /^#[\da-f]{3,8}$/iv.test(colour)),
    );
    // The folder each channel is in, by what the folder is called.
    this.folderNames = new Map(read.data.folders);
    this.channelFolders = new Map(
      read.data.filed.flatMap(([channel, folder]) => {
        const name = this.folderNames.get(folder);
        return name === undefined ? [] : [[channel, name] as const];
      }),
    );
    if (
      JSON.stringify([[...this.channelColors], [...this.channelFolders]]) !==
      before
    ) {
      this.redrawWhenIdle();
    }

    if (renamed) {
      this.redrawWhenIdle();
      this.refreshPickers();
    }
  }

  // Who is in a channel, as Zulip numbers; undefined if Zulip did not say.
  private async channelPeople(channel: {
    origin: string;
    id: number;
  }): Promise<Set<number> | undefined> {
    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        channel.origin,
        zulipScript(zulipChannelMembers, channel.id),
      );
    } catch {
      return undefined;
    }

    const read = z
      .object({members: z.array(z.number().int().positive())})
      .safeParse(said);
    return read.success ? new Set(read.data.members) : undefined;
  }

  // Keeps who is in a project and who is in its Zulip channel the same,
  // for the projects this person owns: someone put in one is put in the
  // other, and someone taken out of one is taken out of the other. Which
  // of the two it was is told by who was in both when they were last
  // compared (`channelPeople` of the project); the first time, nobody is
  // taken out of either. Zulip's accounts that are not people (bots) and
  // people the library does not know are left alone.
  private async syncChannelPeople(): Promise<void> {
    const me = this.library.people.find((one) => one.id === this.library.me);
    if (this.channelSyncing || me?.zulipId === null || me === undefined) {
      return;
    }

    this.channelSyncing = true;
    try {
      for (const {id} of this.library.projects) {
        // eslint-disable-next-line no-await-in-loop
        await this.syncChannelOf(id, me.zulipId);
      }
    } finally {
      this.channelSyncing = false;
    }
  }

  private async syncChannelOf(id: string, mine: number): Promise<void> {
    const project = this.library.projects.find((one) => one.id === id);
    const channel = zulipChannel(project?.channel ?? "");
    const byPerson = new Map(this.library.people.map((one) => [one.id, one]));
    const own = project?.members.find(
      (one) => byPerson.get(one.personId)?.zulipId === mine,
    );
    // (Nor for a project that is being deleted just now: its people are
    // being taken out of it, and are not to be taken out of its channel.)
    if (
      !project?.shared ||
      !channel ||
      own?.role !== "owner" ||
      this.leaving.has(id)
    ) {
      return;
    }

    const inChannel = await this.channelPeople(channel);
    // Only a list that names this person is one to act on.
    if (!inChannel?.has(mine)) {
      return;
    }

    const known = new Map(
      this.library.people.flatMap((one) =>
        one.zulipId === null ? [] : [[one.zulipId, one] as const],
      ),
    );
    const inProject = new Set(
      project.members.flatMap(
        (one) => byPerson.get(one.personId)?.zulipId ?? [],
      ),
    );
    const before = new Set(project.channelPeople);
    const toProject = [...inChannel].filter(
      (one) => !inProject.has(one) && !before.has(one) && known.has(one),
    );
    const outOfChannel = [...inChannel].filter(
      (one) =>
        !inProject.has(one) &&
        before.has(one) &&
        !this.channelRefused.has(`${id}/${one}/out`),
    );
    const toChannel = [...inProject].filter(
      (one) => !inChannel.has(one) && !before.has(one),
    );
    const outOfProject = [...inProject].filter(
      (one) => !inChannel.has(one) && before.has(one) && one !== mine,
    );
    const names = (ids: number[]): string =>
      ids.map((one) => known.get(one)?.name ?? `account ${one}`).join(", ");
    const place = threadLabel(project.channel);
    const said: string[] = [];
    const inZulip = async (people: number[], on: boolean): Promise<boolean> => {
      let answer: unknown;
      try {
        answer = await this.hooks.inZulip(
          channel.origin,
          zulipScript(zulipChannelPeople, {
            channel: channel.id,
            people,
            in: on,
          }),
        );
      } catch {
        answer = undefined;
      }

      const read = z
        .union([
          z.object({ok: z.literal(true)}),
          z.object({ok: z.literal(false), error: z.string().catch("")}),
        ])
        .safeParse(answer);
      if (read.success && read.data.ok) {
        return true;
      }

      for (const one of people) {
        this.channelRefused.add(`${id}/${one}/${on ? "in" : "out"}`);
      }

      said.push(
        `Zulip did not ${on ? "put" : "take"} ${names(people)} ${
          on ? "in" : "out of"
        } ${place}${read.success && !read.data.ok ? `: ${read.data.error}` : "."}`,
      );
      return false;
    };

    // More than this many at once is a channel that was never the
    // project's own: they are not all put in the project unasked.
    if (toProject.length > channelPeopleUnasked) {
      said.push(
        `${place} has ${toProject.length} people who are not in ${project.title}: too many to put in the project by itself. Add those who belong in it by name.`,
      );
    } else {
      for (const one of toProject) {
        // eslint-disable-next-line no-await-in-loop
        const put = await this.service(
          "PUT",
          `/projects/${id}/members/${one}`,
          {role: "member"},
        );
        if (put.status === 200) {
          inProject.add(one);
        }
      }

      if (toProject.some((one) => inProject.has(one))) {
        said.push(
          `${names(toProject.filter((one) => inProject.has(one)))} ${
            toProject.length === 1 ? "is" : "are"
          } in ${place}, and now in ${project.title} too.`,
        );
      }
    }

    const fresh = toChannel.filter(
      (one) => !this.channelRefused.has(`${id}/${one}/in`),
    );
    if (fresh.length > 0 && (await inZulip(fresh, true))) {
      for (const one of fresh) {
        inChannel.add(one);
      }

      said.push(`${names(fresh)} put in ${place}.`);
    }

    if (outOfChannel.length > 0 && (await inZulip(outOfChannel, false))) {
      for (const one of outOfChannel) {
        inChannel.delete(one);
      }

      said.push(`${names(outOfChannel)} taken out of ${place}.`);
    }

    for (const one of outOfProject) {
      // eslint-disable-next-line no-await-in-loop
      const out = await this.service("PUT", `/projects/${id}/members/${one}`, {
        role: null,
      });
      if (out.status === 200) {
        inProject.delete(one);
        said.push(
          `${names([one])} left ${place} and is out of ${project.title} too.`,
        );
      }
    }

    // In both now; and whoever could not be taken out of the channel stays
    // known, so that they are not put back in the project.
    const now = [
      ...new Set([
        ...[...inChannel].filter((one) => inProject.has(one)),
        ...[...before].filter(
          (one) => inChannel.has(one) && !inProject.has(one),
        ),
      ]),
    ].toSorted((a, b) => a - b);
    if (
      JSON.stringify(now) !==
      JSON.stringify(project.channelPeople.toSorted((a, b) => a - b))
    ) {
      await this.enqueue(async () =>
        this.apply({type: "channel-people", id, people: now}),
      ).catch(() => undefined);
    }

    if (said.length > 0) {
      this.notify(said.join(" "));
      await this.syncShared();
      this.redrawWhenIdle();
    }
  }

  // ------------------------------------------- what follows from a meeting

  // Asks Muse's compose API something, through the Zulip page of the
  // organization, as the overlay's Ask Muse does. A status below 1 says
  // why it could not be asked.
  private async muse(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<{status: number; body: unknown}> {
    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        undefined,
        zulipScript(zulipMuse, {method, path, body: body ?? null}),
      );
    } catch {
      return {status: 0, body: undefined};
    }

    const read = z
      .object({status: z.number(), body: z.unknown()})
      .safeParse(said);
    return read.success ? read.data : {status: -2, body: undefined};
  }

  // Why Muse did not do what was asked, in words.
  private museRefusal(answer: {status: number; body: unknown}): string {
    // Muse's compose API says why in `error`; a relay in between in `detail`.
    const said = z
      .object({error: z.string().optional(), detail: z.string().optional()})
      .safeParse(answer.body);
    const why = said.success
      ? (said.data.error ?? said.data.detail)
      : undefined;
    switch (answer.status) {
      case -2: {
        return "open the organization in the Zulip tab and sign in there";
      }

      case -1: {
        return "the app is not signed in to the overlay service yet";
      }

      // Signed in, and Muse's service does not take the sign-in.
      case 401: {
        return museSignInRefused(overlayTestBuild !== undefined);
      }

      case 0: {
        return "Muse cannot be reached";
      }

      case 404:
      case 405: {
        return "Muse's service does not draft follow-ups yet";
      }

      default: {
        return why ?? `Muse refused (${answer.status})`;
      }
    }
  }

  // The name of whoever is at this computer, "" until Zulip has said.
  private myName(): string {
    return (
      this.library.people.find((one) => one.id === this.library.me)?.name ?? ""
    );
  }

  // The notes Muse is to read for a held meeting: those typed into the
  // page, or the notes of a meeting with a transcript, which must be the
  // version that is shared and was approved. Says what they are (`from`),
  // or why there are none (`problem`).
  private async followNotes(
    plan: SriPlan,
  ): Promise<{notes: string; from: string; problem: string}> {
    const source =
      this.followSource === ""
        ? (followSources(this.view(), plan)[0]?.id ?? "paste")
        : this.followSource;
    if (source === "paste") {
      const notes =
        this.main
          .querySelector<HTMLTextAreaElement>(".sri-follow-notes")
          ?.value.trim() ?? "";
      return {
        notes,
        from: "notes typed in by hand",
        problem:
          notes === ""
            ? "Type or paste the notes of the meeting into the box first."
            : "",
      };
    }

    const meeting =
      this.meetings?.state === "ready"
        ? this.meetings.meetings.find((one) => one.id === source)
        : undefined;
    try {
      const kept = await ipcRenderer.invoke("sri-meeting-notes", source);
      return {
        notes: kept.shared && kept.approved ? kept.summary.trim() : "",
        from: `the approved notes of ${meeting?.title ?? "the meeting"}`,
        problem:
          kept.shared && kept.approved
            ? ""
            : "The notes of that meeting are not approved yet. Approve its shared notes on the meeting's own page first, or paste notes here.",
      };
    } catch (error) {
      return {notes: "", from: "", problem: reason(error)};
    }
  }

  // Has Muse draft what follows from a held meeting, from notes a person
  // has reviewed: the cards are kept on the meeting, and nothing else
  // changes until one is said yes to.
  private async draftFollow(planId: string): Promise<void> {
    const plan = this.library.plans.find((one) => one.id === planId);
    if (!plan || this.followBusy !== "") {
      return;
    }

    const {notes, from, problem} = await this.followNotes(plan);
    if (problem !== "" || notes === "") {
      this.notify(problem === "" ? "Those notes are empty." : problem, true);
      return;
    }

    const began = Date.now();
    const waiting = (phase: string): void => {
      const seconds = Math.round((Date.now() - began) / 1000);
      this.followBusy = `${phase} (${Math.floor(seconds / 60)}:${String(
        seconds % 60,
      ).padStart(2, "0")}). This usually takes a minute or two.`;
      const line = this.main.querySelector(".sri-follow-busy");
      if (line) {
        line.textContent = this.followBusy;
      } else {
        this.redrawWhenIdle();
      }
    };

    waiting("Asking Muse");
    this.render();
    let problemNow = "";
    let proposals: unknown[] | undefined;
    try {
      let answer = await this.muse(
        "POST",
        "/follow-up",
        followRequest(this.library, plan, notes, toDay(new Date())),
      );
      let told = followAnswerSchema.safeParse(answer.body);
      if (answer.status === 202 && told.success && told.data.id) {
        // Taken: looked at again until it is done, as Ask Muse does.
        const {id} = told.data;
        for (
          let turn = 0;
          Date.now() - began < followLimit &&
          told.success &&
          ["queued", "running"].includes(told.data.status);
          turn++
        ) {
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => {
            setTimeout(resolve, followDelays[turn] ?? 10_000);
          });
          waiting("Muse is reading the notes");
          // eslint-disable-next-line no-await-in-loop
          answer = await this.muse("GET", `/requests/${id}`);
          told = followAnswerSchema.safeParse(answer.body);
          if (answer.status !== 200) {
            break;
          }
        }
      }

      if (answer.status !== 200 && answer.status !== 202) {
        problemNow = this.museRefusal(answer);
      } else if (!told.success) {
        problemNow = "Muse's answer could not be read";
      } else if (
        told.data.status === "failed" ||
        told.data.status === "expired"
      ) {
        problemNow = told.data.detail ?? "Muse could not draft it; ask again";
      } else if (told.data.status === "done") {
        proposals = told.data.cards ?? [];
      } else {
        problemNow = "Muse took too long; try again in a while";
      }
    } finally {
      this.followBusy = "";
    }

    const current = this.library.plans.find((one) => one.id === planId);
    if (proposals === undefined || !current) {
      this.render();
      this.notify(`Not drafted: ${problemNow}.`, true);
      return;
    }

    const cards = followCards(this.library, current, proposals, () =>
      crypto.randomUUID(),
    );
    if (cards.length === 0) {
      this.render();
      this.notify(
        "Muse found nothing in those notes to propose for this meeting.",
      );
      return;
    }

    // The notes typed in have been used: their box starts empty again.
    const typed =
      this.main.querySelector<HTMLTextAreaElement>(".sri-follow-notes");
    if (typed) {
      typed.value = "";
      this.drafts.delete(typed.dataset.draft ?? "");
    }

    await this.send(
      {
        type: "plan-follow",
        id: planId,
        follow: {by: this.myName(), from, cards},
      },
      `Muse proposes ${plural(cards.length, "thing")}. Nothing is changed until you say yes.`,
    );
  }

  private followCard(
    cardId: string,
  ): {plan: SriPlan; card: SriFollowCard} | undefined {
    const plan = this.library.plans.find((one) => one.id === this.planId);
    const card = plan?.follow?.cards.find((one) => one.id === cardId);
    return plan && card ? {plan, card} : undefined;
  }

  private decideCard(cardId: string, state: "proposed" | "rejected"): void {
    const found = this.followCard(cardId);
    if (found) {
      void this.send({
        type: "follow-card",
        id: found.plan.id,
        cardId,
        state,
        by: this.myName(),
      });
    }
  }

  // Says yes to a card, which does what it says. A summary is posted in
  // the meeting's thread first, by whoever is signed in to Zulip: labelled
  // as read where the person said yes to this card (`read`), as unread
  // where to all at once. Hands back why it was not done, "" if it was;
  // whoever asked says so.
  private async doCard(cardId: string, read: boolean): Promise<string> {
    const found = this.followCard(cardId);
    if (!found || found.card.state === "accepted") {
      return "That was decided already.";
    }

    const {plan, card} = found;
    if (
      card.text.trim() === "" &&
      card.kind !== "status" &&
      card.kind !== "charter"
    ) {
      return "There is nothing in it to say yes to: give it words with Edit first.";
    }

    // A summary is the meeting's record, kept on the meeting; a copy goes
    // into the thread the meeting was posted in, or else into the
    // project's meetings thread, under the meeting's name there.
    let made: string | undefined;
    const project = this.library.projects.find(
      (one) => one.id === plan.projectId,
    );
    const channel = zulipChannel(project?.channel ?? "");
    const own = zulipTopic(plan.thread);
    const topic =
      card.kind === "post" && channel && project
        ? (own ?? (await this.meetingsThread(project.id)))
        : undefined;
    // In the thread that holds every meeting of the project, the summary
    // says which meeting it is of.
    const shared =
      topic !== undefined &&
      (own === undefined || topic === zulipTopic(project?.meetings ?? ""));
    if (card.kind === "post" && channel && topic !== undefined) {
      let said: unknown;
      try {
        said = await this.hooks.inZulip(
          channel.origin,
          zulipScript(zulipPost, {
            channel: channel.id,
            topic,
            content: `${
              shared ? `**${plan.title}**: what it came to\n` : ""
            }${followPost(card.text, this.myName(), read)}`,
          }),
        );
      } catch {
        said = undefined;
      }

      const posted = zulipPostedSchema.safeParse(said);
      if (!posted.success || !posted.data.ok) {
        return `Not posted. ${
          posted.success && !posted.data.ok
            ? posted.data.error
            : "Open the organization in the Zulip tab and sign in there."
        }`;
      }

      made = zulipTopicLink(channel, topic, posted.data.id);
    }

    try {
      await this.enqueue(async () =>
        this.apply({
          type: "follow-accept",
          id: plan.id,
          cardId,
          by: this.myName(),
          ...(made !== undefined && {made}),
        }),
      );
    } catch (error) {
      return reason(error);
    }

    return "";
  }

  private async acceptCard(cardId: string): Promise<void> {
    const kind = this.followCard(cardId)?.card.kind;
    const why = await this.doCard(cardId, true);
    this.changed();
    this.notify(
      why === "" && kind ? `Done: ${followDone[kind]}.` : why,
      why !== "",
    );
  }

  // Says yes to every card that is still open, in their order, and says
  // how many were done and why any was not.
  private async acceptAllCards(): Promise<void> {
    const plan = this.library.plans.find((one) => one.id === this.planId);
    const open = (plan?.follow?.cards ?? []).filter(
      (card) => card.state === "proposed",
    );
    const not: string[] = [];
    for (const card of open) {
      // eslint-disable-next-line no-await-in-loop
      const why = await this.doCard(card.id, false);
      if (why !== "") {
        not.push(why);
      }
    }

    this.changed();
    const done = open.length - not.length;
    this.notify(
      not.length === 0
        ? `All ${plural(done, "proposal")} done.`
        : `${plural(done, "proposal")} done. ${[...new Set(not)].join(" ")}`,
      not.length > 0,
    );
  }

  // A card is changed before it is decided: its words, and for a to-do
  // whose it is, for a meeting its day and time.
  private followDialog(cardId: string): void {
    const found = this.followCard(cardId);
    if (!found || found.card.state === "accepted") {
      return;
    }

    const {plan, card} = found;
    const project = this.library.projects.find(
      (one) => one.id === plan.projectId,
    );
    const names = [
      ...new Set([
        ...(project?.members ?? []).flatMap(
          (one) =>
            this.library.people.find((person) => person.id === one.personId)
              ?.name ?? [],
        ),
        ...(card.owner === "" ? [] : [card.owner]),
      ]),
    ];
    if (card.kind === "charter") {
      this.showDialog({
        title: "Edit: sprint charter",
        submit: "Save",
        body: html`
          ${join(
            Object.entries(sriCharterParts).map(
              ([name, label]) =>
                html`<label class="sri-field"
                  >${label}
                  <textarea
                    class="sri-textarea"
                    name="${name}"
                    rows="2"
                    maxlength="3000"
                  ></textarea>
                </label>`,
            ),
          )}
          <label class="sri-field"
            >Day of the decision meeting
            <input class="sri-input" name="date" type="date"
          /></label>
        `,
        values: {...card.fields, date: card.date ?? ""},
        onSubmit: async (data) => {
          await this.apply({
            type: "follow-card",
            id: plan.id,
            cardId,
            fields: {
              object: field(data, "object"),
              hypothesis: field(data, "hypothesis"),
              success: field(data, "success"),
              deliverables: field(data, "deliverables"),
              criteria: field(data, "criteria"),
            },
            date: dayField(data, "date"),
          });
        },
      });
      return;
    }

    const short = card.kind === "todo" || card.kind === "meeting";
    this.showDialog({
      title: `Edit: ${sriFollowKinds[card.kind].toLowerCase()}`,
      submit: "Save",
      body: html`
        <label class="sri-field"
          >${card.kind === "meeting" ? "Its name" : "What it says"}
          ${
            short
              ? html`<input
                  class="sri-input"
                  name="text"
                  required
                  maxlength="240"
                  autofocus
                />`
              : html`<textarea
                  class="sri-textarea"
                  name="text"
                  rows="6"
                  required
                  maxlength="5000"
                  autofocus
                ></textarea>`
          }
        </label>
        ${
          card.kind === "todo"
            ? html`<label class="sri-field"
                >Whose it is to do
                <select class="sri-select" name="owner">
                  <option value="">Nobody's yet</option>
                  ${join(
                    names.map(
                      (name) => html`<option value="${name}">${name}</option>`,
                    ),
                  )}
                </select>
              </label>`
            : none
        }
        ${
          card.kind === "todo"
            ? html`<label class="sri-field"
                >To be done by <input class="sri-input" name="date" type="date"
              /></label>`
            : none
        }
        ${
          card.kind === "meeting"
            ? html`<div class="sri-field-pair">
                <label class="sri-field"
                  >Day <input class="sri-input" name="date" type="date"
                /></label>
                <label class="sri-field"
                  >Time <input class="sri-input" name="time" type="time"
                /></label>
              </div>`
            : none
        }
      `,
      values: {
        text: card.text,
        owner: card.owner,
        date: card.date ?? "",
        time: card.time ?? "",
      },
      onSubmit: async (data) => {
        const date = field(data, "date");
        const time = field(data, "time");
        await this.apply({
          type: "follow-card",
          id: plan.id,
          cardId,
          text: field(data, "text"),
          ...(card.kind === "todo" && {
            owner: field(data, "owner"),
            date: date === "" ? null : date,
          }),
          ...(card.kind === "meeting" && {
            date: date === "" ? null : date,
            time: date === "" || time === "" ? null : time,
          }),
        });
      },
    });
  }

  // Files chosen on a planned meeting's page become artifacts of its
  // project, and something to read before the meeting.
  private async uploadReading(): Promise<void> {
    const plan = this.library.plans.find((one) => one.id === this.planId);
    if (!plan) {
      return;
    }

    await this.run(async () => {
      const before = new Set(this.library.papers.map((one) => one.id));
      this.library = await ipcRenderer.invoke("sri-import", [], plan.projectId);
      const added = artifactsOf(this.library).filter(
        (one) => !before.has(one.id),
      );
      for (const paper of added) {
        // eslint-disable-next-line no-await-in-loop
        await this.apply({
          type: "plan-reading",
          id: plan.id,
          paperId: paper.id,
        });
      }

      this.changed();
      this.notify(
        added.length > 0
          ? `${plural(added.length, "artifact")} added, to read before the meeting.`
          : "",
      );
    });
  }

  // What is to be read before a meeting is put in Zulip, so that the
  // others can open it from the meeting's thread: each file once. Says
  // what could not be put there.
  private async sendReading(planId: string, origin: string): Promise<string> {
    const plan = this.library.plans.find((one) => one.id === planId);
    const kept: string[] = [];
    let large = false;
    for (const one of plan?.reading ?? []) {
      if (one.paperId === null || one.url !== "") {
        continue;
      }

      // eslint-disable-next-line no-await-in-loop
      const file = await ipcRenderer
        .invoke("sri-paper-data", one.paperId, readingLimit)
        .catch(() => undefined);
      let said: unknown;
      try {
        said =
          file === undefined
            ? undefined
            : // eslint-disable-next-line no-await-in-loop
              await this.hooks.inZulip(origin, zulipScript(zulipUpload, file));
      } catch {
        said = undefined;
      }

      const put = z
        .object({ok: z.literal(true), url: z.url({protocol: /^https$/v})})
        .safeParse(said);
      if (put.success) {
        // eslint-disable-next-line no-await-in-loop
        await this.enqueue(async () =>
          this.apply({
            type: "plan-reading-url",
            id: planId,
            readingId: one.id,
            url: put.data.url,
          }),
        ).catch(() => undefined);
      } else {
        kept.push(one.title);
        large ||=
          (this.library.papers.find((paper) => paper.id === one.paperId)
            ?.size ?? 0) > readingLimit;
      }
    }

    return kept.length === 0
      ? ""
      : ` Not put in Zulip, so only on this computer: ${kept.join(", ")}.${
          large ? " A file over 20 MB stays here." : ""
        }`;
  }

  // Who is in the Zulip channel of a planned meeting's project is asked of
  // Zulip when its page opens, so that they can be suggested for it.
  private async loadChannelMembers(planId: string): Promise<void> {
    const plan = this.library.plans.find((one) => one.id === planId);
    const project = this.library.projects.find(
      (one) => one.id === plan?.projectId,
    );
    const channel = zulipChannel(project?.channel ?? "");
    this.channelMembers = undefined;
    if (!channel) {
      return;
    }

    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        channel.origin,
        zulipScript(zulipChannelMembers, channel.id),
      );
    } catch {
      return;
    }

    const read = z
      .object({members: z.array(z.number().int().positive())})
      .safeParse(said);
    if (read.success && this.planId === planId) {
      this.channelMembers = new Set(read.data.members);
      if (this.page === "plan") {
        this.redrawWhenIdle();
      }
    }
  }

  // Does one thing a change brings with it outside the library, as this
  // person, from their own Zulip.
  private async doEffect(effect: Effect): Promise<void> {
    switch (effect.what) {
      case "meetings-thread": {
        await this.meetingsThread(effect.about);
        break;
      }

      case "topic-thread": {
        await this.topicThread(effect.about);
        break;
      }

      // A meeting's event is made where the person lets the app act for
      // their agents, as when an agent asks for it outright.
      case "calendar": {
        if (this.library.agents.act) {
          await this.planEvent(effect.about, "send");
        }

        break;
      }

      // The reminder of a memo and the note that proposals are ready are
      // due by the clock: the minute's tick does them (remindMemos,
      // announceDrafts).
      case "memo-reminder":
      case "proposals-ready": {
        break;
      }
    }
  }

  // What was left owed for this person, by a change their agent made while
  // no app of theirs was open, is done now that one is: each once for as
  // long as the app runs, since what stood in the way an hour ago (no
  // channel, no sign-in to Google) is tried again at the next start and
  // not every quarter of a minute.
  private async doOwed(): Promise<void> {
    for (const owed of owedFor(this.library, new Date())) {
      if (!this.owedTried.has(owed.id)) {
        this.owedTried.add(owed.id);
        // eslint-disable-next-line no-await-in-loop
        await this.doEffect(owed);
      }
    }
  }

  // The conversation of a project's channel that its meetings are posted
  // in, by its name: the one the project names, or, where it names none,
  // one that is made now ("Meetings") and noted on the project. Undefined
  // where the project has no channel or Zulip cannot be asked.
  private async meetingsThread(projectId: string): Promise<string | undefined> {
    const project = this.library.projects.find((one) => one.id === projectId);
    const channel = zulipChannel(project?.channel ?? "");
    if (!project || !channel) {
      return undefined;
    }

    const named = zulipTopic(project.meetings);
    if (named !== undefined) {
      return named;
    }

    // Asked for again while it is being made, it is the one being made:
    // nothing is posted twice, and nothing goes elsewhere meanwhile.
    const making = this.threadsMaking.get(projectId);
    if (making) {
      return making;
    }

    const made = this.makeMeetingsThread(project, channel);
    this.threadsMaking.set(projectId, made);
    try {
      return await made;
    } finally {
      this.threadsMaking.delete(projectId);
    }
  }

  private async makeMeetingsThread(
    project: SriProject,
    channel: NonNullable<ReturnType<typeof zulipChannel>>,
  ): Promise<string | undefined> {
    const effect = {what: "meetings-thread" as const, about: project.id};
    const post = effectPost(this.library, effect, new Date());
    if (post?.to !== "channel") {
      return undefined;
    }

    try {
      const said = await this.hooks.inZulip(
        channel.origin,
        zulipScript(zulipPost, {
          channel: channel.id,
          topic: post.topic,
          content: post.content,
        }),
      );
      const posted = zulipPostedSchema.safeParse(said);
      if (!posted.success || !posted.data.ok) {
        return undefined;
      }

      const done = effectDone(this.library, effect, post, posted.data.id);
      if (done) {
        await this.enqueue(async () => this.apply(done)).catch(() => undefined);
      }

      this.redrawWhenIdle();
      return post.topic;
    } catch {
      return undefined;
    }
  }

  // A topic is a conversation in Zulip: one that names none gets one made
  // for it in its project's channel, named after it, by whoever is signed
  // in. Without a project, a channel or a Zulip tab it stays as it is.
  private async topicThread(questionId: string, say = false): Promise<void> {
    const question = this.library.questions.find(
      (one) => one.id === questionId,
    );
    const project = this.library.projects.find(
      (one) => one.id === question?.projectId,
    );
    const channel = zulipChannel(project?.channel ?? "");
    if (!question || question.threads.length > 0 || !project || !channel) {
      if (say) {
        this.notify(
          question && question.threads.length === 0
            ? "A topic's thread is made in its project's Zulip channel: give the topic a project that has one."
            : "",
          true,
        );
      }

      return;
    }

    const effect = {what: "topic-thread" as const, about: questionId};
    const post = effectPost(this.library, effect, new Date());
    if (post?.to !== "channel") {
      return;
    }

    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        channel.origin,
        zulipScript(zulipPost, {
          channel: channel.id,
          topic: post.topic,
          content: post.content,
        }),
      );
    } catch {
      said = undefined;
    }

    const posted = zulipPostedSchema.safeParse(said);
    if (!posted.success || !posted.data.ok) {
      if (say) {
        this.notify(
          `No thread made. ${
            posted.success && !posted.data.ok
              ? posted.data.error
              : "Open the organization in the Zulip tab and sign in there."
          }`,
          true,
        );
      }

      return;
    }

    const save = effectDone(this.library, effect, post, posted.data.id);
    if (save) {
      if (say) {
        await this.send(
          save,
          `Its thread is made in ${threadLabel(project.channel)}.`,
        );
      } else {
        // Made by itself after the topic was added: what the page said of
        // that (or of the sprint's meetings) stays to be read.
        await this.enqueue(async () => this.apply(save)).catch(() => undefined);
        this.redrawWhenIdle();
      }
    }
  }

  // What someone is in a project: its manager, its scientific lead, a
  // member or an observer. Who manages a project that is on the service
  // is the service's to say.
  private async setSeat(personId: string, seat: string): Promise<void> {
    const project = this.project();
    const member = project?.members.find((one) => one.personId === personId);
    if (!project || !member) {
      return;
    }

    const role = seat === "manager" ? "owner" : "member";
    // A project has one manager, always. Whoever is that stays that until
    // someone else is appointed, which makes the one before a member.
    // (A project from before this held, with several managers, is brought
    // to one by making all but one of them something else.)
    if (
      member.role === "owner" &&
      role !== "owner" &&
      project.members.every((one) => one === member || one.role !== "owner")
    ) {
      this.render();
      this.notify(sriOneManager, true);
      return;
    }

    if (member.role !== role) {
      const before = project.members.filter(
        (one) => one.role === "owner" && one.personId !== personId,
      );
      if (project.shared) {
        if (!(await this.shareMember(project.id, personId, role))) {
          this.render();
          return;
        }

        // The manager before, last of all: the service lets go of a
        // project's manager only once it has another.
        for (const one of before) {
          // eslint-disable-next-line no-await-in-loop
          await this.shareMember(project.id, one.personId, "member");
        }

        // Said, so that a refusal from before does not stay to be read.
        if (role === "owner") {
          this.notify(
            `${
              this.library.people.find((one) => one.id === personId)?.name ??
              "They"
            } is the project's manager now.`,
          );
        }
      } else {
        await this.quietly({
          type: "member-role",
          id: project.id,
          personId,
          role,
        });
      }
    }

    // What they are beside that, where it is another thing than before.
    // Nothing is said of it: what the change of role said, or what the
    // comparison with the channel's people said after it, stays to be read.
    const as = seat === "lead" || seat === "observer" ? seat : "";
    const now = this.library.projects
      .find((one) => one.id === project.id)
      ?.members.find((one) => one.personId === personId);
    if (now && now.as !== as && (now.role !== "owner" || now.as !== "")) {
      try {
        await this.enqueue(async () =>
          this.apply({type: "member-as", id: project.id, personId, as}),
        );
      } catch (error) {
        this.notify(reason(error), true);
      }
    }

    this.changed();
  }

  // Lays out a sprint's meetings for a project, in two steps: how long it
  // runs, when it starts and what it is about; then a kick-off, a
  // checkpoint for each week between and a round-off, each with its day
  // and time to change, and more of each for whoever opens it. Nothing is
  // made until the second step is done.
  private sprintDialog(projectId: string): void {
    const project = this.library.projects.find((one) => one.id === projectId);
    if (!project) {
      return;
    }

    type First = {
      weeks: number;
      date: string;
      time: string;
      minutes: number;
      title: string;
      deliverables: string;
      topics: string[];
      channel: string;
      link: string;
    };
    let first: First | undefined;
    const start = toDay(addDays(new Date(), 7));
    const one = this.showDialog({
      title: `Plan sprint meetings: ${project.title} (1 of 2)`,
      submit: "Next",
      body: html`
        <div class="sri-field-pair">
          <label class="sri-field"
            >How many weeks
            <input
              class="sri-input"
              name="weeks"
              type="number"
              min="2"
              max="26"
              required
          /></label>
          <label class="sri-field"
            >Minutes a meeting
            <input
              class="sri-input"
              name="minutes"
              type="number"
              min="5"
              max="1440"
              step="5"
              required
          /></label>
        </div>
        <div class="sri-field-pair">
          <label class="sri-field"
            >The first meeting is on
            <input
              class="sri-input"
              name="date"
              type="date"
              max="9999-12-31"
              required
          /></label>
          <label class="sri-field"
            >At <input class="sri-input" name="time" type="time" required
          /></label>
        </div>
        <label class="sri-field"
          >Topic: what the meetings are called
          <input class="sri-input" name="title" maxlength="240" required
        /></label>
        <label class="sri-field"
          >Objectives and deliverables of the sprint
          <textarea
            class="sri-textarea"
            name="deliverables"
            rows="2"
            maxlength="5000"
          ></textarea>
        </label>
        ${
          project.channel === ""
            ? html`<p class="sri-dialog-note">
                The project has no Zulip channel yet, so its meetings are posted
                nowhere: give it one with Edit on its page.
              </p>`
            : html`<p class="sri-dialog-note">
                ${channelName(this.view(), project.channel, true)}: the meetings
                are posted in its meetings thread.
              </p>`
        }
      `,
      values: {
        weeks: "4",
        minutes: "60",
        date: start,
        time: "15:00",
        title: `${project.title}: sprint sync`.slice(0, 240),
        deliverables: "",
      },
      onSubmit: async (data) => {
        const weeks = Math.round(Number(field(data, "weeks")));
        const date = dayField(data, "date");
        const time = field(data, "time");
        if (!(weeks >= 2 && weeks <= 26) || date === null) {
          throw new Error(
            "Say how many weeks, from 2 to 26, and the first day.",
          );
        }

        first = {
          weeks,
          date,
          time: /^\d{2}:\d{2}$/v.test(time) ? time : "15:00",
          minutes: Number(field(data, "minutes")),
          title: field(data, "title"),
          deliverables: field(data, "deliverables"),
          topics: [],
          channel: "",
          link: "",
        };
      },
    });
    one.addEventListener("close", () => {
      if (first !== undefined) {
        this.sprintProposal(projectId, first);
      }
    });
  }

  // The second step: the meetings as they would be made.
  private sprintProposal(
    projectId: string,
    first: {
      weeks: number;
      date: string;
      time: string;
      minutes: number;
      title: string;
      deliverables: string;
      topics: string[];
      channel: string;
      link: string;
    },
  ): void {
    const project = this.library.projects.find((item) => item.id === projectId);
    if (!project) {
      return;
    }

    const [year, month, date] = first.date.split("-").map(Number);
    const meetings = Array.from({length: first.weeks}, (_, at) => ({
      type:
        at === 0
          ? ("kickoff" as const)
          : at === first.weeks - 1
            ? ("roundoff" as const)
            : ("checkpoint" as const),
      date: toDay(addDays(new Date(year!, month! - 1, date, 12), at * 7)),
    }));
    let done = false;
    let invite: {id: string; series: boolean} | undefined;
    // One meeting of the proposal. Each has a number of its own for its
    // boxes' names, since meetings are added and taken out while the
    // dialog is open; the order on the page is the order they are made in.
    const row = (key: number, type: SriPlanType): Html =>
      html`<div class="sri-sprint-meeting" data-at="${key}">
        <div class="sri-sprint-row">
          <span class="sri-sprint-type">${sriPlanTypes[type]}</span>
          <input
            class="sri-input"
            name="date-${key}"
            type="date"
            max="9999-12-31"
            required
            aria-label="Day of the meeting"
          />
          <input
            class="sri-input"
            name="time-${key}"
            type="time"
            aria-label="Time of the meeting"
          />
          <button
            type="button"
            class="sri-link sri-danger sri-sprint-drop"
            data-drop
            title="Take this meeting out of the sprint"
            aria-label="Take this meeting out of the sprint"
          >
            ×
          </button>
        </div>
        <details class="sri-sprint-more">
          <summary>More of this meeting</summary>
          <label class="sri-field"
            >Its name
            <input
              class="sri-input"
              name="title-${key}"
              maxlength="240"
              required
          /></label>
          <div class="sri-field-pair">
            <label class="sri-field"
              >Type
              <select class="sri-select" name="type-${key}">
                ${choices(sriPlanTypes, type)}
              </select>
            </label>
            <label class="sri-field"
              >Minutes
              <input
                class="sri-input"
                name="minutes-${key}"
                type="number"
                min="5"
                max="1440"
                step="5"
                required
            /></label>
          </div>
          <label class="sri-field"
            >Objectives and deliverables
            <textarea
              class="sri-textarea"
              name="objectives-${key}"
              rows="2"
              maxlength="5000"
            ></textarea>
          </label>
        </details>
      </div>`;
    const two = this.showDialog({
      title: `Plan sprint meetings: ${project.title} (2 of 2)`,
      submit: `Plan ${plural(first.weeks, "meeting")}`,
      body: html`
        <p class="sri-dialog-note">
          A kick-off, ${plural(first.weeks - 2, "checkpoint")} and a round-off,
          a week apart. Change any day or time, take a meeting out with × or add
          one with +; open a meeting to say more of it, or leave it for later.
        </p>
        <div class="sri-field-pair">
          <label class="sri-field"
            >Time zone of these times
            <input
              class="sri-input"
              name="zone"
              list="sri-sprint-zones"
              maxlength="60"
              required
            />
            <datalist id="sri-sprint-zones">
              ${join(
                this.zoneChoices(projectId).map(
                  ([zone, label]) =>
                    html`<option value="${zone}">${label}</option>`,
                ),
              )}
            </datalist>
          </label>
          <label class="sri-field"
            >Where: a room, or nothing for a call
            <input class="sri-input" name="place" maxlength="200"
          /></label>
        </div>
        <div class="sri-sprint-meetings">
          ${join(meetings.map((meeting, at) => row(at, meeting.type)))}
        </div>
        <button
          type="button"
          class="sri-link sri-sprint-add"
          data-add
          title="One more checkpoint, a week after the last: before the round-off, which moves a week on"
        >
          + Add a meeting
        </button>
        <fieldset class="sri-fieldset sri-sprint-after">
          <legend class="sri-legend">Once they are planned</legend>
          <label class="sri-check"
            ><input type="radio" name="after" value="google" />
            <span
              >Accept and send Google Calendar invitations: the meetings go into
              your calendar as one event that repeats, with a Meet link, and
              Google emails the people of the project who have a Google account
              linked.</span
            ></label
          >
          <label class="sri-check"
            ><input type="radio" name="after" value="keep" checked />
            <span
              >Accept and keep only in ${workspaceName}: nobody is invited. Any
              of them can be put in Google Calendar from its own page
              later.</span
            ></label
          >
        </fieldset>
      `,
      values: {
        zone: localZone(),
        place: "",
        ...Object.fromEntries(
          meetings.flatMap((meeting, at) => [
            [`date-${at}`, meeting.date],
            [`time-${at}`, first.time],
            [`title-${at}`, first.title],
            [`type-${at}`, meeting.type],
            [`minutes-${at}`, String(first.minutes)],
            [`objectives-${at}`, first.deliverables],
          ]),
        ),
      },
      onSubmit: async (data) => {
        const zone = field(data, "zone");
        if (!isZone(zone)) {
          throw new Error(
            "That is not a time zone this computer knows. Choose one of those offered, or type one like Europe/Amsterdam.",
          );
        }

        // The meetings as they stand on the page now, in its order.
        const laid = [
          ...two.querySelectorAll<HTMLElement>(".sri-sprint-meeting"),
        ].map((one, at) => {
          const key = one.dataset.at ?? "";
          const day = dayField(data, `date-${key}`);
          const time = field(data, `time-${key}`);
          const title = field(data, `title-${key}`);
          if (day === null || title === "") {
            throw new Error(`Meeting ${at + 1} needs a day and a name.`);
          }

          return {
            date: day,
            time: /^\d{2}:\d{2}$/v.test(time) ? time : null,
            minutes: Number(field(data, `minutes-${key}`)) || first.minutes,
            planType:
              (Object.keys(sriPlanTypes) as SriPlanType[]).find(
                (type) => type === field(data, `type-${key}`),
              ) ?? "checkpoint",
            title,
            objectives: field(data, `objectives-${key}`),
          };
        });
        if (laid.length === 0) {
          throw new Error("A sprint has at least one meeting.");
        }

        // Its channel, where one is linked; one that is to be made is made
        // once this dialog is shut, since it asks for its folder.
        if (first.channel === "link") {
          const current =
            this.library.projects.find((item) => item.id === projectId) ??
            project;
          await this.apply({
            type: "save-project",
            id: projectId,
            title: current.title,
            description: current.description,
            notes: this.takeNotes(projectId) ?? current.notes,
            tasks: current.tasks,
            channel: first.link,
          });
        }

        for (const text of first.topics) {
          // eslint-disable-next-line no-await-in-loop
          await this.apply({
            type: "ask",
            text: text.slice(0, 240),
            detail: "",
            projectId,
            askedBy: "",
            threads: [],
            askedOn: null,
          });
        }

        await this.apply({
          type: "plan-sprint",
          projectId,
          title: first.title,
          zone,
          place: field(data, "place"),
          objectives: first.deliverables,
          meetings: laid,
        });
        this.leave();
        this.projectId = projectId;
        this.page = "project";
        done = true;
        // With invitations, once the dialog is shut: the first of them is
        // what the calendar is asked about, for all of them.
        invite =
          field(data, "after") === "google"
            ? {
                id: this.library.plans.at(-laid.length)?.id ?? "",
                series: laid.length > 1,
              }
            : undefined;
        this.notify(
          `${plural(laid.length, "meeting")} planned for ${project.title}${
            first.topics.length === 0
              ? ""
              : `, and ${plural(first.topics.length, "topic")} opened`
          }.`,
        );
      },
    });
    // Meetings are taken out and added while the dialog is open: those
    // left move up, each says which of the sprint it now is, and the
    // button says how many will be made.
    const list = two.querySelector<HTMLElement>(".sri-sprint-meetings")!;
    const rows = (): HTMLElement[] => [
      ...list.querySelectorAll<HTMLElement>(".sri-sprint-meeting"),
    ];
    const box = <Box extends HTMLElement>(
      one: HTMLElement,
      name: string,
    ): Box | null =>
      one.querySelector<Box>(`[name="${name}-${one.dataset.at}"]`);
    const renumber = (): void => {
      const all = rows();
      for (const [at, one] of all.entries()) {
        const type = (Object.keys(sriPlanTypes) as SriPlanType[]).find(
          (each) => each === box<HTMLSelectElement>(one, "type")?.value,
        );
        one.querySelector(".sri-sprint-type")!.textContent =
          `${at + 1}. ${sriPlanTypes[type ?? "checkpoint"]}`;
        const drop = one.querySelector<HTMLElement>("[data-drop]");
        if (drop) {
          drop.hidden = all.length === 1;
        }
      }

      const submit = two.querySelector<HTMLElement>('[type="submit"]');
      if (submit) {
        submit.textContent = `Plan ${plural(all.length, "meeting")}`;
      }
    };

    let next = meetings.length;
    const weekAfter = (day: string): string => {
      const [y, m, d] = day.split("-").map(Number);
      return /^\d{4}-\d{2}-\d{2}$/v.test(day)
        ? toDay(addDays(new Date(y!, m! - 1, d, 12), 7))
        : "";
    };

    list.addEventListener("click", (event) => {
      const drop =
        event.target instanceof Element
          ? event.target.closest("[data-drop]")
          : null;
      if (drop && rows().length > 1) {
        drop.closest(".sri-sprint-meeting")?.remove();
        renumber();
      }
    });
    list.addEventListener("change", renumber);
    two.querySelector("[data-add]")?.addEventListener("click", () => {
      // A series has at most 52 meetings.
      if (rows().length >= 52) {
        return;
      }

      const last = rows().at(-1);
      const made = document.createElement("div");
      made.innerHTML = row(next, "checkpoint").html;
      next += 1;
      const one = made.firstElementChild as HTMLElement;
      // As long, called the same and at the same time as the last one; a
      // week after it, or in its place where that is the round-off, which
      // then moves a week on.
      const closes =
        last !== undefined &&
        box<HTMLSelectElement>(last, "type")?.value === "roundoff";
      if (closes) {
        last.before(one);
      } else {
        list.append(one);
      }

      const from =
        last === undefined
          ? ""
          : (box<HTMLInputElement>(last, "date")?.value ?? "");
      box<HTMLInputElement>(one, "date")!.value = closes
        ? from
        : weekAfter(from);
      if (closes && last) {
        box<HTMLInputElement>(last, "date")!.value = weekAfter(from);
      }

      box<HTMLInputElement>(one, "time")!.value =
        (last && box<HTMLInputElement>(last, "time")?.value) ?? first.time;
      box<HTMLInputElement>(one, "title")!.value = first.title;
      box<HTMLInputElement>(one, "minutes")!.value = String(first.minutes);
      box<HTMLTextAreaElement>(one, "objectives")!.value = first.deliverables;
      renumber();
    });
    renumber();
    two.addEventListener("close", () => {
      if (done && invite && invite.id !== "") {
        void this.planEvent(invite.id, invite.series ? "send-series" : "send");
      }

      if (done && first.channel === "make") {
        void this.createChannel(projectId).then(async () =>
          this.meetingsThread(projectId),
        );
      }
    });
  }

  // Posts a planned meeting, as it stands, as a thread in its project's
  // Zulip channel, under the name of whoever is signed in to Zulip: a new
  // thread the first time, the same one after that.
  private async postPlan(id: string): Promise<void> {
    const plan = this.library.plans.find((item) => item.id === id);
    const project = this.library.projects.find(
      (item) => item.id === plan?.projectId,
    );
    if (!plan || !project) {
      return;
    }

    // An observer posts nothing for the project: said before anything goes
    // to Zulip, where the library would refuse to note that it went.
    if (
      project.members.some(
        (member) =>
          member.personId === this.library.me && member.as === "observer",
      )
    ) {
      this.notify(
        `You are an observer of ${project.title}: an observer reads a project and changes nothing in it.`,
        true,
      );
      return;
    }

    const channel = zulipChannel(project.channel);
    if (!channel) {
      this.notify(
        project.channel === ""
          ? "The project has no Zulip channel yet. Give it one with Edit on the project's page."
          : "The project's Zulip channel is not a link to a channel.",
        true,
      );
      return;
    }

    // Every meeting of a project is posted in the project's one meetings
    // thread, which is made now if there is none; one that was posted
    // before the project had such a thread stays where it is.
    const topic =
      zulipTopic(plan.thread) ??
      (await this.meetingsThread(project.id)) ??
      planTopic(this.library, plan);
    // What is to be read goes into Zulip first, so that the thread links
    // to it.
    const kept = await this.sendReading(id, channel.origin);
    let said: unknown;
    try {
      said = await this.hooks.inZulip(
        channel.origin,
        zulipScript(zulipPost, {
          channel: channel.id,
          topic,
          // Named first, since the thread holds every meeting.
          content: `**${plan.title}**\n${planMarkdown(
            this.library,
            this.library.plans.find((item) => item.id === id) ?? plan,
          )}`,
        }),
      );
    } catch {
      said = {ok: false, error: "Zulip could not be asked."};
    }

    if (said === undefined) {
      this.notify(
        "No Zulip tab is open on that organization, so nothing was posted.",
        true,
      );
      return;
    }

    const posted = zulipPostedSchema.safeParse(said);
    if (!posted.success || !posted.data.ok) {
      this.notify(
        `Not posted. ${posted.success && !posted.data.ok ? posted.data.error : ""}`.trim(),
        true,
      );
      return;
    }

    await this.send(
      {
        type: "plan-thread",
        id,
        thread: zulipTopicLink(channel, topic, posted.data.id),
      },
      `Posted in ${threadLabel(zulipTopicLink(channel, topic))}.${kept}`,
    );
  }

  private questionDialog(id: string): void {
    const question = this.library.questions.find((item) => item.id === id);
    if (!question) {
      return;
    }

    this.showDialog({
      title: "Edit topic",
      submit: "Save",
      body: html`
        <label class="sri-field"
          >Title <input class="sri-input" name="text" required maxlength="500"
        /></label>
        <label class="sri-field"
          >Statement
          <textarea
            class="sri-textarea"
            name="detail"
            maxlength="5000"
            rows="6"
            placeholder="The question, posed so that an answer can be checked against it"
          ></textarea>
        </label>
        <label class="sri-field"
          >Zulip threads it came out of, one link per line
          <textarea
            class="sri-textarea"
            name="threads"
            rows="2"
            placeholder="https://…zulipchat.com/#narrow/channel/…/topic/…"
          ></textarea>
        </label>
        <div class="sri-field" data-pick-into="threads">
          Or find one, by its channel: it is added to the lines above
          ${threadPick(this.view(), "foundThread")}
        </div>
        <div class="sri-field-pair">
          <label class="sri-field"
            >Asked by <input class="sri-input" name="askedBy" maxlength="120"
          /></label>
          <label class="sri-field"
            >Asked on
            <input
              class="sri-input"
              name="askedOn"
              type="date"
              max="9999-12-31"
          /></label>
        </div>
        <label class="sri-field"
          >Project
          <select class="sri-select" name="projectId">
            ${this.projectOptions()}
          </select>
        </label>
      `,
      values: {
        text: question.text,
        detail: question.detail,
        threads: question.threads.join("\n"),
        askedBy: question.askedBy,
        askedOn: askedDay(question) ?? "",
        projectId: question.projectId ?? "",
      },
      onSubmit: async (data) => {
        const projectId = field(data, "projectId");
        const typed = field(data, "threads");
        const threads = parseThreads(typed);
        if (threads.length !== typed.split(/\s+/v).filter(Boolean).length) {
          throw new Error("Each Zulip thread must be a link starting https://");
        }

        await this.apply({
          type: "save-question",
          id,
          text: field(data, "text"),
          detail: field(data, "detail"),
          projectId: projectId === "" ? null : projectId,
          askedBy: field(data, "askedBy"),
          threads,
          askedOn: dayField(data, "askedOn"),
        });
      },
    });
  }

  // Edits the answer `id`, or with no id posts a new one to `questionId`.
  private answerDialog(id: string | undefined, questionId = ""): void {
    const answer = this.library.answers.find((item) => item.id === id);
    const question = this.library.questions.find(
      (item) => item.id === (answer?.questionId ?? questionId),
    );
    if (!question) {
      return;
    }

    const dialog = this.showDialog({
      title: answer ? "Edit answer" : "Post an answer",
      submit: answer ? "Save" : "Post",
      body: html`
        <label class="sri-field"
          >Title <input class="sri-input" name="title" maxlength="240"
        /></label>
        <label class="sri-field"
          >Answer
          <textarea
            class="sri-textarea"
            name="text"
            required
            maxlength="20000"
            rows="7"
          ></textarea>
        </label>
        <label class="sri-field"
          >Key points, one to a line, such as “Covered: …”, “Missing: …”,
          “Method: …”
          <textarea
            class="sri-textarea"
            name="summary"
            maxlength="5000"
            rows="4"
          ></textarea>
        </label>
        <div class="sri-field-pair">
          <label class="sri-field"
            >Answered by
            <select class="sri-select" name="from">
              ${choices({...sriDestinations, self: "Written here"})}
            </select>
          </label>
          <label class="sri-field"
            >Verdict
            <select class="sri-select" name="verdict">
              <option value="">No verdict</option>
              ${choices(sriVerdicts)}
            </select>
          </label>
        </div>
        <label class="sri-field sri-field-day"
          >Answered on
          <input
            class="sri-input"
            name="answeredOn"
            type="date"
            max="9999-12-31"
        /></label>
        <div class="sri-field">
          File that holds it in full
          <div class="sri-attach">
            <span class="sri-attach-name"></span>
            <button type="button" class="sri-button sri-small" data-attach>
              Attach a file…
            </button>
            <button type="button" class="sri-link" data-detach>
              Remove it
            </button>
          </div>
          <input type="hidden" name="paperId" />
        </div>
      `,
      // A new answer is, unless said otherwise, from whoever got the
      // question.
      values: {
        title: answer?.title ?? "",
        text: answer?.text ?? "",
        summary: answer?.summary ?? "",
        from: answer?.from ?? question.sentTo ?? "self",
        verdict: answer?.verdict ?? "",
        paperId: answer?.paperId ?? "",
        // A new answer is taken to be given today, until another day is said.
        answeredOn: answer
          ? (answeredDay(answer, question) ?? "")
          : toDay(new Date()),
      },
      onSubmit: async (data) => {
        const paperId = field(data, "paperId");
        const written = {
          text: field(data, "text"),
          paperId: paperId === "" ? null : paperId,
          title: field(data, "title"),
          summary: field(data, "summary"),
          ...answerSource(data),
          answeredOn: dayField(data, "answeredOn"),
        };
        await this.apply(
          answer
            ? {type: "save-answer", id: answer.id, ...written}
            : {type: "answer", questionId: question.id, ...written},
        );
      },
    });
    // The answer's own file. One attached here is copied into the library
    // at once and becomes the answer's when the answer is saved; it is no
    // artifact, before or after.
    const input = dialog.querySelector<HTMLInputElement>('[name="paperId"]')!;
    const detach = dialog.querySelector<HTMLElement>("[data-detach]")!;
    const show = (): void => {
      const paper = this.library.papers.find((item) => item.id === input.value);
      dialog.querySelector(".sri-attach-name")!.textContent =
        paper?.title ?? "No file";
      detach.hidden = paper === undefined;
    };

    dialog.querySelector("[data-attach]")!.addEventListener("click", () => {
      const before = new Set(this.library.papers.map((item) => item.id));
      void this.enqueue(async () => {
        this.library = await ipcRenderer.invoke("sri-import", [], null, true);
      })
        .then(() => {
          const added = this.library.papers.find(
            (item) => !before.has(item.id),
          );
          if (added) {
            input.value = added.id;
            show();
          }
        })
        .catch((error: unknown) => {
          dialog.querySelector(".sri-dialog-error")!.textContent =
            reason(error);
        });
    });
    detach.addEventListener("click", () => {
      input.value = "";
      show();
    });
    show();
  }

  // Open questions go out in a bundle: pick them and who gets them, copy
  // the bundle as text to send it by whatever road it travels, and mark
  // them sent. Nothing is sent from here.
  private bundleDialog(): void {
    const view = this.view();
    const open = this.library.questions.filter(
      (item) => questionState(view, item) === "open",
    );
    if (open.length === 0) {
      this.notify("There are no open topics to bundle.");
      return;
    }

    const dialog = this.showDialog({
      title: "Bundle open topics",
      submit: "Mark as sent",
      body: html`
        <p class="sri-dialog-note">
          Copy the bundle to send it; SRI itself sends nothing. Marking the
          topics as sent moves them to Sent until an answer is posted.
        </p>
        <label class="sri-field"
          >Send to
          <select class="sri-select" name="to">
            ${choices(sriDestinations)}
          </select>
        </label>
        <ul class="sri-picks">
          ${join(
            open.map(
              (question) =>
                html`<li>
                  <label class="sri-pick">
                    <input
                      class="sri-step-box"
                      type="checkbox"
                      name="question"
                      value="${question.id}"
                      checked
                    />
                    <span>${question.text}</span>
                  </label>
                </li>`,
            ),
          )}
        </ul>
        <button type="button" class="sri-link sri-copy">
          Copy the bundle as text
        </button>
      `,
      values: {},
      onSubmit: async (data) => {
        const ids = data.getAll("question").map(String);
        if (ids.length === 0) {
          throw new Error("Choose at least one topic.");
        }

        await this.apply({
          type: "send-questions",
          ids,
          to: field(data, "to") === "swarm" ? "swarm" : "anthropic",
        });
        this.filter = "sent";
      },
    });
    const copy = dialog.querySelector<HTMLElement>(".sri-copy")!;
    copy.addEventListener("click", () => {
      const data = new FormData(dialog.querySelector("form")!);
      const ids = new Set(data.getAll("question").map(String));
      ipcRenderer.send(
        "copy-text",
        bundleText(
          open.filter((question) => ids.has(question.id)),
          field(data, "to") === "swarm" ? "swarm" : "anthropic",
        ),
      );
      copy.textContent = `Copied ${plural(ids.size, "topic")}`;
    });
  }

  // A new event, or one whose name, days or place are changed. What else
  // there is to say about it is typed on its page.
  private eventDialog(event?: SriEvent): void {
    this.showDialog({
      title: event ? "Edit event" : "New event",
      submit: event ? "Save" : "Add event",
      body: html`
        <label class="sri-field"
          >Name
          <input
            class="sri-input"
            name="label"
            required
            maxlength="80"
            placeholder="Group retreat"
            autofocus
        /></label>
        <div class="sri-field-pair">
          <label class="sri-field"
            >Starts <input class="sri-input" name="date" type="date" required
          /></label>
          <label class="sri-field"
            >Ends, if it runs over several days
            <input class="sri-input" name="end" type="date"
          /></label>
        </div>
        <label class="sri-field"
          >Where
          <input
            class="sri-input"
            name="place"
            maxlength="200"
            placeholder="A place, or a link to a call"
        /></label>
      `,
      values: {
        label: event?.label ?? "",
        date: event?.date ?? "",
        end: event?.end ?? "",
        place: event?.place ?? "",
      },
      onSubmit: async (data) => {
        const date = field(data, "date");
        const end = field(data, "end");
        if (end !== "" && end < date) {
          throw new Error("The event must end on or after the day it starts.");
        }

        await this.apply({
          type: "save-event",
          id: event?.id ?? null,
          label: field(data, "label"),
          date,
          end: end === "" || end === date ? null : end,
          place: field(data, "place"),
          detail:
            this.library.events.find((item) => item.id === event?.id)?.detail ??
            "",
        });
        if (!event) {
          this.leave();
          this.eventId = this.library.events.at(-1)!.id;
          this.page = "event";
        }
      },
    });
  }

  // ---------------------------------------------- what the top bar uses

  // Asks Zulip who is in the organization and who is signed in, so that
  // people are chosen among its accounts: now and then, not at every look.
  // The page is not drawn afresh for it, which could take the caret out of
  // what is being typed; the next drawing has them.
  private async syncPeople(): Promise<void> {
    if (Date.now() - this.peopleAsked < 10 * 60_000) {
      return;
    }

    this.peopleAsked = Date.now();
    let said: unknown;
    try {
      said = await this.hooks.inZulip(undefined, zulipScript(zulipPeople));
    } catch {
      said = undefined;
    }

    const read = zulipPeopleSchema.safeParse(said);
    if (!read.success || read.data.people.length === 0) {
      // No Zulip page to ask, or nobody signed in there: asked again at
      // the next look.
      this.peopleAsked = 0;
      return;
    }

    await this.enqueue(async () =>
      this.apply({type: "sync-people", ...read.data}),
    ).catch(() => undefined);
  }

  get calendar(): {schedule: SriSchedule | null; events: SriEvent[]} {
    return {schedule: this.library.schedule, events: this.library.events};
  }

  // SRI is the library of whoever is signed in to Zulip. Zulip is asked
  // who that is; when it is someone else than before, or nobody, the main
  // process is told, the library is theirs from then on, and nothing of
  // the page as it was looked at before stays. True if that changed.
  private async whoIsSignedIn(): Promise<boolean> {
    let said: unknown;
    try {
      said = await this.hooks.inZulip(undefined, zulipScript(zulipMe));
    } catch {
      return false;
    }

    const read = z
      .union([
        z.object({id: z.number().int().positive()}),
        z.object({signedOut: z.literal(true)}),
      ])
      .safeParse(said);
    if (!read.success) {
      // No Zulip page, or it could not say: as it was.
      return false;
    }

    const who = "id" in read.data ? read.data.id : null;
    if (who === this.account) {
      return false;
    }

    const first = this.account === undefined;
    await this.enqueue(async () => ipcRenderer.invoke("sri-account", who));
    this.account = who;
    if (!first) {
      // Another person's library, or none: nothing of the last one's.
      await this.flush().catch(() => undefined);
      this.page = "home";
      this.trail.length = 0;
      this.projectId = undefined;
      this.questionId = undefined;
      this.planId = undefined;
      this.eventId = undefined;
      this.reader = undefined;
      this.expanded.clear();
      this.inProjects.clear();
      this.ofPeople.clear();
      this.drafts.clear();
      this.peopleAsked = 0;
      this.shareState = "";
      this.root.querySelector("dialog")?.remove();
    }

    return true;
  }

  async load(): Promise<void> {
    await this.whoIsSignedIn();
    await this.run(async () => {
      this.library = await ipcRenderer.invoke("sri-read");
      // An empty library may mean that what the person made is filed under
      // another account on this computer: the overview then says so.
      this.otherLibraries = libraryIsEmpty(this.library)
        ? await ipcRenderer.invoke("sri-other-libraries").catch(() => [])
        : [];
      this.changed();
    });
    void this.loadColors();
    void this.syncPeople();
    void this.syncShared();
  }

  // Puts the caret in the command line; `open` also lists what it offers.
  focusCommand(open = false): void {
    this.command.focus();
    this.command.select();
    if (open) {
      this.renderCommands();
    }
  }

  // Sends anything typed but not yet saved; called before leaving SRI.
  async flush(): Promise<void> {
    await this.flushNotes();
  }

  // A project in the making from a Zulip channel, shown to be looked over
  // before it is made. A channel that a project is linked to already
  // leads to that project instead.
  draftProject(draft: SriProjectDraft): void {
    const channel = zulipChannel(draft.channel);
    const linked = this.library.projects.find((project) => {
      const its = zulipChannel(project.channel);
      return (
        channel !== undefined &&
        its !== undefined &&
        its.id === channel.id &&
        its.origin === channel.origin
      );
    });
    if (linked) {
      this.navigate("project", linked.id);
      this.notify("This channel has a project already: this one.");
      return;
    }

    this.navigate("projects");
    this.projectDialog(undefined, draft);
  }

  // A question in the making from a Zulip message, shown to be looked over
  // before it is added. Muse's wording, when it comes under the same name,
  // replaces only what has not been changed meanwhile.
  draftQuestion(draft: SriQuestionDraft): void {
    const open = this.drafting;
    if (open?.id === draft.draft && open.dialog.isConnected) {
      const form = open.dialog.querySelector("form")!;
      if (draft.muse === "done") {
        for (const name of ["text", "detail", "askedBy"] as const) {
          const control = form.elements.namedItem(name);
          if (
            (control instanceof HTMLInputElement ||
              control instanceof HTMLTextAreaElement) &&
            control.value === open.given[name]
          ) {
            control.value = draft[name];
          }
        }
      }

      open.dialog.querySelector(".sri-draft-note")!.textContent =
        draftNotes[draft.muse];
      return;
    }

    // Wording for a dialog that was closed meanwhile is of no use.
    if (draft.muse === "done" || draft.muse === "failed") {
      return;
    }

    this.navigate("questions");
    const dialog = this.showDialog({
      title: "Topic from a Zulip message",
      submit: "Add topic",
      body: html`
        <p class="sri-draft-note" role="status">${draftNotes[draft.muse]}</p>
        <label class="sri-field"
          >What it becomes
          <select class="sri-select" name="as">
            <option value="topic">A topic, with this thread as its own</option>
            <option value="link">
              Only a relevant thread of the project chosen below
            </option>
          </select>
        </label>
        <label class="sri-field"
          >Title <input class="sri-input" name="text" required maxlength="500"
        /></label>
        <label class="sri-field"
          >Statement
          <textarea
            class="sri-textarea"
            name="detail"
            maxlength="5000"
            rows="8"
            placeholder="The question, posed so that an answer can be checked against it"
          ></textarea>
        </label>
        <label class="sri-field"
          >The Zulip message it came out of
          <input class="sri-input" name="thread" readonly
        /></label>
        <div class="sri-field-pair">
          <label class="sri-field"
            >Asked by <input class="sri-input" name="askedBy" maxlength="120"
          /></label>
          <label class="sri-field"
            >Asked on
            <input
              class="sri-input"
              name="askedOn"
              type="date"
              max="9999-12-31"
          /></label>
        </div>
        <label class="sri-field"
          >In which project
          <select class="sri-select" name="projectId">
            ${this.projectOptions()}
          </select>
        </label>
      `,
      // Asked on the day the message was posted, where Zulip said it.
      values: {
        text: draft.text,
        detail: draft.detail,
        thread: draft.thread,
        askedBy: draft.askedBy,
        askedOn: draft.askedOn ?? toDay(new Date()),
        as: "topic",
        // The project whose Zulip channel the message is in, if one is
        // linked to that channel.
        projectId:
          this.library.projects.find((project) => {
            const linked = zulipChannel(project.channel);
            const from = zulipChannel(draft.thread);
            return (
              linked !== undefined &&
              from !== undefined &&
              linked.id === from.id &&
              linked.origin === from.origin
            );
          })?.id ?? "",
      },
      onSubmit: async (data) => {
        const projectId = field(data, "projectId");
        // Only linked: the thread goes on the project's list of relevant
        // threads under the title given, and no topic is made.
        if (field(data, "as") === "link") {
          const project = this.library.projects.find(
            (one) => one.id === projectId,
          );
          if (!project) {
            throw new Error("Choose the project the thread is relevant to.");
          }

          await this.apply({
            type: "project-link",
            id: project.id,
            url: draft.thread,
            // A link's name is shorter than a topic's may be.
            title: field(data, "text").slice(0, 240),
          });
          this.navigate("project", project.id);
          this.notify(`Linked to ${project.title} as a relevant thread.`);
          return;
        }

        await this.apply({
          type: "ask",
          text: field(data, "text"),
          detail: field(data, "detail"),
          projectId: projectId === "" ? null : projectId,
          askedBy: field(data, "askedBy"),
          threads: parseThreads(draft.thread),
          askedOn: dayField(data, "askedOn"),
        });
        this.showNewQuestions();
        this.notify("Topic added.");
      },
    });
    this.drafting = {
      id: draft.draft,
      dialog,
      given: {text: draft.text, detail: draft.detail, askedBy: draft.askedBy},
    };
  }

  // Opens the bar that finds words on the page; with it open, "next" and
  // "previous" go from match to match. True if that did anything.
  find(step: "open" | "next" | "previous" = "open"): boolean {
    if (step === "open") {
      // Words in a folded part of a meeting's notes are found too.
      this.unfoldNotes();
      this.finder.show();
    } else if (this.finder.open) {
      this.finder.step(step === "next" ? 1 : -1);
    }

    return this.finder.open;
  }

  endFind(): void {
    this.finder.hide();
  }

  // What the page an artifact is read in found.
  found(matches: number, at: number): void {
    this.finder.found(matches, at);
  }

  dismissEvent(id: string): void {
    void this.send({type: "dismiss-event", id});
  }

  // Shows an event's page.
  showEvent(id: string): void {
    this.navigate("event", id);
  }

  editSprint(): void {
    const sprint = this.library.schedule?.sprint;
    this.showDialog({
      title: "Sprint",
      submit: "Save",
      body: html`
        <p class="sri-dialog-note">
          Shown in the bar across the top of the window. There is a sprint a
          month: leave the name empty and the bar counts down to the end of the
          month. Give one of your own here and it is counted down to until it is
          over.
        </p>
        <label class="sri-field"
          >Name, as it reads in “days left until the end of …”
          <input
            class="sri-input"
            name="sprintLabel"
            maxlength="80"
            placeholder="the sprint"
        /></label>
        <div class="sri-field-pair">
          <label class="sri-field"
            >Starts <input class="sri-input" name="sprintStart" type="date"
          /></label>
          <label class="sri-field"
            >Ends <input class="sri-input" name="sprintEnd" type="date"
          /></label>
        </div>
      `,
      values: {
        sprintLabel: sprint?.label ?? "",
        sprintStart: sprint?.start ?? "",
        sprintEnd: sprint?.end ?? "",
      },
      onSubmit: async (data) => {
        const sprintLabel = field(data, "sprintLabel");
        const start = field(data, "sprintStart");
        const end = field(data, "sprintEnd");
        if (sprintLabel !== "" && (start === "" || end === "")) {
          throw new Error("Give the sprint a start and an end date.");
        }

        if (sprintLabel !== "" && start > end) {
          throw new Error("The sprint must end on or after the day it starts.");
        }

        await this.apply({
          type: "save-sprint",
          sprint: sprintLabel === "" ? null : {label: sprintLabel, start, end},
        });
      },
    });
  }
}

// Adds the bar across the top of the window (the Zulip / SRI switch, the
// event notice and the sprint's timebar) and the SRI page itself. SRI is
// drawn over the Zulip side, which is made inert meanwhile but never taken
// out of the layout: a web view that loses its box may load its page again.
export function mountSri(
  openThread: (url: string) => Promise<boolean> = async () => false,
  inZulip: InZulip = async () => undefined,
): void {
  const content = document.querySelector("#content")!;
  const bar = document.createElement("header");
  bar.className = "app-bar";
  bar.innerHTML = html`
    <nav class="app-tabs" aria-label="Workspace">
      <button class="app-tab" data-workspace="zulip" aria-pressed="true">
        Zulip
      </button>
      <button class="app-tab" data-workspace="sri" aria-pressed="false">
        ${workspaceName}
      </button>
    </nav>
    <div class="app-status"></div>
  `.html;
  const status = bar.querySelector<HTMLElement>(".app-status")!;
  const root = document.createElement("section");
  root.id = "sri";
  root.className = "sri";
  root.hidden = true;
  root.setAttribute("aria-label", `${workspaceName}: the research workspace`);

  // The nearest event whose notice was not closed, and the sprint.
  const drawStatus = ({
    schedule,
    events,
  }: {
    schedule: SriSchedule | null;
    events: SriEvent[];
  }): void => {
    const today = toDay(new Date());
    const next = upcomingEvents(events, today).find((item) => !item.dismissed);
    const event = eventText(next, today);
    const sprint = sprintStatus(schedule, today);
    status.innerHTML = html`
      ${
        next === undefined || event === undefined
          ? none
          : html`<div class="app-notice" role="status">
              <button
                class="app-notice-text"
                data-bar="event"
                data-id="${next.id}"
                title="Show what is known about it"
              >
                ${event}
              </button>
              <button
                class="app-notice-close"
                data-bar="dismiss"
                data-id="${next.id}"
                aria-label="Dismiss this notice"
                title="Dismiss"
              >
                ×
              </button>
            </div>`
      }
      <button class="app-sprint" data-bar="sprint" title="Edit the sprint">
        <span class="app-sprint-track"
          ><span
            class="app-sprint-fill"
            style="width: ${Math.round(sprint.done * 100)}%"
          ></span
        ></span>
        <span class="app-sprint-text">${sprint.text}</span>
      </button>
    `.html;
  };

  document.body.prepend(bar);
  document.body.append(root);
  let showing = false; // SRI is the side on screen
  const workspace = new SriWorkspace(root, {
    onChange() {
      drawStatus(workspace.calendar);
    },
    // A conversation is shown on the Zulip side, so go there with it.
    async openThread(url) {
      const shown = await openThread(url);
      if (shown) {
        show(false);
      }

      return shown;
    },
    inZulip,
  });

  function show(sri: boolean): void {
    showing = sri;
    if (!sri) {
      void workspace.flush();
      workspace.endFind();
    }

    document.body.classList.toggle("sri-active", sri);
    content.toggleAttribute("inert", sri);
    root.hidden = !sri;
    for (const tab of bar.querySelectorAll<HTMLElement>(".app-tab")) {
      tab.setAttribute(
        "aria-pressed",
        String((tab.dataset.workspace === "sri") === sri),
      );
    }

    if (sri) {
      void workspace.load();
      workspace.focusCommand();
    }
  }

  bar.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const tab = event.target.closest<HTMLElement>("[data-workspace]");
    const action = event.target.closest<HTMLElement>("[data-bar]");
    if (tab) {
      show(tab.dataset.workspace === "sri");
    } else if (action?.dataset.bar === "dismiss") {
      workspace.dismissEvent(action.dataset.id ?? "");
    } else if (action?.dataset.bar === "event") {
      show(true);
      workspace.showEvent(action.dataset.id ?? "");
    } else if (action) {
      show(true);
      workspace.editSprint();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (!showing || !(event.metaKey || event.ctrlKey) || event.altKey) {
      return;
    }

    const key = event.key.toLowerCase();
    if (key === "k") {
      event.preventDefault();
      workspace.focusCommand(true);
    } else if (key === "f") {
      // Finding on the page, as in a browser.
      event.preventDefault();
      workspace.find();
    } else if (
      key === "g" &&
      workspace.find(event.shiftKey ? "previous" : "next")
    ) {
      event.preventDefault();
    }
  });
  // The same keys pressed inside an artifact's own page arrive this way.
  ipcRenderer.on("sri-find", (_event, step) => {
    if (showing) {
      workspace.find(step);
    }
  });
  ipcRenderer.on("sri-found", (_event, matches, at) => {
    workspace.found(matches, at);
  });
  // "→ SRI question" on a Zulip message: SRI comes up with the question
  // to look over. Muse's wording follows without changing sides.
  ipcRenderer.on("sri-draft-project", (_event, draft) => {
    show(true);
    workspace.draftProject(draft);
  });
  ipcRenderer.on("sri-draft-question", (_event, draft) => {
    if (draft.muse === "none" || draft.muse === "asked") {
      show(true);
    }

    workspace.draftQuestion(draft);
  });
  // The countdowns are in days; redraw them when the window is looked at
  // again, which covers a window left open overnight.
  const view = document.defaultView;
  if (view) {
    view.addEventListener("focus", () => {
      drawStatus(workspace.calendar);
    });
  }

  void workspace.load();
}
