import {z} from "zod";

const title = z.string().trim().min(1).max(240);
const projectLink = z.uuid().nullable();
// A calendar day in local time, without a time of day or a zone.
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/v);

// Where a next step stands: still to do, done, at risk of not being done
// by its day, or renegotiated (its words or its day were changed by
// agreement).
export const sriStepStatuses = {
  open: "Open",
  done: "Done",
  risk: "At risk",
  renegotiated: "Renegotiated",
} as const;
const stepStatus = z.enum(["open", "done", "risk", "renegotiated"]);

// A next step of a project: something someone committed to do. `ownerId`
// is whose it is to do, `planId` the planned meeting it came out of, `due`
// the day it is to be done by; all null where nobody said. `history` says
// who set which status when, on which meeting's page, and for
// "renegotiated" the words and the day it had before. `done` is kept
// beside `status` for what was written before there were statuses, and for
// what still writes only it: the two are made to agree when it is read.
const task = z
  .object({
    id: z.uuid(),
    text: title,
    done: z.boolean(),
    ownerId: z.uuid().nullable().default(null),
    planId: z.uuid().nullable().default(null),
    due: day.nullable().default(null),
    status: stepStatus.default("open"),
    history: z
      .array(
        z.object({
          at: z.string(),
          by: z.string().max(120).default(""),
          status: stepStatus,
          planId: z.uuid().nullable().default(null),
          text: z.string().max(240).default(""),
          due: day.nullable().default(null),
        }),
      )
      .max(60)
      .default([]),
  })
  .transform((step) => ({
    ...step,
    status: step.done
      ? ("done" as const)
      : step.status === "done"
        ? ("open" as const)
        : step.status,
  }));

// Whether an artifact is the person's own work or something they keep as
// context: a paper by others, a reference. Null until they say which.
export const sriPaperKinds = {
  own: "Self-made",
  context: "Context",
} as const;
const paperKind = z.enum(["own", "context"]).nullable();

// The kinds of file the app can show in its own window; any other opens in
// whatever program the system uses for it.
export const sriViewable = [".pdf", ".png", ".jpg", ".jpeg", ".txt", ".md"];

export const sriPaperSchema = z.object({
  id: z.uuid(),
  title,
  fileName: z.string(),
  size: z.number().nonnegative(),
  tags: z.array(z.string().trim().max(40)).max(30),
  projectId: projectLink,
  createdAt: z.string(),
  openedAt: z.string().nullable(),
  kind: paperKind.default(null), // Added later: older libraries lack it
  // What it is and why it is kept, in the person's words. Added later too.
  description: z.string().max(5000).default(""),
  // The file of an answer, kept with it: read from the question's page, and
  // no artifact. It goes when its answer goes (see SriStore.act).
  ofAnswer: z.boolean().default(false),
  // Who added it, by name; "" for one from before that was kept.
  by: z.string().max(120).default(""),
});

// The domain of the organization's Google accounts: a Zulip account whose
// address is in it is taken to have that Google account, until said
// otherwise.
export const sriGoogleDomain = "iliad.ac";

const personName = z.string().trim().min(1).max(120);
// A Google account's address, or "" where none is linked.
const googleAddress = z.union([
  z.literal(""),
  z
    .email()
    .max(200)
    .transform((address) => address.toLowerCase()),
]);

// Someone the library knows: a Zulip account of the organization, or a
// name added by hand (`zulipId` null). `google` is the Google account
// linked to them, which is where invitations to meetings go.
export const sriPersonSchema = z.object({
  id: z.uuid(),
  name: personName,
  zulipId: z.number().int().positive().nullable().default(null),
  google: googleAddress.default(""),
});

// Who is in a project. Its managers (`role` owner) are those who let
// people in. `as` says what else someone is in it: its scientific lead, of
// whom there is one, or an observer; "" for a manager or a plain member.
export const sriMemberRoles = {owner: "Manager", member: "Member"} as const;
// What someone is in a project, as the page says and offers it.
export const sriMemberSeats = {
  manager: "Manager",
  lead: "Scientific lead",
  member: "Member",
  observer: "Observer",
} as const;
export type SriMemberSeat = keyof typeof sriMemberSeats;
const members = z
  .array(
    z.object({
      personId: z.uuid(),
      role: z.enum(["owner", "member"]),
      as: z.enum(["", "lead", "observer"]).default(""),
    }),
  )
  .max(500);

// The seat a member has.
export function memberSeat(member: {
  role: "owner" | "member";
  as: "" | "lead" | "observer";
}): SriMemberSeat {
  return member.role === "owner"
    ? "manager"
    : member.as === ""
      ? "member"
      : member.as;
}
// A link to the Zulip channel a project is discussed in, or "".
const channelLink = z.union([
  z.literal(""),
  z.url({protocol: /^https$/v}).max(2000),
]);

export const sriProjectSchema = z.object({
  id: z.uuid(),
  title,
  description: z.string().max(2000),
  notes: z.string().max(200_000),
  tasks: z.array(task).max(1000),
  createdAt: z.string(),
  openedAt: z.string().nullable(),
  members: members.default([]), // Added later, as is the channel
  channel: channelLink.default(""),
  // Kept on the overlay service for the people in it (see sri-share.ts),
  // which then says who is in it. A project is put there by itself once
  // it is made; `left` says that it was there and is not any more for this
  // person (taken out of it, or it is gone there), so that it is not put
  // back unasked.
  shared: z.boolean().default(false),
  left: z.boolean().default(false),
  // The Zulip accounts that were last seen both in the project and in its
  // channel: what tells someone newly put in one from someone taken out of
  // the other (see SriWorkspace.syncChannelPeople). This computer's own.
  channelPeople: z.array(z.number().int().positive()).max(2000).default([]),
  // The one conversation of its channel that its meetings are posted in,
  // as a link; "" until one is named or made.
  meetings: channelLink.default(""),
  // What else bears on it: Zulip conversations and pages elsewhere (the
  // wiki), each a link with what it is called.
  links: z
    .array(
      z.object({
        id: z.uuid(),
        url: z.url({protocol: /^https$/v}).max(2000),
        title: z.string().trim().max(240).default(""),
      }),
    )
    .max(200)
    .default([]),
});

const questionText = z.string().trim().min(1).max(500);
const questionDetail = z.string().max(5000);
const answerText = z.string().trim().min(1).max(20_000);
const person = z.string().trim().max(120);

// The people working on a question, by name, each once.
const people = z.array(person.min(1)).max(40);

// Links to the Zulip conversations a question came out of.
const threads = z.array(z.url({protocol: /^https$/v}).max(2000)).max(20);

// Who a bundle of questions is sent to, and so who answers them.
export const sriDestinations = {
  anthropic: "Anthropic",
  swarm: "Our swarm",
} as const;
const destination = z.enum(["anthropic", "swarm"]);

// How far an answer gets, in the words of Iliad's question list.
export const sriVerdicts = {
  solved: "Solved according to the spirit",
  letter: "Solved according to the letter, spirit unclear",
  partial: "Not solved / partially solved",
} as const;
const verdict = z.enum(["solved", "letter", "partial"]).nullable();

// A question is the unit of the research: `text` is its short title and
// `detail` its statement. It may point back at Zulip threads, and is at some
// point sent, in a bundle, to whoever will answer it.
export const sriQuestionSchema = z.object({
  id: z.uuid(),
  text: questionText,
  detail: questionDetail,
  projectId: projectLink,
  createdAt: z.string(),
  askedBy: person.default(""),
  threads: threads.default([]),
  sentTo: destination.nullable().default(null),
  sentAt: z.string().nullable().default(null),
  // The day it was asked, where that is not the day it was written down
  // here (`createdAt`). Added later, as are the two below.
  askedOn: day.nullable().default(null),
  // Who is working on it, by name.
  people: people.default([]),
  // One of the examples a new library starts with. Nothing is known about
  // when it was asked, sent or answered, so no date is shown for it.
  sample: z.boolean().default(false),
});

// An answer belongs to one question. It says who gave it ("self" for one
// written here by hand), may carry a verdict, and may have a file of its
// own (`paperId`) that holds it in full. That file is kept in the same
// place as artifacts' files but is none: see `ofAnswer`.
export const sriAnswerSchema = z.object({
  id: z.uuid(),
  questionId: z.uuid(),
  text: answerText,
  paperId: z.uuid().nullable(),
  createdAt: z.string(),
  title: z.string().trim().max(240).default(""),
  from: z.enum(["anthropic", "swarm", "self"]).default("self"),
  verdict: verdict.default(null),
  // Its key points, one to a line, each "Label: what it says" (Covered,
  // Missing, Method, Sizes on Iliad's list).
  summary: z.string().max(5000).default(""),
  // The day it was given, where that is not the day it was posted here.
  answeredOn: day.nullable().default(null),
});

const label = z.string().trim().min(1).max(80);
const sprint = z
  .object({label, start: day, end: day})
  .refine((value) => value.start <= value.end, {
    message: "The sprint must end on or after the day it starts.",
  })
  .nullable();

// Something with a date that the group goes to or works towards: a retreat,
// a deadline. `end` is its last day when it runs over several. `dismissed`
// says its notice in the bar across the top was closed.
export const sriEventSchema = z
  .object({
    id: z.uuid(),
    label,
    date: day,
    end: day.nullable().default(null),
    place: z.string().trim().max(200).default(""),
    detail: z.string().max(5000).default(""),
    dismissed: z.boolean().default(false),
  })
  .refine((value) => value.end === null || value.date <= value.end, {
    message: "The event must end on or after the day it starts.",
  });

