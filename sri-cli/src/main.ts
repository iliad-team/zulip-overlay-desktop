// sri: a person's SRI (Central Command) from a command line, for an agent (a
// Claude) that works for them without being at their computer, and without
// their app being open.
//
// How it fits together:
// - The tool keeps a library of its own, in SRI_HOME, with the app's own
//   store (`SriStore`) and brings it up to date with the overlay service
//   with the app's own round (`shareRound`, `SriShare`), on the agent's
//   side of it. So what it reads is what the app reads, and what it sends
//   is brought together with what others wrote as the app does it.
// - Every change is one of the app's actions (`sriActionSchema`), run by
//   the app's store on that library and sent with the next round. The list
//   of actions, their fields and what each is for is read out of the app's
//   code (catalogue.ts); nothing about an action is written down here.
// - What the library does not keep on the service (a file, a meeting that
//   was held, the calendar) is the person's app's to do: the tool leaves a
//   request for it, and the app answers when it is open.
//
// `sri-cli/sri.mjs` is this, built into one file (`node --run
// build-sri-cli`); tests/sri-cli-actions.test.mjs fails where that file is
// older than what it is built from.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {pathToFileURL} from "node:url";

import {z} from "zod";

import {
  followCards,
  followProposalSchema,
  followRequest,
} from "../../app/common/sri-follow.ts";
import {
  type Effect,
  dueNow,
  effectAfter,
  effectDone,
  effectPost,
  effectProject,
  effectsOf,
  memoReminders,
  planEventOf,
  unownedProposals,
} from "../../app/common/sri-due.ts";
import {
  type ServiceAsk,
  managerOnService,
  memberOnService,
  shareRound,
} from "../../app/common/sri-round.ts";
import {
  agentRequestSchema,
  heldApprovals,
  merge3,
  sharedDocs,
  spaceDocs,
} from "../../app/common/sri-share.ts";
import {
  type SriAction,
  type SriLibrary,
  type SriPlan,
  sriApprovals,
  emptyLibrary,
  memoDue,
  paperProjects,
  personNamed,
  planMarkdown,
  planTimes,
  seriesNeighbours,
  sprintCharter,
  sriLibrarySchema,
  sriOneManager,
  throughAgent,
  toDay,
  upcomingEvents,
  workspaceName,
  zulipTopicLink,
} from "../../app/common/sri.ts";
import {SriShare} from "../../app/main/sri-share.ts";
import {SriStore} from "../../app/main/sri-store.ts";

import {
  actionNamed,
  actionWords,
  actions,
  blankOf,
  checked,
  typedAction,
  withIds,
} from "./catalogue.ts";
import {
  type Answer,
  type Environ,
  Fail,
  type Transport,
  defaultService,
  transport,
} from "./service.ts";
import {
  type Thing,
  brief,
  differences,
  indexOf,
  isUuid,
  kindSaid,
  kindWord,
  lines,
  naming,
  pick,
  plural,
  quote,
  short,
} from "./show.ts";

export {Fail, transport} from "./service.ts";
export {actions} from "./catalogue.ts";

// Actions that are not an agent's to run, and why. Everything else in the
// app's list is run here, or by the person's app where only it can.
export const notForAgents: Record<string, string> = {
  agents:
    "What agents may see and have done is the person's own to say, in the app under Agents.",
  "agents-keep":
    "It is the app's own note of which projects it keeps on the service for agents.",
  "sync-people":
    "The tool does it itself at every command, from the people the service lists.",
  "channel-people":
    "It is the app's note of who is in a Zulip channel, which only the app can read.",
  "visit-project":
    "It notes when the person last opened a project on their own computer.",
  // The reminder of a checkpoint's memo is the app's alone, of whoever the
  // meeting is: it goes only where the project's Zulip channel is private,
  // which only the app can ask Zulip, and it waits in Zulip as scheduled
  // messages from that person's own account. So are the app's two notes
  // of it.
  "plan-reminded":
    "It is the app's own note that it has reminded a meeting's people of the memo. That reminder is sent by the app of the person whose meeting it is, or by Zulip for it, and by nobody else: writing the note would only stop it.",
  "plan-scheduled":
    "It is the app's own note of which reminders of a memo wait in Zulip as scheduled messages. Only the app of the person whose meeting it is schedules them, from that person's own account, and takes them back.",
};

// Fields of an action that the tool writes itself and takes from nobody.
const writtenByTool: Record<string, string> = {
  by: "not yours to say. The tool writes the person's name and that the change was made through you.",
};

// Actions that only the person's app can carry out, because what they
// change is kept on the person's computer and not on the service: the tool
// asks the app (`do` and `args` of the request it leaves). Any other action
// that turns out to change nothing the service keeps is asked of the app
// the same way, as "act".
export const appDoes: Record<
  string,
  (action: SriAction) => {do: string; args: Record<string, unknown>}
> = {
  // The app takes the person out of the project on the service first, so
  // that it does not come back; the others keep it.
  "delete-project": (action) => ({
    do: "delete-project",
    args: {project: "id" in action ? action.id : ""},
  }),
  // An artifact's file is on the person's computer: deleting it there,
  // and putting it on a meeting to read (which shares it in the meeting's
  // project, file and all), are for the app that has the file.
  "delete-paper": (action) => ({do: "act", args: {action}}),
  "plan-reading": (action) => ({do: "act", args: {action}}),
};

const guide = `sri: a person's SRI (Central Command in the Iliad app) from a command line.

You work in it for the person who signed you in: their projects with notes,
to-dos, topics and answers, their planned meetings, events and sprint. Their
app need not be open. Everyone in a project sees a change in their app
within a quarter of a minute, marked as made through you.

Start
  sri login                 begins the sign-in; sri help login says how it goes
  sri whoami                who you work for, and what you may see and do
  sri projects              their projects
  sri show THING            a project with what is in it, or any one thing
                            whole: a topic, a meeting, a to-do, an answer...
  sri list KIND [--project PROJECT]
                            topics, meetings, todos, answers, events,
                            artifacts, people, projects
  sri coming                meetings, events and to-dos that are ahead
  sri notes PROJECT         a project's notes
  sri library --json        everything, as the app keeps it

Change
  sri actions               every change there is, one line each
  sri actions TYPE          one of them: what it does and its fields
  sri act TYPE --field value ...
                            makes that change. This is the same list of
                            actions the app's own buttons use, read out of
                            the app's code, so it is never behind the app.
  sri notes append PROJECT TEXT      (or @FILE, or - for standard input)
  sri notes replace PROJECT --old TEXT --new TEXT
  sri notes set PROJECT TEXT

A THING or a field that takes an id is said by its id, the first characters
of its id, its name, or a part of its name that only it has; "me" is the
person. --json after any command gives its answer as JSON.

Keeping track
  sri changes               what others changed since you last asked
  sri log                   what you changed
  sri restore N             puts back what change N of the log removed

After a meeting (sri help follow-up)
  sri meeting waiting | context MEETING | propose MEETING FILE
  sri meeting missing-memos

Posts, reminders and the calendar (sri help due)
  sri due                   what is owed or due outside the library, and
                            does what it can of it (a memo's reminder is
                            the person's app's alone: it is only listed)
  sri posts PROJECT         what the bot posted for the person there
  sri meeting event MEETING the event to make of a meeting in the calendar

Votes (sri help votes)
  sri vote topic|message MESSAGE up|down|none
  sri scores --topics MESSAGE,... --messages MESSAGE,...
  sri top [--kind topic|message] [--days N]
  sri votes                 the person's votes that an agent cast

What only the person's app can do (sri help app)
  sri app ...               the calendar, a post in Zulip, files, meetings
                            that were held
  sri file list | get ARTIFACT [--out FILE] | put FILE
  sri held [MEETING] [--transcript]

Also: sri people [PART OF A NAME], sri agents, sri logout, sri help TOPIC
(login, act, follow-up, due, votes, app, everything).`;

const details: Record<string, string> = {
  login: `sri login [--name NAME] [--service URL]
sri login --finish [--wait SECONDS]

Signing in takes the person's consent. "sri login" prints a sentence; the
person sends it, exactly as printed, as a direct message to the overlay's
bot in Zulip. Then "sri login --finish" completes it (it waits up to 90
seconds for the bot to have the sentence; --wait says how long). The sign-in
lasts 90 days or until the person ends it in the app, under Agents.
--name is what your changes are marked with ("Claude on <this machine>" if
you do not say). You see the projects the person is in. Whether you also see
what is in no project (events, the sprint, topics outside projects,
artifacts, meetings that were held) and whether their app acts for you is
theirs to switch on, in the app under Agents; sri whoami says how it stands.`,
  act: `sri actions [TYPE] [--json]
sri act TYPE [--field value ...] [--json JSON] [--file FILE] [--wait SECONDS]

"sri actions" lists every change the app can make, "sri actions TYPE" one
of them with its fields. The list is read out of the app's own code.

"sri act TYPE" makes the change. Each field is said as --field value:
  - a field that takes an id takes the id, its first characters, the name
    of the thing, or "me" for the person;
  - true/false, numbers and null are said as such; --field alone is true;
  - a list or an object is said as JSON; a list of words also with commas;
  - @FILE as a value is the text of that file, - the text of standard input.
--json '{"field": ...}' or --file FILE gives fields as one JSON object
instead, or as well.
A field the action needs and you leave out is nothing or empty where it may
be and the action makes something new ("sri act ask --text T --projectId P"
needs no --detail), and otherwise is taken from the thing as it
stands, where the thing has it: "sri act save-plan --id MEETING --title T"
changes the title and leaves day, time and length as they are. "by", where
an action has it, is written by the tool: the person's name, and that it
was done through you.
The tool brings the library up to date, makes the change with the app's own
code, and sends it; it then says what changed, with the id of what was
made. If someone else changed the same thing meanwhile the two are brought
together as the app does it.
A change to something that is kept only on the person's computer is left
as a request for their app, which does it when it is open (sri help app);
--wait SECONDS waits for its answer.
What the app refuses the person it refuses you, since it is the app's own
code that makes the change: in a project the person only observes nothing
is changed, and a project has one manager (appointing someone makes
whoever was manager a member). A project the person is taken out of, or
that is deleted on the service, is gone from here at your next command,
and the tool says so.
Where the app, after a change a person makes in it, also opens a thread in
Zulip (for a project's first meeting, for a new topic), the same happens
for yours: the overlay's bot posts it, marked as for the person and through
you, and the tool says so. Where the bot cannot (it is not in a private
channel, say), the tool says that too and notes it on the project as owed
(sri help due). Nothing is skipped without a word.`,
  due: `sri due [--list]
sri meeting event MEETING [--look]

Some of what the app does is outside the library: it opens the thread a
project's meetings are posted in, opens a topic's own thread, says in a
meeting's thread that proposals are ready, and puts a meeting in Google
Calendar. With the person's app closed, the first three are posted by the
overlay's bot, under a first line of the bot's own: "For NAME, via their
Claude (YOUR NAME)." A topic's thread is named after the topic's first 60
characters. A post you bring about by a
change is made at once; what is due by the clock (the note about
proposals, for the meetings the person owns) is made by "sri due",
which is worth running whenever you work and on a schedule. It also lists,
apart, the meetings nobody owns that have proposals nobody has decided:
nothing is posted for those, since the note is the owner's, so tell the
person.
The person is told of every post made for them: a post in a channel
mentions them in its first line. "sri posts PROJECT" lists what
the bot posted for the person in a project (where and when, not the text).
What could not be done is kept on its project as owed, with why and since
when (sri show PROJECT lists it under "owed"). "sri due" tries each again,
and the person's app does it when it is next open. --list only lists.
"sri act owed-drop" takes off something that is not wanted after all.
The reminder that a checkpoint's memo is due is not yours, and not the
bot's: it is the app's alone, of the person whose meeting it is. That app
puts it in Zulip ahead of time, as direct messages scheduled from the
person's own account, and Zulip sends them a day before the meeting whether
or not any app is open; where none was scheduled, that app sends it when it
is open. It goes only to the people of a project whose Zulip channel is
private, which only the app can tell. The tool never sends it, never
schedules it and never notes it as owed. "sri due" lists, apart, the
person's own checkpoints whose memo is due and not written, with whether
reminders wait in Zulip; "sri meeting missing-memos" lists such checkpoints
whoever owns them. What you can do about one is write the memo (sri act
plan-memo) if you have what it takes, or tell the person.
The calendar is different: no bot can make an event in the person's own
calendar. "sri meeting event MEETING" gives the exact event to make (name,
description, start, end, who is invited) and notes it as owed (--look only
shows it). If you can
reach the person's Google Calendar yourself (a connector), make the event
there and link it with the "sri act plan-attach" line it prints; then it
is owed no more. If you cannot, leave it: the person's app makes it when
it is next open, where they let it act for agents (sri whoami says
whether they do; the tool says so each time). "sri app calendar" asks the
app for the same outright and is refused where it does not act for agents;
it is also how an event that exists is cancelled.`,
  votes: `sri vote topic|message MESSAGE up|down|none
sri scores [--topics MESSAGE,...] [--messages MESSAGE,...]
sri top [--kind topic|message] [--stream CHANNEL-NUMBER] [--days N] [--limit N]

The overlay lets each person vote a topic or a message in a public channel
up or down, once. You cast, change and withdraw the person's own vote: it
is their one vote, never a second, and it is recorded as cast through you.
A MESSAGE is its number in Zulip or a link to it (ending in /near/NUMBER);
a topic is voted on by its first message. "scores" gives the sum of votes
and the person's own vote for each; "top" the highest-scored. A vote on
the person's own message or topic is not counted, and the service says so.
Vote as the person told you to, or would: it stands as theirs. A person's
agents together cast, change or withdraw at most 50 votes in 24 hours for
them; the service refuses more and says the count. "sri votes" lists the
person's votes that an agent cast; they see the same list in the app, under
Agents, and can withdraw each there.`,
  "follow-up": `sri meeting waiting [PROJECT] [--unowned] [--all]
sri meeting context MEETING
sri meeting propose MEETING FILE [--check] [--replace] [--not-held]
sri meeting missing-memos [PROJECT]

After a meeting took place, what follows from it is proposed and a person
decides: you put cards on the meeting, each one thing that would change, and
in the app someone in the meeting says yes or no to each. Yes does what the
card says; until then nothing but the cards has changed.

"waiting" lists the meetings that wait for it: those the person owns whose
start has passed, or that are marked held, and that have no cards yet.
--unowned adds meetings that are nobody's; --all those that have cards.

"context" gives what to hold the transcript against, as the app itself
would send it to a drafter: the meeting with its people and agenda, the
commitments of the meeting before it, the project's other open to-dos, the
people who can be named, the project's topics ("questions") with their ids,
the sprint's charter, the next meeting's day, and the cards already there.

"propose" puts cards on the meeting. FILE is JSON ("-": standard input):
  {"from": "the transcript of 12 January", "cards": [ CARD, ... ]}
A CARD is one of the app's proposals; "sri meeting propose --form" prints
their exact form. In short:
  {"kind": "outcome", "question": ID, "text": T}    agreed on an agenda topic
  {"kind": "todo", "text": T, "owner": NAME or "", "due": DAY or null}
  {"kind": "status", "step": ID, "status": "done"|"risk"|"renegotiated"|"open",
   "text": T, "due": DAY or null}                   where a to-do stands
  {"kind": "decision", "text": T}
  {"kind": "answer", "question": ID, "text": T}     an answer to a topic
  {"kind": "meeting", "title": T, "date": DAY or null, "time": "HH:MM" or null,
   "questions": [ID, ...], "people": [{"name": NAME, "role": T}, ...]}
  {"kind": "charter", "object": T, "hypothesis": T, "success": T,
   "deliverables": T, "criteria": T, "decisionDay": DAY or null}
  {"kind": "post", "text": T}                       the summary for the thread
Each may have "source": a few words of your own on what it rests on.
The whole file is checked first; if one card is wrong nothing is put on the
meeting, and the tool names the card and says why (a day that is not one,
someone who is not among the people "context" gives, a topic or to-do that
is not the project's). --check does only that, and prints the cards as the
app would keep them. Cards nobody has decided yet are in the way: the tool
refuses unless you say --replace. The meeting is marked as held unless
--not-held.
You do not carry out what you propose, and you do not post in Zulip.
Saying yes to a card (sri act follow-accept) and approving a charter are the
person's own: the tool refuses them unless the person has let agents say
yes for them (sri whoami says). No is said with follow-card.

"missing-memos" lists the checkpoints whose memo is due and not written.`,
  app: `sri app list | show ID
sri app DO [--key value ...] [--about TEXT] [--wait SECONDS]
sri file list | get ARTIFACT [--out FILE] | put FILE
sri held [MEETING] [--transcript]

Some things only the person's app can do, because they are on the person's
computer or under their own sign-in to Google or Zulip. Where the person
allows it ("Let them act through this app", under Agents), you leave a
request and their app carries it out when it is open, with the code of the
button a person would press, and writes back how it went.
  sri app calendar --meeting MEETING --what send|cancel
      a planned meeting into Google Calendar (or its invitation brought up
      to date), or its event cancelled. Cancelling deletes the event in the
      calendar and tells everyone invited, so the tool asks for it only for
      an event the app itself made: one that was linked to is the person's
      to cancel. No action of the tool deletes a calendar event. A meeting
      that is in the calendar is deleted (sri act delete-plan) once its
      event was cancelled this way, or with --events keep, which leaves
      the event in Google Calendar as it is, for those invited.
  sri app post-meeting --meeting MEETING
      the meeting posted as a thread in its project's Zulip channel
  sri app delete-project --project PROJECT
  sri app add-artifact --upload ID --fileName NAME [--title T] [--project P]
      [--answer ANSWER]    a file you put on the service ("sri file put")
      taken in as an artifact, or as an answer's file
  sri app held --meeting ID --what WHAT ...   a held meeting marked, its
      notes changed, a research meeting's shared notes reviewed. Approving
      those notes and publishing them (approve, drive, collection) are the
      person's own yes: refused unless they let agents say yes for them.
  sri app act --action JSON        any action, run by the app
"sri app list" shows what was asked and how each went; --wait SECONDS waits
for the answer. sri whoami says when the app was last seen.

"sri file" reads the files of the person's artifacts. An artifact in a
project is shared with the people of that project, and its file is kept on
the service for them once an app that has it has run: those you list and
fetch like the project itself. The artifacts that are in no project, and
"sri file put", take the person letting agents see everything; "sri held" the
meetings that were recorded on their computer, with notes and, with
--transcript, what was said.`,
};
details.everything = [guide, ...Object.values(details)].join("\n\n");

