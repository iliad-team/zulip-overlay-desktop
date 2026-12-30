// What follows from a meeting, drafted by Muse: what the app sends to
// Muse's service and what it takes back. This file is the whole of what
// the two agree on; development.md ("The follow-up of a meeting") says it
// in words for whoever builds the other side.
//
// The app asks through Muse's compose API, as Ask Muse does (the overlay's
// sign-in as the bearer token):
//
//   POST {compose}/follow-up   the request below
//     202 {"id": "...", "status": "queued"}   taken; then, as for /ask,
//   GET  {compose}/requests/{id}
//     200 {"status": "queued" | "running"}
//     200 {"status": "done", "cards": [...]}
//     200 {"status": "failed" | "expired"}
//   or, where the answer is there at once:
//     200 {"status": "done", "cards": [...]}
//
// Any other status carries {"error": "..."}, as the compose API's other
// refusals do, for the person to read.

import {z} from "zod";

import {
  type SriFollowCard,
  type SriLibrary,
  type SriPlan,
  cutText,
  personNamed,
  planLead,
  planPeople,
  seriesNeighbours,
} from "./sri.ts";

// The most of the notes that is sent: longer notes are cut at a line.
export const followNotesLimit = 60_000;

// What Muse is asked: the meeting as it was planned, the notes of it that
// a person has reviewed, and what it may name in its answer (the people of
// the project, the project's questions). Ids are the library's own and
// mean nothing outside it; Muse hands them back unchanged.
export const followRequestSchema = z.object({
  version: z.literal(1),
  today: z.string(), // YYYY-MM-DD, where the person is
  meeting: z.object({
    title: z.string(),
    project: z.string(),
    date: z.string().nullable(),
    time: z.string().nullable(),
    zone: z.string(), // IANA, or "" if not known
    lead: z.string(), // "" if nobody leads
    people: z.array(z.object({name: z.string(), role: z.string()})),
    agenda: z.array(
      z.object({
        id: z.string(),
        question: z.string(),
        goal: z.string(),
        success: z.string(),
        owner: z.string(),
        agreed: z.string(), // What was already noted as agreed, if anything
      }),
    ),
  }),
  notes: z.string().max(followNotesLimit),
  people: z.array(z.string()), // Who can own a to-do or be in a meeting
  questions: z.array(z.object({id: z.string(), text: z.string()})),
  // The project's to-dos that are not done, those of the meeting before
  // this one in its series first: what a `status` may be proposed for.
  commitments: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      owner: z.string(),
      due: z.string().nullable(),
      status: z.string(),
      fromLast: z.boolean(), // Made at the meeting before this one
    }),
  ),
  // The day the next meeting of the series is on, which a new to-do is
  // due by unless another day was said; null if there is none.
  nextMeeting: z.string().nullable(),
});
export type FollowRequest = z.infer<typeof followRequestSchema>;

// What Muse proposes. Each card is one change; `source` is the words of
// the notes it rests on, quoted. A field it has nothing for is left out.
const sourced = {source: z.string().max(1000).catch("")};
const cardText = z.string().trim().min(1).max(5000);
export const followProposalSchema = z.discriminatedUnion("kind", [
  // What was agreed on a question of the agenda (`question`: its id).
  z.object({
    kind: z.literal("outcome"),
    question: z.string(),
    text: cardText,
    ...sourced,
  }),
  // Something to do; `owner` one of the request's `people`, or ""; `due`
  // the day it is to be done by, if one was said.
  z.object({
    kind: z.literal("todo"),
    text: cardText,
    owner: z.string().max(120).catch(""),
    due: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/v)
      .nullable()
      .catch(null),
    ...sourced,
  }),
  // Where one of the request's `commitments` stands after the meeting
  // (`step`: its id): done, at risk, or renegotiated, then with its new
  // words and day where those changed.
  z.object({
    kind: z.literal("status"),
    step: z.string(),
    status: z.enum(["open", "done", "risk", "renegotiated"]),
    text: z.string().max(240).catch(""),
    due: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/v)
      .nullable()
      .catch(null),
    ...sourced,
  }),
  // A decision the meeting took, for its record.
  z.object({kind: z.literal("decision"), text: cardText, ...sourced}),
  // The charter of the sprint, after its kick-off.
  z.object({
    kind: z.literal("charter"),
    object: z.string().max(3000).catch(""),
    hypothesis: z.string().max(3000).catch(""),
    success: z.string().max(3000).catch(""),
    deliverables: z.string().max(3000).catch(""),
    criteria: z.string().max(3000).catch(""),
    decisionDay: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/v)
      .nullable()
      .catch(null),
    ...sourced,
  }),
  // The answer the meeting gave to one of the request's `questions`.
  z.object({
    kind: z.literal("answer"),
    question: z.string(),
    text: cardText,
    ...sourced,
  }),
  // A meeting to follow this one: its name, a best guess at its day and
  // time (in the request's zone), the questions it would be about and who
  // would be in it as what.
  z.object({
    kind: z.literal("meeting"),
    title: cardText,
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/v)
      .nullable()
      .catch(null),
    time: z
      .string()
      .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/v)
      .nullable()
      .catch(null),
    questions: z.array(z.string()).max(50).catch([]),
    people: z
      .array(
        z.object({
          name: z.string().max(120),
          role: z.string().max(40).catch(""),
        }),
      )
      .max(50)
      .catch([]),
    ...sourced,
  }),
  // A summary to post in the meeting's thread, as Zulip Markdown.
  z.object({kind: z.literal("post"), text: cardText, ...sourced}),
]);
export type FollowProposal = z.infer<typeof followProposalSchema>;