// The sprint the status bar counts down to. `event` and `dismissed` are from
// when there was one event, kept here; SriStore.seedSchedule moves it into
// the library's events.
export const sriScheduleSchema = z.object({
  event: z.object({label, date: day}).nullable().default(null),
  sprint,
  dismissed: z.boolean().default(false),
});

// A meeting that is planned, in a project: when it is, who is in it and
// what each is there as, and the questions it is about. For each question
// it says what the meeting is to reach (`goal`), who owns that, what would
// count as success, what is going to be tried and what has been tried; and,
// once it was held, what was agreed and what happens next (`outcome`).
// `thread` is the Zulip conversation it was posted as.
export const sriPlanRoles = ["Moderator", "Lead", "Audit"] as const;
const planText = z.string().max(2000);
const planItem = z.object({
  questionId: z.uuid(),
  goal: planText.default(""),
  ownerId: z.uuid().nullable().default(null),
  success: planText.default(""),
  toTry: planText.default(""),
  tried: planText.default(""),
  outcome: z.string().max(5000).default(""),
});
const planRole = z.string().trim().max(40);

// What kind of meeting one is, which says how its agenda starts out: a
// kick-off opens a sprint, a checkpoint is the weekly look at how it goes,
// a round-off closes it with a decision; a plain one has no parts but the
// questions put on it.
export const sriPlanTypes = {
  plain: "Meeting",
  kickoff: "Kick-off",
  checkpoint: "Checkpoint",
  roundoff: "Round-off",
} as const;
const planType = z.enum(["plain", "kickoff", "checkpoint", "roundoff"]);
export type SriPlanType = z.infer<typeof planType>;

// A part of a meeting's agenda that is not a question: its name, how long
// it is given, and what is noted under it. `kind` says what it shows
// besides: the commitments of the meeting before it in its series with
// where each stands (`commitments`), the blockers and key updates
// (`blockers`), the commitments made at this meeting (`next`), the
// decision to continue, pivot or stop (`decision`), or nothing (`text`).
const planPart = z.object({
  id: z.uuid(),
  kind: z.enum(["text", "commitments", "blockers", "next", "decision"]),
  title,
  minutes: z.number().int().min(0).max(600).nullable().default(null),
  notes: z.string().max(5000).default(""),
});
export type SriPlanPart = z.infer<typeof planPart>;
export const sriDecisions = {
  continue: "Continue",
  pivot: "Pivot",
  stop: "Stop",
} as const;

// The parts a meeting of a type starts out with; all of them can be
// changed, taken away and added to.
export function planTemplate(
  type: SriPlanType,
): Array<Pick<SriPlanPart, "kind" | "title" | "minutes">> {
  switch (type) {
    case "checkpoint": {
      return [
        {kind: "commitments", title: "To-do check", minutes: 10},
        {kind: "blockers", title: "Blockers and key updates", minutes: 20},
        {kind: "next", title: "Next week's to-dos", minutes: 10},
      ];
    }

    case "kickoff": {
      return [
        {kind: "text", title: "How the sprint is organised", minutes: null},
        {kind: "text", title: "Object of study", minutes: null},
        {kind: "text", title: "Main hypothesis for the month", minutes: null},
        {kind: "text", title: "Success criteria", minutes: null},
        {kind: "text", title: "4-week deliverables", minutes: null},
        {kind: "text", title: "Decision criteria", minutes: null},
        {kind: "next", title: "Week 1 to-dos", minutes: null},
      ];
    }

    case "roundoff": {
      return [
        {
          kind: "text",
          title: "Review against the sprint charter",
          minutes: null,
        },
        {
          kind: "decision",
          title: "Decision: continue, pivot or stop",
          minutes: null,
        },
        {kind: "text", title: "Retro on the process", minutes: null},
      ];
    }

    default: {
      return [];
    }
  }
}
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/v);
const planLength = z.number().int().min(5).max(1440);

// Whether a name is a time zone this computer knows.
export function isZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", {timeZone: zone}).format(0);
    return zone !== "";
  } catch {
    return false;
  }
}

const planZone = z
  .string()
  .max(60)
  .refine((zone) => zone === "" || isZone(zone), {
    message: "That is not a time zone.",
  });
// What follows from a meeting that was held, as Muse drafted it from the
// meeting's notes: each card is one thing that would be changed, and
// nothing is until a person says yes to it. A card says what it would do
// (`kind`): note what was agreed on a question of the agenda (`outcome`),
// add a next step with whose it is (`todo`), give a question an answer
// (`answer`), plan a meeting to follow this one (`meeting`: `text` is its
// name), or post a summary in the meeting's thread (`post`). People are
// named, not pointed at, so that a card reads the same on every computer.
// `source` is the words of the notes it rests on; `made` what saying yes
// made, by its id or its link.
//
// Three kinds came later: a change of where a next step stands (`status`:
// `stepId` is the step, `status` where it would stand, and for a
// renegotiation `text` and `date` its new words and day), a decision the
// meeting took (`decision`), which goes into the meeting's record, and
// the sprint's charter (`charter`: its parts in `fields`, the day of the
// decision meeting in `date`). A to-do's `date` is the day it is due by;
// a `post` is the meeting's summary, kept on the meeting and copied into
// its thread.
export const sriFollowKinds = {
  outcome: "Agreed",
  todo: "To-do",
  status: "Status of a to-do",
  decision: "Decision",
  answer: "Answer",
  meeting: "Follow-up meeting",
  charter: "Sprint charter",
  post: "Summary",
} as const;
// The parts of a sprint's charter, in the order they are read.
export const sriCharterParts = {
  object: "Object of study",
  hypothesis: "Hypothesis for the month",
  success: "Success criteria",
  deliverables: "4-week deliverables",
  criteria: "Decision criteria",
} as const;
const charterText = z.string().max(3000).default("");
const charterParts = {
  object: charterText,
  hypothesis: charterText,
  success: charterText,
  deliverables: charterText,
  criteria: charterText,
};
export const sriFollowCardSchema = z.object({
  id: z.uuid(),
  kind: z.enum([
    "outcome",
    "todo",
    "answer",
    "meeting",
    "post",
    "status",
    "decision",
    "charter",
  ]),
  stepId: z.uuid().nullable().default(null),
  status: stepStatus.nullable().default(null),
  fields: z.object(charterParts).default({
    object: "",
    hypothesis: "",
    success: "",
    deliverables: "",
    criteria: "",
  }),
  state: z.enum(["proposed", "accepted", "rejected"]).default("proposed"),
  text: z.string().max(5000).default(""),
  questionId: z.uuid().nullable().default(null),
  owner: z.string().trim().max(120).default(""),
  date: day.nullable().default(null),
  time: clock.nullable().default(null),
  questions: z.array(z.uuid()).max(50).default([]),
  people: z
    .array(z.object({name: z.string().trim().max(120), role: planRole}))
    .max(50)
    .default([]),
  source: z.string().max(1000).default(""),
  made: z.string().max(2000).default(""),
  decidedBy: z.string().max(120).default(""),
  decidedAt: z.string().default(""),
});
const follow = z
  .object({
    draftedAt: z.string(),
    by: z.string().max(120), // Who asked for the draft
    from: z.string().max(300), // What was read: which notes
    cards: z.array(sriFollowCardSchema).max(80),
    // That the draft is there was said in the meeting's thread.
    announced: z.boolean().default(false),
  })
  .nullable()
  .default(null);

// The weekly memo a checkpoint is prepared with: a few lines on where the
// project stands, what changed, what blocks it and what is committed to
// for the week after. One for a checkpoint, by whoever writes it.
const memoText = z.string().max(2000).default("");
export const sriMemoParts = {
  state: "Current state",
  changed: "What changed",
  blockers: "Blockers",
  next: "Next week's to-dos",
} as const;
const memo = z
  .object({
    state: memoText,
    changed: memoText,
    blockers: memoText,
    next: memoText,
    by: z.string().max(120).default(""),
    at: z.string(),
  })
  .nullable()
  .default(null);

// A sprint's charter, kept on the kick-off of its series: what is studied,
// the hypothesis for the month, what counts as success, what is delivered
// in four weeks, by what the decision is taken, and the day of the
// decision meeting. Approved, it says by whom.
const charter = z
  .object({
    ...charterParts,
    decisionDay: day.nullable().default(null),
    by: z.string().max(120).default(""),
    at: z.string(),
    approvedBy: z.string().max(120).default(""),
    approvedAt: z.string().default(""),
  })
  .nullable()
  .default(null);
export type SriCharter = NonNullable<z.infer<typeof charter>>;