type World = {
  home?: string;
  environ?: Environ;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  stdin?: () => string;
  request?: Transport;
  hostname?: string;
};

type Session = {
  service?: string;
  token?: string;
  user_id?: number;
  agent?: string;
};

type Entry = {
  at: string;
  type: string;
  action: unknown;
  said: string[];
  // What it took out of the library, for "sri restore".
  removed: Array<{in: string; of: string | null; thing: unknown}>;
  // What else it changed when it removed something (a topic that is
  // deleted goes off every agenda): each thing as it was and as it became.
  around?: Array<{in: string; before: unknown; after: unknown}>;
  restored?: boolean;
};

const sections = [
  "projects",
  "questions",
  "answers",
  "plans",
  "events",
  "papers",
] as const;

function nearest(word: string, words: string[]): string | undefined {
  return (
    words.find((one) => one.startsWith(word) || word.startsWith(one)) ??
    words.find((one) => one.includes(word) || word.includes(one))
  );
}

// Options of the commands that are not "act": --name value, or --name.
function parse(
  words: string[],
  flags: Record<string, "flag" | "value">,
): {args: string[]; opts: Record<string, string | undefined>} {
  const args: string[] = [];
  const opts: Record<string, string | undefined> = {};
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!;
    if (!word.startsWith("--") || word === "--") {
      args.push(word);
      continue;
    }

    const [name, inline] = word.slice(2).split(/=(.*)/s) as [
      string,
      string | undefined,
    ];
    const kind = flags[name];
    if (kind === undefined) {
      throw new Fail(
        `There is no option --${name} here.`,
        Object.keys(flags).length > 0
          ? `There is: ${Object.keys(flags)
              .map((one) => `--${one}`)
              .join(", ")}.`
          : [],
      );
    }

    if (kind === "flag") {
      opts[name] = "yes";
    } else {
      const value = inline ?? words[++at];
      if (value === undefined) {
        throw new Fail(`--${name} needs a value.`);
      }

      opts[name] = value;
    }
  }

  return {args, opts};
}