// Muse's answer to the request, or to a look at how far it is.
export const followAnswerSchema = z.object({
  status: z.enum(["queued", "running", "done", "failed", "expired"]),
  id: z.string().optional(),
  // One that does not read as a card is left out, not the whole answer.
  cards: z.array(z.unknown()).max(200).optional(),
  detail: z.string().optional(),
});

// A summary Muse wrote, as it is posted in Zulip under a person's name:
// inside a spoiler block that carries the label for text a model wrote,
// as Ask Muse's answers are (the overlay's `museBlock`). `read` says
// whether the person said yes to this one card, having had it before
// them, or to all at once: "read, not verified", or "posted unread". The
// outer fence is longer than any inside, or an inner one would close it.
export function followPost(text: string, name: string, read: boolean): string {
  const body = text.replace(/^\n+/v, "").trimEnd();
  const inner = [...body.matchAll(/^ {0,3}(`{3,})/gmv)].map(
    (match) => match[1]!.length,
  );
  const fence = "`".repeat(Math.max(3, ...inner.map((length) => length + 1)));
  const first = cutText(
    (body.split("\n").find((line) => line.trim() !== "") ?? "")
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[\-*+]\s+|\d+[.\)]\s+)/v, "")
      .replaceAll(/[`*]/gv, "")
      .trim(),
    80,
  );
  const header = `${read ? "\u{1F7E1}" : "\u{1F534}"} Muse, via ${
    name === "" ? "the meeting's page" : name
  }`.replaceAll("`", "");
  return `${fence}spoiler ${header}${first === "" ? "" : ` | ${first}`}\n${body}\n${fence}`;
}

// The request for a held meeting and the notes of it.
export function followRequest(
  library: SriLibrary,
  plan: SriPlan,
  notes: string,
  today: string,
): FollowRequest {
  const name = (id: string | null): string =>
    library.people.find((one) => one.id === id)?.name ?? "";
  const project = library.projects.find((one) => one.id === plan.projectId);
  const inIt = planPeople(library, plan);
  const {before, after} = seriesNeighbours(library, plan);
  let text = notes.trim();
  if (text.length > followNotesLimit) {
    // Cut at the end of a line, unless that would lose much of it.
    text = cutText(text, followNotesLimit);
    const line = text.lastIndexOf("\n");
    text = line > followNotesLimit * 0.8 ? text.slice(0, line) : text;
  }

  return {
    version: 1,
    today,
    meeting: {
      title: plan.title,
      project: project?.title ?? "",
      date: plan.date,
      time: plan.time,
      zone: plan.zone,
      lead: planLead(library, plan)?.name ?? "",
      people: inIt.map((one) => ({name: one.person.name, role: one.role})),
      agenda: plan.items.map((item) => ({
        id: item.questionId,
        question:
          library.questions.find((one) => one.id === item.questionId)?.text ??
          "",
        goal: item.goal,
        success: item.success,
        owner: name(item.ownerId),
        agreed: item.outcome,
      })),
    },
    notes: text,
    // The project's people, and whoever was in the meeting.
    people: [
      ...new Set([
        ...(project?.members ?? []).map((one) => name(one.personId)),
        ...inIt.map((one) => one.person.name),
      ]),
    ].filter(Boolean),
    questions: library.questions
      .filter((one) => one.projectId === plan.projectId)
      .map((one) => ({id: one.id, text: one.text})),
    commitments: (project?.tasks ?? [])
      .filter((step) => !step.done)
      .map((step) => ({
        id: step.id,
        text: step.text,
        owner: name(step.ownerId),
        due: step.due,
        status: step.status,
        fromLast: before !== undefined && step.planId === before.id,
      }))
      .toSorted((a, b) => Number(b.fromLast) - Number(a.fromLast)),
    nextMeeting: after?.date ?? null,
  };
}

// Muse's proposals as the cards the meeting keeps: those that name a
// question name one of this meeting's project (an outcome, one of its
// agenda), people are named as the library names them, and a proposal that
// is said twice is kept once.
export function followCards(
  library: SriLibrary,
  plan: SriPlan,
  proposals: unknown[],
  newId: () => string,
): SriFollowCard[] {
  const onAgenda = new Set(plan.items.map((item) => item.questionId));
  const ofProject = new Set(
    library.questions
      .filter((one) => one.projectId === plan.projectId)
      .map((one) => one.id),
  );
  const known = (name: string): string =>
    personNamed(library, name)?.name ?? name.trim();
  const steps = new Set(
    library.projects
      .find((one) => one.id === plan.projectId)
      ?.tasks.map((step) => step.id),
  );
  const blank = {
    id: "",
    stepId: null,
    status: null,
    fields: {
      object: "",
      hypothesis: "",
      success: "",
      deliverables: "",
      criteria: "",
    },
    state: "proposed" as const,
    text: "",
    questionId: null,
    owner: "",
    date: null,
    time: null,
    questions: [],
    people: [],
    source: "",
    made: "",
    decidedBy: "",
    decidedAt: "",
  };
  const cards: SriFollowCard[] = [];
  const seen = new Set<string>();
  for (const proposal of proposals) {
    const read = followProposalSchema.safeParse(proposal);
    if (!read.success) {
      continue;
    }

    const one = read.data;
    let card: SriFollowCard | undefined;
    // eslint-disable-next-line default-case
    switch (one.kind) {
      case "outcome": {
        card = onAgenda.has(one.question)
          ? {...blank, kind: "outcome", questionId: one.question}
          : undefined;
        break;
      }

      case "answer": {
        card = ofProject.has(one.question)
          ? {...blank, kind: "answer", questionId: one.question}
          : undefined;
        break;
      }

      case "todo": {
        card = {...blank, kind: "todo", owner: known(one.owner), date: one.due};
        break;
      }

      case "status": {
        card = steps.has(one.step)
          ? {
              ...blank,
              kind: "status",
              stepId: one.step,
              status: one.status,
              // Its new words and day, where it was renegotiated.
              text: one.status === "renegotiated" ? one.text.trim() : "",
              date: one.status === "renegotiated" ? one.due : null,
            }
          : undefined;
        break;
      }

      case "decision": {
        card = {...blank, kind: "decision"};
        break;
      }

      case "charter": {
        const {object, hypothesis, success, deliverables, criteria} = one;
        card = [object, hypothesis, success, deliverables, criteria].some(
          (each) => each.trim() !== "",
        )
          ? {
              ...blank,
              kind: "charter",
              fields: {object, hypothesis, success, deliverables, criteria},
              date: one.decisionDay,
            }
          : undefined;
        break;
      }

      case "meeting": {
        card = {
          ...blank,
          kind: "meeting",
          date: one.date,
          time: one.date === null ? null : one.time,
          questions: [...new Set(one.questions)].filter((id) =>
            ofProject.has(id),
          ),
          people: one.people
            .map((each) => ({name: known(each.name), role: each.role.trim()}))
            .filter((each) => each.name !== ""),
        };
        break;
      }

      case "post": {
        card = {...blank, kind: "post"};
        break;
      }
    }

    if (card === undefined) {
      continue;
    }

    if (one.kind === "meeting") {
      card.text = cutText(one.title, 5000);
    } else if (one.kind !== "status" && one.kind !== "charter") {
      card.text = cutText(one.text, 5000);
    }

    card.source = one.source.trim();
    const same = JSON.stringify([
      card.kind,
      card.questionId,
      card.stepId,
      card.text,
    ]);
    if (!seen.has(same)) {
      seen.add(same);
      cards.push({...card, id: newId()});
    }
  }

  return cards.slice(0, 60);
}

// What to say where Muse's service refuses the sign-in it was sent (401):
// the app is signed in to the overlay service then, and Muse does not take
// that sign-in. A test build is signed in to the test copy of the overlay
// service, whose sign-ins Muse's service does not know.
export function museSignInRefused(testBuild: boolean): string {
  return testBuild
    ? "Muse does not take the sign-in of a test build, which is to the test copy of the overlay service: this works in the released app, or once Muse's service accepts the test copy's sign-ins"
    : "Muse did not accept the app's sign-in to the overlay service: reload the organization in the Zulip tab and try again";
}