export const sriPlanSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  title,
  date: day.nullable(),
  time: clock.nullable(), // In `zone`
  // The time zone its day and time are said in, as "Europe/Amsterdam"; ""
  // for one from before zones were kept, whose time is this computer's.
  zone: planZone.default(""),
  minutes: planLength.default(60),
  people: z.array(z.object({personId: z.uuid(), role: planRole})).max(200),
  // People invited by address alone, who have no Zulip account: they are
  // of this meeting only and are not kept among the library's people.
  guests: z.array(z.email().max(200)).max(100).default([]),
  items: z.array(planItem).max(50),
  // Its type and the parts of its agenda that the type starts it out with
  // (the questions in `items` come after them); and for a round-off, what
  // was decided.
  type: planType.default("plain"),
  // What the meeting is to bring: its objectives or deliverables, in the
  // person's words; and where it is held, if that is said.
  objectives: z.string().max(5000).default(""),
  place: z.string().trim().max(200).default(""),
  parts: z.array(planPart).max(30).default([]),
  decision: z.enum(["", "continue", "pivot", "stop"]).default(""),
  // The series it is one meeting of, if it repeats: every `weeks` weeks.
  // Each meeting of a series is a meeting of its own, with its own agenda,
  // to-dos, record and thread. `slot` is the day the series' rule gives
  // this one, which stays when the meeting alone is moved: it is how its
  // place in the one repeating calendar event is found.
  series: z
    .object({
      id: z.uuid(),
      weeks: z.number().int().min(1).max(52),
      slot: day,
    })
    .nullable()
    .default(null),
  // What is to be read before the meeting: artifacts of this library
  // (`paperId`, this computer's own) and, once the file was put in Zulip
  // for the others, where it is there (`url`).
  reading: z
    .array(
      z.object({
        id: z.uuid(),
        title,
        paperId: z.uuid().nullable().default(null),
        url: z.string().max(2000).default(""),
      }),
    )
    .max(50)
    .default([]),
  held: z.boolean().default(false),
  // Whose meeting it is: the one who runs it. Their app sends the reminder
  // of the memo, and it is their agent that reads its transcript.
  ownerId: z.uuid().nullable().default(null),
  // Its record, once it was held: what it came to in a few lines, and the
  // decisions it took. The to-dos it made are the project's (`planId`).
  summary: z.string().max(5000).default(""),
  decisions: z
    .array(
      z.object({
        id: z.uuid(),
        text: z.string().trim().min(1).max(1000),
        by: z.string().max(120).default(""),
        at: z.string(),
      }),
    )
    .max(100)
    .default([]),
  // For a checkpoint: its weekly memo, and when its people were reminded
  // that there was none ("" if they were not).
  memo,
  reminded: z.string().default(""),
  // For a kick-off: the charter of the sprint it opens.
  charter,
  // What follows from it, once it was held and that was drafted.
  follow,
  thread: z.string().max(2000).default(""),
  // The event it is in Google Calendar, once it was put there: the event's
  // page, its Meet link, and the addresses that were invited when it was
  // last sent. Only the main process writes this (SriStore.setPlanEvent).
  event: z
    .object({
      id: z.string().min(1).max(1024),
      url: z.string().max(2000),
      meet: z.string().max(2000),
      invited: z.array(z.string().max(200)).max(200),
      sentAt: z.string(),
      // Whose calendar it is in: only they can change or cancel it. Null
      // for one from before this was kept, which was this computer's.
      by: z.uuid().nullable().default(null),
      // For a meeting of a series: the repeating event this one is an
      // occurrence of ("" for an event of its own).
      master: z.string().max(1024).default(""),
      // An event that was in the calendar already and was linked to: whose
      // it is there ("" for one the app made). One that is someone else's
      // (`foreign`) is theirs alone to change.
      organiser: z.string().max(200).default(""),
      foreign: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  createdAt: z.string(),
});

// What the person lets their agents have beyond the projects they share
// (sri-cli/, and "the library's own place" in sri-share.ts). `see`: the
// whole library is kept on the overlay service for them, in a place of its
// own whose id is `space`. `act`: this app does for them what only it can
// (the calendar, a post in Zulip, deleting a project). Both are off until
// the person says otherwise. `kept` are the projects that are on the
// service for agents alone, by `see` and not by the person's sharing them:
// those are taken off again when `see` is switched off.
const agents = z
  .object({
    see: z.boolean().default(false),
    act: z.boolean().default(false),
    space: z.uuid().nullable().default(null),
    kept: z.array(z.uuid()).max(5000).default([]),
  })
  .default({see: false, act: false, space: null, kept: []});

// Questions, answers and the schedule were added after the first libraries
// were written, so a file without them is still a valid library. A null
// schedule means none was ever set; see SriStore.seedSchedule.
export const sriLibrarySchema = z.object({
  version: z.literal(1),
  papers: z.array(sriPaperSchema),
  projects: z.array(sriProjectSchema),
  questions: z.array(sriQuestionSchema).default([]),
  answers: z.array(sriAnswerSchema).default([]),
  schedule: sriScheduleSchema.nullable().default(null),
  events: z.array(sriEventSchema).max(500).default([]),
  // Everyone the library knows, and which of them the person at this
  // computer is, once Zulip has said.
  people: z.array(sriPersonSchema).max(5000).default([]),
  me: z.uuid().nullable().default(null),
  plans: z.array(sriPlanSchema).max(2000).default([]),
  sampled: z.boolean().default(false), // The sample questions were added.
  sampleRound: z.number().int().default(0), // Which edition of them.
  agents,
});