export async function run(
  argv: string[],
  world: World = {},
): Promise<{code: number; stdout: string; stderr: string}> {
  const environ = world.environ ?? process.env;
  const out: string[] = [];
  const say = (line = ""): void => {
    out.push(line);
  };

  const home =
    world.home ??
    environ.SRI_HOME ??
    path.join(
      environ.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"),
      "sri-cli",
    );
  const now = world.now ?? (() => new Date());
  const sleep =
    world.sleep ??
    (async (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));
  const readFile = (name: string): string => {
    try {
      // The line break a file ends with is the file's, not the text's.
      return (
        name === "-"
          ? (world.stdin ?? (() => fs.readFileSync(0, "utf8")))()
          : fs.readFileSync(name, "utf8")
      ).replace(/\r?\n$/, "");
    } catch (error) {
      throw new Fail(
        `Cannot read ${name === "-" ? "standard input" : name}: ${error instanceof Error ? error.message : ""}`,
      );
    }
  };

  // ------------------------------------------------ what is kept here
  //
  // In SRI_HOME (~/.config/sri-cli unless said): `session.json`, the
  // sign-in; `login.json`, a sign-in that is under way; `library/`, the
  // library as the app's store keeps it, with what was last seen of the
  // service beside it; `log.json`, what the agent changed; `noted.json`,
  // the library as it was when the agent last asked what changed;
  // `owed.json`, what was changed here and could not be sent yet.
  const kept = <T>(name: string): T | undefined => {
    try {
      return JSON.parse(fs.readFileSync(path.join(home, name), "utf8")) as T;
    } catch {
      return undefined;
    }
  };

  const keep = (name: string, value: unknown): void => {
    fs.mkdirSync(home, {recursive: true, mode: 0o700});
    const file = path.join(home, name);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), {
      mode: 0o600,
    });
    fs.renameSync(`${file}.tmp`, file);
  };

  const forget = (name: string): void => {
    fs.rmSync(path.join(home, name), {recursive: true, force: true});
  };

  let session: Session = kept<Session>("session.json") ?? {};
  const store = new SriStore(path.join(home, "library"));
  const share = new SriShare(store, "agent");

  let json = false;
  let result: unknown; // What --json prints, when a command sets it.
  // What the agent should know beside the command's answer: printed on
  // standard error, where it does not get in the way of an answer as JSON.
  const notes: string[] = [];

  // ---------------------------------------------------------- asking

  const serviceAddress = (said?: string): string =>
    said ?? environ.SRI_SERVICE ?? session.service ?? defaultService;
  const token = (): string | undefined => environ.SRI_TOKEN ?? session.token;
  async function ask(
    method: string,
    address: string,
    body?: unknown,
    as: {token?: string; service?: string} = {},
  ): Promise<Answer> {
    const where = serviceAddress(as.service);
    try {
      return await (world.request ?? transport(where, environ))(
        method,
        address,
        body,
        as.token ?? token(),
      );
    } catch (error) {
      if (error instanceof Fail) {
        throw error;
      }

      throw new Fail(
        `Cannot reach the overlay service at ${where}: ${error instanceof Error ? error.message : ""}.`,
        [
          "If this machine reaches the internet through a proxy, set HTTPS_PROXY.",
          "The service's address comes from --service at sign-in, or SRI_SERVICE.",
        ],
      );
    }
  }

  const refusal = (answer: {status: number; body: unknown}): string => {
    const detail = z.object({detail: z.string()}).safeParse(answer.body);
    return detail.success
      ? detail.data.detail
      : `the service answered ${answer.status}`;
  };

  // Asks as the person signed in. The sign-in having ended, or a service
  // that keeps no projects, is said and ends the command.
  let sent = 0; // How much the service took of what was sent in this run.
  const asked: ServiceAsk = async (method, address, body) => {
    if (!token()) {
      throw new Fail("Not signed in.", [
        "Sign in with: sri login",
        "(sri help login says how it goes.)",
      ]);
    }

    const answer = await ask(method, address, body);
    if (answer.status === 401) {
      throw new Fail(
        "The sign-in has ended: it lasts 90 days, or until the person ends it.",
        "Sign in again with: sri login",
      );
    }

    if (answer.status === 404 && address === "/projects") {
      throw new Fail(
        `The overlay service at ${serviceAddress()} does not keep projects yet.`,
        `The service at ${defaultService} does: sign in there with sri login --service ${defaultService}`,
      );
    }

    if (method !== "GET" && answer.status === 200) {
      const taken = z
        .object({results: z.array(z.object({accepted: z.boolean()}))})
        .safeParse(answer.body);
      sent += taken.success
        ? taken.data.results.filter((one) => one.accepted).length
        : 1;
    }

    return {status: answer.status, body: answer.body};
  };

  // The same, where anything but success ends the command.
  async function call(
    method: "GET" | "POST" | "PUT",
    address: string,
    body?: unknown,
  ): Promise<unknown> {
    const answer = await asked(method, address, body);
    if (answer.status < 200 || answer.status > 299) {
      const why = refusal(answer);
      throw new Fail(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`);
    }

    return answer.body;
  }

  // ------------------------------------------------- the library here

  // The documents a library is kept as on the service, each by where it
  // is and what it is: what differs between two states of the library is
  // what a change made.
  const documents = (library: SriLibrary): Map<string, string> => {
    const all = new Map<string, string>();
    for (const project of library.projects) {
      for (const [key, body] of sharedDocs(library, project.id)) {
        all.set(`${project.id} ${key}`, JSON.stringify(body));
      }
    }

    for (const [key, body] of spaceDocs(library, [], "")) {
      all.set(`${library.agents.space} ${key}`, JSON.stringify(body));
    }

    return all;
  };

  const touched = (before: SriLibrary, after: SriLibrary): Set<string> => {
    const was = documents(before);
    const is = documents(after);
    return new Set(
      [...was.keys(), ...is.keys()].filter(
        (key) => was.get(key) !== is.get(key),
      ),
    );
  };

  // Brings the library here up to date with the service, with the app's
  // own round. Reading sends nothing: only the documents named in `send`
  // go to the service, which are those a change of the agent's made
  // different. (The app's code, reading a document an older app wrote,
  // would write it back in today's form; that is the apps' to do, not a
  // tool's that was only asked to read.)
  async function sync(changed = new Set<string>()): Promise<SriLibrary> {
    // What an earlier command changed and could not send is still owed.
    const send = new Set([...changed, ...(kept<string[]>("owed.json") ?? [])]);
    if (send.size > 0) {
      keep("owed.json", [...send]);
    }

    if (!token()) {
      await asked("GET", "/auth/me");
    }

    // The library here is one person's at one service: another's is not
    // brought together with it.
    const whose = {service: serviceAddress(), user: session.user_id ?? 0};
    if (
      JSON.stringify(kept("library/whose.json") ?? whose) !==
      JSON.stringify(whose)
    ) {
      forget("library");
      forget("log.json");
      forget("noted.json");
      forget("owed.json");
    }

    const me = z
      .object({user_id: z.number().int().positive()})
      .parse(await call("GET", "/auth/me")).user_id;
    const people = z
      .object({
        people: z.array(z.object({user_id: z.number(), name: z.string()})),
      })
      .parse(await call("GET", "/people"))
      .people.filter(
        (one) =>
          Number.isInteger(one.user_id) &&
          one.user_id > 0 &&
          one.name.trim() !== "" &&
          one.name.trim().length <= 120,
      );
    store.act({
      type: "sync-people",
      me,
      people: people.slice(0, 5000).map((one) => ({
        zulipId: one.user_id,
        name: one.name,
        email: "",
      })),
    });
    keep("library/whose.json", whose);
    const {problem, gone} = await shareRound(
      asked,
      async (step) => {
        const done = share.step(step);
        const id = "id" in step ? step.id : "";
        return {
          ...done,
          changes: done.changes.filter((change) =>
            send.has(`${id} ${change.kind}/${change.id}`),
          ),
        };
      },
      refusal,
      "the service does not list the person's Zulip account",
    );
    // A project the service no longer lists for the person has left the
    // library here too, as it leaves their app: said once, beside whatever
    // the command answers.
    for (const one of gone) {
      const note = `${quote(one.title)} is no longer the person's on the service (they were taken out of it, or it was deleted), so it is gone from here too.`;
      if (!notes.includes(note)) {
        notes.push(note);
      }
    }

    if (problem !== "") {
      throw new Fail(`Not up to date with the service: ${problem}.`);
    }

    forget("owed.json");
    return store.read();
  }

  const namer =
    (things: Map<string, Thing>) =>
    (id: string): string | undefined => {
      const thing = things.get(id);
      return thing
        ? `${kindWord(thing.kind)}${thing.label === "" ? "" : ` ${quote(brief(thing.label, 50))}`}`
        : undefined;
    };

  // The library's own place on the service, where the person lets agents
  // see everything: what the app last said of itself there.
  const place = (
    library: SriLibrary,
  ):
    | {id: string; act: boolean; approve: boolean; seenAt: string}
    | undefined => {
    const {space} = library.agents;
    const about =
      space === null ? undefined : share.seen(space).get(`space/${space}`);
    return space === null || !about
      ? undefined
      : {
          id: space,
          act: about.body.act === true,
          approve: about.body.approve === true,
          seenAt:
            typeof about.body.seenAt === "string" ? about.body.seenAt : "",
        };
  };

  // `asking`: it is something asked of the person's app, which takes
  // requests in that place; otherwise it is something kept there.
  const needPlace = (
    library: SriLibrary,
    asking = false,
  ): {id: string; act: boolean} => {
    const found = place(library);
    if (!found) {
      throw new Fail(
        asking
          ? "Only the person's app can do this, and it takes requests from agents only where the person has switched that on."
          : "This is in no project, and the person has not let agents see what is in none.",
        asking
          ? `They switch on two things in the app, under Agents: "Everything in my ${workspaceName}, not only my projects" and "Let them act through this app".`
          : `They switch it on in the app, under Agents: "Everything in my ${workspaceName}, not only my projects".`,
      );
    }

    return found;
  };

  // ----------------------------------------------------------- acting

  const log = (): Entry[] => kept<Entry[]>("log.json") ?? [];

  // Leaves a request for the person's app, and waits for its answer if
  // asked to.
  async function askApp(
    library: SriLibrary,
    request: {do: string; args: Record<string, unknown>},
    about: string,
    wait: number,
  ): Promise<void> {
    const where = needPlace(library, true);
    if (!where.act) {
      throw new Fail(
        "Only the person's app can do this, and it does not act for agents.",
        'They switch it on in the app, in SRI under Agents: "Let them act through this app".',
      );
    }

    const id = crypto.randomUUID();
    const body = agentRequestSchema.parse({
      do: request.do,
      about: about.slice(0, 300),
      by: session.agent ?? "",
      args: request.args,
      askedAt: now().toISOString(),
    });
    await call("POST", `/projects/${where.id}/docs`, {
      changes: [{kind: "request", id, body, base: 0}],
    });
    say(
      `Asked of the person's app (request ${short(id)}): ${about}. It does it when it is open.`,
    );
    result = {asked: id, do: request.do, state: "asked"};
    const until = now().getTime() + wait * 1000;
    while (now().getTime() < until) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(3000);
      // eslint-disable-next-line no-await-in-loop
      await sync();
      const answer = agentRequestSchema.safeParse(
        share.seen(where.id).get(`request/${id}`)?.body,
      );
      if (answer.success && answer.data.state !== "asked") {
        say(`The app answered: ${answer.data.state}. ${answer.data.result}`);
        result = {asked: id, ...answer.data};
        if (answer.data.state !== "done") {
          throw new Fail(`The app did not do it (${answer.data.state}).`);
        }

        return;
      }
    }

    say(`How it went: sri app show ${short(id)}`);
  }

  // Makes one change: with the app's store on the library here, and sent
  // to the service with the app's round.
  async function perform(action: SriAction, wait = 0): Promise<void> {
    const reason = notForAgents[action.type];
    if (reason !== undefined) {
      throw new Fail(`${action.type} is not an agent's to run. ${reason}`);
    }

    const before = await sync();
    const things = indexOf(before);
    const subject =
      "id" in action && typeof action.id === "string"
        ? things.get(action.id)
        : undefined;
    const about = `${action.type}${subject ? ` of ${naming(subject)}` : ""}`;
    if (sriApprovals.includes(action.type) && !place(before)?.approve) {
      // Where there is nothing to say yes to (no charter, no such
      // proposal, one decided already), that is what is said: the app's
      // store is asked on the library here, and what it did is undone.
      try {
        store.act(action);
      } catch (error) {
        throw new Fail(
          `${error instanceof Error ? error.message : String(error)} (And ${action.type} is the person's own yes, which they have not said an agent may give.)`,
        );
      }

      const would = store.read();
      store.change((draft) => {
        Object.assign(draft, before);
      });
      if (JSON.stringify(would) === JSON.stringify(before)) {
        throw new Fail(
          `There is nothing there to say yes to: ${action.type} would change nothing. (It is also the person's own yes, which they have not said an agent may give.)`,
        );
      }

      throw new Fail(
        `${action.type} is the person's own yes, and they have not said that an agent may give it.`,
        [
          "You propose and they decide: this waits for their yes, on the meeting's page in the app. Tell them.",
          `If they want you to say yes for them, they tick "Let them say yes for me" in the app, under Agents (it takes "Everything in my ${workspaceName}, not only my projects" too). sri whoami says how it stands.`,
        ],
      );
    }

    // A proposal is put on a meeting as a proposal. One that is written as
    // said yes to already would be a yes that did nothing and that nobody
    // gave.
    if (
      action.type === "plan-follow" &&
      action.follow?.cards.some(
        (card) =>
          card.state !== "proposed" ||
          card.decidedBy !== "" ||
          card.decidedAt !== "",
      )
    ) {
      throw new Fail(
        "A proposal is put on a meeting as proposed, with nobody's decision on it.",
        "Yes is said to one with follow-accept, no with follow-card.",
      );
    }

    const only = appDoes[action.type];
    if (only) {
      await askApp(before, only(action), about, wait);
      return;
    }

    sent = 0;
    // Who is in a project that is kept on the service is the service's to
    // say, as in the app.
    if (
      (action.type === "add-member" ||
        action.type === "drop-member" ||
        action.type === "member-role") &&
      before.projects.find((one) => one.id === action.id)?.shared
    ) {
      const personId =
        action.type === "add-member"
          ? personNamed(before, action.name)?.id
          : action.personId;
      // A project has one manager, always, as in the app: whoever is that
      // stays that until someone else is appointed, and is then a member.
      const members =
        before.projects.find((one) => one.id === action.id)?.members ?? [];
      if (
        action.type === "member-role" &&
        action.role !== "owner" &&
        members.some(
          (one) => one.personId === personId && one.role === "owner",
        ) &&
        members.every(
          (one) => one.personId === personId || one.role !== "owner",
        )
      ) {
        throw new Fail(sriOneManager);
      }

      const done =
        personId === undefined
          ? undefined
          : action.type === "member-role" && action.role === "owner"
            ? await managerOnService(asked, before, action.id, personId)
            : await memberOnService(
                asked,
                before,
                action.id,
                personId,
                action.type === "add-member"
                  ? "member"
                  : action.type === "drop-member"
                    ? null
                    : action.role,
              );
      if (done === undefined) {
        throw new Fail(
          "Only someone with a Zulip account can be in a project.",
          "sri people lists them by name.",
        );
      }

      if (done.status !== 200) {
        throw new Fail(`Not changed: ${refusal(done)}.`);
      }
    } else {
      try {
        store.act(action);
      } catch (error) {
        if (error instanceof z.ZodError) {
          throw new Fail(
            "The app's store refused it:",
            error.issues.map(
              (issue) => `  ${issue.path.join(".")}: ${issue.message}`,
            ),
          );
        }

        const why = error instanceof Error ? error.message : String(error);
        // In the app the person is asked what is to become of the event.
        // Here that is the agent's to say, and deleting an event is not
        // something an action does.
        if (/an observer reads a project and changes nothing/.test(why)) {
          throw new Fail(
            why,
            "That is said of the person you work for: what they may not change, you may not change for them.",
          );
        }

        throw new Fail(
          why,
          action.type === "delete-plan" && /calendar event/.test(why)
            ? [
                "The app asks the person here whether the event in Google Calendar goes too. You say it:",
                `  --events keep deletes the meeting${action.scope === "one" ? "" : "s"} here and leaves the event in Google Calendar as it is: it stays for those invited, and nobody is told.`,
                "  To have the event deleted as well (Google then emails those invited), cancel it first with: sri app calendar --meeting MEETING --what cancel (sri help app), and delete the meeting after the app has answered.",
              ]
            : [],
        );
      }
    }

    const acted = store.read();
    if (sent === 0 && JSON.stringify(acted) === JSON.stringify(before)) {
      say("Nothing changed: it was so already.");
      result = {done: true, type: action.type, changed: [], made: []};
      return;
    }

    let after: SriLibrary;
    try {
      after = await sync(touched(before, acted));
    } catch (error) {
      if (error instanceof Fail) {
        error.hints.push(
          "The change is made here and not sent yet: the next command sends it.",
        );
      }

      throw error;
    }

    if (sent === 0) {
      // Nothing of it is kept on the service: it is of the person's own
      // computer, and their app's to do.
      store.change((draft) => {
        Object.assign(draft, before);
      });
      if (!place(before)) {
        throw new Fail(
          "This changes something that is in no project, or that is kept only on the person's computer, and the person has not let agents reach either.",
          [
            `What is in no project (events, the sprint, topics outside projects, artifacts) takes "Everything in my ${workspaceName}, not only my projects", in the app under Agents.`,
            'What is on their computer their app does when asked, which takes "Let them act through this app" as well.',
          ],
        );
      }

      await askApp(before, {do: "act", args: {action}}, about, wait);
      return;
    }

    const named = namer(indexOf(after));
    const view = (library: SriLibrary) =>
      Object.fromEntries(sections.map((key) => [key, library[key]])) as Record<
        string,
        unknown
      >;
    const changed = differences(
      {...view(before), schedule: before.schedule},
      {...view(after), schedule: after.schedule},
      named,
    );
    const was = indexOf(before);
    const made = [...indexOf(after).values()]
      .filter((one) => !was.has(one.id) && one.kind !== "person")
      .map((one) => ({
        kind: kindWord(one.kind),
        id: one.id,
        label: one.label,
      }));
    say(`Done: ${about}.`);
    for (const line of changed) {
      say(line);
    }

    // What it took out, for "sri restore", and what the agent itself
    // changed is not news to it.
    const here = indexOf(acted);
    const removed = [...was.values()]
      .filter(
        (one) =>
          !here.has(one.id) &&
          (one.in === undefined || here.has(one.in.id)) &&
          (one.in === undefined
            ? (sections as readonly string[]).includes(`${one.kind}s`)
            : one.kind === "task"),
      )
      .map((one) => ({
        in: one.in === undefined ? `${one.kind}s` : "tasks",
        of: one.in?.id ?? null,
        thing: one.raw,
      }));
    const around =
      removed.length === 0
        ? []
        : sections.flatMap((key) =>
            (before[key] as Array<{id: string}>).flatMap((one) => {
              const became = (acted[key] as Array<{id: string}>).find(
                (each) => each.id === one.id,
              );
              return became && JSON.stringify(became) !== JSON.stringify(one)
                ? [{in: key as string, before: one, after: became}]
                : [];
            }),
          );
    const entries = [
      // Only the newest keep what they changed around a removal: a thing
      // as it was can be long.
      ...log().map((entry, at, all) =>
        at < all.length - 40 ? {...entry, around: []} : entry,
      ),
      {
        at: now().toISOString(),
        type: action.type,
        action,
        said: changed,
        removed,
        around,
      },
    ].slice(-300);
    keep("log.json", entries);
    logged = true;
    if (removed.length > 0) {
      say(`To put it back: sri restore ${entries.length}`);
    }

    const noted = kept<Record<string, unknown>>("noted.json");
    if (noted) {
      keep("noted.json", merge3(view(before), noted, view(acted)));
    }

    result = {done: true, type: action.type, changed, made};
    // An artifact's file is sent to the service by an app that has it.
    if (
      (action.type === "paper-share" && action.on) ||
      (action.type === "save-paper" && action.projectId !== null)
    ) {
      const paper = after.papers.find((one) => one.id === action.id);
      if (paper && paperProjects(paper).includes(action.projectId ?? "")) {
        say(
          "The people of that project see the artifact listed. Its file is kept on the service for them once an app that has the file has run: the person's own, or that of whoever added it.",
        );
      }
    }

    if (
      action.type === "delete-plan" &&
      action.events === "keep" &&
      removed.some((one) => (one.thing as {event?: unknown}).event != null)
    ) {
      say(
        "Google Calendar was not touched: the event stays there as it is, for those invited.",
      );
    }

    // What the app would do next outside the library is done through the
    // overlay's bot, or noted as owed.
    const effects = [];
    for (const effect of effectsOf(action, after)) {
      // eslint-disable-next-line no-await-in-loop
      const outcome = await settle(effect);
      if (outcome) {
        effects.push(outcome);
      }
    }

    if (effects.length > 0) {
      result = {done: true, type: action.type, changed, made, effects};
    }
  }

  const effectWords: Record<Effect["what"], string> = {
    "meetings-thread": "the thread for the project's meetings",
    "topic-thread": "the topic's own thread",
    "memo-reminder": "the reminder that the checkpoint's memo is due",
    "proposals-ready":
      "the note in the meeting's thread that proposals are ready",
    calendar: "the meeting's event in Google Calendar",
  };

  type Outcome = {
    what: Effect["what"];
    about: string;
    done: boolean;
    owed: boolean;
    reason: string;
  };

  // What was posted, or not, is in the log with the change that brought
  // it; one that sri due made has an entry of its own.
  let logged = false;
  const noteInLog = (said: string[]): void => {
    const entries = log();
    const last = entries.at(-1);
    if (logged && last) {
      last.said.push(...said);
    } else {
      entries.push({
        at: now().toISOString(),
        type: "due",
        action: null,
        said,
        removed: [],
      });
    }

    logged = true;
    keep("log.json", entries.slice(-300));
  };

  // Does one thing a change brings with it outside the library, with the
  // person's app closed: the overlay's bot posts it, marked as for the
  // person and through this agent. Where that cannot be, it is noted on
  // the project as owed, with why, and said. Undefined where nothing is
  // due.
  async function settle(effect: Effect): Promise<Outcome | undefined> {
    const library = store.read();
    const post = effectPost(library, effect, now());
    const projectId = effectProject(library, effect);
    // What goes to people one by one is the reminder of a memo, which is
    // the app's alone, of whoever the meeting is: never asked of the bot,
    // and never noted as owed.
    if (
      effect.what === "memo-reminder" ||
      post?.to !== "channel" ||
      projectId === undefined
    ) {
      return undefined;
    }

    const what = effectWords[effect.what];
    const outcome = {...effect, done: false, owed: false, reason: ""};
    // The same name every time it is asked, so that a post that went out
    // and was not written down here is not made twice.
    const id = `${effect.what}.${effect.about}`;
    const answer = await asked("POST", `/projects/${projectId}/posts`, {
      id,
      stream_id: post.channel.id,
      topic: post.topic,
      content: post.content,
    });
    const posted = z
      .object({
        message_id: z.number().optional(),
        silenced: z.array(z.string()).optional(),
      })
      .safeParse(answer.body);
    if (
      answer.status === 200 &&
      posted.success &&
      posted.data.message_id !== undefined
    ) {
      const done = effectDone(library, effect, post, posted.data.message_id);
      // Where the library does not take the note of it (the person only
      // observes the project by now), the post stands and that is said.
      let unnoted = "";
      if (done) {
        try {
          store.act(done);
        } catch (error) {
          unnoted = error instanceof Error ? error.message : String(error);
        }
      }

      // Said whole, since the agent has to be able to tell the person
      // what was posted for them and where.
      const told = [
        `Posted in Zulip by the overlay's bot, for the person and marked as through you: ${what}, at ${zulipTopicLink(post.channel, post.topic, posted.data.message_id)}.`,
        ...(unnoted === ""
          ? []
          : [
              `  Where it is could not be noted in the library (${unnoted}): tell the person.`,
            ]),
        "  The person is told: the post's first line mentions them, so Zulip notifies them.",
        `  In the topic ${quote(post.topic)}, under the bot's own first line ("For ${library.people.find((one) => one.id === library.me)?.name ?? "the person"}, via their Claude (${session.agent ?? ""})."), it says:`,
        // As it was posted: with what the bot made silent written so.
        ...(posted.data.silenced ?? [])
          .reduce(
            (text, one) => text.replaceAll(one, `@_${one.slice(1)}`),
            post.content,
          )
          .split("\n")
          .map((line) => `    ${line}`),
        ...((posted.data.silenced ?? []).length > 0
          ? [
              `  The bot notifies nobody in bulk for an agent: ${posted.data.silenced!.join(", ")} ${posted.data.silenced!.length === 1 ? "was" : "were"} made silent in it (the words stand, nobody is notified by them).`,
            ]
          : []),
      ];
      for (const line of told) {
        say(line);
      }

      noteInLog(told);
      outcome.done = true;
    } else {
      const why =
        answer.status === 404 || answer.status === 405
          ? z.object({detail: z.literal("Not Found")}).safeParse(answer.body)
              .success || answer.status === 405
            ? `the overlay service at ${serviceAddress()} does not post for agents yet`
            : refusal(answer)
          : answer.status === 200
            ? "the service did not say that it was posted"
            : refusal(answer);
      try {
        store.act({
          type: "owe",
          projectId,
          what: effect.what,
          about: effect.about,
          reason: why.slice(0, 500),
          via: session.agent ?? "",
        });
      } catch (error) {
        throw new Fail(
          `Not posted (${what}): ${why}. And it could not be noted as owed: ${error instanceof Error ? error.message : ""}`,
        );
      }

      const told = `Not posted: ${what}, because ${why}. It is noted on the project as owed: the person's app does it when it is next open, and sri due tries it again.`;
      say(told);
      noteInLog([told]);
      outcome.owed = true;
      outcome.reason = why;
    }

    await sync(touched(library, store.read()));
    return outcome;
  }

  // Who makes an owed calendar event if the agent does not, as things
  // stand with the person's switches.
  const appMakes = (library: SriLibrary): string =>
    place(library)?.act
      ? "the person's app makes it when it is next open"
      : 'as things stand nobody else makes it: the person\'s app does not act for agents ("Let them act through this app", under Agents), so it stays owed until they switch that on, make and link the event themselves, or you take it off with sri act owed-drop';

  // A planned meeting as the event to make of it in a calendar, with what
  // to run once it is made.
  const eventFor = (library: SriLibrary, plan: SriPlan) => {
    const times = planTimes(plan);
    if (!times) {
      throw new Fail(
        `${quote(plan.title)} has no day and time yet: an event needs both.`,
        "sri act save-plan --id MEETING --date DAY --time HH:MM gives them.",
      );
    }

    const event = planEventOf(library, plan);
    return {
      meeting: plan.id,
      summary: event.title,
      description: event.description,
      start: times.start.toISOString(),
      end: times.end.toISOString(),
      zone: plan.zone,
      attendees: event.attendees,
      conference: "a Google Meet link, made with the event",
      then: `sri act plan-attach --id ${short(plan.id)} --mine true --occurrence '${JSON.stringify(
        {
          id: "EVENT_ID",
          date: plan.date,
          time: plan.time,
          zone: plan.zone,
          minutes: plan.minutes,
          url: "EVENT_ADDRESS",
          meet: "MEET_LINK",
        },
      )}'`,
    };
  };

  // A Zulip message, said by its number or by a link to it.
  const messageId = (word: string | undefined): number => {
    const found = /(?:^|\/(?:near|with)\/)(\d+)\/?$/.exec(word ?? "")?.[1];
    if (found === undefined) {
      throw new Fail(
        "Say which message: its number in Zulip, or a link to it (one that ends in /near/NUMBER or /with/NUMBER).",
        "A topic is voted on by its first message.",
      );
    }

    return Number(found);
  };

  // What was said where an id belongs, as the id.
  const meant = (
    library: SriLibrary,
    things: Map<string, Thing>,
    type: string,
  ) => {
    // The project an action names tells which of two things of one name
    // is meant by a field after it.
    let within: string | undefined;
    const said = (word: string, field: string): string => {
      if (isUuid(word)) {
        return word;
      }

      if (word === "me") {
        if (library.me === null) {
          throw new Fail("The service did not say who the person is.");
        }

        return library.me;
      }

      const from = /^(?:id|)$/.test(field)
        ? type.split("-")
        : [field.replace(/Ids?$/, "")];
      const kinds = from.map((one) => kindSaid(one));
      return pick(
        things,
        word,
        kinds,
        field === "" || field === "id" ? "thing" : field,
        within,
      ).id;
    };

    return (word: string, field: string): string => {
      const id = said(word, field);
      if (field === "projectId") {
        within = id;
      }

      return id;
    };
  };

  // --------------------------------------------------------- commands

  const one = (
    library: SriLibrary,
    word: string | undefined,
    kind: string,
  ): Thing => {
    const things = indexOf(library);
    const found = pick(things, word ?? "", [kind], kindWord(kind));
    if (found.kind !== kind) {
      throw new Fail(
        `${quote(word)} is a ${kindWord(found.kind)}, not a ${kindWord(kind)}: ${naming(found)}.`,
      );
    }

    return found;
  };

  const glance = (thing: Thing, things?: Map<string, Thing>): string => {
    const {raw} = thing;
    const marks = ["date", "time", "due", "status", "type", "role"]
      .filter((key) => typeof raw[key] === "string" && raw[key] !== "")
      .map((key) => String(raw[key]));
    // Whose it is, where it is someone's.
    const owner =
      typeof raw.ownerId === "string" ? things?.get(raw.ownerId) : undefined;
    if (owner) {
      marks.unshift(owner.label);
    }

    for (const key of ["done", "held", "dismissed"]) {
      if (raw[key] === true && !marks.includes(key)) {
        marks.push(key);
      }
    }

    return `${short(thing.id)}  ${brief(thing.label, 100)}${marks.length > 0 ? `  [${marks.join(", ")}]` : ""}`;
  };

  const planOf = (library: SriLibrary, word: string | undefined): SriPlan => {
    const found = one(library, word, "plan");
    return library.plans.find((plan) => plan.id === found.id)!;
  };

  const seconds = (said: string | undefined, otherwise: number): number => {
    const wait = said === undefined ? otherwise : Number(said);
    if (!Number.isFinite(wait) || wait < 0 || wait > 600) {
      throw new Fail("--wait is a number of seconds, at most 600.");
    }

    return wait;
  };

  const commands: Record<string, (words: string[]) => Promise<void>> = {
    async help(words) {
      const about = words[0];
      if (about === undefined) {
        say(guide);
      } else if (details[about]) {
        say(details[about]);
      } else if (actionNamed(about)) {
        for (const line of actionWords(actionNamed(about)!, writtenByTool)) {
          say(line);
        }
      } else {
        throw new Fail(`There is no help on ${quote(about)}.`, [
          `There is on: ${Object.keys(details).join(", ")}, and on each action (sri actions).`,
        ]);
      }
    },

    async login(words) {
      const {opts} = parse(words, {
        finish: "flag",
        wait: "value",
        name: "value",
        service: "value",
      });
      type Pending = {
        service: string;
        name: string;
        code: string;
        bot_name: string;
        bot_url: string;
      };
      if (opts.finish) {
        const pending = kept<Pending>("login.json");
        if (!pending) {
          throw new Fail(
            "No sign-in is under way.",
            "Begin one with: sri login",
          );
        }

        const until = now().getTime() + seconds(opts.wait, 90) * 1000;
        for (;;) {
          // eslint-disable-next-line no-await-in-loop
          const answer = await ask(
            "POST",
            "/auth/finish",
            {code: pending.code},
            {service: pending.service, token: ""},
          );
          const done = z
            .object({
              token: z.string(),
              user_id: z.number(),
              agent: z.string().optional(),
            })
            .safeParse(answer.body);
          if (answer.status === 200 && done.success) {
            session = {
              service: pending.service,
              token: done.data.token,
              user_id: done.data.user_id,
              agent: done.data.agent ?? pending.name,
            };
            keep("session.json", session);
            forget("login.json");
            // eslint-disable-next-line no-await-in-loop
            const library = await sync();
            const me = library.people.find((each) => each.id === library.me);
            say(
              `Signed in as ${me?.name ?? `Zulip account ${session.user_id}`}, as their agent ${quote(session.agent)}.`,
            );
            say("Their projects: sri projects");
            result = {
              user_id: session.user_id,
              name: me?.name ?? "",
              agent: session.agent,
            };
            return;
          }

          if (answer.status !== 404) {
            forget("login.json");
            throw new Fail(
              `The sign-in did not go through: ${refusal(answer)}.`,
              "Begin again with: sri login",
            );
          }

          if (now().getTime() >= until) {
            throw new Fail("The bot has not received the sentence yet.", [
              "The person sends it as a direct message to the bot, exactly as it was printed:",
              "",
              `    ${pending.code}`,
              "",
              `to ${pending.bot_name} in Zulip (${pending.bot_url}).`,
              "Then run again: sri login --finish",
            ]);
          }

          // eslint-disable-next-line no-await-in-loop
          await sleep(3000);
        }
      }

      const service = serviceAddress(opts.service);
      const health = await ask("GET", "/health", undefined, {
        service,
        token: "",
      });
      const able = z
        .object({ok: z.literal(true), agents: z.boolean().optional()})
        .safeParse(health.body);
      if (health.status !== 200 || !able.success) {
        throw new Fail(
          `There is no overlay service at ${service} (it answered ${health.status}).`,
        );
      }

      if (able.data.agents !== true) {
        throw new Fail(
          `The overlay service at ${service} does not let agents sign in yet.`,
          `The service at ${defaultService} does: sri login --service ${defaultService}`,
        );
      }

      const name =
        opts.name ??
        `Claude on ${(world.hostname ?? os.hostname()).replaceAll(/[^\w.-]/g, "-").slice(0, 40)}`;
      const started = await ask(
        "POST",
        "/auth/start",
        {agent: name},
        {service, token: ""},
      );
      const begun = z
        .object({
          agent: z.string(),
          code: z.string(),
          bot_name: z.string(),
          bot_url: z.string(),
          expires_in: z.number(),
        })
        .safeParse(started.body);
      if (started.status !== 200 || !begun.success) {
        throw new Fail(`The sign-in could not begin: ${refusal(started)}.`);
      }

      keep("login.json", {
        service,
        name: begun.data.agent,
        code: begun.data.code,
        bot_name: begun.data.bot_name,
        bot_url: begun.data.bot_url,
      } satisfies Pending);
      say(
        `To sign in, the person you work for sends this, exactly as it is, as a direct message to ${begun.data.bot_name} in Zulip (${begun.data.bot_url}), within ${Math.round(begun.data.expires_in / 60)} minutes:`,
      );
      say("");
      say(`    ${begun.data.code}`);
      say("");
      say(
        "It is their consent, so only they can send it: give them the sentence and the bot's name word for word, and wait until they say it is sent.",
      );
      say("Then run: sri login --finish");
      result = {
        send: begun.data.code,
        to: begun.data.bot_name,
        at: begun.data.bot_url,
        then: "sri login --finish",
      };
    },

    async logout(words) {
      parse(words, {});
      if (session.token) {
        await ask("POST", "/auth/signout");
      }

      session = session.service === undefined ? {} : {service: session.service};
      keep("session.json", session);
      forget("library");
      forget("log.json");
      forget("noted.json");
      say("Signed out: this agent's sign-in is ended.");
    },

    async whoami(words) {
      parse(words, {});
      const library = await sync();
      const me = library.people.find((each) => each.id === library.me);
      const where = place(library);
      say(
        `${me?.name ?? "Someone"} (Zulip number ${me?.zulipId ?? "unknown"})${session.agent ? `, as their agent ${quote(session.agent)}` : ""}, at ${serviceAddress()}.`,
      );
      say(
        `You see their ${plural(library.projects.length, "project")} and can change them with their app closed.`,
      );
      say(
        where
          ? `You also see what is in no project (events, the sprint, topics outside projects, artifacts, meetings that were held). ${where.act ? "Their app acts for you when asked (sri help app)" : 'Their app does not act for you: that is "Let them act through this app", under Agents in SRI'}. It last brought things up to date around ${where.seenAt.slice(11, 16)} UTC on ${where.seenAt.slice(0, 10)}.`
          : `What is in no project you do not see, and their app does nothing for you when asked: that takes "Everything in my ${workspaceName}, not only my projects" and "Let them act through this app", under Agents in the app.`,
      );
      say(
        where?.approve
          ? "You may say yes for them: to a proposal after a meeting (follow-accept) and to a sprint's charter (plan-charter-approve). The record says it was you."
          : `Saying yes is theirs alone: to a proposal after a meeting and to a sprint's charter. You propose, they decide. ("Let them say yes for me", under Agents in the app, would let you; it takes "Everything in my ${workspaceName}, not only my projects" too.)`,
      );
      result = {
        user_id: me?.zulipId ?? null,
        name: me?.name ?? "",
        agent: session.agent ?? "",
        service: serviceAddress(),
        projects: library.projects.length,
        everything: Boolean(where),
        act: Boolean(where?.act),
        approve: Boolean(where?.approve),
        appSeen: where?.seenAt,
      };
    },

    async agents(words) {
      const form = z.object({
        agents: z.array(
          z.object({
            id: z.number(),
            agent: z.string(),
            current: z.boolean().optional(),
            created: z.number(),
            last_used: z.number(),
            reach: z.string().optional(),
          }),
        ),
      });
      let listed;
      if (words[0] === "revoke") {
        const id = Number(words[1]);
        if (!Number.isInteger(id)) {
          throw new Fail(
            "Say which, by its number: sri agents revoke ID",
            "sri agents lists them.",
          );
        }

        listed = form.parse(await call("POST", `/auth/agents/${id}/revoke`));
        say(`Agent ${id} is signed out.`);
      } else if (words.length > 0) {
        throw new Fail(`"sri agents ${words[0]}" is not a command.`);
      } else {
        listed = form.parse(await call("GET", "/auth/agents"));
      }

      const day = (at: number): string =>
        new Date(at * 1000).toISOString().slice(0, 16).replace("T", " ");
      for (const each of listed.agents) {
        say(
          `${each.id}  ${each.agent}${each.current ? "  (you)" : ""}  signed in ${day(each.created)}, last active ${day(each.last_used)} UTC${each.reach === undefined ? "" : `, let in for: ${each.reach}`}`,
        );
      }

      if (listed.agents.length === 0) {
        say("No agent is signed in as this person.");
      }

      result = listed;
    },

    async people(words) {
      const library = await sync();
      const wanted = words.join(" ").toLowerCase();
      // Without a name: the people of the person's projects, not the whole
      // organization.
      const near = new Set(
        library.projects.flatMap((each) =>
          each.members.map((member) => member.personId),
        ),
      );
      const found = library.people.filter((each) =>
        wanted === ""
          ? near.has(each.id) || each.id === library.me
          : each.name.toLowerCase().includes(wanted),
      );
      for (const each of found) {
        say(
          `${short(each.id)}  ${each.name}${each.zulipId === null ? "  (no Zulip account)" : ""}${each.id === library.me ? "  (the person you work for)" : ""}`,
        );
      }

      if (found.length === 0) {
        say(`Nobody's name has ${quote(words.join(" "))} in it.`);
      }

      if (wanted === "") {
        say("");
        say(
          `These are in the person's projects. The organization has ${library.people.length}: sri people PART OF A NAME finds one.`,
        );
      }

      result = {people: found};
    },

    async projects(words) {
      parse(words, {});
      const library = await sync();
      if (library.projects.length === 0) {
        say(
          "No project yet. One is made with: sri act create-project --title T --description D",
        );
      }

      const rows = library.projects.map((project) => ({
        id: project.id,
        title: project.title,
        description: project.description,
        todos: project.tasks.filter((task) => !task.done).length,
        topics: library.questions.filter(
          (each) => each.projectId === project.id,
        ).length,
        meetings: library.plans.filter((each) => each.projectId === project.id)
          .length,
        people: project.members.length,
      }));
      for (const row of rows) {
        say(
          `${short(row.id)}  ${row.title}  (${plural(row.todos, "open to-do")}, ${plural(row.topics, "topic")}, ${plural(row.meetings, "meeting")}, ${plural(row.people, "person", "people")})`,
        );
      }

      if (rows.length > 0) {
        say("");
        say("sri show PROJECT gives one with what is in it.");
      }

      result = {projects: rows};
    },

    async show(words) {
      const {args, opts} = parse(words, {all: "flag"});
      const library = await sync();
      const things = indexOf(library);
      const named = namer(things);
      const thing = pick(things, args.join(" "));
      const all = opts.all !== undefined;
      say(
        `${kindWord(thing.kind).charAt(0).toUpperCase()}${kindWord(thing.kind).slice(1)} ${quote(thing.label)}  (id ${thing.id})`,
      );
      // What it is in: the thing it is kept inside, or the project or
      // topic it names as its own.
      const within =
        thing.in ??
        [thing.raw.projectId, thing.raw.questionId]
          .map((id) => (typeof id === "string" ? things.get(id) : undefined))
          .find(Boolean);
      if (within) {
        say(`in ${naming(within)}`);
      }

      if (thing.kind !== "project") {
        const answers = library.answers.filter(
          (each) => each.questionId === thing.id,
        );
        const {id: _, ...fields} = thing.raw;
        for (const line of lines(fields, named, all)) {
          say(line);
        }

        if (answers.length > 0) {
          say("");
          say("Its answers:");
          for (const answer of answers) {
            say(`  ${glance(things.get(answer.id)!)}`);
          }
        }

        result = {
          kind: kindWord(thing.kind),
          ...thing.raw,
          ...(thing.kind === "question" && {answers}),
        };
        return;
      }

      const project = library.projects.find((each) => each.id === thing.id)!;
      const {id: _, tasks, notes, ...rest} = project;
      for (const line of lines(rest, named, all)) {
        say(line);
      }

      const inIt = (kind: string, key: string): Thing[] =>
        [...things.values()].filter(
          (each) => each.kind === kind && each.raw[key] === project.id,
        );
      const part = (title: string, rows: Thing[]): void => {
        say("");
        say(`${title} (${rows.length}):`);
        for (const row of rows) {
          say(`  ${glance(row, things)}`);
        }
      };

      say("");
      say("Notes:");
      for (const line of notes === "" ? ["(none)"] : notes.split("\n")) {
        say(`  ${line}`);
      }

      part(
        "To-dos",
        tasks.map((task) => things.get(task.id)!),
      );
      const topics = inIt("question", "projectId");
      say("");
      say(`Topics (${topics.length}):`);
      for (const topic of topics) {
        const answers = library.answers.filter(
          (each) => each.questionId === topic.id,
        ).length;
        say(
          `  ${glance(topic, things)}${answers > 0 ? `  (${plural(answers, "answer")})` : ""}`,
        );
      }

      part("Meetings", inIt("plan", "projectId"));
      // The artifacts shared in it: filed under it, or shared in it as
      // well as where they are filed.
      const shared = library.papers.filter((each) =>
        paperProjects(each).includes(project.id),
      );
      if (shared.length > 0) {
        part(
          "Artifacts",
          shared.map((each) => things.get(each.id)!),
        );
      }

      say("");
      say("sri show ID gives any one of these whole.");
      result = {
        project,
        topics: library.questions.filter(
          (each) => each.projectId === project.id,
        ),
        meetings: library.plans.filter((each) => each.projectId === project.id),
        artifacts: shared,
      };
    },

    async list(words) {
      const {args, opts} = parse(words, {project: "value"});
      const library = await sync();
      const things = indexOf(library);
      const kind = kindSaid(args[0] ?? "");
      const within =
        opts.project === undefined
          ? undefined
          : one(library, opts.project, "project").id;
      // The people of a project are those it names as in it.
      const members = new Set(
        (
          library.projects.find((each) => each.id === within)?.members ?? []
        ).map((each) => each.personId),
      );
      const rows = [...things.values()].filter(
        (each) =>
          each.kind === kind &&
          (within === undefined ||
            each.raw.projectId === within ||
            // An artifact is of every project it is shared in.
            (kind === "paper" &&
              Array.isArray(each.raw.shares) &&
              each.raw.shares.includes(within)) ||
            each.in?.id === within ||
            each.id === within ||
            (kind === "person" && members.has(each.id))),
      );
      if (
        rows.length === 0 &&
        !new Set([
          ...Object.keys(emptyLibrary()).map((key) =>
            key === "people" ? "person" : key.replace(/s$/, ""),
          ),
          "task",
          ...[...things.values()].map((each) => each.kind),
        ]).has(kind)
      ) {
        throw new Fail(
          args[0] === undefined
            ? "Say what to list: sri list KIND"
            : `Nothing of the kind ${quote(args[0])} is in the library.`,
          "Kinds: projects, topics, answers, meetings, todos, events, artifacts, people.",
        );
      }

      for (const row of rows) {
        say(
          `${glance(row, things)}${row.in && within === undefined ? `  (in ${brief(row.in.label, 40)})` : ""}`,
        );
      }

      if (rows.length === 0) {
        say("None.");
      }

      result = {[args[0] ?? kind]: rows.map((row) => row.raw)};
    },

    async coming(words) {
      const {opts} = parse(words, {project: "value"});
      const library = await sync();
      const within =
        opts.project === undefined
          ? undefined
          : one(library, opts.project, "project").id;
      const today = toDay(now());
      const rows: Array<{day: string; line: string; thing: unknown}> = [];
      const project = (id: string | null): string =>
        library.projects.find((each) => each.id === id)?.title ?? "";
      for (const plan of library.plans) {
        if (
          !plan.held &&
          plan.date !== null &&
          plan.date >= today &&
          (within === undefined || plan.projectId === within)
        ) {
          rows.push({
            day: `${plan.date} ${plan.time ?? ""}`,
            line: `meeting  ${short(plan.id)}  ${plan.title}  (${project(plan.projectId)})`,
            thing: plan,
          });
        }
      }

      for (const event of within === undefined
        ? upcomingEvents(library.events, today)
        : []) {
        rows.push({
          day: event.date,
          line: `event    ${short(event.id)}  ${event.label}`,
          thing: event,
        });
      }

      for (const each of library.projects) {
        if (within !== undefined && each.id !== within) {
          continue;
        }

        for (const task of each.tasks) {
          if (!task.done && task.due !== null) {
            rows.push({
              day: task.due,
              line: `to-do    ${short(task.id)}  ${brief(task.text, 80)}  (${each.title})${task.status === "risk" ? "  AT RISK" : ""}${task.due < today ? "  OVERDUE" : ""}`,
              thing: task,
            });
          }
        }
      }

      rows.sort((a, b) => a.day.localeCompare(b.day));
      for (const row of rows) {
        say(`${row.day.trim().padEnd(16)}  ${row.line}`);
      }

      if (rows.length === 0) {
        say(
          "Nothing is ahead: no meeting or event with a day, no to-do with one.",
        );
      }

      result = {
        coming: rows.map(({day, thing}) => ({
          day: day.trim(),
          ...(thing as object),
        })),
      };
    },

    async library(words) {
      parse(words, {});
      const library = await sync();
      const things = [...indexOf(library).values()];
      for (const kind of [
        "project",
        "question",
        "answer",
        "plan",
        "event",
        "paper",
        "person",
      ]) {
        say(
          `${plural(
            things.filter((each) => each.kind === kind && each.in === undefined)
              .length,
            kindWord(kind),
          ).replace("persons", "people")}`,
        );
      }

      say("");
      say("sri library --json gives all of it, as the app keeps it.");
      result = library;
    },

    async notes(words) {
      const verb = ["append", "replace", "set"].includes(words[0] ?? "")
        ? words[0]
        : undefined;
      const {args, opts} = parse(verb ? words.slice(1) : words, {
        old: "value",
        new: "value",
      });
      const library = await sync();
      const found = one(library, args[0], "project");
      const project = library.projects.find((each) => each.id === found.id)!;
      if (verb === undefined) {
        say(project.notes === "" ? "(no notes)" : project.notes);
        result = {id: project.id, title: project.title, notes: project.notes};
        return;
      }

      const given = (text: string | undefined, what: string): string => {
        if (text === undefined) {
          throw new Fail(`Say ${what}: sri help gives the forms.`);
        }

        return text === "-" || (text.startsWith("@") && text.length > 1)
          ? readFile(text === "-" ? "-" : text.slice(1))
          : text;
      };

      let notes: string;
      if (verb === "append") {
        const text = given(args.slice(1).join(" ") || undefined, "what to add");
        notes =
          project.notes === ""
            ? text
            : `${project.notes.replace(/\n+$/, "")}\n${text}`;
      } else if (verb === "set") {
        notes = given(args.slice(1).join(" ") || undefined, "the notes");
      } else {
        const old = given(opts.old, "--old, the text to replace");
        const fresh = given(opts.new, "--new, the text to put there");
        const times = project.notes.split(old).length - 1;
        if (old === "" || times !== 1) {
          throw new Fail(
            times === 0
              ? "The notes do not have that text (--old), character for character."
              : `The notes have that text ${times} times: say more of it, so that it is one place.`,
            "sri notes PROJECT prints them as they are now.",
          );
        }

        notes = project.notes.replace(old, () => fresh);
      }

      await perform({
        type: "save-project",
        id: project.id,
        title: project.title,
        description: project.description,
        notes,
        tasks: project.tasks,
      });
    },

    async actions(words) {
      const {args} = parse(words, {});
      const how = (type: string): string =>
        type in notForAgents
          ? "not for agents"
          : type in appDoes
            ? "the app does it"
            : "here";
      if (args[0] !== undefined) {
        const info = actionNamed(args[0]);
        if (!info) {
          const near = nearest(
            args[0],
            actions().map((each) => each.type),
          );
          throw new Fail(
            `There is no action ${quote(args[0])}.${near ? ` Did you mean ${near}?` : ""}`,
            "sri actions lists them.",
          );
        }

        for (const line of actionWords(info, writtenByTool)) {
          say(line);
        }

        if (sriApprovals.includes(info.type as SriAction["type"])) {
          say("");
          say(
            `This is the person's own yes: sri act refuses it to an agent unless the person ticked "Let them say yes for me" in the app, under Agents (sri whoami says how it stands).`,
          );
        }

        const follows = effectAfter[info.type as keyof typeof effectAfter];
        if (follows) {
          say("");
          say(
            `After it, as in the app: ${effectWords[follows]} is opened in Zulip where there is none yet and the project has a channel. With the app closed the overlay's bot posts it, or it is noted as owed (sri help due).`,
          );
        }

        const reason = notForAgents[info.type];
        say("");
        say(
          reason === undefined
            ? info.type in appDoes
              ? "Only the person's app can do this: sri act leaves it as a request for the app (sri help app)."
              : `Run it with: sri act ${info.type}${info.fields
                  .filter(
                    (field) => field.required && !(field.name in writtenByTool),
                  )
                  .map((field) => ` --${field.name} ...`)
                  .join("")}`
            : `Not an agent's to run. ${reason}`,
        );
        result = {...info, how: how(info.type)};
        return;
      }

      for (const info of actions()) {
        const first =
          /^.*?[.!?](?=\s|$)/s.exec(info.description)?.[0] ?? info.description;
        say(
          `${info.type.padEnd(22)} ${first}${info.type in notForAgents ? " (Not for agents.)" : ""}`,
        );
      }

      say("");
      say(
        "sri actions TYPE gives one with its fields; sri act TYPE --field value ... runs it.",
      );
      result = {
        actions: actions().map((info) => ({
          type: info.type,
          description: info.description,
          how: how(info.type),
          fields: info.form,
        })),
      };
    },

    async act(words) {
      const type = words[0];
      const info = type === undefined ? undefined : actionNamed(type);
      if (!info) {
        const near =
          type === undefined
            ? undefined
            : nearest(
                type,
                actions().map((each) => each.type),
              );
        throw new Fail(
          type === undefined
            ? "Say which action: sri act TYPE --field value ..."
            : `There is no action ${quote(type)}.${near ? ` Did you mean ${near}?` : ""}`,
          "sri actions lists them.",
        );
      }

      const reason = notForAgents[info.type];
      if (reason !== undefined) {
        throw new Fail(`${info.type} is not an agent's to run. ${reason}`);
      }

      // --wait is the tool's own, not a field of the action.
      const rest = words.slice(1);
      let wait = 0;
      const at = rest.findIndex(
        (word) => word === "--wait" || word.startsWith("--wait="),
      );
      if (at !== -1 && !info.fields.some((field) => field.name === "wait")) {
        const inline = rest[at]!.split("=")[1];
        wait = seconds(inline ?? rest[at + 1], 0);
        rest.splice(at, inline === undefined ? 2 : 1);
      }

      const typed = typedAction(info, rest, readFile);
      if ("by" in typed) {
        throw new Fail(
          '"by" is not yours to say: the tool writes the person\'s name and that the change was made through you.',
        );
      }

      const library = await sync();
      const things = indexOf(library);
      const action = withIds(
        typed,
        info.form,
        meant(library, things, info.type),
      ) as Record<string, unknown>;
      // What the action needs and was not said is as the thing has it.
      const about =
        typeof action.id === "string" ? things.get(action.id) : undefined;
      const me = library.people.find((each) => each.id === library.me);
      for (const field of info.fields) {
        if (field.name in action) {
          continue;
        }

        if (
          field.name === "organiser" &&
          (info.type === "plan-attach" || info.type === "plan-link")
        ) {
          // Whose the event is in the calendar. Said always, so that an
          // event that was linked to is never taken for one the app made
          // (which the app may delete when asked to cancel it).
          action.organiser =
            me === undefined || action.mine !== true
              ? "someone else"
              : me.google === ""
                ? me.name
                : me.google;
        } else if (field.name === "by" && me) {
          // Whoever makes a change is the person the agent works for, and
          // it is said that it was made through the agent.
          action.by = throughAgent(me.name, session.agent ?? "");
        } else if (field.required && about && field.name in about.raw) {
          action[field.name] = about.raw[field.name];
        } else if (
          field.required &&
          field.name === "projectId" &&
          about?.in?.kind === "project"
        ) {
          // A thing kept inside a project is of that project.
          action.projectId = about.in.id;
        } else if (
          field.required &&
          !info.fields.some((one) => one.name === "id")
        ) {
          // An action that makes something new: what may be nothing or
          // empty and was not said is that.
          const blank = blankOf(field.form);
          if (blank !== undefined) {
            action[field.name] = blank.value;
          }
        }
      }

      await perform(checked(action), wait);
    },

    async changes(words) {
      parse(words, {});
      const library = await sync();
      const view = Object.fromEntries(
        sections.map((key) => [key, library[key]]),
      );
      const noted = kept<Record<string, unknown>>("noted.json");
      keep("noted.json", view);
      if (!noted) {
        say(
          "Noted how things stand now. From here on, sri changes says what others changed since you last asked.",
        );
        result = {changes: [], first: true};
        return;
      }

      const changed = differences(noted, view, namer(indexOf(library)), "");
      for (const line of changed) {
        say(line);
      }

      if (changed.length === 0) {
        say("Nothing changed since you last asked.");
      }

      result = {changes: changed};
    },

    async log(words) {
      parse(words, {});
      const entries = log();
      for (const [at, entry] of entries.entries()) {
        say(
          `${at + 1}  ${entry.at.slice(0, 16).replace("T", " ")}  ${entry.type}${entry.removed.length > 0 ? (entry.restored ? "  (put back since)" : "  (sri restore puts back what it removed)") : ""}`,
        );
        for (const line of entry.said.slice(0, 40)) {
          say(`    ${line}`);
        }

        if (entry.said.length > 40) {
          say(
            `    ... and ${entry.said.length - 40} more lines (sri log --json)`,
          );
        }
      }

      if (entries.length === 0) {
        say("You have changed nothing yet.");
      }

      result = {log: entries};
    },

    async restore(words) {
      const entries = log();
      const entry = entries[Number(words[0]) - 1];
      if (!entry || entry.removed.length === 0) {
        throw new Fail(
          entry
            ? "That change removed nothing."
            : "Say which change, by its number in sri log: sri restore N",
        );
      }

      const before = await sync();
      sent = 0;
      let back = 0;
      const restored = store.change((draft) => {
        for (const removed of entry.removed) {
          const thing = removed.thing as {id: string};
          if (removed.in === "tasks") {
            const project = draft.projects.find(
              (each) => each.id === removed.of,
            );
            if (
              project &&
              project.tasks.every((each) => each.id !== thing.id)
            ) {
              project.tasks.push(thing as (typeof project.tasks)[number]);
              back++;
            }
          } else {
            const list = (
              draft as unknown as Record<string, Array<{id: string}>>
            )[removed.in];
            if (list && list.every((each) => each.id !== thing.id)) {
              list.push(thing);
              back++;
            }
          }
        }

        // And what went with it elsewhere is set back, around whatever
        // was changed there since: the change is taken out again as two
        // people's changes are brought together.
        for (const one of entry.around ?? []) {
          const list = (
            draft as unknown as Record<string, Array<{id: string}>>
          )[one.in];
          const at =
            list?.findIndex(
              (each) => each.id === (one.before as {id: string}).id,
            ) ?? -1;
          if (list && at !== -1) {
            list[at] = merge3(one.after, list[at], one.before) as {id: string};
          }
        }
      });
      await sync(touched(before, restored));
      const view = (library: SriLibrary) =>
        Object.fromEntries(
          sections.map((key) => [key, library[key]]),
        ) as Record<string, unknown>;
      const changed = differences(
        view(before),
        view(restored),
        namer(indexOf(restored)),
      );
      say(
        changed.length === 0
          ? "It is there already."
          : `Put back what change ${words[0]} removed:`,
      );
      for (const line of changed) {
        say(line);
      }

      if (changed.length > 0) {
        keep(
          "log.json",
          [
            ...entries.map((each) =>
              each === entry ? {...each, restored: true} : each,
            ),
            {
              at: now().toISOString(),
              type: `restore ${words[0]}`,
              action: null,
              said: changed,
              removed: [],
            },
          ].slice(-300),
        );
        const noted = kept<Record<string, unknown>>("noted.json");
        if (noted) {
          keep("noted.json", merge3(view(before), noted, view(restored)));
        }
      }

      result = {restored: back, changed};
    },

    async meeting(words) {
      const verb = words[0];
      const rest = words.slice(1);
      const start = (plan: SriPlan): Date | undefined => planTimes(plan)?.start;
      switch (verb) {
        case "waiting": {
          const {args, opts} = parse(rest, {unowned: "flag", all: "flag"});
          const library = await sync();
          const within =
            args[0] === undefined
              ? undefined
              : one(library, args[0], "project").id;
          const took = library.plans.filter(
            (plan) =>
              (within === undefined || plan.projectId === within) &&
              (plan.held ||
                (start(plan)?.getTime() ?? Infinity) <= now().getTime()) &&
              (plan.follow === null || opts.all !== undefined),
          );
          const rows = took
            .filter((plan) =>
              plan.ownerId === null
                ? opts.unowned !== undefined
                : plan.ownerId === library.me,
            )
            .toSorted((a, b) =>
              (start(a)?.toISOString() ?? `${a.date ?? "9999"}`).localeCompare(
                start(b)?.toISOString() ?? `${b.date ?? "9999"}`,
              ),
            );
          const nobodys =
            opts.unowned === undefined
              ? took.filter((plan) => plan.ownerId === null).length
              : 0;
          const meetings = rows.map((plan) => {
            const {at, of} = seriesNeighbours(library, plan);
            return {
              id: plan.id,
              title: plan.title,
              project:
                library.projects.find((each) => each.id === plan.projectId)
                  ?.title ?? "",
              type: plan.type,
              date: plan.date,
              time: plan.time,
              zone: plan.zone,
              start: start(plan)?.toISOString() ?? null,
              held: plan.held,
              series: of > 1 ? {at, of} : null,
              meet: plan.event?.meet ?? "",
              eventUrl: plan.event?.url ?? "",
              cards: plan.follow?.cards.length ?? 0,
            };
          });
          for (const meeting of meetings) {
            say(
              `${short(meeting.id)}  ${meeting.date ?? "no day"} ${meeting.time ?? ""}  ${meeting.title}  (${meeting.project})`,
            );
            if (meeting.meet !== "") {
              say(`    Meet: ${meeting.meet}`);
            }

            if (meeting.eventUrl !== "") {
              say(`    Its event in the calendar: ${meeting.eventUrl}`);
            }
          }

          if (meetings.length === 0) {
            say("No meeting waits for its follow-up.");
          }

          if (nobodys > 0) {
            say(
              `(${plural(nobodys, "meeting that took place is", "meetings that took place are")} nobody's: --unowned lists them too.)`,
            );
          }

          result = {meetings, unowned: nobodys};
          return;
        }

        case "context": {
          const library = await sync();
          const plan = planOf(
            library,
            rest.filter((word) => !word.startsWith("--")).join(" "),
          );
          const asked = followRequest(library, plan, "", toDay(now()));
          const {notes: _, version: __, ...request} = asked;
          const {at, of} = seriesNeighbours(library, plan);
          const context = {
            id: plan.id,
            type: plan.type,
            held: plan.held,
            series: of > 1 ? {at, of} : null,
            ...request,
            // The commitments are those of the meeting before; the
            // project's other open to-dos are apart.
            commitments: request.commitments.filter((each) => each.fromLast),
            open: request.commitments.filter((each) => !each.fromLast),
            charter: sprintCharter(library, plan)?.charter ?? null,
            memo: plan.memo,
            summary: plan.summary,
            decisions: plan.decisions,
            meet: plan.event?.meet ?? "",
            eventUrl: plan.event?.url ?? "",
            cards: plan.follow?.cards ?? [],
          };
          for (const line of lines(context, namer(indexOf(library)))) {
            say(line);
          }

          say("");
          say("The meeting as it is posted:");
          say(planMarkdown(library, plan));
          result = context;
          return;
        }

        case "propose": {
          const {args, opts} = parse(rest, {
            replace: "flag",
            "not-held": "flag",
            form: "flag",
            check: "flag",
          });
          if (opts.form) {
            const form = z.toJSONSchema(followProposalSchema, {
              io: "input",
              unrepresentable: "any",
            });
            say(JSON.stringify(form, null, 2));
            result = form;
            return;
          }

          const manual = "sri help follow-up says what goes in the file.";
          if (args[1] === undefined || args.length > 2) {
            throw new Fail(
              'Say which file holds the proposals: sri meeting propose MEETING FILE ("-" for standard input).',
              manual,
            );
          }

          const library = await sync();
          const plan = planOf(library, args[0]);
          const things = indexOf(library);
          let input: unknown;
          try {
            input = JSON.parse(readFile(args[1]));
          } catch (error) {
            throw new Fail(
              `${args[1] === "-" ? "What came on standard input" : args[1]} is not JSON: ${error instanceof Error ? error.message : ""}. Nothing was put on the meeting.`,
              manual,
            );
          }

          const file = z
            .strictObject({
              from: z.string().trim().min(1).max(300),
              cards: z.array(z.record(z.string(), z.unknown())).min(1).max(80),
            })
            .safeParse(input);
          if (!file.success) {
            throw new Fail(
              'The file is {"from": "what was read", "cards": [ ... ]}, with "from" saying what you read and at least one card. Nothing was put on the meeting.',
              manual,
            );
          }

          // Each card is one of the app's proposals, with its ids said as
          // everywhere here.
          const wrong: string[] = [];
          const nameable = followRequest(
            library,
            plan,
            "",
            toDay(now()),
          ).people;
          const proposals = file.data.cards.map((card, index) => {
            const id = (word: unknown, kind: string): unknown => {
              try {
                return typeof word === "string" && !isUuid(word)
                  ? pick(things, word, [kind], kindWord(kind)).id
                  : word;
              } catch (error) {
                wrong.push(
                  `  card ${index + 1} (${String(card.kind)}): ${error instanceof Error ? error.message : ""}`,
                );
                return word;
              }
            };

            const said = {
              ...card,
              ...("question" in card && {
                question: id(card.question, "question"),
              }),
              ...("step" in card && {step: id(card.step, "task")}),
              ...(Array.isArray(card.questions) && {
                questions: card.questions.map((each) => id(each, "question")),
              }),
              ...(card.owner === "me" && {
                owner:
                  library.people.find((each) => each.id === library.me)?.name ??
                  "",
              }),
            };
            const read = followProposalSchema.safeParse(said);
            const at = `  card ${index + 1} (${String(card.kind)})`;
            if (read.success) {
              // The app's form lets pass what it cannot read, as nothing
              // (a day that is not one becomes no day). An agent is told
              // instead, and so of a field the card does not have, a day
              // there is not, and someone who cannot be named.
              const taken = read.data as Record<string, unknown>;
              const plain = (value: unknown): string =>
                JSON.stringify(
                  typeof value === "string" ? value.trim() : value,
                );
              for (const [key, value] of Object.entries(said)) {
                if (!(key in taken)) {
                  wrong.push(`${at}: it has no ${quote(key)}`);
                } else if (plain(taken[key]) !== plain(value)) {
                  wrong.push(
                    `${at}: ${key}: ${brief(JSON.stringify(value), 60)} is not something it takes there (sri meeting propose --form)`,
                  );
                } else if (
                  typeof value === "string" &&
                  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
                  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !==
                    value
                ) {
                  wrong.push(`${at}: ${key}: there is no day ${value}`);
                }
              }

              const names = [
                ...(typeof taken.owner === "string" ? [taken.owner] : []),
                ...(Array.isArray(taken.people)
                  ? taken.people.map((each: {name: string}) => each.name)
                  : []),
              ];
              for (const name of names) {
                if (
                  name !== "" &&
                  !nameable.some(
                    (each) => each.toLowerCase() === name.trim().toLowerCase(),
                  )
                ) {
                  wrong.push(
                    `${at}: ${quote(name)} is not one of the people who can be named: ${nameable.join(", ")}`,
                  );
                }
              }
            } else {
              wrong.push(
                ...read.error.issues.map(
                  (issue) =>
                    `${at}: ${issue.path.join(".")}${issue.path.length > 0 ? ": " : ""}${issue.message}`,
                ),
              );
            }

            return said;
          });
          const cards =
            wrong.length === 0
              ? followCards(library, plan, proposals, () => crypto.randomUUID())
              : [];
          if (wrong.length === 0 && cards.length < proposals.length) {
            // The app's own reading leaves out what does not hold: a
            // question that is not the project's, a to-do that is not, a
            // card said twice.
            wrong.push(
              `  the app keeps only ${cards.length} of the ${plural(proposals.length, "card")}: one names a topic or a to-do that is not this meeting's project's (an outcome's topic has to be on its agenda), or is said twice.`,
            );
          }

          if (wrong.length > 0) {
            throw new Fail("Nothing was put on the meeting:", [
              ...wrong,
              manual,
            ]);
          }

          if (opts.check) {
            say(
              `The file is in order: ${plural(cards.length, "card")}. Nothing was put on the meeting (--check).`,
            );
            for (const [at, card] of cards.entries()) {
              say(`card ${at + 1}:`);
              for (const line of lines(card, namer(things), false, "  ")) {
                say(line);
              }
            }

            result = {meeting: plan.id, checked: true, cards};
            return;
          }

          const open = (plan.follow?.cards ?? []).filter(
            (card) => card.state === "proposed",
          ).length;
          if (open > 0 && !opts.replace) {
            throw new Fail(
              `The meeting has ${plural(open, "card")} nobody has decided yet, put there by ${plan.follow?.by || "someone"} on ${plan.follow?.draftedAt.slice(0, 10) ?? "an earlier day"}. Nothing was put on the meeting.`,
              "If a person may be at work on them, leave them. --replace puts yours in their place; cards that were said yes to stay.",
            );
          }

          if (!plan.held && !opts["not-held"]) {
            await perform({type: "plan-held", id: plan.id, held: true});
          }

          await perform({
            type: "plan-follow",
            id: plan.id,
            follow: {
              by: session.agent ?? "an agent",
              from: file.data.from,
              cards,
            },
          });
          say(
            `${plural(cards.length, "card")} put on ${quote(plan.title)}. A person says yes or no to each in the app.`,
          );
          result = {meeting: plan.id, cards};
          return;
        }

        case "event": {
          const {args, opts} = parse(rest, {look: "flag"});
          const library = await sync();
          const plan = planOf(library, args.join(" "));
          if (plan.event !== null) {
            say(
              `${quote(plan.title)} has its event in the calendar: ${plan.event.url}`,
            );
            result = {meeting: plan.id, event: plan.event};
            return;
          }

          const event = eventFor(library, plan);
          say(
            "The event to make of it, in the person's own Google Calendar (so that its Meet transcript lands in their Drive):",
          );
          for (const line of lines(event, namer(indexOf(library)))) {
            say(line);
          }

          if (opts.look) {
            say("");
            say(
              "(Only shown: nothing is noted as owed. Without --look it is.)",
            );
            result = event;
            return;
          }

          say("");
          say(
            `Until it is linked it is noted on the project as owed, and sri due lists it. If you cannot make it: ${appMakes(library)}.`,
          );
          await perform({
            type: "owe",
            projectId: plan.projectId,
            what: "calendar",
            about: plan.id,
            reason:
              "an event is made in the person's own calendar, which this tool does not reach",
            via: session.agent ?? "",
          });
          result = event;
          return;
        }

        case "missing-memos": {
          const library = await sync();
          const within =
            rest[0] === undefined
              ? undefined
              : one(library, rest[0], "project").id;
          const due = library.plans.filter((plan) => {
            const from = memoDue(plan);
            return (
              (within === undefined || plan.projectId === within) &&
              !plan.held &&
              plan.memo === null &&
              from !== undefined &&
              from.getTime() <= now().getTime()
            );
          });
          for (const plan of due) {
            say(
              `${short(plan.id)}  ${plan.date ?? ""} ${plan.time ?? ""}  ${plan.title}  (${library.projects.find((each) => each.id === plan.projectId)?.title ?? ""})`,
            );
          }

          if (due.length === 0) {
            say("No checkpoint's memo is due and missing.");
          } else {
            say("");
            say(
              "A memo is written with: sri act plan-memo --id MEETING --memo JSON (sri actions plan-memo)",
            );
            say(
              "Reminding a project's people of one is the app's alone, of whoever the meeting is (sri help due).",
            );
          }

          result = {
            meetings: due.map((plan) => ({
              id: plan.id,
              title: plan.title,
              date: plan.date,
              time: plan.time,
              reminded: plan.reminded,
              // Whether its reminder waits in Zulip, put there by the app.
              scheduled: plan.scheduled !== null,
            })),
          };
          return;
        }

        default: {
          throw new Fail(
            `"sri meeting${verb === undefined ? "" : ` ${verb}`}" is not a command.`,
            [
              "There is: sri meeting waiting | context MEETING | propose MEETING FILE | missing-memos | event MEETING.",
              "A meeting is read with sri show MEETING and changed with sri act (sri actions lists plan-... for meetings).",
            ],
          );
        }
      }
    },

    async app(words) {
      const verb = words[0];
      const library = await sync();
      if ((verb === undefined || verb === "list") && !place(library)?.act) {
        say(
          `Nothing waits with the person's app: it takes no requests from you. (That takes "Everything in my ${workspaceName}, not only my projects" and "Let them act through this app", under Agents in the app.)`,
        );
        result = {requests: [], takes: false};
        return;
      }

      const where = needPlace(library, true);
      const requests = [...share.seen(where.id)].flatMap(([key, doc]) => {
        const read = agentRequestSchema.safeParse(doc.body);
        return key.startsWith("request/") && read.success
          ? [{id: key.slice(8), ...read.data}]
          : [];
      });
      if (verb === undefined || verb === "list") {
        for (const each of requests.toSorted((a, b) =>
          a.askedAt.localeCompare(b.askedAt),
        )) {
          say(
            `${short(each.id)}  ${each.askedAt.slice(0, 16).replace("T", " ")}  ${each.state.padEnd(7)}  ${each.do}  ${brief(each.about, 60)}`,
          );
        }

        if (requests.length === 0) {
          say("Nothing was asked of the app.");
        }

        result = {requests};
        return;
      }

      if (verb === "show") {
        const found = requests.filter((each) =>
          each.id.startsWith(words[1] ?? " "),
        );
        if (found.length !== 1) {
          throw new Fail(
            "Say which request, by its id: sri app list gives them.",
          );
        }

        for (const line of lines(found[0], namer(indexOf(library)))) {
          say(line);
        }

        result = found[0];
        return;
      }

      // Anything else is a request: its arguments are said as --key value,
      // and one that names a thing of the library is said as everywhere.
      const args: Record<string, unknown> = {};
      let about: string | undefined;
      let wait = 0;
      const things = indexOf(library);
      for (let at = 1; at < words.length; at++) {
        const word = words[at]!;
        const value = words[at + 1];
        if (!word.startsWith("--") || value === undefined) {
          throw new Fail(
            `What the app needs is said as --key value; ${quote(word)} is not that.`,
            "sri help app lists what can be asked.",
          );
        }

        at++;
        const key = word.slice(2);
        if (key === "about") {
          about = value;
        } else if (key === "wait") {
          wait = seconds(value, 0);
        } else if (
          ["meeting", "project", "answer"].includes(key) &&
          verb !== "held"
        ) {
          args[key] = pick(things, value, [kindSaid(key)], key).id;
        } else {
          let read: unknown = value;
          if (/^[[{]|^(?:true|false|null|-?\d+(?:\.\d+)?)$/.test(value)) {
            try {
              read = JSON.parse(value);
            } catch {
              read = value;
            }
          }

          args[key] = read;
        }
      }

      if (
        verb === "held" &&
        typeof args.what === "string" &&
        heldApprovals.has(args.what) &&
        !place(library)?.approve
      ) {
        throw new Fail(
          "Approving a research meeting's shared notes and publishing them are the person's own yes, and they have not said that an agent may give it.",
          [
            "You prepare and they decide: tell them the notes wait for their approval, on the meeting's page in the app.",
            'If they want you to do it for them, they tick "Let them say yes for me" in the app, under Agents. sri whoami says how it stands.',
          ],
        );
      }

      if (verb === "calendar" && args.what === "cancel") {
        const plan = library.plans.find((each) => each.id === args.meeting);
        if (plan?.event && plan.event.organiser !== "") {
          // The app cancels by deleting the event in Google Calendar, which
          // tells everyone invited. For an event it made that is the
          // meaning of "cancel"; one that was in the calendar already and
          // only linked to is not an agent's to delete.
          throw new Fail(
            `${quote(plan.title)} is linked to an event that the app did not make (it is ${plan.event.organiser}'s in the calendar). Cancelling it through the app would delete that event and tell everyone invited, so the tool does not ask for it.`,
            "The person cancels or unlinks it themselves, in the app or in Google Calendar.",
          );
        }
      }

      await askApp(
        library,
        {do: verb, args},
        about ??
          `${verb} ${Object.values(args)
            .map((each) =>
              typeof each === "string" && things.has(each)
                ? naming(things.get(each)!)
                : brief(JSON.stringify(each), 40),
            )
            .join(", ")}`.trim(),
        wait,
      );
    },

    async file(words) {
      const {args, opts} = parse(words.slice(1), {out: "value"});
      const library = await sync();
      // The library's own place has the files of everything, where the
      // person lets agents see it; a project has those of the artifacts
      // that are shared in it.
      const where = place(library);
      switch (words[0]) {
        case undefined:
        case "list": {
          const rows = library.papers;
          if (rows.length === 0 && !where) {
            needPlace(library);
          }

          for (const paper of rows) {
            const within = paperProjects(paper).flatMap((id) => {
              const project = library.projects.find((each) => each.id === id);
              return project ? [quote(project.title)] : [];
            });
            say(
              `${short(paper.id)}  ${paper.title}${path.extname(paper.fileName)}  ${paper.size} bytes${paper.ofAnswer ? "  (an answer's file)" : ""}${within.length > 0 ? `  shared in ${within.join(", ")}` : ""}`,
            );
          }

          if (rows.length === 0) {
            say("The person has no artifacts.");
          } else if (!where) {
            say("");
            say(
              `These are the artifacts shared in the person's projects. Those in no project you do not see: that takes "Everything in my ${workspaceName}, not only my projects", under Agents in the app.`,
            );
          }

          result = {artifacts: rows};
          return;
        }

        case "get": {
          const found = one(library, args.join(" "), "paper");
          const paper = library.papers.find((each) => each.id === found.id)!;
          const places = [
            ...new Set([
              ...(where ? [where.id] : []),
              ...paperProjects(paper).filter((id) =>
                library.projects.some((each) => each.id === id),
              ),
            ]),
          ];
          if (places.length === 0) {
            needPlace(library);
          }

          let answer: Answer | undefined;
          for (const id of places) {
            // eslint-disable-next-line no-await-in-loop
            answer = await ask("GET", `/projects/${id}/files/${paper.id}`);
            if (answer.status === 200 && answer.bytes) {
              break;
            }
          }

          if (answer?.status !== 200 || !answer.bytes) {
            throw new Fail(
              answer === undefined || answer.status === 404
                ? "Its file is not on the service (yet): an app that has it sends files a few at a time when it is open, and none over the service's limit."
                : `The file could not be fetched: ${refusal(answer)}.`,
            );
          }

          const file =
            opts.out ??
            `${paper.title.replaceAll(/[^\w.\- ]/g, "_").slice(0, 80)}${path.extname(paper.fileName)}`;
          fs.writeFileSync(file, answer.bytes);
          say(`${file}  (${answer.bytes.length} bytes)`);
          result = {id: paper.id, file, size: answer.bytes.length};
          return;
        }

        case "put": {
          if (args[0] === undefined) {
            throw new Fail("Say which file: sri file put FILE");
          }

          let bytes: Buffer;
          try {
            bytes = fs.readFileSync(args[0]);
          } catch (error) {
            throw new Fail(
              `Cannot read ${args[0]}: ${error instanceof Error ? error.message : ""}`,
            );
          }

          const id = `upload-${crypto.randomUUID()}`;
          const answer = await ask(
            "PUT",
            `/projects/${needPlace(library).id}/files/${id}`,
            bytes,
          );
          if (answer.status !== 200) {
            throw new Fail(
              `The service did not take the file: ${refusal(answer)}.`,
            );
          }

          const name = path.basename(args[0]);
          say(
            `On the service as ${id} (${bytes.length} bytes). The app takes it in with:`,
          );
          say(
            `  sri app add-artifact --upload ${id} --fileName ${quote(name)} [--title T] [--project P] [--answer ANSWER]`,
          );
          result = {upload: id, fileName: name, size: bytes.length};
          return;
        }

        default: {
          throw new Fail(
            `"sri file ${words[0]}" is not a command.`,
            "There is: sri file list | get ARTIFACT [--out FILE] | put FILE",
          );
        }
      }
    },

    async due(words) {
      const {opts} = parse(words, {list: "flag"});
      let library = await sync();
      const due = dueNow(library, now());
      const things = indexOf(library);
      const rows = [];
      for (const one of due) {
        const about = things.get(one.about);
        say(
          `${effectWords[one.what]}, of ${about ? naming(about) : short(one.about)}: ${
            one.owed
              ? `owed since ${one.owed.since.slice(0, 16).replace("T", " ")} UTC${one.owed.reason === "" ? "" : `, because ${one.owed.reason}`}`
              : "due now"
          }`,
        );
        if (one.owed) {
          const project = library.projects.find((each) =>
            each.owed.some((owed) => owed.id === one.owed?.id),
          );
          say(
            `  (If it is not wanted after all: sri act owed-drop --projectId ${short(project?.id ?? "")} --owedId ${short(one.owed.id)})`,
          );
        }

        let outcome: Outcome | undefined;
        let event;
        if (one.what === "calendar") {
          const plan = library.plans.find((each) => each.id === one.about)!;
          event = eventFor(library, plan);
          say(
            `  ${event.summary}, ${event.start} to ${event.end}, for ${event.attendees.join(", ") || "nobody else"}.`,
          );
          say(
            `  Make it in the person's own Google Calendar if you can reach it, and link it: sri meeting event ${short(plan.id)} gives the event whole and the line to link it with.`,
          );
          say(`  Otherwise leave it: ${appMakes(library)}.`);
        } else if (!opts.list) {
          // eslint-disable-next-line no-await-in-loop
          outcome = await settle(one);
          library = store.read();
        }

        rows.push({
          what: one.what,
          about: one.about,
          owed: one.owed ?? null,
          ...(outcome && {done: outcome.done, reason: outcome.reason}),
          ...(event && {event}),
        });
      }

      if (due.length === 0) {
        say("Nothing is due or owed.");
      }

      // Apart: the reminders of memos. They are the app's alone, of the
      // person whose meeting it is: the tool says how each stands, and
      // sends, schedules and notes nothing.
      const reminders = memoReminders(library, now()).map((plan) => ({
        meeting: plan.id,
        title: plan.title,
        project:
          library.projects.find((each) => each.id === plan.projectId)?.title ??
          "",
        date: plan.date,
        time: plan.time,
        // How many direct messages were put in Zulip ahead of time, from
        // the person's own account, and for when.
        scheduled: plan.scheduled?.ids.length ?? 0,
        scheduledFor: plan.scheduled?.at ?? null,
        // Whether that account is the person's own: what waits from the
        // account of whoever the meeting was before is theirs to take back.
        scheduledByPerson:
          plan.scheduled !== null &&
          plan.scheduled.by ===
            library.people.find((each) => each.id === library.me)?.zulipId,
      }));
      if (reminders.length > 0) {
        say("");
        say(
          "The memo of these checkpoints of the person's is due and not written. Reminding the project's people of it is their app's alone, not yours and not the bot's:",
        );
        for (const one of reminders) {
          say(
            `  ${short(one.meeting)}  ${one.title}  (${one.project}), ${one.date ?? ""} ${one.time ?? ""}: ${
              one.scheduled > 0
                ? `${plural(one.scheduled, "reminder")} ${one.scheduled === 1 ? "was" : "were"} put in Zulip ahead of time, from ${one.scheduledByPerson ? "the person's own account" : "the account of whoever the meeting was before"}, for ${(one.scheduledFor ?? "").slice(0, 16).replace("T", " ")} UTC: Zulip sends ${one.scheduled === 1 ? "it" : "them"} whether or not an app is open.`
                : "no reminder waits in Zulip. The person's app sends it when it is next open before the meeting, and only where the project's Zulip channel is private."
            }`,
          );
        }

        say(
          "  Nothing is posted for these and nothing is noted as owed. Write the memo if you have what it takes (sri act plan-memo --id MEETING --memo JSON), or tell the person.",
        );
      }

      // Apart: proposals that wait on meetings nobody owns. That they are
      // ready is said in Zulip by the owner's app or for the owner, so of
      // these nobody is told, and nothing here is the person's to post.
      const nobodys = unownedProposals(library, now()).map((plan) => ({
        meeting: plan.id,
        title: plan.title,
        project:
          library.projects.find((each) => each.id === plan.projectId)?.title ??
          "",
        proposals: (plan.follow?.cards ?? []).filter(
          (card) => card.state === "proposed",
        ).length,
        from: plan.follow?.from ?? "",
      }));
      if (nobodys.length > 0) {
        say("");
        say(
          "Nobody owns these meetings, so nobody is told that proposals wait on them:",
        );
        for (const one of nobodys) {
          say(
            `  ${short(one.meeting)}  ${one.title}  (${one.project}): ${plural(one.proposals, "proposal")} nobody has decided`,
          );
        }

        say(
          "  Tell the person. A meeting is made someone's in the app, or with sri act plan-owner --id MEETING --ownerId me; its owner is then the one for whom it is said in the meeting's thread that proposals are ready.",
        );
      }

      result = {due: rows, reminders, unowned: nobodys};
    },

    async vote(words) {
      const {args} = parse(words, {});
      const kind = args[0];
      const value = {up: 1, down: -1, none: 0}[args[2] ?? ""];
      if ((kind !== "topic" && kind !== "message") || value === undefined) {
        throw new Fail(
          "sri vote topic|message MESSAGE up|down|none",
          "sri help votes says how it goes.",
        );
      }

      const id = messageId(args[1]);
      const answer = await asked("PUT", `/votes/${kind}/${id}`, {value});
      if (answer.status !== 200) {
        throw new Fail(
          `Not voted: ${refusal(answer)}.`,
          answer.status === 403 &&
            /agent/.test(refusal(answer)) &&
            /only/.test(refusal(answer))
            ? "This overlay service does not let an agent vote yet."
            : [],
        );
      }

      const now = z
        .object({
          score: z.number(),
          my_vote: z.number(),
          my_vote_via: z.string().optional(),
        })
        .parse(answer.body);
      const told = `${value === 0 ? "The person's vote is withdrawn" : `The person's vote is ${value === 1 ? "up" : "down"}, cast through you`}. The ${kind}'s score is now ${now.score}.`;
      say(told);
      keep(
        "log.json",
        [
          ...log(),
          {
            at: new Date().toISOString(),
            type: "vote",
            action: {kind, id, value},
            said: [`${kind} ${id}: ${told}`],
            removed: [],
          },
        ].slice(-300),
      );
      result = {kind, id, ...now};
    },

    async votes(words) {
      parse(words, {});
      const answer = z
        .object({
          votes: z.array(
            z.object({
              kind: z.string(),
              target_id: z.number(),
              value: z.number(),
              via: z.string(),
              updated: z.number(),
              stream_id: z.number(),
            }),
          ),
        })
        .parse(await call("GET", "/votes/agents"));
      for (const one of answer.votes) {
        say(
          `${one.kind} ${one.target_id}  ${one.value > 0 ? "up" : "down"}  through ${one.via}  ${new Date(one.updated * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC  (channel ${one.stream_id})`,
        );
      }

      if (answer.votes.length === 0) {
        say("No vote of the person's stands that an agent cast.");
      }

      result = answer;
    },

    async posts(words) {
      const {args} = parse(words, {});
      const library = await sync();
      const found = one(library, args.join(" "), "project");
      const answer = z
        .object({posts: z.array(z.record(z.string(), z.unknown()))})
        .parse(await call("GET", `/projects/${found.id}/posts`));
      for (const post of answer.posts) {
        say(
          `${String(post.id)}  ${String(post.state)}  ${new Date(Number(post.created) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC  through ${String(post.via)}  ${
            post.stream_id === null || post.stream_id === undefined
              ? `direct, to ${Array.isArray(post.user_ids) ? post.user_ids.map((id) => library.people.find((each) => each.zulipId === id)?.name ?? `Zulip user ${String(id)}`).join(", ") : "nobody"}`
              : `channel ${String(post.stream_id)}, topic ${quote(post.topic)}`
          }`,
        );
      }

      if (answer.posts.length === 0) {
        say("The bot has posted nothing for the person in this project.");
      }

      result = answer;
    },

    async scores(words) {
      const {opts} = parse(words, {topics: "value", messages: "value"});
      const ids = (said: string | undefined): number[] =>
        (said ?? "")
          .split(",")
          .filter((one) => one.trim() !== "")
          .map((one) => messageId(one.trim()));
      const body = {topics: ids(opts.topics), messages: ids(opts.messages)};
      if (body.topics.length + body.messages.length === 0) {
        throw new Fail(
          "Say of what: sri scores --topics MESSAGE,MESSAGE --messages MESSAGE,MESSAGE",
        );
      }

      const answer = z
        .object({
          topics: z.record(z.string(), z.record(z.string(), z.unknown())),
          messages: z.record(z.string(), z.record(z.string(), z.unknown())),
        })
        .parse(await call("POST", "/scores", body));
      for (const kind of ["topics", "messages"] as const) {
        for (const [id, one] of Object.entries(answer[kind])) {
          say(
            `${kind === "topics" ? "topic" : "message"} ${id}: score ${String(one.score)}, the person's vote ${one.my_vote === 1 ? "up" : one.my_vote === -1 ? "down" : "none"}${one.my_vote_via ? ` (cast through ${String(one.my_vote_via)})` : ""}`,
          );
        }
      }

      result = answer;
    },

    async top(words) {
      const {opts} = parse(words, {
        kind: "value",
        stream: "value",
        days: "value",
        limit: "value",
        bots: "flag",
      });
      const query = new URLSearchParams({
        kind: opts.kind ?? "topic",
        ...(opts.stream !== undefined && {stream_id: opts.stream}),
        ...(opts.days !== undefined && {
          since: String(now().getTime() / 1000 - Number(opts.days) * 86_400),
        }),
        ...(opts.limit !== undefined && {limit: opts.limit}),
        ...(opts.bots !== undefined && {include_bots: "true"}),
      });
      const answer = z
        .object({
          kind: z.string(),
          targets: z.array(
            z.object({
              target_id: z.number(),
              stream_id: z.number(),
              score: z.number(),
            }),
          ),
        })
        .parse(await call("GET", `/top?${query.toString()}`));
      for (const one of answer.targets) {
        say(
          `${answer.kind} ${one.target_id}  score ${one.score}  (channel ${one.stream_id})`,
        );
      }

      if (answer.targets.length === 0) {
        say("Nothing has a score above zero there.");
      }

      result = answer;
    },

    async held(words) {
      const {args, opts} = parse(words, {transcript: "flag"});
      const library = await sync();
      const where = needPlace(library);
      const docs = [...share.seen(where.id)];
      const meetings = docs
        .filter(([key]) => key.startsWith("held/"))
        .map(([, doc]) => doc.body);
      if (args[0] === undefined) {
        for (const meeting of meetings) {
          say(
            `${String(meeting.meeting)}  ${String(meeting.start).slice(0, 16)}  ${String(meeting.title)}`,
          );
        }

        if (meetings.length === 0) {
          say("No meetings with notes are kept on the person's computer.");
        }

        result = {meetings};
        return;
      }

      const wanted = args.join(" ").toLowerCase();
      const found = meetings.filter(
        (meeting) =>
          String(meeting.meeting).toLowerCase().startsWith(wanted) ||
          String(meeting.title).toLowerCase().includes(wanted),
      );
      if (found.length !== 1) {
        throw new Fail(
          found.length === 0
            ? `No held meeting ${quote(args.join(" "))}.`
            : `${quote(args.join(" "))} is more than one held meeting: say it by its id.`,
          "sri held lists them.",
        );
      }

      const meeting = found[0]!;
      const said = docs
        .filter(
          ([key, doc]) =>
            key.startsWith("transcript/") &&
            doc.body.meeting === meeting.meeting,
        )
        .toSorted(([, a], [, b]) => Number(a.body.part) - Number(b.body.part))
        .map(([, doc]) => String(doc.body.text))
        .join("");
      if (opts.transcript) {
        say(said === "" ? "(nothing of what was said is kept)" : said);
      } else {
        for (const line of lines(meeting, () => undefined)) {
          say(line);
        }
      }

      result = {...meeting, ...(opts.transcript && {transcript: said})};
    },
  };

  // ------------------------------------------------------ the command

  let code = 0;
  const errors: string[] = [];
  try {
    const words = argv.filter((word, at) => {
      // --json anywhere but as the value of an action's own --json.
      if (
        word === "--json" &&
        !(argv.includes("act") && argv[at + 1]?.trimStart().startsWith("{"))
      ) {
        json = true;
        return false;
      }

      return true;
    });
    let name = words.shift() ?? "help";
    if (name === "--help" || name === "-h") {
      name = "help";
    }

    if (words.includes("--help") || words.includes("-h")) {
      words.splice(
        0,
        words.length,
        ...(name === "act" || name === "actions"
          ? ["act"]
          : name === "meeting"
            ? ["follow-up"]
            : ["file", "held", "app"].includes(name)
              ? ["app"]
              : ["vote", "votes", "scores", "top"].includes(name)
                ? ["votes"]
                : name in details
                  ? [name]
                  : []),
      );
      name = "help";
    }

    const command = commands[name];
    if (!command) {
      const near = nearest(name, Object.keys(commands));
      throw new Fail(
        `"sri ${name}" is not a command.${near ? ` Did you mean "sri ${near}"?` : ""}`,
        actionNamed(name)
          ? `${name} is an action: sri act ${name} --field value ...`
          : "sri help gives the manual.",
      );
    }

    await command(words);
  } catch (error) {
    if (!(error instanceof Fail)) {
      throw error;
    }

    code = 1;
    errors.push(`sri: ${error.message}`, ...error.hints);
    if (json) {
      result = {error: error.message, hints: error.hints.filter(Boolean)};
    }
  }

  const printed =
    json && result !== undefined
      ? JSON.stringify(result, null, 2)
      : out.join("\n");
  const beside = [...notes.map((note) => `sri: note: ${note}`), ...errors];
  return {
    code,
    stdout: printed === "" ? "" : `${printed}\n`,
    stderr: beside.length === 0 ? "" : `${beside.join("\n")}\n`,
  };
}

// The library's form, for whoever reads `sri library --json`.
export const libraryForm = (): unknown =>
  z.toJSONSchema(sriLibrarySchema, {io: "output", unrepresentable: "any"});

if (
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href
) {
  try {
    const done = await run(process.argv.slice(2));
    process.stdout.write(done.stdout);
    process.stderr.write(done.stderr);
    process.exitCode = done.code;
  } catch (error) {
    process.stderr.write(
      `sri: something went wrong in the tool itself: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 70;
  }
}