export const sriActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("create-project"),
    title,
    description: z.string().max(2000),
    channel: channelLink.default(""),
  }),
  z.object({
    type: z.literal("save-project"),
    id: z.uuid(),
    title,
    description: z.string().max(2000),
    notes: z.string().max(200_000),
    tasks: z.array(task).max(1000),
    channel: channelLink.optional(), // Left out, it stays as it is
  }),
  // The organization's Zulip accounts as Zulip lists them, and which of
  // them is signed in here.
  z.object({
    type: z.literal("sync-people"),
    me: z.number().int().positive().nullable(),
    people: z
      .array(
        z.object({
          zulipId: z.number().int().positive(),
          name: personName,
          email: z.string().max(320),
        }),
      )
      .max(5000),
  }),
  // Links a Google account to someone, or with "" takes the link away.
  z.object({
    type: z.literal("link-google"),
    personId: z.uuid(),
    google: googleAddress,
  }),
  // Puts someone in a project, by name: the person the library knows
  // under that name, or else a new one.
  z.object({type: z.literal("add-member"), id: z.uuid(), name: personName}),
  z.object({
    type: z.literal("member-role"),
    id: z.uuid(),
    personId: z.uuid(),
    role: z.enum(["owner", "member"]),
  }),
  // What else a member is in the project: its scientific lead (the one
  // who was is a plain member then), an observer, or neither.
  z.object({
    type: z.literal("member-as"),
    id: z.uuid(),
    personId: z.uuid(),
    as: z.enum(["", "lead", "observer"]),
  }),
  // The conversation a project's meetings are posted in; and a link to
  // what else bears on the project, added or taken away.
  z.object({
    type: z.literal("project-meetings"),
    id: z.uuid(),
    thread: channelLink,
  }),
  z.object({
    type: z.literal("project-link"),
    id: z.uuid(),
    url: z.url({protocol: /^https$/v}).max(2000),
    title: z.string().trim().max(240).default(""),
  }),
  z.object({
    type: z.literal("project-unlink"),
    id: z.uuid(),
    linkId: z.uuid(),
  }),
  // A sprint's meetings, planned in one go: a series in the project, each
  // meeting with its own day, time, type and, where said, name, length and
  // objectives; all in one time zone and place.
  z.object({
    type: z.literal("plan-sprint"),
    projectId: z.uuid(),
    title,
    zone: planZone,
    place: z.string().trim().max(200).default(""),
    objectives: z.string().max(5000).default(""),
    meetings: z
      .array(
        z.object({
          date: day,
          time: clock.nullable(),
          minutes: planLength.default(60),
          planType,
          title: title.optional(),
          objectives: z.string().max(5000).optional(),
        }),
      )
      .min(1)
      .max(52),
  }),
  z.object({
    type: z.literal("drop-member"),
    id: z.uuid(),
    personId: z.uuid(),
  }),
  // Plans a meeting in a project: about one of its questions, or about none
  // yet. It is the last of the library's plans afterwards.
  z.object({
    type: z.literal("plan-meeting"),
    projectId: z.uuid(),
    questionId: z.uuid().nullable(),
    title: title.optional(),
    planType: planType.optional(),
  }),
  // `scope` says, for a meeting of a series, which of its meetings the
  // change is for: this one, this and those after it, or all. Its name,
  // time, zone and length are then theirs too, and a change of day moves
  // each by as many days; meetings that were held are left as they are.
  // `planType` gives it another type, which is this meeting's alone.
  z.object({
    type: z.literal("save-plan"),
    id: z.uuid(),
    title,
    date: day.nullable(),
    time: clock.nullable(),
    minutes: planLength,
    zone: planZone.optional(), // Left out, it stays as it is
    planType: planType.optional(),
    scope: z.enum(["one", "following", "all"]).default("one"),
    // Left out, these stay as they are.
    objectives: z.string().max(5000).optional(),
    place: z.string().trim().max(200).optional(),
  }),
  // Makes a meeting the first of a series: `count` meetings in all, one
  // every `weeks` weeks. The first is then a kick-off, the last a
  // round-off and those between checkpoints, unless it had a type.
  z.object({
    type: z.literal("plan-repeat"),
    id: z.uuid(),
    weeks: z.number().int().min(1).max(52),
    count: z.number().int().min(2).max(52),
  }),
  // A part of a meeting's agenda: changed, added or taken away; and what
  // a round-off decided.
  z.object({
    type: z.literal("plan-part"),
    id: z.uuid(),
    partId: z.uuid(),
    title: title.optional(),
    minutes: z.number().int().min(0).max(600).nullable().optional(),
    notes: z.string().max(5000).optional(),
  }),
  z.object({type: z.literal("plan-part-add"), id: z.uuid(), title}),
  z.object({
    type: z.literal("plan-part-drop"),
    id: z.uuid(),
    partId: z.uuid(),
  }),
  z.object({
    type: z.literal("plan-decision"),
    id: z.uuid(),
    decision: z.enum(["", "continue", "pivot", "stop"]),
  }),
  // The people of a meeting of a series become those of the meetings after
  // it, or of all its meetings that were not held yet.
  z.object({
    type: z.literal("plan-people-copy"),
    id: z.uuid(),
    scope: z.enum(["following", "all"]),
  }),
  // Invites someone to a meeting by address alone, or takes them off it.
  z.object({
    type: z.literal("plan-guest"),
    id: z.uuid(),
    email: z
      .email()
      .max(200)
      .transform((address) => address.toLowerCase()),
    on: z.boolean(),
  }),
  z.object({
    type: z.literal("plan-question"),
    id: z.uuid(),
    questionId: z.uuid(),
    on: z.boolean(), // On the meeting's list, or off it
  }),
  // What the meeting is to reach on one of its questions; what is left out
  // stays as it is.
  z.object({
    type: z.literal("plan-item"),
    id: z.uuid(),
    questionId: z.uuid(),
    goal: planText.optional(),
    ownerId: z.uuid().nullable().optional(),
    success: planText.optional(),
    toTry: planText.optional(),
    tried: planText.optional(),
    outcome: z.string().max(5000).optional(),
  }),
  // Puts someone in a meeting, by name, as add-member does in a project.
  z.object({type: z.literal("plan-person"), id: z.uuid(), name: personName}),
  z.object({
    type: z.literal("plan-role"),
    id: z.uuid(),
    personId: z.uuid(),
    role: planRole,
  }),
  z.object({
    type: z.literal("plan-drop-person"),
    id: z.uuid(),
    personId: z.uuid(),
  }),
  z.object({type: z.literal("plan-held"), id: z.uuid(), held: z.boolean()}),
  z.object({
    type: z.literal("plan-thread"),
    id: z.uuid(),
    thread: z.union([z.literal(""), z.url({protocol: /^https$/v}).max(2000)]),
  }),
  z.object({
    type: z.literal("delete-plan"),
    id: z.uuid(),
    scope: z.enum(["one", "following", "all"]).default("one"),
  }),
  // An artifact is put on a meeting as something to read before it, or
  // taken off; `plan-reading-url` notes where its file is in Zulip.
  z.object({type: z.literal("plan-reading"), id: z.uuid(), paperId: z.uuid()}),
  z.object({
    type: z.literal("plan-drop-reading"),
    id: z.uuid(),
    readingId: z.uuid(),
  }),
  z.object({
    type: z.literal("plan-reading-url"),
    id: z.uuid(),
    readingId: z.uuid(),
    url: z.union([z.literal(""), z.url({protocol: /^https$/v}).max(2000)]),
  }),
  // What follows from a held meeting: the draft is put on it (the cards
  // already said yes to stay), or taken off; a card is changed before it
  // is decided, said no to or put back; and said yes to, which does what
  // the card says (`by` is who said so).
  z.object({
    type: z.literal("plan-follow"),
    id: z.uuid(),
    follow: z
      .object({
        by: z.string().max(120),
        from: z.string().max(300),
        cards: z.array(sriFollowCardSchema).max(80),
      })
      .nullable(),
  }),
  z.object({
    type: z.literal("follow-card"),
    id: z.uuid(),
    cardId: z.uuid(),
    state: z.enum(["proposed", "rejected"]).optional(),
    by: z.string().max(120).optional(),
    text: z.string().max(5000).optional(),
    owner: z.string().trim().max(120).optional(),
    date: day.nullable().optional(),
    time: clock.nullable().optional(),
    fields: z.object(charterParts).optional(),
  }),
  z.object({
    type: z.literal("follow-accept"),
    id: z.uuid(),
    cardId: z.uuid(),
    by: z.string().max(120),
    // Where a summary was posted: a `post` card is posted by the window,
    // which then says where.
    made: z.string().max(2000).optional(),
  }),
  // That the draft is there was said in the meeting's thread.
  z.object({type: z.literal("follow-announced"), id: z.uuid()}),
  // Whose a meeting is; for one of a series, with a scope.
  z.object({
    type: z.literal("plan-owner"),
    id: z.uuid(),
    ownerId: z.uuid().nullable(),
    scope: z.enum(["one", "following", "all"]).default("one"),
  }),
  // A meeting that is planned here is linked to an event that is in
  // Google Calendar already: its day, time and length become the event's,
  // those invited to it are put in the meeting, and nothing is sent.
  z.object({
    type: z.literal("plan-attach"),
    id: z.uuid(),
    mine: z.boolean(),
    organiser: z.string().max(200).default(""),
    people: z.array(z.string().max(200)).max(200).default([]),
    occurrence: z.object({
      id: z.string().min(1).max(1024),
      date: day,
      time: clock,
      zone: planZone,
      minutes: planLength,
      url: z.string().max(2000).default(""),
      meet: z.string().max(2000).default(""),
    }),
  }),
  // The meeting's record: its summary, and a decision added or taken away.
  z.object({
    type: z.literal("plan-summary"),
    id: z.uuid(),
    summary: z.string().max(5000),
  }),
  z.object({
    type: z.literal("plan-decided"),
    id: z.uuid(),
    text: z.string().trim().min(1).max(1000),
    by: z.string().max(120).default(""),
  }),
  z.object({
    type: z.literal("plan-undecided"),
    id: z.uuid(),
    decisionId: z.uuid(),
  }),
  // A checkpoint's memo is written, changed or taken away (`memo` null);
  // and its people were reminded that there is none.
  z.object({
    type: z.literal("plan-memo"),
    id: z.uuid(),
    memo: z
      .object({
        state: memoText,
        changed: memoText,
        blockers: memoText,
        next: memoText,
      })
      .nullable(),
    by: z.string().max(120).default(""),
  }),
  z.object({type: z.literal("plan-reminded"), id: z.uuid()}),
  // A kick-off's charter is written or changed (`fromNotes`: started from
  // what was noted under the kick-off's parts), taken away, or approved.
  z.object({
    type: z.literal("plan-charter"),
    id: z.uuid(),
    charter: z
      // The day of the decision meeting: left out, it stays as it is;
      // null takes it away.
      .object({...charterParts, decisionDay: day.nullable().optional()})
      .nullable(),
    fromNotes: z.boolean().default(false),
    by: z.string().max(120).default(""),
  }),
  z.object({
    type: z.literal("plan-charter-approve"),
    id: z.uuid(),
    by: z.string().max(120),
  }),
  // An event that is in Google Calendar already becomes a meeting, or, if
  // it repeats, a series of them: one for each occurrence given. Nothing
  // is sent to anyone. `mine` says whether the event is this person's own
  // there; `people` are the addresses invited, who are put in the meeting
  // as far as the library knows whose they are.
  z.object({
    type: z.literal("plan-link"),
    projectId: z.uuid(),
    title,
    // The type of the meeting made of one event; a series' meetings have
    // theirs by their place.
    planType: planType.optional(),
    mine: z.boolean(),
    organiser: z.string().max(200).default(""),
    master: z.string().max(1024).default(""),
    people: z.array(z.string().max(200)).max(200).default([]),
    occurrences: z
      .array(
        z.object({
          id: z.string().min(1).max(1024),
          date: day,
          time: clock,
          zone: planZone,
          minutes: planLength,
          url: z.string().max(2000).default(""),
          meet: z.string().max(2000).default(""),
        }),
      )
      .min(1)
      .max(60),
  }),
  // A next step of a project, on its own: added (with whose it is and the
  // meeting it came out of), changed, or removed.
  z.object({
    type: z.literal("add-task"),
    projectId: z.uuid(),
    text: title,
    ownerId: z.uuid().nullable().default(null),
    planId: z.uuid().nullable().default(null),
    due: day.nullable().default(null),
  }),
  // `by` is who makes the change and `at` the meeting on whose page it is
  // made: both go into the step's history with a change of status. With
  // the status "renegotiated", `text` and `due` are the new words and day,
  // and the old ones are kept in the history.
  z.object({
    type: z.literal("set-task"),
    projectId: z.uuid(),
    id: z.uuid(),
    done: z.boolean().optional(),
    ownerId: z.uuid().nullable().optional(),
    status: stepStatus.optional(),
    due: day.nullable().optional(),
    text: title.optional(),
    by: z.string().max(120).default(""),
    at: z.uuid().nullable().default(null),
  }),
  z.object({
    type: z.literal("delete-task"),
    projectId: z.uuid(),
    id: z.uuid(),
  }),
  // Who was last seen both in a project and in its Zulip channel.
  z.object({
    type: z.literal("channel-people"),
    id: z.uuid(),
    people: z.array(z.number().int().positive()).max(2000),
  }),
  // What the person's agents may see and have done (see `agents` above).
  z.object({type: z.literal("agents"), see: z.boolean(), act: z.boolean()}),
  // A project was put on the service for agents alone.
  z.object({type: z.literal("agents-keep"), id: z.uuid()}),
  z.object({type: z.literal("visit-project"), id: z.uuid()}),
  z.object({type: z.literal("delete-project"), id: z.uuid()}),
  z.object({
    type: z.literal("save-paper"),
    id: z.uuid(),
    title,
    tags: z.array(z.string().trim().max(40)).max(30),
    projectId: projectLink,
    kind: paperKind.optional(), // Left out, the kind stays as it is
    description: z.string().max(5000).optional(), // And so does this
  }),
  // Says only which kind an artifact is, from the list itself.
  z.object({type: z.literal("mark-paper"), id: z.uuid(), kind: paperKind}),
  z.object({type: z.literal("delete-paper"), id: z.uuid()}),
  z.object({
    type: z.literal("ask"),
    text: questionText,
    detail: questionDetail,
    projectId: projectLink,
    // Who asked and where, for a question made from a Zulip message.
    askedBy: person.default(""),
    threads: threads.default([]),
    askedOn: day.nullable().default(null),
  }),
  z.object({
    type: z.literal("save-question"),
    id: z.uuid(),
    text: questionText,
    detail: questionDetail,
    projectId: projectLink,
    askedBy: person,
    threads,
    askedOn: day.nullable().optional(), // Left out, it stays as it is
  }),
  // Says who is working on a question.
  z.object({type: z.literal("question-people"), id: z.uuid(), people}),
  z.object({type: z.literal("delete-question"), id: z.uuid()}),
  // Marks questions as sent to `to`, or as not sent when it is null.
  z.object({
    type: z.literal("send-questions"),
    ids: z.array(z.uuid()).min(1).max(500),
    to: destination.nullable(),
  }),
  z.object({
    type: z.literal("answer"),
    questionId: z.uuid(),
    text: answerText,
    paperId: z.uuid().nullable(),
    title: z.string().trim().max(240),
    from: z.enum(["anthropic", "swarm", "self"]),
    verdict,
    summary: z.string().max(5000),
    answeredOn: day.nullable().default(null),
  }),
  z.object({
    type: z.literal("save-answer"),
    id: z.uuid(),
    text: answerText,
    paperId: z.uuid().nullable(),
    title: z.string().trim().max(240),
    from: z.enum(["anthropic", "swarm", "self"]),
    verdict,
    summary: z.string().max(5000),
    answeredOn: day.nullable().optional(), // Left out, it stays as it is
  }),
  z.object({type: z.literal("delete-answer"), id: z.uuid()}),
  z.object({type: z.literal("save-sprint"), sprint}),
  // A new event when `id` is null. A changed one is announced again.
  z.object({
    type: z.literal("save-event"),
    id: z.uuid().nullable(),
    label,
    date: day,
    end: day.nullable(),
    place: z.string().trim().max(200),
    detail: z.string().max(5000),
  }),
  z.object({type: z.literal("delete-event"), id: z.uuid()}),
  z.object({type: z.literal("dismiss-event"), id: z.uuid()}),
]);

// A question in the making, from a Zulip message. It arrives first in the
// message's own words. If Muse was asked to phrase it, a second one under
// the same `draft` name brings Muse's wording, or word that none came.
export const sriQuestionDraftSchema = z.object({
  draft: z.string().min(1).max(80),
  text: z.string().trim().max(500),
  detail: z.string().max(5000),
  thread: z.url({protocol: /^https$/v}).max(2000),
  askedBy: person,
  muse: z.enum(["none", "asked", "done", "failed"]),
  // The day the message was posted, which is when the question was asked.
  askedOn: day.nullable().default(null),
});
export type SriQuestionDraft = z.infer<typeof sriQuestionDraftSchema>;

// A project in the making, from a Zulip channel: the channel's name and
// description, a link to it, and who is in it, by Zulip number.
export const sriProjectDraftSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: z.string().max(2000),
  channel: z.url({protocol: /^https$/v}).max(2000),
  members: z.array(z.number().int().positive()).max(2000),
});
export type SriProjectDraft = z.infer<typeof sriProjectDraftSchema>;

// Another library on this computer than the one of whoever is signed in:
// that of another Zulip account (`id`), or the one from before accounts
// were told apart (`id` null). `owner` is who it says it is of, "" if it
// does not say.
export type SriOtherLibrary = {
  id: number | null;
  owner: string;
  projects: number;
  meetings: number;
  questions: number;
  artifacts: number;
  changed: string;
};

// Whether a library holds nothing a person put there: the examples it
// starts with do not count.
export function libraryIsEmpty(library: SriLibrary): boolean {
  return (
    library.projects.length === 0 &&
    library.plans.length === 0 &&
    library.papers.length === 0 &&
    library.questions.every((question) => question.sample)
  );
}

export type SriPerson = z.infer<typeof sriPersonSchema>;
export type SriPlan = z.infer<typeof sriPlanSchema>;
// A meeting, or its calendar event, as it is made: what is left out is
// filled in as the schema says.
export type SriPlanMade = z.input<typeof sriPlanSchema>;
export type SriPlanEventMade = NonNullable<SriPlanMade["event"]> | null;
export type SriFollowCard = z.infer<typeof sriFollowCardSchema>;
export type SriPaper = z.infer<typeof sriPaperSchema>;
export type SriProject = z.infer<typeof sriProjectSchema>;
export type SriQuestion = z.infer<typeof sriQuestionSchema>;
export type SriAnswer = z.infer<typeof sriAnswerSchema>;
export type SriSchedule = z.infer<typeof sriScheduleSchema>;
export type SriEvent = z.infer<typeof sriEventSchema>;
export type SriLibrary = z.infer<typeof sriLibrarySchema>;
// As it is asked for: what an action leaves out is filled in where it is
// carried out (SriStore.act).
export type SriAction = z.input<typeof sriActionSchema>;

// The artifacts of a library: its files, without those of answers.
export function artifactsOf(library: SriLibrary): SriPaper[] {
  return library.papers.filter((paper) => !paper.ofAnswer);
}

// The day a question was asked: the day it names, or else the day it was
// written down here. Undefined for an example, of which no day is known.
export function askedDay(question: SriQuestion): string | undefined {
  if (question.askedOn !== null) {
    return question.askedOn;
  }

  return question.sample ? undefined : toDay(new Date(question.createdAt));
}

// The same for an answer, which is an example's if its question is one.
export function answeredDay(
  answer: SriAnswer,
  question: SriQuestion | undefined,
): string | undefined {
  if (answer.answeredOn !== null) {
    return answer.answeredOn;
  }

  return question?.sample ? undefined : toDay(new Date(answer.createdAt));
}

// Every name the library knows a person by: the people it knows, who asked
// a question and who works on one, in the order of the alphabet.
export function knownPeople(library: SriLibrary): string[] {
  return [
    ...new Set([
      ...library.people.map((one) => one.name),
      ...library.questions.flatMap((question) => [
        ...question.people,
        ...(question.askedBy === "" ? [] : [question.askedBy]),
      ]),
    ]),
  ].toSorted((a, b) => a.localeCompare(b));
}

// The person the library knows under a name, whatever its case.
export function personNamed(
  library: SriLibrary,
  name: string,
): SriPerson | undefined {
  const wanted = name.trim().toLowerCase();
  return library.people.find((one) => one.name.toLowerCase() === wanted);
}

// Who is in a planned meeting: those put in it, each with what they are
// there as, and whoever owns one of its goals, who is in it for that
// reason alone. `owns` says whether they own a goal.
export function planPeople(
  library: SriLibrary,
  plan: SriPlan,
): Array<{person: SriPerson; role: string; owns: boolean; added: boolean}> {
  const owners = new Set(plan.items.map((item) => item.ownerId));
  const roles = new Map(plan.people.map((one) => [one.personId, one.role]));
  return [...new Set([...roles.keys(), ...owners])].flatMap((id) => {
    const person = library.people.find((one) => one.id === id);
    return person
      ? [
          {
            person,
            role: roles.get(person.id) ?? "",
            owns: owners.has(person.id),
            added: roles.has(person.id),
          },
        ]
      : [];
  });
}

// Whether a meeting's calendar event is one the app only linked to: it was
// in Google Calendar before the meeting was, whoever organises it there. The
// app made none of it, so nothing the app does may delete it: a meeting
// lets go of such an event, and the event stays as it is. (`organiser` is
// "" only for an event the app made itself.)
export function eventLinked(
  event: {organiser: string; foreign: boolean} | null | undefined,
): boolean {
  return (
    event !== null &&
    event !== undefined &&
    (event.foreign || event.organiser !== "")
  );
}

// What is asked before events the app made are deleted from Google
// Calendar, by cancelling them or by deleting their meetings: it names the
// event as the calendar shows it and says how many guests Google will tell.
// "" where none of these meetings has an event the app made, so that
// nothing would be deleted there.
export function eventCancelAsk(
  library: SriLibrary,
  plans: SriPlan[],
  doing: "cancel" | "delete",
): string {
  const made = plans.filter(
    (one) => one.event !== null && !eventLinked(one.event),
  );
  const first = made[0];
  if (!first) {
    return "";
  }

  const guests = new Set(made.flatMap((one) => one.event!.invited)).size;
  const name =
    made.length === 1
      ? `“${planName(library, first)}”`
      : `“${planName(library, first)}” and ${made.length - 1} more of its series`;
  return `Really ${doing === "delete" ? "delete, and cancel" : "cancel"} ${name} in Google Calendar? ${
    guests === 0
      ? "Nobody is invited to it."
      : `Google tells the ${guests === 1 ? "1 guest" : `${guests} guests`} invited.`
  }`;
}

// The meetings whose events "Update the whole series" would bring up to
// date one by one: those of the series still to come, when every one of
// them is in the calendar already. None where the series would be put in
// the calendar as a new event instead. A meeting of no series is itself
// what is brought up to date, as `sendSeriesEvent` does.
export function seriesToUpdate(library: SriLibrary, plan: SriPlan): SriPlan[] {
  if (plan.series === null) {
    return [plan];
  }

  const all = seriesOf(library, plan).filter((one) => !one.held);
  return all.every((one) => one.event !== null) ? all : [];
}

// What is asked before events that were only linked to are rewritten in
// Google Calendar with what the app has for their meetings: it names the
// event, says how many events are rewritten, and how many guests Google
// emails (everyone on the event before or after, but for the person
// themselves: that Google does not email an organiser about their own
// change is general knowledge of Google Calendar, not tried). "" where
// none of these meetings has an event that was linked to: bringing an
// event the app made up to date is what the button says, and asks nothing.
export function eventUpdateAsk(library: SriLibrary, plans: SriPlan[]): string {
  const there = plans.filter((one) => one.event !== null);
  const first = there.find((one) => eventLinked(one.event));
  if (!first) {
    return "";
  }

  const own = library.people.find((one) => one.id === library.me)?.google ?? "";
  const guests = new Set(
    there.flatMap((one) => [
      ...one.event!.invited,
      ...planInvited(library, one).addresses,
    ]),
  );
  guests.delete(own);
  // Their own event is organised by them, under whichever address Google
  // gave for it.
  for (const one of there) {
    if (!one.event!.foreign) {
      guests.delete(one.event!.organiser);
    }
  }

  const told =
    guests.size === 0
      ? "Nobody else is invited"
      : `Google emails the ${guests.size === 1 ? "1 guest" : `${guests.size} guests`}`;
  return there.length === 1
    ? `Really rewrite “${planName(library, first)}” in Google Calendar? It was there before it was linked here. The title, description, time and guests of this 1 event become this meeting's. ${told}.`
    : `Really rewrite “${planName(library, first)}” and ${there.length - 1} more of its series in Google Calendar? They were there before they were linked here. The title, description, time and guests of each of the ${there.length} events become its meeting's. ${told}${guests.size === 0 ? "" : `, once for each of the ${there.length}`}.`;
}

// Who is invited when a planned meeting is put in the calendar: everyone
// in it who has a Google account linked. The others in it are `unlinked`.
export function planInvited(
  library: SriLibrary,
  plan: SriPlan,
): {invited: SriPerson[]; unlinked: SriPerson[]; addresses: string[]} {
  const inIt = planPeople(library, plan).map((one) => one.person);
  const invited = inIt.filter((one) => one.google !== "");
  return {
    invited,
    unlinked: inIt.filter((one) => one.google === ""),
    // Every address an invitation goes to: theirs, and the guests'.
    addresses: [
      ...new Set([...invited.map((one) => one.google), ...plan.guests]),
    ],
  };
}

// The time zone of this computer.
export function localZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

// A time zone as a place: "America/Los_Angeles" is "Los Angeles".
export function zonePlace(zone: string): string {
  return (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");
}

// The moment a day and a time of day are in a time zone; in this computer's
// own time where the zone is "" or not known here.
export function zonedMoment(day: string, clock: string, zone: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = clock.split(":").map(Number);
  if (!isZone(zone)) {
    return new Date(year!, month! - 1, date, hour, minute);
  }

  // As if the wall clock were UTC, then moved by what the zone is ahead of
  // UTC at that moment; twice, for the hours around a change of clocks.
  const wall = Date.UTC(year!, month! - 1, date, hour, minute);
  const ahead = (at: number): number => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(at));
    const part = (type: string): number =>
      Number(parts.find((one) => one.type === type)?.value);
    return (
      Date.UTC(
        part("year"),
        part("month") - 1,
        part("day"),
        part("hour"),
        part("minute"),
      ) - at
    );
  };

  return new Date(wall - ahead(wall - ahead(wall)));
}

// The time of day a moment is in a time zone, as "15:30".
export function clockIn(moment: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    ...(isZone(zone) && {timeZone: zone}),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(moment);
}

// The moments a planned meeting starts and ends, its day and time being
// said in its time zone; undefined until it has a day and a time.
export function planTimes(plan: SriPlan): {start: Date; end: Date} | undefined {
  if (plan.date === null || plan.time === null) {
    return undefined;
  }

  const start = zonedMoment(plan.date, plan.time, plan.zone);
  return {start, end: new Date(start.getTime() + plan.minutes * 60_000)};
}

// The meetings planned about a question: the next one still to be held
// (the nearest with a day; failing that one without), and the one held
// last.
export function questionPlans(
  library: SriLibrary,
  questionId: string,
): {next: SriPlan | undefined; last: SriPlan | undefined; all: SriPlan[]} {
  const all = library.plans.filter((plan) =>
    plan.items.some((item) => item.questionId === questionId),
  );
  const byDay = (a: SriPlan, b: SriPlan): number =>
    (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
    (a.time ?? "").localeCompare(b.time ?? "");
  return {
    next: all.filter((plan) => !plan.held).toSorted(byDay)[0],
    last: all
      .filter((plan) => plan.held)
      .toSorted(byDay)
      .at(-1),
    all,
  };
}

// The next steps that came out of a planned meeting, which are its
// project's.
export function planSteps(
  library: SriLibrary,
  planId: string,
): SriProject["tasks"] {
  return library.projects.flatMap((project) =>
    project.tasks.filter((step) => step.planId === planId),
  );
}

// The meetings of the series a meeting is one of, in the order they come;
// the meeting alone if it is of no series.
export function seriesOf(library: SriLibrary, plan: SriPlan): SriPlan[] {
  const {series} = plan;
  if (series === null) {
    return [plan];
  }

  return library.plans
    .filter((one) => one.series?.id === series.id)
    .toSorted(
      (a, b) =>
        (a.date ?? a.series!.slot).localeCompare(b.date ?? b.series!.slot) ||
        (a.time ?? "").localeCompare(b.time ?? ""),
    );
}

// The meeting before one in its series, and the one after it.
export function seriesNeighbours(
  library: SriLibrary,
  plan: SriPlan,
): {
  before: SriPlan | undefined;
  after: SriPlan | undefined;
  at: number;
  of: number;
} {
  const all = seriesOf(library, plan);
  const at = all.findIndex((one) => one.id === plan.id);
  return {before: all[at - 1], after: all[at + 1], at: at + 1, of: all.length};
}

// The charter of the sprint a meeting is of: that of the kick-off of its
// series, or its own; with the meeting that holds it.
export function sprintCharter(
  library: SriLibrary,
  plan: SriPlan,
): {charter: SriCharter; of: SriPlan} | undefined {
  const holder = seriesOf(library, plan).find((one) => one.charter !== null);
  return holder?.charter ? {charter: holder.charter, of: holder} : undefined;
}

// When a checkpoint's memo is due: a day before the meeting starts. Until
// then nobody is reminded; from then until it starts, its people are, once.
export function memoDue(plan: SriPlan): Date | undefined {
  const times = planTimes(plan);
  return times && plan.type === "checkpoint"
    ? new Date(times.start.getTime() - 24 * 3_600_000)
    : undefined;
}

// Which meetings of a series a change with a scope is for: the meeting
// itself, and with "following" or "all" those after it or all of them that
// were not held yet.
export function seriesScope(
  library: SriLibrary,
  plan: SriPlan,
  scope: "one" | "following" | "all",
): SriPlan[] {
  if (scope === "one" || plan.series === null) {
    return [plan];
  }

  const all = seriesOf(library, plan);
  const from = scope === "all" ? 0 : all.findIndex((one) => one.id === plan.id);
  return all.filter(
    (one, index) => one.id === plan.id || (index >= from && !one.held),
  );
}

// Who leads a planned meeting: whoever is in it as Lead, failing that as
// Moderator.
export function planLead(
  library: SriLibrary,
  plan: SriPlan,
): SriPerson | undefined {
  const people = planPeople(library, plan);
  const as = (role: string): SriPerson | undefined =>
    people.find((one) => one.role.trim().toLowerCase() === role)?.person;
  return as("lead") ?? as("moderator");
}

// The questions a planned meeting is about, in its order.
function planQuestions(library: SriLibrary, plan: SriPlan): string[] {
  return plan.items.map(
    (item) =>
      library.questions.find((one) => one.id === item.questionId)?.text ??
      "A topic since deleted",
  );
}

// Whether a planned meeting's name is one that was made up for it and
// says nothing of its own: "Meeting", or "Meeting on" a question, as that
// was worded then.
function planNameIsBare(plan: SriPlan, questions: string[]): boolean {
  const name = plan.title.trim();
  return (
    name === "Meeting" ||
    name.startsWith("Meeting on ") ||
    questions.includes(name)
  );
}

// What a planned meeting is called where its name stands alone, as in a
// calendar: its project, the question it is about (and how many more), and
// who leads it. A name the person gave it comes before the question.
export function planName(
  library: SriLibrary,
  plan: SriPlan,
  limit = 160,
): string {
  const project =
    library.projects.find((one) => one.id === plan.projectId)?.title ?? "";
  const questions = planQuestions(library, plan);
  const lead = planLead(library, plan);
  const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : "";
  const led = lead ? ` · led by ${lead.name}` : "";
  // A meeting whose own name begins with its project's (as the sprint
  // planner names them) does not say the project twice.
  const start =
    project === "" ||
    plan.title.trim().toLowerCase().startsWith(`${project.toLowerCase()}:`)
      ? ""
      : `${project}: `;
  const own = planNameIsBare(plan, questions) ? "" : plan.title.trim();
  // A kick-off, a checkpoint or a round-off says so, with which of its
  // series it is.
  const {at, of} = seriesNeighbours(library, plan);
  const kind =
    plan.type === "plain"
      ? ""
      : `${sriPlanTypes[plan.type].toLowerCase()}${
          plan.series === null ? "" : ` ${at} of ${of}`
        }`;
  const named = [plan.title.trim(), kind].filter(Boolean).join(", ");
  const about =
    questions.length === 0
      ? named
      : own === ""
        ? [questions[0]!, kind].filter(Boolean).join(", ")
        : `${named}: ${questions[0]!}`;
  // What is cut short is the question, not who leads.
  const room = Math.max(20, limit - start.length - more.length - led.length);
  const cut =
    about.length > room ? `${about.slice(0, room - 1).trimEnd()}…` : about;
  return `${start}${cut}${more}${led}`;
}

// The same in the few words a Zulip topic has room for, after its day.
export function planTopic(library: SriLibrary, plan: SriPlan): string {
  const questions = planQuestions(library, plan);
  const name =
    questions.length > 0 && planNameIsBare(plan, questions)
      ? questions[0]!
      : plan.title;
  return [plan.date ?? "", name].join(" ").trim().slice(0, 60).trim();
}

// The agenda of a planned meeting in a few lines, for the top of what a
// calendar shows of it: who leads, and the questions in their order, each
// with what the meeting is to reach on it.
export function planAgenda(library: SriLibrary, plan: SriPlan): string {
  const project =
    library.projects.find((one) => one.id === plan.projectId)?.title ?? "";
  const lead = planLead(library, plan);
  const questions = planQuestions(library, plan);
  // The parts its type gives it, then the questions put on it.
  const lines = [
    ...plan.parts.map(
      (part) =>
        `${part.title}${part.minutes === null ? "" : ` (${part.minutes} min)`}`,
    ),
    ...questions.map((text, index) => {
      const goal = plan.items[index]!.goal.trim().split("\n")[0] ?? "";
      return `${text}${goal === "" ? "" : ` (goal: ${goal})`}`;
    }),
  ];
  return [
    [
      project,
      plan.type === "plain" ? "" : sriPlanTypes[plan.type],
      lead ? `led by ${lead.name}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    ...(lines.length === 0
      ? ["Agenda: no topic yet."]
      : ["Agenda:", ...lines.map((line, index) => `${index + 1}. ${line}`)]),
  ]
    .filter(Boolean)
    .join("\n");
}

// A planned meeting as text for its thread in Zulip: when it is and who is
// in it, then each question with what the meeting is to reach on it; once
// it was held, what was agreed.
export function planMarkdown(library: SriLibrary, plan: SriPlan): string {
  const people = planPeople(library, plan);
  const name = (id: string | null): string =>
    library.people.find((one) => one.id === id)?.name ?? "";
  const line = (label: string, text: string): string[] =>
    text.trim() === "" ? [] : [`- **${label}:** ${text.trim()}`];
  const steps = planSteps(library, plan.id);
  const when =
    plan.date === null
      ? "No day yet"
      : `${plan.date}${plan.time === null ? "" : ` ${plan.time}`}${
          plan.time === null || plan.zone === ""
            ? ""
            : ` ${zonePlace(plan.zone)} time`
        }`;
  return [
    `**${plan.held ? "Held" : "Planned"}${
      plan.type === "plain" ? "" : ` ${sriPlanTypes[plan.type].toLowerCase()}`
    }:** ${when}${
      plan.date !== null && plan.time !== null
        ? `, ${plan.minutes} minutes`
        : ""
    }`,
    ...(people.length === 0 && plan.guests.length === 0
      ? []
      : [
          `**People:** ${[
            ...people.map((one) =>
              one.role === ""
                ? one.person.name
                : `${one.person.name} (${one.role})`,
            ),
            // Their addresses are not for a channel to read.
            ...(plan.guests.length === 0
              ? []
              : [
                  `${plan.guests.length} ${plan.guests.length === 1 ? "guest" : "guests"} by email`,
                ]),
          ].join(", ")}`,
        ]),
    ...(plan.place.trim() === "" ? [] : [`**Where:** ${plan.place.trim()}`]),
    ...(plan.objectives.trim() === ""
      ? []
      : ["", "**Objectives and deliverables**", plan.objectives.trim()]),
    ...plan.parts.flatMap((part) => [
      "",
      `**${part.title}**${part.minutes === null ? "" : ` (${part.minutes} min)`}`,
      ...(part.kind === "decision" && plan.decision !== ""
        ? [`- **Decided:** ${sriDecisions[plan.decision]}`]
        : []),
      ...(part.notes.trim() === "" ? [] : [part.notes.trim()]),
    ]),
    ...plan.items.flatMap((item, index) => {
      const question = library.questions.find(
        (one) => one.id === item.questionId,
      );
      return [
        "",
        `**${index + 1}. ${question?.text ?? "A topic since deleted"}**`,
        ...line("Objectives", item.goal),
        ...line("Owner", name(item.ownerId)),
        ...line("Success", item.success),
        ...line("To try", item.toTry),
        ...line("Tried already", item.tried),
        ...(plan.held ? line("Agreed", item.outcome) : []),
      ];
    }),
    // What is to be read before it: a link where the file is in Zulip.
    ...(plan.reading.length === 0
      ? []
      : [
          "",
          "**To read beforehand**",
          ...plan.reading.map((one) =>
            one.url === "" ? `- ${one.title}` : `- [${one.title}](${one.url})`,
          ),
        ]),
    // The next steps that came out of it, with whose each is.
    ...(steps.length === 0
      ? []
      : [
          "",
          "**To do**",
          ...steps.map(
            (step) =>
              `- ${step.done ? "✔ " : ""}${step.text}${
                [
                  name(step.ownerId),
                  step.due === null ? "" : `by ${step.due}`,
                  step.status === "risk" || step.status === "renegotiated"
                    ? sriStepStatuses[step.status].toLowerCase()
                    : "",
                ].some(Boolean)
                  ? ` (${[
                      name(step.ownerId),
                      step.due === null ? "" : `by ${step.due}`,
                      step.status === "risk" || step.status === "renegotiated"
                        ? sriStepStatuses[step.status].toLowerCase()
                        : "",
                    ]
                      .filter(Boolean)
                      .join(", ")})`
                  : ""
              }`,
          ),
        ]),
  ].join("\n");
}

// What this side of the app is called where people read its name. The
// code, the library's folder and the research collection keep "SRI".
export const workspaceName = "Central Command";

export function emptyLibrary(): SriLibrary {
  return {
    version: 1,
    papers: [],
    projects: [],
    questions: [],
    answers: [],
    schedule: null,
    events: [],
    people: [],
    me: null,
    plans: [],
    sampled: false,
    sampleRound: 0,
    agents: {see: false, act: false, space: null, kept: []},
  };
}

// ----------------------------------------------------------- Zulip threads

// "Channel › topic" for a link to a Zulip conversation, read out of the
// link itself (#narrow/channel/<id>-<name>/topic/<topic>/near/<message>).
// Zulip writes a topic with ".20" for a space and so on; a link that does
// not have that shape is shown by its host.
export function threadLabel(url: string): string {
  const decode = (part: string): string => {
    try {
      return decodeURIComponent(part.replaceAll(/\.(?=[\dA-F]{2})/gv, "%"));
    } catch {
      return part;
    }
  };

  const match =
    /#narrow\/(?:channel|stream)\/(?:\d+-?)?(?<channel>[^\/]*)(?:\/topic\/(?<topic>[^\/]*))?/v.exec(
      url,
    );
  if (!match?.groups) {
    return URL.canParse(url) ? new URL(url).host : url;
  }

  const channel = decode(match.groups.channel ?? "").replaceAll("-", " ");
  const topic = decode(match.groups.topic ?? "");
  const shown = [channel, topic].filter(Boolean).join(" › ");
  return shown === "" ? new URL(url).host : shown;
}

// A Zulip topic's name as Zulip writes it into a link, and back.
function topicInLink(topic: string): string {
  return encodeURIComponent(topic).replaceAll(".", "%2E").replaceAll("%", ".");
}

// The channel a link leads to: the organization it is in, its number and
// its name as the link has it. Undefined if the link is to no channel.
export function zulipChannel(
  url: string,
): {origin: string; id: number; slug: string} | undefined {
  const match =
    /#narrow\/(?:channel|stream)\/(?<id>\d+)(?<slug>-[^\/]*)?/v.exec(url);
  if (!match?.groups || !URL.canParse(url)) {
    return undefined;
  }

  return {
    origin: new URL(url).origin,
    id: Number(match.groups.id),
    slug: match.groups.slug ?? "",
  };
}

// A link to a channel, as Zulip writes one: its number and its name.
export function zulipChannelLink(
  origin: string,
  id: number,
  name: string,
): string {
  return `${origin}/#narrow/channel/${id}-${topicInLink(name.replaceAll(" ", "-"))}`;
}

// A link to a topic of that channel, at one of its messages if one is
// named.
export function zulipTopicLink(
  channel: {origin: string; id: number; slug: string},
  topic: string,
  message?: number,
): string {
  return `${channel.origin}/#narrow/channel/${channel.id}${channel.slug}/topic/${topicInLink(
    topic,
  )}${message === undefined ? "" : `/near/${message}`}`;
}

// The topic a link to a Zulip conversation leads to, or undefined.
export function zulipTopic(url: string): string | undefined {
  const part =
    /#narrow\/(?:channel|stream)\/[^\/]*\/topic\/(?<topic>[^\/]*)/v.exec(url)
      ?.groups?.topic;
  if (part === undefined) {
    return undefined;
  }

  try {
    return decodeURIComponent(part.replaceAll(/\.(?=[\dA-F]{2})/gv, "%"));
  } catch {
    return undefined;
  }
}

// Every link in a piece of writing (notes, a description), in order and
// without repeats. A full stop or bracket after a link is not part of it.
const linkPattern = /https:\/\/[^\s"<>]*[^\s!"\),.:;<>?\]]/gv;
export function linksIn(text: string): string[] {
  return [...new Set(text.match(linkPattern))].filter((link) =>
    URL.canParse(link),
  );
}

// The same writing cut at its links: plain text and links take turns,
// starting with plain text.
export function splitAtLinks(text: string): string[] {
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(linkPattern)) {
    parts.push(text.slice(end, match.index), match[0]);
    end = match.index + match[0].length;
  }

  return [...parts, text.slice(end)];
}

// The links in a pasted block of text, one per line or run together.
export function parseThreads(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/\s+/v)
        .filter((part) => /^https:\/\/\S+$/v.test(part) && URL.canParse(part)),
    ),
  ];
}

// ---------------------------------------------------------------- schedule
//
// Day arithmetic for the countdowns. Days are compared as calendar days, so
// "in 10 days" does not change with the time of day.

export function toDay(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

// Whole days from `from` to `to`; negative when `to` is earlier.
export function daysBetween(from: string, to: string): number {
  const utc = (value: string): number => {
    const [year, month, date] = value.split("-").map(Number);
    return Date.UTC(year!, month! - 1, date);
  };

  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

// The events that are not over yet, the nearest first.
export function upcomingEvents(events: SriEvent[], today: string): SriEvent[] {
  return events
    .filter((event) => (event.end ?? event.date) >= today)
    .toSorted((a, b) => a.date.localeCompare(b.date));
}

// How far off an event is: "in 10 days", "tomorrow", "today", "under way"
// while it runs, or undefined once it is over.
export function eventWhen(
  event: Pick<SriEvent, "date" | "end">,
  today: string,
): string | undefined {
  if ((event.end ?? event.date) < today) {
    return undefined;
  }

  const days = daysBetween(today, event.date);
  if (days < 0) {
    return "under way";
  }

  if (days === 0) {
    return "today";
  }

  return days === 1 ? "tomorrow" : `in ${days} days`;
}

// "Group retreat in 10 days", or undefined once it is over.
export function eventText(
  event: Pick<SriEvent, "label" | "date" | "end"> | undefined,
  today: string,
): string | undefined {
  const when = event && eventWhen(event, today);
  if (!event || when === undefined) {
    return undefined;
  }

  return when.startsWith("in ")
    ? `${event.label} ${when}`
    : `${event.label} is ${when}`;
}

const count = (days: number): string =>
  `${days} ${days === 1 ? "day" : "days"}`;

// A number of days in weeks as well, for a week or more: " (3 weeks and 1
// day)"; nothing for less than a week.
function inWeeks(days: number): string {
  if (days < 7) {
    return "";
  }

  const weeks = Math.floor(days / 7);
  const rest = days % 7;
  return ` (${weeks} ${weeks === 1 ? "week" : "weeks"}${
    rest === 0 ? "" : ` and ${count(rest)}`
  })`;
}

// The sprint that is counted down to: the one that was set, until it is
// over; otherwise the calendar month, since there is a sprint a month.
// `set` says which.
export function currentSprint(
  schedule: SriSchedule | null,
  today: string,
): {label: string; start: string; end: string; set: boolean} {
  const set = schedule?.sprint;
  if (set && set.end >= today) {
    return {...set, set: true};
  }

  const [year, month] = today.split("-").map(Number);
  const first = new Date(year!, month! - 1, 1);
  return {
    label: `the ${first.toLocaleDateString("en", {month: "long"})} sprint`,
    start: toDay(first),
    end: toDay(new Date(year!, month!, 0)),
    set: false,
  };
}

// The sprint's countdown, in days and in weeks, and how much of it is over
// (0 to 1). The sprint's name is written to read inside a sentence ("the
// sprint", "Sprint 14").
export function sprintStatus(
  schedule: SriSchedule | null,
  today: string,
): {text: string; done: number; left: number} {
  const {label: name, start, end} = currentSprint(schedule, today);
  const length = Math.max(1, daysBetween(start, end));
  const left = daysBetween(today, end);
  const before = daysBetween(today, start);
  const done = Math.min(1, Math.max(0, daysBetween(start, today) / length));
  let text;
  if (before > 0) {
    text = `${name} starts in ${count(before)}${inWeeks(before)}`;
  } else if (left > 0) {
    text = `${count(left)}${inWeeks(left)} left until the end of ${name}`;
  } else if (left === 0) {
    text = `last day of ${name}`;
  } else {
    text = `${name} ended ${count(-left)} ago`;
  }

  return {text: text.charAt(0).toUpperCase() + text.slice(1), done, left};
}

// A meeting as it is kept on this computer. `status` says where it stands:
// preparing, preparation_failed, prepared, reviewing, published, done or
// skipped. A research meeting is censored and its censored version may be
// saved elsewhere; any other stays private. Which it is, is the person's
// choice, or failing one the model's proposal, or not known yet.
// What of a meeting can be saved to a file: a side of its page.
export const sriMeetingDownloads = [
  "brief",
  "notes",
  "transcript",
  "transcript-shared",
] as const;
export type SriMeetingDownload = (typeof sriMeetingDownloads)[number];

export type SriMeeting = {
  id: string;
  title: string;
  start: string;
  status: string;
  participants: string[];
  research: {
    value: boolean | null;
    by: "person" | "model" | null;
    reason: string;
  };
  problem: string; // Why it could not be prepared; "" if it could
};

// A meeting's notes in brief, written by the model from the notes alone
// for a reader with ten seconds: what the meeting came to in a sentence or
// two, and its points in a few words each. `from` says which point of that
// part of the notes an item is taken from, counting from 1; 0 if none.
export const sriBriefSchema = z.object({
  inShort: z.string().max(800),
  decisions: z.array(z.object({text: z.string(), from: z.number()})).max(40),
  actions: z
    .array(
      z.object({
        owner: z.string(),
        task: z.string(),
        due: z.string(),
        from: z.number(),
      }),
    )
    .max(40),
  questions: z.array(z.object({text: z.string(), from: z.number()})).max(40),
  discussion: z
    .array(z.object({topic: z.string(), gist: z.string(), from: z.number()}))
    .max(40),
});
export type SriBrief = z.infer<typeof sriBriefSchema>;

// A meeting's notes, and for a research meeting what its shared version
// leaves out. `digest` names exactly this version: an edit is never saved
// over a version that was not the one shown, and an approval is of this
// version and no other.
export type SriMeetingNotes = {
  id: string;
  summary: string;
  digest: string;
  shared: boolean; // The censored version, not notes that stay private
  draft: boolean; // Still as the model prepared it
  approved: boolean;
  approvable: boolean;
  reason: string; // Why it cannot be approved as it stands; "" if it can
  reviewer: string; // Who approved it, or the name last approved under
  locked: boolean; // Saved elsewhere: what it censors can no longer change
  // Every passage marked in the transcript, removed or kept after all.
  censored: Array<{
    id: number;
    quote: string;
    category: string;
    whole: boolean; // The whole turn goes, not only the words quoted
    removed: boolean;
  }>;
  driveUrl: string | null;
  sriUrl: string | null; // Where an earlier version went in the old SRI
  artifactId: string | null; // The artifact it was added to SRI as
  // These notes were shortened by the model, and the notes as they were
  // before are kept, to be put back.
  longer: boolean;
  // The notes in brief, if the model has written one; whether it is of an
  // earlier version of the notes; and whether one is being written now or
  // is about to be.
  brief: SriBrief | null;
  briefStale: boolean;
  briefing: boolean;
  // A person changed the brief: it is theirs, and is not written anew
  // unless they ask.
  briefEdited: boolean;
};

// What was said: as said, and for a research meeting as it is shared.
export type SriMeetingTranscript = {
  id: string;
  original: string;
  shared: string | null;
};

// A meeting that holds every word searched for: the side of its page to
// open, what to find there, a line of it the words are in ("" when they are
// only in the title or among who was there), and how often they occur on
// each side.
export type SriMeetingHit = {
  id: string;
  side: "brief" | "notes" | "transcript";
  find: string;
  line: string;
  counts: {brief: number; notes: number; transcript: number};
};

// The meetings as they are read on this computer: those kept, whether
// Google is connected so that new ones arrive, and why the last look for
// new ones failed if it did; or why they cannot be read at all.
export type SriMeetingsRead =
  | {
      state: "ready";
      connected: boolean;
      // Whether that sign-in may use the calendar: one from before the app
      // asked for it may not, until Google is asked once more. Left out by
      // what does not say, which is taken as yes.
      calendar?: boolean;
      // The address of the Google account signed in; "" if none is, or it
      // was signed in before the address was kept.
      account: string;
      meetings: SriMeeting[];
      problem: string;
    }
  | {state: "error"; message: string};

// What meetings need besides a connected Google account, for the steps of
// setting them up: the file that describes the app to Google (the person's
// own, or one built into the app), and the Codex command, which writes the
// notes, installed and signed in.
export type SriMeetingsSetup = {
  client: "own" | "built-in" | "missing";
  codex: "ready" | "missing" | "signed-out";
};

// The meetings as the window sees them: as read, with how far they are set
// up.
export type SriMeetings =
  | (Extract<SriMeetingsRead, {state: "ready"}> & {setup: SriMeetingsSetup})
  | Extract<SriMeetingsRead, {state: "error"}>;

// What the window can ask of the meetings before they are listed: nothing,
// a look at Google, signing in or out, choosing the file that describes the
// app to Google, looking for Codex again, or opening Codex's own page.
export const sriMeetingsSteps = [
  "list",
  "check",
  // Everything it takes to be signed in to Google, in one go: the file
  // that describes the app to Google is asked for first if this copy of
  // the app has none, then Google's sign-in opens.
  "sign-in",
  "connect",
  "disconnect",
  "client",
  "codex",
  "codex-page",
] as const;
export type SriMeetingsStep = (typeof sriMeetingsSteps)[number];
