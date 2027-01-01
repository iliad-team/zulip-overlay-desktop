// What the SRI panels look like: each function turns the library, and the
// little the page remembers about how it is being looked at, into markup.
// Nothing here changes anything; buttons carry data-act, data-go and
// data-form attributes that the workspace (sri.ts) acts on.

import {type Html, html} from "../../../common/html.ts";
import {
  type SriAnswer,
  type SriBrief,
  type SriCharter,
  type SriEvent,
  type SriFollowCard,
  type SriLibrary,
  type SriMeeting,
  type SriMeetingHit,
  type SriMeetingNotes,
  type SriMeetingTranscript,
  type SriMeetings,
  type SriOtherLibrary,
  type SriPaper,
  type SriPerson,
  type SriPlan,
  type SriProject,
  type SriQuestion,
  answeredDay,
  artifactsOf,
  askedDay,
  clockIn,
  daysBetween,
  eventWhen,
  planInvited,
  localZone,
  personNamed,
  planLead,
  planPeople,
  planSteps,
  seriesNeighbours,
  seriesOf,
  sprintCharter,
  sriCharterParts,
  sriMemoParts,
  memoDue,
  sriDecisions,
  sriPlanTypes,
  sriStepStatuses,
  questionPlans,
  splitAtLinks,
  currentSprint,
  sprintStatus,
  sriDestinations,
  sriMemberRoles,
  memberSeat,
  sriFollowKinds,
  sriMemberSeats,
  paperProjects,
  sriPaperKinds,
  sriPlanRoles,
  sriVerdicts,
  sriViewable,
  threadLabel,
  toDay,
  upcomingEvents,
  workspaceName,
  zulipChannel,
  zulipTopic,
  zonePlace,
  zonedMoment,
} from "../../../common/sri.ts";

// A question is open until it is sent off, then sent until an answer is in.
export type Filter = "open" | "sent" | "answered" | "all";

export type View = {
  library: SriLibrary;
  // The largest file the service keeps; undefined where it keeps none.
  fileLimit: number | undefined;
  projectId: string | undefined; // The project whose page is open
  filter: Filter; // Which questions the list shows
  // The projects whose questions the list shows, "none" standing for the
  // questions in no project; all of them if none is chosen.
  inProjects: ReadonlySet<string>;
  // The people whose questions it shows; everyone's if none is chosen.
  ofPeople: ReadonlySet<string>;
  people: string[]; // Every name known, to offer when one is typed
  // Among the answered ones, those whose answer has this verdict.
  verdict: "all" | keyof typeof sriVerdicts;
  expanded: ReadonlySet<string>; // Questions shown open in a list
  questionId: string | undefined; // The question whose page is open
  planId: string | undefined; // The planned meeting whose page is open
  // Who is in the Zulip channel of that meeting's project, by Zulip number,
  // once Zulip has said; undefined before, and where there is no channel.
  channelMembers: ReadonlySet<number> | undefined;
  planBusy: boolean; // Google is being asked about its calendar event
  // Whether that meeting's people are shown in full, with the ways to add
  // to them, or as the names across its top alone.
  planPeopleOpen: boolean;
  // What follows from that meeting: which notes Muse is to read ("" the
  // first there are), and how far Muse is while it drafts, "" otherwise.
  followSource: string;
  followBusy: string;
  // The colour Zulip gives each channel for whoever is signed in, by the
  // channel's number: a project is shown in its channel's colour.
  channelColors: ReadonlyMap<number, string>;
  // The person's Zulip channels, for choosing one without pasting a link:
  // each with its name, the folder Zulip has it in ("" for none), whether
  // only those invited can read it, and the link to it.
  zulipChannels: ReadonlyArray<{
    id: number;
    name: string;
    folder: string;
    closed: boolean;
    link: string;
  }>;
  // On a project's page: whether where it is discussed and kept is shown
  // (the "!" button), whether what the parts of the page are for is (the
  // "?" button), the meeting chosen on its timeline, and the month its
  // calendar shows ("YYYY-MM").
  projectInfo: boolean;
  helpOpen: boolean;
  timelinePlan: string | undefined;
  calendarMonth: string | undefined;
  // The name of the channel folder Zulip has each channel in, by the
  // channel's number; a channel in none is not in it.
  channelFolders: ReadonlyMap<number, string>;
  // The channels only those invited can read; undefined until Zulip said.
  closedChannels: ReadonlySet<number> | undefined;
  // Other libraries on this computer that hold something, while this
  // account's own holds nothing.
  otherLibraries: SriOtherLibrary[];
  // How bringing the shared projects up to date last went, in words, and
  // whether the overlay service keeps projects at all, once it has said.
  shareState: string;
  shareable: boolean | undefined;
  agents: AgentsView;
  // The artifact whose page is open; and, while it is shown inside the
  // app, where its copy is.
  reader: {id: string; url: string | null} | undefined;
  editingNotes: boolean; // The open project's notes are being typed
  eventId: string | undefined; // The event whose page is open
  // The open event's details, or the open artifact's description, are
  // being typed.
  editingText: boolean;
  waiting: number | undefined; // Meetings not finished with, once counted
  // Whether new meetings arrive without anything more to set up, once known.
  meetingsSetUp: boolean | undefined;
  // What of Google's sign-in this copy of the app has: the file that
  // describes it to Google, of the person's own or built in, or none.
  // Undefined until the main process has said.
  googleClient: "own" | "built-in" | "missing" | undefined;
  // The meetings on this computer; undefined while they are being read.
  meetings: SriMeetings | undefined;
  meetingFilter: "waiting" | "all"; // Which meetings the panel lists
  meetingQuery: string; // What the meetings are searched for; "" if nothing
  // The meetings found for it; undefined until they are.
  meetingHits: SriMeetingHit[] | undefined;
  meetingId: string | undefined; // The meeting whose page is open
  // Which side of it is shown: the notes in brief, the notes in full to
  // read and type into, or what was said.
  meetingTab: "brief" | "notes" | "transcript";
  // That meeting's notes; undefined while they are being read.
  meetingNotes: SriMeetingNotes | undefined;
  // What was said in it; undefined until the transcript has been read.
  meetingTranscript: SriMeetingTranscript | undefined;
  transcriptOriginal: boolean; // The transcript is shown as said
  // What is being done about meetings that takes a while, "" if nothing:
  // check, connect, approve, drive or sri.
  meetingBusy: string;
  // What has been typed into those notes and is not saved yet.
  meetingTyped: string | undefined;
  meetingSaved: string; // Whether that is saved, in words; "" before typing
};

export const filters: ReadonlyArray<readonly [Filter, string]> = [
  ["all", "All"],
  ["open", "Open"],
  ["sent", "Sent"],
  ["answered", "Answered"],
];

export const none = html``;
export const join = (items: Html[]): Html => none.join(items);
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

function fileKind(fileName: string): string {
  return fileName.split(".").at(-1)?.toUpperCase() ?? "FILE";
}

// A link as a button that opens it: a Zulip conversation by its channel
// and topic, anything else by its host.
function reference(url: string): Html {
  return html`<button
    class="sri-link sri-ref"
    data-act="open-thread"
    data-id="${url}"
    title="${url}"
  >
    ${threadLabel(url)}
  </button>`;
}

// Writing with its links made into such buttons. Its own line breaks are
// kept (see .sri-prose); the markup around it can be laid out freely.
function linked(text: string): Html {
  return html`<span class="sri-prose"
    >${join(
      splitAtLinks(text).map((part, index) =>
        index % 2 === 1 ? reference(part) : html`${part}`,
      ),
    )}</span
  >`;
}

function fileSize(bytes: number): string {
  return bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function shortDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

// "today", "3 days ago", or the date once that is over a month back.
function ago(iso: string): string {
  return agoDay(toDay(new Date(iso)));
}

// The same with the time of day: "today at 03:04 PM".
function agoAt(iso: string): string {
  return `${ago(iso)} at ${new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

// The same of a calendar day.
function agoDay(day: string): string {
  const [year, month, dayOfMonth] = day.split("-").map(Number);
  const date = new Date(year!, month! - 1, dayOfMonth);
  const days = daysBetween(day, toDay(new Date()));
  if (days <= 0) {
    return "today";
  }

  if (days === 1) {
    return "yesterday";
  }

  return days < 31
    ? `${days} days ago`
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
}

export function isAnswered(view: View, question: SriQuestion): boolean {
  return view.library.answers.some(
    (answer) => answer.questionId === question.id,
  );
}

export function questionState(
  view: View,
  question: SriQuestion,
): "open" | "sent" | "answered" {
  if (isAnswered(view, question)) {
    return "answered";
  }

  return question.sentTo === null ? "open" : "sent";
}

const answerers = {...sriDestinations, self: "Written here"} as const;

// A bundle of questions as text to paste wherever it is sent from.
export function bundleText(
  questions: SriQuestion[],
  to: keyof typeof sriDestinations,
): string {
  const parts = questions.map((question, index) =>
    [
      `## ${index + 1}. ${question.text}`,
      question.detail,
      question.askedBy === "" ? "" : `Asked by: ${question.askedBy}`,
      ...question.threads.map((url) => `Zulip: ${threadLabel(url)} (${url})`),
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
  return [
    `# Topics for ${sriDestinations[to]} (${questions.length})`,
    ...parts,
  ].join("\n\n");
}

function projectName(view: View, id: string | null): string | undefined {
  return view.library.projects.find((item) => item.id === id)?.title;
}

// Shown while the library of whoever is signed in holds nothing and
// another library on this computer holds something: each Zulip account
// has its own, so what someone made under another account, or before
// accounts were told apart, is not lost but filed there. A copy of it can
// be taken for this account.
function otherLibraries(view: View): Html {
  if (view.otherLibraries.length === 0) {
    return none;
  }

  return html`<section
    class="sri-section sri-section-first sri-other-libraries"
  >
    <div class="sri-section-head">
      <h2 class="sri-heading">Looking for your projects?</h2>
    </div>
    <p class="sri-setup-lede">
      ${workspaceName} keeps a library for each Zulip account, and the account
      signed in now has nothing in its own yet. This computer has
      ${view.otherLibraries.length === 1 ? "another library" : "other libraries"}
      with things in ${view.otherLibraries.length === 1 ? "it" : "them"}.
      Nothing was deleted: you can take a copy for this account, and the other
      stays as it is.
    </p>
    <ul class="sri-rows">
      ${join(
        view.otherLibraries.map(
          (other) =>
            html`<li class="sri-row">
              <span class="sri-row-main">
                <span class="sri-row-title"
                  >${
                    other.id === null
                      ? "The library from before accounts were told apart"
                      : other.owner === ""
                        ? `The library of Zulip account ${other.id}`
                        : `The library of ${other.owner}`
                  }</span
                >
                <span class="sri-row-meta"
                  >${[
                    plural(other.projects, "project"),
                    plural(other.meetings, "planned meeting"),
                    plural(other.questions, "topic"),
                    plural(other.artifacts, "artifact"),
                    `last changed ${ago(other.changed)}`,
                  ].join(" · ")}</span
                >
              </span>
              <button
                class="sri-button sri-primary"
                data-act="adopt-library"
                data-id="${other.id ?? "old"}"
              >
                Use a copy for this account
              </button>
            </li>`,
        ),
      )}
    </ul>
  </section>`;
}

// ----------------------------------------------------------- project colours

// The colours a project without a Zulip channel is given one of, by its id,
// so that it has the same one on every computer.
const projectColors = [
  "#c2726a",
  "#e0ab53",
  "#76ce90",
  "#53a063",
  "#4f8de4",
  "#9987e1",
  "#bd86e5",
  "#ee7e4a",
  "#e79ab5",
  "#a47462",
  "#4aa3a2",
  "#8a8f98",
];

// The colour a project is shown in everywhere: that of its Zulip channel,
// as Zulip shows the channel to whoever is signed in; failing that one of
// its own.
export function projectColor(
  view: Pick<View, "channelColors">,
  project: SriProject,
): string {
  const channel = zulipChannel(project.channel);
  const zulip = channel ? view.channelColors.get(channel.id) : undefined;
  if (zulip !== undefined && /^#[\da-f]{3,8}$/iv.test(zulip)) {
    return zulip;
  }

  let sum = 0;
  for (const letter of project.id) {
    sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973;
  }

  return projectColors[sum % projectColors.length]!;
}

// A project's colour as a dot before its name; nothing without a project.
function projectDot(view: View, projectId: string | null): Html {
  const project = view.library.projects.find((one) => one.id === projectId);
  return project
    ? html`<span
        class="sri-dot"
        style="background: ${projectColor(view, project)}"
      ></span>`
    : none;
}

// A project named in its colour, where what stands there is of it.
function projectMark(view: View, projectId: string | null): Html {
  const project = view.library.projects.find((one) => one.id === projectId);
  return project
    ? html`<span class="sri-project-mark"
        >${projectDot(view, project.id)}${project.title}</span
      >`
    : none;
}

// ---------------------------------------------------------------- next steps

type Step = SriProject["tasks"][number];

// Whether a next step that is still to do is past its day.
function overdue(step: Step, today: string): boolean {
  return !step.done && step.due !== null && step.due < today;
}

// A next step of a project: ticked off where it stands, with whose it is
// to do, the day it is to be done by and where it stands (open, done, at
// risk, renegotiated), and who set that when. `plain` leaves out what
// changes it other than the tick, for where it is only looked at;
// `project` and `plan` name the project it is of and the planned meeting
// it came out of.
function stepRow(
  view: View,
  project: SriProject,
  step: Step,
  show: {project?: boolean; plan?: boolean; plain?: boolean} = {},
): Html {
  const {people, plans, me} = view.library;
  const plan = show.plan
    ? plans.find((one) => one.id === step.planId)
    : undefined;
  const inIt = new Set(project.members.map((one) => one.personId));
  const owners = people.filter(
    (one) => inIt.has(one.id) || one.id === step.ownerId || one.id === me,
  );
  const owner = people.find((one) => one.id === step.ownerId);
  const late = overdue(step, toDay(new Date()));
  return html`<li class="sri-step" data-status="${step.status}">
    <label class="sri-step-label">
      <input
        class="sri-step-box"
        type="checkbox"
        data-change="step"
        data-id="${step.id}"
        ${step.done ? html`checked` : none}
      />
      <span class="sri-step-text">${linked(step.text)}</span>
    </label>
    ${show.project ? projectMark(view, project.id) : none}
    ${
      plan
        ? html`<button
            class="sri-link sri-step-plan"
            data-act="show-plan"
            data-id="${plan.id}"
            title="The meeting this came out of"
          >
            ${plan.title}
          </button>`
        : none
    }
    ${
      show.plain
        ? html`<span class="sri-row-meta sri-step-whose"
            >${[
              owner ? (owner.id === me ? "yours" : owner.name) : "nobody's yet",
              step.due === null
                ? ""
                : `${late ? "was due" : "due"} ${shortDay(step.due)}`,
            ]
              .filter(Boolean)
              .join(" · ")}${
              step.status === "risk" || step.status === "renegotiated"
                ? html` ·
                    <span class="sri-step-flag"
                      >${sriStepStatuses[step.status].toLowerCase()}</span
                    >`
                : none
            }</span
          >`
        : html`<select
              class="sri-select sri-step-owner ${step.ownerId === null ? "sri-step-unclaimed" : ""}"
              data-change="step-owner"
              data-id="${step.id}"
              aria-label="Whose this is to do"
              title="${step.ownerId === null ? "Nobody has claimed this yet: choose whose it is" : "Whose this is to do"}"
            >
              <option value="">Unclaimed</option>
              ${join(
                owners.map(
                  (one) =>
                    html`<option
                      value="${one.id}"
                      ${one.id === step.ownerId ? html`selected` : none}
                    >
                      ${one.name}
                    </option>`,
                ),
              )}
            </select>
            <input
              class="sri-input sri-step-due ${late ? "sri-step-late" : ""}"
              type="date"
              max="9999-12-31"
              data-change="step-due"
              data-id="${step.id}"
              value="${step.due ?? ""}"
              aria-label="The day this is to be done by"
              title="${late ? "It was due on this day" : "The day this is to be done by"}"
            />
            <select
              class="sri-select sri-step-status"
              data-change="step-status"
              data-id="${step.id}"
              aria-label="Where this stands"
              title="Where this stands"
            >
              ${choices(sriStepStatuses, step.status)}
              ${
                // Choosing what is chosen already changes nothing, so a
                // second renegotiation has an entry of its own.
                step.status === "renegotiated"
                  ? html`<option value="renegotiated-again">
                      Renegotiate again…
                    </option>`
                  : none
              }
            </select>
            <button
              class="sri-link sri-danger"
              data-act="delete-step"
              data-id="${step.id}"
              aria-label="Remove this step"
              title="Remove"
            >
              ×
            </button>
            ${
              step.history.length === 0
                ? none
                : html`<details class="sri-step-history">
                    <summary>
                      ${plural(step.history.length, "change")} of where it
                      stands
                    </summary>
                    <ul>
                      ${join(
                        step.history.toReversed().map((entry) => {
                          const at = plans.find(
                            (one) => one.id === entry.planId,
                          );
                          return html`<li>
                            ${sriStepStatuses[entry.status]}${
                              entry.by === "" ? "" : `, set by ${entry.by}`
                            },
                            ${agoAt(entry.at)}${
                              at
                                ? `, in ${at.title}${
                                    at.date === null
                                      ? ""
                                      : ` of ${shortDay(at.date)}`
                                  }`
                                : ""
                            }${
                              entry.text === "" && entry.due === null
                                ? ""
                                : `. Before: “${entry.text}”${
                                    entry.due === null
                                      ? ", no day"
                                      : `, due ${shortDay(entry.due)}`
                                  }`
                            }
                          </li>`;
                        }),
                      )}
                    </ul>
                  </details>`
            }`
    }
  </li>`;
}

// The form a to-do is added with: of `project`, and where `planId` is
// given, come out of that meeting. Whose it is has to be said. It is due by
// the next meeting (`due`, shown with its day) unless another day is said.
function stepForm(
  view: View,
  project: SriProject,
  planId?: string,
  due = "",
): Html {
  const {people, me} = view.library;
  const inIt = new Set(project.members.map((one) => one.personId));
  const owners = people.filter((one) => inIt.has(one.id) || one.id === me);
  return html`<form
    class="sri-inline-form sri-step-form"
    data-form="add-step"
    data-project="${project.id}"
    ${planId === undefined ? none : html`data-plan="${planId}"`}
  >
    <input
      class="sri-input sri-step-input"
      name="text"
      maxlength="240"
      placeholder="${planId === undefined ? "Add a to-do" : "Add a to-do that comes out of this meeting"}"
      aria-label="New to-do"
      data-draft="step-${planId ?? project.id}"
      required
    />
    <select
      class="sri-select sri-step-owner"
      name="owner"
      ${owners.length === 0 ? "" : "required"}
      aria-label="Whose it is to do"
      title="Whose it is to do"
    >
      <option value="">Whose?</option>
      ${join(
        owners.map(
          (one) => html`<option value="${one.id}">${one.name}</option>`,
        ),
      )}
    </select>
    <label
      class="sri-step-by"
      title="The day it is to be done by: the next meeting of the project unless you say another"
      ><span class="sri-step-by-words" data-next="${due}"
        >${due === "" ? "by" : "by the next meeting,"}</span
      >
      <input
        class="sri-input sri-step-due"
        type="date"
        name="due"
        max="9999-12-31"
        value="${due}"
        aria-label="The day it is to be done by"
    /></label>
    <button class="sri-button">Add</button>
  </form>`;
}

// The day of a project's next meeting that is still to be held, from a day
// on; "" if none has a day.
function nextMeetingDay(view: View, projectId: string, from: string): string {
  return (
    view.library.plans
      .filter(
        (plan) =>
          plan.projectId === projectId &&
          !plan.held &&
          plan.date !== null &&
          plan.date >= from,
      )
      .map((plan) => plan.date!)
      .toSorted()[0] ?? ""
  );
}

// ------------------------------------------------------------- what is ahead

// What is ahead, in the order it comes: the planned meetings that were not
// held yet and the events that are not over, those without a day last.
type Ahead =
  | {kind: "plan"; day: string | null; plan: SriPlan}
  | {kind: "event"; day: string; event: SriEvent};
function ahead(view: View, today: string): Ahead[] {
  const {plans, events} = view.library;
  return [
    ...plans
      .filter((plan) => !plan.held)
      .map((plan): Ahead => ({kind: "plan", day: plan.date, plan})),
    ...upcomingEvents(events, today).map((event): Ahead => ({
      kind: "event",
      day: event.date,
      event,
    })),
  ].toSorted(
    (a, b) =>
      (a.day ?? "9999").localeCompare(b.day ?? "9999") ||
      (a.kind === "plan" ? (a.plan.time ?? "") : "").localeCompare(
        b.kind === "plan" ? (b.plan.time ?? "") : "",
      ),
  );
}

// A planned meeting on the start page: when it is, what it is called and
// who leads it, and under that its agenda: each question with what the
// meeting is to reach on it, and what there is to read beforehand.
function planCard(view: View, plan: SriPlan): Html {
  const {library} = view;
  const lead = planLead(library, plan);
  const people = planPeople(library, plan).length + plan.guests.length;
  return html`<li class="sri-row sri-plan-card">
    <button class="sri-row-main" data-act="show-plan" data-id="${plan.id}">
      <span class="sri-plan-card-head">
        <span class="sri-event-day">${planWhen(plan)}</span>
        <span class="sri-row-title">${plan.title}</span>
      </span>
      <span class="sri-row-meta"
        >${projectMark(view, plan.projectId)}${[
          "",
          ...(plan.type === "plain" ? [] : [sriPlanTypes[plan.type]]),
          ...(lead ? [`led by ${lead.name}`] : []),
          plural(people, "person", "people"),
        ].join(" · ")}</span
      >
      ${
        plan.items.length === 0 && plan.parts.length === 0
          ? html`<span class="sri-row-meta sri-agenda"
              >No topic on its agenda yet.</span
            >`
          : html`<span class="sri-agenda">
              ${join(
                [
                  // The parts its type gives it, then the questions.
                  ...plan.parts.map(
                    (part) =>
                      html`${part.title}${
                        part.minutes === null
                          ? none
                          : html` <span class="sri-row-meta"
                              >${part.minutes} min</span
                            >`
                      }`,
                  ),
                  ...plan.items.map((item) => {
                    const question = library.questions.find(
                      (one) => one.id === item.questionId,
                    );
                    return html`${question?.text ?? "A topic since deleted"}${
                      item.goal.trim() === ""
                        ? none
                        : html` <span class="sri-row-meta"
                            >${item.goal.trim().split("\n")[0]!}</span
                          >`
                    }`;
                  }),
                ].map(
                  (line, index) =>
                    html`<span class="sri-agenda-item"
                      ><span class="sri-agenda-number">${index + 1}.</span>
                      ${line}</span
                    >`,
                ),
              )}
            </span>`
      }
      ${
        plan.reading.length === 0
          ? none
          : html`<span class="sri-row-meta sri-agenda"
              >To read beforehand:
              ${plan.reading.map((one) => one.title).join(", ")}</span
            >`
      }
    </button>
  </li>`;
}

// The start page: what the person has to do, the meetings ahead with their
// agendas, and for each project what is going on in it. Every line leads to
// where it is dealt with.
function homePanel(view: View): Html {
  const {library} = view;
  const {projects, questions, me} = library;
  const papers = artifactsOf(library);
  const today = toDay(new Date());
  const coming = ahead(view, today);
  // The person's own next steps first, then those that are nobody's yet.
  const open = projects.flatMap((project) =>
    project.tasks
      .filter(
        (step) => !step.done && (step.ownerId === null || step.ownerId === me),
      )
      .map((step) => ({project, step})),
  );
  const todos = [
    ...open.filter((one) => one.step.ownerId !== null),
    ...open.filter((one) => one.step.ownerId === null),
  ];
  const also = [
    {
      count: view.waiting ?? 0,
      what: ["meeting to look at", "meetings to look at"],
      go: "meetings",
    },
    {
      count: papers.filter((item) => item.kind === null).length,
      what: [
        "artifact to mark as self-made or context",
        "artifacts to mark as self-made or context",
      ],
      go: "papers",
    },
    {
      count: questions.filter((item) => questionState(view, item) === "open")
        .length,
      what: ["topic not sent yet", "topics not sent yet"],
      go: "questions",
    },
  ].filter((item) => item.count > 0);
  return html`
    <div class="sri-head"><h1 class="sri-title">Overview</h1></div>
    ${otherLibraries(view)}
    <section class="sri-section sri-section-first sri-todos">
      <div class="sri-section-head">
        <h2 class="sri-heading">Your to-dos</h2>
        <span class="sri-count">${todos.length} open</span>
      </div>
      ${
        todos.length === 0
          ? html`<p class="sri-empty">
              Nothing to do. A to-do of a project that is yours, or nobody's
              yet, shows up here.
            </p>`
          : html`<ul class="sri-steps">
              ${join(
                todos.slice(0, 12).map(({project, step}) =>
                  stepRow(view, project, step, {
                    project: true,
                    plan: true,
                    plain: true,
                  }),
                ),
              )}
            </ul>`
      }
      ${
        todos.length > 12
          ? html`<p class="sri-row-meta">
              And ${todos.length - 12} more, in their projects below.
            </p>`
          : none
      }
      ${
        also.length === 0 && view.meetingsSetUp !== false
          ? none
          : html`<p class="sri-row-meta sri-also">
              Also waiting:
              ${join(
                [
                  ...(view.meetingsSetUp === false
                    ? [
                        html`<button class="sri-link" data-go="meetings">
                          sign in with Google, for your calendar and the notes
                          of your meetings
                        </button>`,
                      ]
                    : []),
                  ...also.map(
                    (item) =>
                      html`<button class="sri-link" data-go="${item.go}">
                        ${item.count} ${item.what[item.count === 1 ? 0 : 1]}
                      </button>`,
                  ),
                ].flatMap((one, index) =>
                  index === 0 ? [one] : [html` · `, one],
                ),
              )}
            </p>`
      }
    </section>
    <section class="sri-section sri-ahead">
      <div class="sri-section-head">
        <h2 class="sri-heading">Upcoming meetings</h2>
        <button class="sri-link" data-act="new-plan">
          Plan a (recurring) meeting
        </button>
      </div>
      ${
        coming.length === 0
          ? html`<p class="sri-empty">
              No meeting is planned and no event is coming up.
            </p>`
          : html`<ul class="sri-rows">
              ${join(
                coming
                  .slice(0, 5)
                  .map((one) =>
                    one.kind === "plan"
                      ? planCard(view, one.plan)
                      : eventRow(one.event, today),
                  ),
              )}
            </ul>`
      }
      ${
        coming.length > 5
          ? html`<button class="sri-link" data-go="meetings">
              All ${coming.length} on the Meetings page
            </button>`
          : none
      }
    </section>
    <section class="sri-section sri-by-project">
      <div class="sri-section-head">
        <h2 class="sri-heading">Projects</h2>
        <button class="sri-link" data-act="new-project">New project</button>
      </div>
      ${
        projects.length === 0
          ? html`<p class="sri-empty">
              No projects yet. A project holds the topics, meetings, to-dos and
              artifacts that belong together.
            </p>`
          : html`<div class="sri-project-cards">
              ${join(
                projects.map((project) => {
                  const steps = project.tasks.filter((step) => !step.done);
                  const own = questions.filter(
                    (item) => item.projectId === project.id,
                  );
                  const states = own.map((item) => questionState(view, item));
                  const count = (state: string): number =>
                    states.filter((one) => one === state).length;
                  const next = coming.find(
                    (one) =>
                      one.kind === "plan" && one.plan.projectId === project.id,
                  );
                  return html`<article
                    class="sri-project-card"
                    style="border-left-color: ${projectColor(view, project)}"
                  >
                    <button
                      class="sri-project-card-title"
                      data-act="show-project"
                      data-id="${project.id}"
                    >
                      ${project.title}
                    </button>
                    <p class="sri-row-meta sri-project-card-line">
                      ${
                        next?.kind === "plan"
                          ? html`Next meeting:
                              <button
                                class="sri-link"
                                data-act="show-plan"
                                data-id="${next.plan.id}"
                              >
                                ${next.plan.title}</button
                              >, ${planWhen(next.plan)}`
                          : "No meeting planned."
                      }
                    </p>
                    <p class="sri-row-meta sri-project-card-line">
                      ${
                        own.length === 0
                          ? "No topics yet."
                          : [
                              `${count("open")} open`,
                              `${count("sent")} sent`,
                              `${count("answered")} answered`,
                            ].join(" · ") + ` of ${plural(own.length, "topic")}`
                      }
                    </p>
                    ${
                      steps.length === 0
                        ? html`<p class="sri-row-meta sri-project-card-line">
                            No to-do open.
                          </p>`
                        : html`<ul class="sri-steps">
                            ${join(
                              steps
                                .slice(0, 3)
                                .map((step) =>
                                  stepRow(view, project, step, {plain: true}),
                                ),
                            )}
                          </ul>`
                    }
                    ${
                      steps.length > 3
                        ? html`<p class="sri-row-meta sri-project-card-line">
                            And ${plural(steps.length - 3, "more to-do")}.
                          </p>`
                        : none
                    }
                  </article>`;
                }),
              )}
            </div>`
      }
    </section>
  `;
}

// ------------------------------------------------------------------ events

// A day said in full, with its weekday and year.
function fullDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date).toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// The day of an event, or its first and last day when it runs over several:
// "Dec 19 – 21" within a month, in full with weekdays on its own page.
function eventDays(event: SriEvent, full = false): string {
  const show = full ? fullDay : shortDay;
  if (event.end === null || event.end === event.date) {
    return show(event.date);
  }

  return !full && event.end.slice(0, 7) === event.date.slice(0, 7)
    ? `${shortDay(event.date)} – ${Number(event.end.slice(8))}`
    : `${show(event.date)} – ${show(event.end)}`;
}

// The sprint as a line from its first day to its last: how far today is
// along it, and where each event falls.
function sprintLine(view: View): Html {
  const {schedule, events} = view.library;
  const today = toDay(new Date());
  const sprint = sprintStatus(schedule, today);
  const {start, end} = currentSprint(schedule, today);
  const length = Math.max(1, daysBetween(start, end));
  return html`<div class="sri-timeline">
      <div class="sri-timeline-track">
        <span
          class="sri-timeline-fill"
          style="width: ${Math.round(sprint.done * 100)}%"
        ></span>
        ${join(
          events
            .filter((event) => event.date >= start && event.date <= end)
            .map(
              (event) =>
                html`<span
                  class="sri-timeline-mark"
                  style="left: ${Math.round(
                    (daysBetween(start, event.date) / length) * 100,
                  )}%"
                  title="${event.label}, ${shortDay(event.date)}"
                ></span>`,
            ),
        )}
      </div>
      <div class="sri-timeline-ends">
        <span>${shortDay(start)}</span><span>${shortDay(end)}</span>
      </div>
    </div>
    <p class="sri-timeline-text">${sprint.text}</p>`;
}

// An event in a list: its days, its name, how far off it is and where.
function eventRow(event: SriEvent, today: string): Html {
  return html`<li class="sri-row">
    <button
      class="sri-row-main sri-event-row"
      data-act="show-event"
      data-id="${event.id}"
    >
      <span class="sri-event-day">${eventDays(event)}</span>
      <span class="sri-row-title">${event.label}</span>
      <span class="sri-row-meta"
        >${[eventWhen(event, today), event.place]
          .filter(Boolean)
          .join(" · ")}</span
      >
    </button>
  </li>`;
}

// What the Agents page shows besides the library: the agents signed in as
// the person, as the overlay service lists them (undefined until it was
// asked; `problem` if it could not be), and what agents asked this app to
// do since it was opened, newest first.
export type AgentsView = {
  list:
    | Array<{
        id: number;
        agent: string;
        created: number;
        last_used: number;
        reach?: string | undefined;
      }>
    | undefined;
  // The person's votes that an agent cast for them; undefined where the
  // service does not say.
  votes:
    | Array<{
        kind: "topic" | "message";
        target_id: number;
        value: number;
        via: string;
        updated: number;
        stream_id: number;
      }>
    | undefined;
  problem: string;
  log: Array<{
    at: string;
    via: string;
    what: string;
    state: string;
    result: string;
  }>;
};

function agentsPanel(view: View): Html {
  const {see, act, approve} = view.library.agents;
  const {list, votes, problem, log} = view.agents;
  // Where a voted message is in Zulip, if the library knows the
  // organization's address from a project's channel.
  const origin = view.library.projects
    .map((project) => zulipChannel(project.channel)?.origin)
    .find((one) => one !== undefined);
  // A project that is not on the service reaches no agent: its own page
  // says why it is not there.
  const withOthers = view.library.projects.filter((project) => !project.shared);
  const since = (seconds: number): string =>
    ago(new Date(seconds * 1000).toISOString());
  return html`
    <div class="sri-head">
      <h1 class="sri-title">Agents</h1>
    </div>
    <section class="sri-section sri-section-first">
      <p class="sri-row-meta sri-agents-about">
        An agent is an AI assistant, such as a Claude, that works in your
        ${workspaceName} for you from somewhere else, with the tool in
        <code>sri-cli</code> of the app's repository. It signs in by a sentence
        that you send to the overlay's bot in Zulip, and from then on reads and
        changes the projects you are in, as you.
      </p>
      <div class="sri-section-head">
        <h2 class="sri-heading">Signed in as you</h2>
        <span class="sri-count">${list?.length ?? ""}</span>
      </div>
      ${
        list === undefined
          ? html`<p class="sri-empty">
              ${problem === "" ? "Asking the overlay service…" : problem}
            </p>`
          : list.length === 0
            ? html`<p class="sri-empty">No agent is signed in as you.</p>`
            : html`<ul class="sri-rows">
                ${join(
                  list.map(
                    (one) =>
                      html`<li class="sri-row sri-agent">
                        <span class="sri-row-title">${one.agent}</span>
                        <span class="sri-row-meta"
                          >signed in ${since(one.created)} · last active
                          ${since(one.last_used)}${
                            one.reach === undefined
                              ? none
                              : html` · let in for: ${one.reach}`
                          }</span
                        >
                        <button
                          class="sri-link sri-danger"
                          data-act="agent-revoke"
                          data-id="${one.id}"
                          data-confirm="Really sign out?"
                        >
                          Sign out
                        </button>
                      </li>`,
                  ),
                )}
              </ul>`
      }
    </section>
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">What they may see and do</h2>
      </div>
      <label class="sri-check">
        <input
          type="checkbox"
          data-change="agents-see"
          ${see ? html`checked` : none}
        />
        Everything in my ${workspaceName}, not only my projects
      </label>
      <p class="sri-row-meta sri-agents-about">
        Your projects are on Iliad's server (the overlay service) in any case,
        for the people in them. With this, what is in no project is kept there
        too, for you and your agents and for nobody else: the topics that are in
        no project, events and the sprint, your artifacts with their files and
        the files of answers, and the meetings kept on this computer with their
        notes and what was said in them. The server's administrators can read
        what is kept there. Switched off, that is taken off the server again;
        the projects stay.
      </p>
      ${
        withOthers.length > 0
          ? html`<p class="sri-row-meta sri-agents-about">
              Not on the server, so no agent sees
              ${withOthers.length === 1 ? "it" : "them"}:
              ${withOthers.map((project) => project.title).join(", ")}.
              ${withOthers.length === 1 ? "Its" : "Their"} own
              ${withOthers.length === 1 ? "page says" : "pages say"} why.
            </p>`
          : none
      }
      <label class="sri-check">
        <input
          type="checkbox"
          data-change="agents-act"
          ${act ? html`checked` : none}
          ${see ? none : html`disabled`}
        />
        Let them act through this app
      </label>
      <p class="sri-row-meta sri-agents-about">
        An agent can then ask this app to do what only it can: put a planned
        meeting in Google Calendar, update or cancel its invitation (Google
        mails the people invited), post a meeting as a thread in Zulip as you,
        delete a project, add or remove an artifact, and for a meeting that was
        held: mark it as research or private, as done or skipped, change its
        notes, and review a research meeting's shared notes as you would: keep
        or take out a marked passage, approve them, and save them to Drive or
        the collection. Approving and publishing those notes also takes the box
        below. The app does each while it is open and lists it below.
      </p>
      <p class="sri-row-meta sri-agents-about">
        This box is about what this app does. It does not govern the overlay's
        bot: an agent that you let in with the sentence that speaks of votes and
        posts has the bot post in Zulip for you, marked as for you and through
        it, whatever is ticked here, and casts your votes. The list above says
        which agents those are; signing one out ends it.
      </p>
      <label class="sri-check">
        <input
          type="checkbox"
          data-change="agents-approve"
          ${approve ? html`checked` : none}
          ${see ? none : html`disabled`}
        />
        Let them say yes for me
      </label>
      <p class="sri-row-meta sri-agents-about">
        An agent can then say yes to a proposal of what follows from a meeting,
        which does what the proposal says, approve a sprint's charter, and (with
        the box above) approve a research meeting's shared notes and save them
        to Drive or the collection. Unticked, an agent proposes and you decide:
        its yes is refused. Either way the record says that it was the agent,
        through which you did it.
      </p>
    </section>
    ${
      votes === undefined || votes.length === 0
        ? none
        : html`<section class="sri-section">
            <div class="sri-section-head">
              <h2 class="sri-heading">Votes they cast for you</h2>
              <span class="sri-count">${votes.length}</span>
            </div>
            <p class="sri-row-meta sri-agents-about">
              Each is your own one vote on a topic or a message, cast through an
              agent. Others see only the score.
            </p>
            <ul class="sri-rows">
              ${join(
                votes.map(
                  (one) =>
                    html`<li class="sri-row sri-agent-vote">
                      <span class="sri-row-title"
                        >${one.value > 0 ? "Up" : "Down"} on a ${one.kind}</span
                      >
                      <span class="sri-row-meta"
                        >through ${one.via} · ${since(one.updated)}</span
                      >
                      ${
                        origin === undefined
                          ? none
                          : html`<button
                              class="sri-link"
                              data-act="open-thread"
                              data-id="${origin}/#narrow/channel/${one.stream_id}/near/${one.target_id}"
                            >
                              Show in Zulip
                            </button>`
                      }
                      <button
                        class="sri-link sri-danger"
                        data-act="agent-vote-withdraw"
                        data-id="${one.kind}/${one.target_id}"
                      >
                        Withdraw
                      </button>
                    </li>`,
                ),
              )}
            </ul>
          </section>`
    }
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">What they asked this app to do</h2>
        <span class="sri-count">${log.length}</span>
      </div>
      ${
        log.length === 0
          ? html`<p class="sri-empty">Nothing since the app was opened.</p>`
          : html`<ul class="sri-rows">
              ${join(
                log.map(
                  (one) =>
                    html`<li class="sri-row sri-agent">
                      <span class="sri-row-title">${one.what}</span>
                      <span class="sri-row-meta"
                        >${one.via === "" ? "" : `${one.via} · `}${ago(one.at)}
                        · ${one.state}: ${one.result}</span
                      >
                    </li>`,
                ),
              )}
            </ul>`
      }
    </section>
  `;
}

// On the Meetings page, above the meetings that were held and have a
// transcript: what is ahead, planned meetings and events in the order they
// come, and the sprint they fall in.
function aheadSection(view: View): Html {
  const today = toDay(new Date());
  const coming = ahead(view, today);
  return html`<section class="sri-section sri-planned">
      <div class="sri-section-head">
        <h2 class="sri-heading">Coming up</h2>
        <span class="sri-head-links">
          <button class="sri-link" data-act="new-plan">
            Plan a (recurring) meeting
          </button>
          <button
            class="sri-link"
            data-act="link-event"
            title="Make a meeting, or a series, of an event that is in your Google Calendar already; nobody is invited again"
          >
            From Google Calendar…
          </button>
          <button class="sri-link" data-act="new-event">New event</button>
        </span>
      </div>
      ${
        coming.length === 0
          ? html`<p class="sri-row-meta sri-plans-none">
              Nothing is coming up. A meeting is planned in a project, about its
              topics: from here, from the project or from a topic. A retreat, a
              deadline or a talk is added with New event.
            </p>`
          : html`<ul class="sri-rows sri-plans">
              ${join(
                coming.map((one) =>
                  one.kind === "plan"
                    ? planRow(view, one.plan, true)
                    : eventRow(one.event, today),
                ),
              )}
            </ul>`
      }
    </section>
    <section class="sri-section sri-sprint">
      <div class="sri-section-head">
        <h2 class="sri-heading">Sprint</h2>
        <button class="sri-link" data-act="sprint">Edit</button>
      </div>
      ${sprintLine(view)}
    </section>`;
}

// At the foot of the Meetings page: the planned meetings that were held
// and the events that are over, the latest first.
function pastSection(view: View): Html {
  const today = toDay(new Date());
  const {plans, events} = view.library;
  const coming = new Set(upcomingEvents(events, today));
  const past = [
    ...plans
      .filter((plan) => plan.held)
      .map((plan) => ({day: plan.date ?? "", row: planRow(view, plan, true)})),
    ...events
      .filter((event) => !coming.has(event))
      .map((event) => ({day: event.date, row: eventRow(event, today)})),
  ].toSorted((a, b) => b.day.localeCompare(a.day));
  return past.length === 0
    ? none
    : html`<section class="sri-section sri-past">
        <div class="sri-section-head">
          <h2 class="sri-heading">Past</h2>
          <span class="sri-count">${past.length}</span>
        </div>
        <ul class="sri-rows sri-plans">
          ${join(past.map((one) => one.row))}
        </ul>
      </section>`;
}

// One event on a page of its own: when and where it is, and whatever else
// there is to know about it, typed into where it is read.
function eventPanel(view: View): Html {
  const event = view.library.events.find((item) => item.id === view.eventId);
  if (!event) {
    return meetingsPanel(view);
  }

  const when = eventWhen(event, toDay(new Date())) ?? "over";
  return html`
    <button class="sri-back" data-act="back">‹ Back</button>
    <div class="sri-head">
      <div class="sri-head-text">
        <h1 class="sri-title">${event.label}</h1>
        <p class="sri-lede">${when.charAt(0).toUpperCase()}${when.slice(1)}</p>
      </div>
      <div class="sri-head-actions">
        <button class="sri-button" data-act="edit-event" data-id="${event.id}">
          Edit
        </button>
        <button
          class="sri-button sri-danger"
          data-act="delete-event"
          data-id="${event.id}"
          data-confirm="Really delete?"
        >
          Delete
        </button>
      </div>
    </div>
    <div class="sri-blocks">
      ${block("When", html`${eventDays(event, true)}`)}
      ${block(
        "Where",
        event.place === ""
          ? html`<span class="sri-row-meta"
              >Not said yet. Add it with Edit.</span
            >`
          : linked(event.place),
      )}
    </div>
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">Details</h2>
        ${
          view.editingText
            ? html`<span class="sri-count">Saved when you leave the box</span>`
            : html`<button class="sri-link" data-act="edit-event-detail">
                Edit
              </button>`
        }
      </div>
      ${
        view.editingText
          ? html`<textarea
              class="sri-textarea sri-notes"
              data-event-detail="${event.id}"
              rows="12"
              maxlength="5000"
              placeholder="The plan, who is coming, how to get there, links to the Zulip threads about it."
              aria-label="Details of the event"
            ></textarea>`
          : html`<div
              class="sri-notes-view"
              data-act="edit-event-detail"
              title="Click to edit"
            >
              ${
                event.detail === ""
                  ? html`<span class="sri-row-meta"
                      >No details yet. Click to write them: the plan, who is
                      coming, how to get there. A link to a Zulip thread becomes
                      a reference you can open.</span
                    >`
                  : linked(event.detail)
              }
            </div>`
      }
    </section>
  `;
}

// --------------------------------------------------------------- artifacts

// An artifact in a list, as a line of a table: what kind of file it is, its
// name and tags, then in gray `note` (its project, or which kind it is),
// its size and when it was added. The line opens the artifact's own page,
// where everything about it is changed. With `ask`, the line has only the
// name, and beside it asks whether the artifact is self-made or context.
function paperRow(
  paper: SriPaper,
  note: string,
  ask = false,
  marks: Html = none,
): Html {
  return html`<li class="sri-row">
    <button
      class="sri-row-main sri-file-row ${ask ? "sri-file-ask" : ""}"
      data-act="open-paper"
      data-id="${paper.id}"
    >
      <span class="sri-file-kind">${fileKind(paper.fileName)}</span>
      <span class="sri-file-name">
        <span class="sri-row-title">${paper.title}</span>
        ${join(
          paper.tags.map((tag) => html`<span class="sri-tag">${tag}</span>`),
        )}
        ${marks}
      </span>
      ${
        ask
          ? none
          : html`<span class="sri-row-meta sri-file-note">${note}</span>
              <span class="sri-row-meta sri-file-size"
                >${fileSize(paper.size)}</span
              >
              <span class="sri-row-meta sri-file-added"
                >${ago(paper.createdAt)}</span
              >`
      }
    </button>
    ${
      ask
        ? html`<span class="sri-row-actions">
            <button
              class="sri-button sri-small"
              data-act="paper-own"
              data-id="${paper.id}"
            >
              Self-made
            </button>
            <button
              class="sri-button sri-small"
              data-act="paper-context"
              data-id="${paper.id}"
              title="Someone else's work that you keep as context"
            >
              Context
            </button>
          </span>`
        : none
    }
  </li>`;
}

// The names of a table of artifacts' columns; `note` names the gray one.
function paperHead(note: string): Html {
  return html`<div class="sri-file-head" aria-hidden="true">
    <span></span><span>Name</span><span>${note}</span><span>Size</span
    ><span>Added</span>
  </div>`;
}

// The artifacts in two groups, the self-made and the context, newest first
// in each; above them any that have not been said to be either.
function papersPanel(view: View): Html {
  const {library} = view;
  const papers = artifactsOf(library);
  // What was written on meetings' pages: memos and sprint charters.
  const written = view.library.plans
    .flatMap((plan) => [
      ...(plan.memo
        ? [{kind: "Memo", plan, by: plan.memo.by, at: plan.memo.at}]
        : []),
      ...(plan.charter
        ? [
            {
              kind: "Sprint charter",
              plan,
              by: plan.charter.approvedBy || plan.charter.by,
              at: plan.charter.approvedAt || plan.charter.at,
            },
          ]
        : []),
    ])
    .toSorted((a, b) => b.at.localeCompare(a.at));
  // An artifact in the list: whether it is self-made or context (or the
  // question which), and who added it.
  const row = (paper: SriPaper): Html =>
    paperRow(
      paper,
      paper.kind === null ? "" : sriPaperKinds[paper.kind],
      paper.kind === null,
      html`${
        paper.by === ""
          ? none
          : html`<span class="sri-tag sri-tag-by" title="Who added it"
              >by ${paper.by}</span
            >`
      }${paperShareTags(view, paper)}`,
    );
  // By project, and in a project by the meeting it is to be read before.
  const group = (projectId: string | null, at: number): Html => {
    const own = papers
      .filter((paper) => paper.projectId === projectId)
      .toReversed();
    if (own.length === 0) {
      return none;
    }

    const meetings = library.plans
      .filter((plan) => plan.projectId === projectId)
      .map((plan) => ({
        plan,
        papers: own.filter((paper) =>
          plan.reading.some((one) => one.paperId === paper.id),
        ),
      }))
      .filter((one) => one.papers.length > 0);
    const inMeeting = new Set(
      meetings.flatMap((one) => one.papers.map((paper) => paper.id)),
    );
    const rest = own.filter((paper) => !inMeeting.has(paper.id));
    return html`<section
      class="sri-section ${at === 0 ? "sri-section-first" : ""} sri-file-group"
      data-project="${projectId ?? "none"}"
    >
      <div class="sri-section-head">
        <h2 class="sri-heading">
          ${projectDot(view, projectId)}${
            projectId === null
              ? "In no project"
              : (projectName(view, projectId) ?? "A project")
          }
        </h2>
        <span class="sri-count">${own.length}</span>
      </div>
      ${join(
        meetings.map(
          ({plan, papers: read}) =>
            html`<h3 class="sri-file-meeting">
                <button
                  class="sri-link"
                  data-act="show-plan"
                  data-id="${plan.id}"
                >
                  ${plan.title}${
                    plan.date === null ? "" : ` of ${shortDay(plan.date)}`
                  }
                </button>
                <span class="sri-row-meta">to read before the meeting</span>
              </h3>
              <ul class="sri-rows">
                ${join(read.map((paper) => row(paper)))}
              </ul>`,
        ),
      )}
      ${
        rest.length === 0
          ? none
          : html`${
                meetings.length === 0
                  ? none
                  : html`<h3 class="sri-file-meeting">
                      <span class="sri-row-meta">Of no meeting</span>
                    </h3>`
              }
              <ul class="sri-rows">
                ${join(rest.map((paper) => row(paper)))}
              </ul>`
      }
    </section>`;
  };

  const groups = [
    ...library.projects.map((project) => project.id),
    null,
  ].filter((id) => papers.some((paper) => paper.projectId === id));
  return html`
    <div class="sri-head">
      <div class="sri-head-text">
        <h1 class="sri-title">Artifacts</h1>
        <p class="sri-lede">
          Drop files anywhere on this page to add them. An artifact in a project
          is shared with the people of that project: its file is kept on Iliad's
          server, and each of them can open it. One in no project is on this
          computer alone.
        </p>
      </div>
      <div class="sri-head-actions">
        <button class="sri-button sri-primary" data-act="upload">
          Upload artifacts
        </button>
      </div>
    </div>
    ${
      papers.length === 0
        ? html`<p class="sri-empty">No artifacts yet.</p>`
        : html`${paperHead("Kind")}
          ${join(groups.map((id, at) => group(id, at)))}`
    }
    ${
      written.length === 0
        ? none
        : html`<section class="sri-section sri-written">
            <div class="sri-section-head">
              <h2 class="sri-heading">Memos and sprint charters</h2>
              <span class="sri-count">${written.length}</span>
            </div>
            <p class="sri-row-meta">
              Written on their meetings' pages, and kept with the project for
              everyone in it.
            </p>
            <ul class="sri-rows">
              ${join(
                written.map(
                  (one) =>
                    html`<li class="sri-row">
                      <button
                        class="sri-row-main sri-row-line"
                        data-act="show-plan"
                        data-id="${one.plan.id}"
                      >
                        <span class="sri-kind">${one.kind}</span>
                        <span class="sri-row-title"
                          >${projectDot(view, one.plan.projectId)}${
                            projectName(view, one.plan.projectId) ?? ""
                          }</span
                        >
                        <span class="sri-row-meta"
                          >${[
                            `${one.plan.title}${
                              one.plan.date === null
                                ? ""
                                : ` of ${shortDay(one.plan.date)}`
                            }`,
                            one.by === "" ? "" : `by ${one.by}`,
                            ago(one.at),
                          ]
                            .filter(Boolean)
                            .join(" · ")}</span
                        >
                      </button>
                    </li>`,
                ),
              )}
            </ul>
          </section>`
    }
  `;
}

// Whether the people of a meeting's project are reminded of its memo:
// only those of a private Zulip channel are. Taken to be so until Zulip
// has said which channels are private.
function remindable(view: View, plan: SriPlan): boolean {
  const channel = zulipChannel(
    view.library.projects.find((one) => one.id === plan.projectId)?.channel ??
      "",
  );
  return (
    channel !== undefined &&
    (view.closedChannels === undefined || view.closedChannels.has(channel.id))
  );
}

// What a row says of how an artifact is shared: the other projects it is
// in, that its file is still on the server, or too large to be kept there.
function paperShareTags(view: View, paper: SriPaper): Html {
  const others = paper.shares.flatMap((id) => {
    const name = projectName(view, id);
    return name === undefined ? [] : [name];
  });
  return html`${
    others.length === 0
      ? none
      : html`<span class="sri-tag" title="Shared in these projects as well"
          >also in ${others.join(", ")}</span
        >`
  }${
    paper.here
      ? none
      : html`<span
          class="sri-tag sri-tag-remote"
          title="Its file is on Iliad's server, and is fetched when you open it"
          >on the server</span
        >`
  }${
    paper.here &&
    paperProjects(paper).length > 0 &&
    view.fileLimit !== undefined &&
    paper.size > view.fileLimit
      ? html`<span
          class="sri-tag sri-tag-large"
          title="The server keeps files up to ${fileSize(view.fileLimit)}: this one stays on this computer"
          >too large to share</span
        >`
      : none
  }`;
}

function projectsPanel(view: View): Html {
  const {projects, questions} = view.library;
  const papers = artifactsOf(view.library);
  // By the folder Zulip has each project's channel in: the folders by
  // name, then the channels in none (Zulip's "Other"), then the projects
  // that have no channel.
  const folderOf = (project: SriProject): string => {
    const channel = zulipChannel(project.channel);
    return channel
      ? (view.channelFolders.get(channel.id) ?? "Other")
      : "No Zulip channel";
  };

  const last = ["Other", "No Zulip channel"];
  const folders = [
    ...new Set(projects.map((project) => folderOf(project))),
  ].toSorted((a, b) => last.indexOf(a) - last.indexOf(b) || a.localeCompare(b));
  const row = (project: SriProject): Html => {
    const meta = [
      plural(
        papers.filter((item) => paperProjects(item).includes(project.id))
          .length,
        "artifact",
      ),
      `${plural(project.tasks.filter((task) => !task.done).length, "to-do")} open`,
      plural(
        questions.filter((item) => item.projectId === project.id).length,
        "topic",
      ),
    ];
    return html`<li class="sri-row">
      <button
        class="sri-row-main"
        data-act="show-project"
        data-id="${project.id}"
      >
        <span class="sri-row-title"
          >${projectDot(view, project.id)}${project.title}${
            project.shared
              ? none
              : html` <span class="sri-share-mark sri-share-not"
                  >Not saved yet</span
                >`
          }</span
        >
        <span class="sri-row-meta"
          >${[project.description, ...meta].filter(Boolean).join(" · ")}</span
        >
      </button>
    </li>`;
  };

  return html`
    <div class="sri-head">
      <h1 class="sri-title">Projects</h1>
      <button class="sri-button sri-primary" data-act="new-project">
        New project
      </button>
    </div>
    ${
      projects.length === 0
        ? html`<p class="sri-empty">
            No projects yet. A project holds the topics, meetings, to-dos, notes
            and artifacts that belong together.
          </p>`
        : join(
            folders.map(
              (folder, at) =>
                html`<section
                  class="sri-section ${at === 0 ? "sri-section-first" : ""} sri-folder"
                  data-folder="${folder}"
                >
                  <div class="sri-section-head">
                    <h2 class="sri-heading">${folder}</h2>
                    <span class="sri-count"
                      >${
                        projects.filter(
                          (project) => folderOf(project) === folder,
                        ).length
                      }</span
                    >
                  </div>
                  <ul class="sri-rows">
                    ${join(
                      projects
                        .filter((project) => folderOf(project) === folder)
                        .map((project) => row(project)),
                    )}
                  </ul>
                </section>`,
            ),
          )
    }
  `;
}

// Who is in a project: each with whether they own it and the Google account
// linked to them, both changed where they stand. Someone is added by name,
// the organization's Zulip accounts being offered.
function membersSection(view: View, project: SriProject): Html {
  const {people, me} = view.library;
  const members = project.members.flatMap((member) => {
    const person = people.find((one) => one.id === member.personId);
    return person ? [{person, role: member.role, as: member.as}] : [];
  });
  const inIt = new Set(members.map((member) => member.person.id));
  return html`<section class="sri-section">
    <div class="sri-section-head">
      <h2 class="sri-heading">People</h2>
      <span class="sri-count">${members.length}</span>
    </div>
    ${
      members.length === 0
        ? html`<p class="sri-empty">
            Nobody is in this project yet. Add the people who work on it; the
            first is its manager.
          </p>`
        : html`<ul class="sri-rows sri-members">
            ${join(
              members.map(
                ({person, role, as}) =>
                  html`<li class="sri-row sri-member">
                    <span class="sri-row-title sri-member-name"
                      >${person.name}${person.id === me ? " (you)" : ""}${
                        person.zulipId === null
                          ? html` <span class="sri-row-meta"
                              >not on Zulip</span
                            >`
                          : none
                      }</span
                    >
                    <select
                      class="sri-select sri-member-role"
                      data-change="member-role"
                      data-id="${person.id}"
                      aria-label="What ${person.name} is in this project"
                    >
                      ${choices(sriMemberSeats, memberSeat({role, as}))}
                    </select>
                    <input
                      class="sri-input sri-member-google"
                      type="email"
                      maxlength="200"
                      data-change="member-google"
                      data-id="${person.id}"
                      value="${person.google}"
                      placeholder="Google account, for invitations"
                      aria-label="Google account of ${person.name}"
                    />
                    <button
                      class="sri-link sri-danger"
                      data-act="drop-member"
                      data-id="${person.id}"
                      aria-label="Take ${person.name} out of this project"
                      title="Take out of this project"
                    >
                      ×
                    </button>
                  </li>`,
              ),
            )}
          </ul>`
    }
    <form class="sri-inline-form" data-form="add-member">
      <input
        class="sri-input sri-member-input"
        name="text"
        maxlength="120"
        list="sri-directory"
        placeholder="Add someone by name"
        aria-label="Someone to add to this project"
        data-draft="member-${project.id}"
        autocomplete="off"
        required
      />
      <button class="sri-button">Add</button>
    </form>
    <datalist id="sri-directory">
      ${join(
        people
          .filter((one) => !inIt.has(one.id))
          .map((one) => html`<option value="${one.name}"></option>`),
      )}
    </datalist>
    <p class="sri-row-meta sri-members-note sri-help">
      ${
        people.some((one) => one.zulipId !== null)
          ? "Names are the organization's Zulip accounts."
          : "Open the organization in the Zulip tab and its accounts are offered here."
      }
      ${
        project.shared
          ? `Everyone here has this project in their own ${workspaceName} and sees what the others change. A project has one manager, who puts people in and takes them out; to change who that is, appoint another person as manager, and whoever was before is a member. Anyone else can take themselves out. A project has one scientific lead; an observer reads it and changes nothing.`
          : "The project is not on Iliad's server yet; once it is, everyone in it has it."
      }
      ${
        project.channel === ""
          ? none
          : `The same people are in ${threadLabel(project.channel)}: whoever a manager puts in one is put in the other, and whoever is taken out of one is taken out of the other.`
      }
    </p>
  </section>`;
}

// Where a project is kept: on Iliad's server for the people in it, as every
// project is from when it is made, with how up to date it is; or why it is
// on this computer alone, and the way to put it there where there is one.
function shareLine(view: View, project: SriProject): Html {
  if (project.shared) {
    return html`<p class="sri-lede sri-share-line">
      <span class="sri-share-mark">Saved</span> on Iliad's server, for the
      people in it. ${view.shareState}
      <button class="sri-link" data-act="sync-shared">Bring up to date</button>
    </p>`;
  }

  if (project.left) {
    return html`<p class="sri-lede sri-share-line">
      Not on Iliad's server: you were taken out of it there, or it was deleted
      there, under an earlier version of the app.
      ${
        view.shareable === false
          ? none
          : html`<button
              class="sri-link"
              data-act="share-project"
              data-id="${project.id}"
            >
              Save it there again
            </button>`
      }
    </p>`;
  }

  return html`<p class="sri-lede sri-share-line">
    ${
      view.shareable === false
        ? "Not on Iliad's server yet: the service the app talks to does not keep projects. It is saved there by itself once it does."
        : html`Not on Iliad's server yet. ${view.shareState}
            <button class="sri-link" data-act="sync-shared">Try now</button>`
    }
  </p>`;
}

// A Zulip channel by its name, in the colour Zulip gives it for this
// person: what a project's channel is called wherever it is said.
// `words` names it without a link to it: in a dialog, where a link would
// be a button that sends the dialog's form.
export function channelName(
  view: Pick<View, "channelColors">,
  link: string,
  words = false,
): Html {
  const channel = zulipChannel(link);
  const given = channel ? view.channelColors.get(channel.id) : undefined;
  // Only what is a colour goes into the page.
  const colour =
    given !== undefined && /^#[\da-f]{3,8}$/iv.test(given) ? given : undefined;
  return html`<span
    class="sri-channel-name"
    style="${colour === undefined ? "" : `color: ${colour}`}"
    >${words ? threadLabel(link) : reference(link)}</span
  >`;
}

// A choice among the person's Zulip channels, the private ones first:
// `chosen` is the link of the one that is chosen now, offered also where
// it is none of theirs; `make` adds the choice of a new private channel.
export function channelSelect(
  view: Pick<View, "zulipChannels">,
  name: string,
  chosen: string,
  make: boolean,
): Html {
  const known = view.zulipChannels.some((one) => one.link === chosen);
  const group = (label: string, closed: boolean): Html => {
    const those = view.zulipChannels
      .filter((one) => one.closed === closed)
      .toSorted((one, other) => one.name.localeCompare(other.name));
    return those.length === 0
      ? none
      : html`<optgroup label="${label}">
          ${join(
            those.map(
              (one) =>
                html`<option
                  value="${one.link}"
                  ${one.link === chosen ? html`selected` : none}
                >
                  ${one.name}
                </option>`,
            ),
          )}
        </optgroup>`;
  };

  return html`<select class="sri-select" name="${name}" data-channel-select>
    <option value="">No Zulip channel</option>
    ${
      make
        ? html`<option value="make">
            Make a new private channel, named after the project
          </option>`
        : none
    }
    ${
      chosen !== "" && chosen !== "make" && !known
        ? html`<option value="${chosen}" selected>
            ${threadLabel(chosen)}
          </option>`
        : none
    }
    ${group("Private channels", true)} ${group("Public channels", false)}
  </select>`;
}

// A choice of one conversation in Zulip, found by its channel and then
// among that channel's conversations, without a link being pasted: the
// channels are offered by the folder Zulip has each in; the conversations
// of the one chosen are asked of Zulip then (SriWorkspace.pickChannel). The
// link of the conversation chosen is the value of the box named `name`.
export function threadPick(
  view: Pick<View, "zulipChannels">,
  name: string,
  chosen = "",
): Html {
  const folders = [
    ...new Set(view.zulipChannels.map((one) => one.folder)),
  ].toSorted((one, other) =>
    one === "" ? 1 : other === "" ? -1 : one.localeCompare(other),
  );
  return html`<span class="sri-thread-pick" data-thread-pick>
    <select
      class="sri-select"
      data-pick-channel
      aria-label="The channel the conversation is in"
    >
      <option value="">Choose a channel…</option>
      ${join(
        folders.map(
          (folder) =>
            html`<optgroup label="${folder === "" ? "Other" : folder}">
              ${join(
                view.zulipChannels
                  .filter((one) => one.folder === folder)
                  .toSorted((one, other) => one.name.localeCompare(other.name))
                  .map(
                    (one) =>
                      html`<option value="${one.id}" data-link="${one.link}">
                        ${one.name}
                      </option>`,
                  ),
              )}
            </optgroup>`,
        ),
      )}
    </select>
    <select
      class="sri-select"
      name="${name}"
      data-pick-topic
      data-kept="${chosen}"
      aria-label="The conversation"
    >
      ${
        chosen === ""
          ? html`<option value="">Then a conversation…</option>`
          : html`<option value="">None</option>
              <option value="${chosen}" selected>
                ${threadLabel(chosen)}
              </option>`
      }
    </select>
  </span>`;
}

// A project's meetings on a line from its first to its last, and beside it
// a month with the days that have a meeting marked. A meeting chosen on
// either shows the to-dos that are due by it, the person's own first.
function projectTimeline(view: View, project: SriProject): Html {
  const {library} = view;
  const dated = library.plans
    .filter((plan) => plan.projectId === project.id && plan.date !== null)
    .toSorted((one, other) =>
      `${one.date}${one.time ?? ""}`.localeCompare(
        `${other.date}${other.time ?? ""}`,
      ),
    );
  const today = toDay(new Date());
  const colour = projectColor(view, project);
  if (dated.length === 0) {
    return html`<section class="sri-section sri-track-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">Timeline</h2>
      </div>
      <p class="sri-row-meta">
        No meeting of this project has a day yet: once one has, it stands on a
        line here and in the calendar beside it.
      </p>
    </section>`;
  }

  const chosen =
    dated.find((plan) => plan.id === view.timelinePlan) ??
    dated.find((plan) => plan.date! >= today) ??
    dated.at(-1)!;
  const at = (day: string): number => Date.parse(`${day}T12:00:00Z`);
  const first = Math.min(at(dated[0]!.date!), at(today));
  const last = Math.max(at(dated.at(-1)!.date!), at(today));
  const span = Math.max(last - first, 86_400_000);
  const place = (day: string): string =>
    `${(4 + ((at(day) - first) / span) * 92).toFixed(2)}%`;
  // The to-dos due by the meeting chosen: those due on its day or since
  // the meeting before it, and those that came out of it.
  const before = dated[dated.indexOf(chosen) - 1]?.date ?? "";
  const due = project.tasks.filter(
    (task) =>
      (task.due !== null && task.due <= chosen.date! && task.due > before) ||
      task.planId === chosen.id,
  );
  const mine = due.filter((task) => task.ownerId === library.me);
  const others = due.filter((task) => task.ownerId !== library.me);
  const line = (task: Step): Html =>
    html`<li class="sri-track-todo ${task.done ? "sri-step-done" : ""}">
      <span class="sri-row-title">${task.text}</span>
      <span class="sri-row-meta"
        >${[
          task.ownerId === null
            ? "unclaimed"
            : (library.people.find((one) => one.id === task.ownerId)?.name ??
              ""),
          task.due === null ? "" : `due ${shortDay(task.due)}`,
          sriStepStatuses[task.status].toLowerCase(),
        ]
          .filter(Boolean)
          .join(" · ")}</span
      >
    </li>`;
  // The month shown: the one asked for, or the chosen meeting's.
  const month = /^\d{4}-\d{2}$/v.test(view.calendarMonth ?? "")
    ? view.calendarMonth!
    : chosen.date!.slice(0, 7);
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  // Monday first.
  const lead =
    (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7;
  const step = (by: number): string => {
    const moved = new Date(Date.UTC(year, monthNumber - 1 + by, 1));
    return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}`;
  };

  const cells = [
    ...Array.from({length: lead}, () => html`<span></span>`),
    ...Array.from({length: days}, (_, index) => {
      const day = `${month}-${String(index + 1).padStart(2, "0")}`;
      const held = dated.filter((plan) => plan.date === day);
      const marks = `${day === today ? "sri-cal-today" : ""} ${
        held.some((plan) => plan.id === chosen.id) ? "sri-cal-chosen" : ""
      }`;
      return held.length === 0
        ? html`<span class="sri-cal-day ${marks}">${index + 1}</span>`
        : html`<button
            class="sri-cal-day sri-cal-meeting ${marks}"
            style="background: ${colour}"
            data-act="timeline-pick"
            data-id="${held[0]!.id}"
            title="${held.map((plan) => plan.title).join(", ")}"
          >
            ${index + 1}
          </button>`;
    }),
  ];
  return html`<section class="sri-section sri-track-section">
    <div class="sri-section-head">
      <h2 class="sri-heading">Timeline</h2>
      <span class="sri-count">${plural(dated.length, "meeting")}</span>
    </div>
    <div class="sri-track-row">
      <div class="sri-track-side">
        <div class="sri-track" role="list">
          <span class="sri-track-line"></span>
          <span
            class="sri-track-today"
            style="left: ${place(today)}"
            title="Today"
          ></span>
          ${join(
            dated.map(
              (plan, index) =>
                html`<button
                  class="sri-track-dot ${plan.held ? "sri-track-held" : ""} ${plan.id === chosen.id ? "sri-track-chosen" : ""} ${index % 2 === 0 ? "" : "sri-track-low"}"
                  style="left: ${place(plan.date!)}; --sri-dot: ${colour}"
                  data-act="timeline-pick"
                  data-id="${plan.id}"
                  role="listitem"
                  title="${plan.title}"
                >
                  <span class="sri-track-label"
                    >${shortDay(plan.date!)}${
                      plan.type === "plain"
                        ? ""
                        : ` · ${sriPlanTypes[plan.type]}`
                    }</span
                  >
                </button>`,
            ),
          )}
        </div>
        <div class="sri-track-chosen-meeting">
          <p class="sri-track-title">
            <button
              class="sri-link"
              data-act="show-plan"
              data-id="${chosen.id}"
            >
              ${chosen.title}
            </button>
            <span class="sri-row-meta"
              >${[
                planDayTime(chosen),
                chosen.type === "plain" ? "" : sriPlanTypes[chosen.type],
                chosen.held ? "held" : "",
              ]
                .filter(Boolean)
                .join(" · ")}</span
            >
          </p>
          ${
            due.length === 0
              ? html`<p class="sri-row-meta">
                  No to-do is due by this meeting.
                </p>`
              : html`${
                  mine.length === 0
                    ? none
                    : html`<p class="sri-track-whose">Your to-dos by then</p>
                        <ul class="sri-track-todos">
                          ${join(mine.map((task) => line(task)))}
                        </ul>`
                }
                ${
                  others.length === 0
                    ? none
                    : html`<p class="sri-track-whose">
                          ${mine.length === 0 ? "To-dos by then" : "The others'"}
                        </p>
                        <ul class="sri-track-todos">
                          ${join(others.map((task) => line(task)))}
                        </ul>`
                }`
          }
        </div>
      </div>
      <div class="sri-calendar">
        <div class="sri-calendar-head">
          <button
            class="sri-link"
            data-act="calendar-month"
            data-id="${step(-1)}"
            aria-label="The month before"
          >
            ‹
          </button>
          <span class="sri-calendar-month"
            >${new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleDateString(
              undefined,
              {month: "long", year: "numeric", timeZone: "UTC"},
            )}</span
          >
          <button
            class="sri-link"
            data-act="calendar-month"
            data-id="${step(1)}"
            aria-label="The month after"
          >
            ›
          </button>
        </div>
        <div class="sri-calendar-grid">
          ${join(
            ["M", "T", "W", "T", "F", "S", "S"].map(
              (name) => html`<span class="sri-cal-name">${name}</span>`,
            ),
          )}
          ${join(cells)}
        </div>
      </div>
    </div>
  </section>`;
}

// When a meeting is, in a few words.
function planDayTime(plan: SriPlan): string {
  return plan.date === null
    ? ""
    : `${shortDay(plan.date)}${plan.time === null ? "" : `, ${plan.time}`}`;
}

function projectPanel(view: View): Html {
  const project = view.library.projects.find(
    (item) => item.id === view.projectId,
  )!;
  const papers = artifactsOf(view.library).filter((item) =>
    paperProjects(item).includes(project.id),
  );
  const questions = view.library.questions.filter(
    (item) => item.projectId === project.id,
  );
  const open = project.tasks.filter((task) => !task.done).length;
  return html`
    <button class="sri-back" data-go="projects">‹ Projects</button>
    <div class="sri-head">
      <div class="sri-head-text">
        <h1 class="sri-title">
          ${projectDot(view, project.id)}${project.title}
        </h1>
        ${
          project.description === ""
            ? none
            : html`<p class="sri-lede">${linked(project.description)}</p>`
        }
        ${
          project.channel === ""
            ? html`<p class="sri-lede sri-project-channel">
                No Zulip channel yet.
                <button
                  class="sri-link"
                  data-act="create-channel"
                  data-id="${project.id}"
                  title="Makes a private Zulip channel named after the project, with the people of the project who have a Zulip account in it"
                >
                  Create one for it
                </button>
              </p>`
            : none
        }
        ${
          project.members.some(
            (member) =>
              member.personId === view.library.me && member.as === "observer",
          )
            ? html`<p class="sri-lede sri-observer-line">
                You are an observer of this project: you read it, and change
                nothing in it.
              </p>`
            : none
        }
      </div>
      <div class="sri-head-actions">
        <button
          class="sri-round ${view.projectInfo ? "sri-round-on" : ""}"
          data-act="project-info"
          aria-pressed="${view.projectInfo ? "true" : "false"}"
          aria-label="Where this project is discussed and kept"
          title="Where this project is discussed and kept"
        >
          !
        </button>
        <button
          class="sri-round ${view.helpOpen ? "sri-round-on" : ""}"
          data-act="page-help"
          aria-pressed="${view.helpOpen ? "true" : "false"}"
          aria-label="What the parts of this page are for"
          title="What the parts of this page are for"
        >
          ?
        </button>
        <button
          class="sri-button"
          data-act="edit-project"
          data-id="${project.id}"
        >
          Edit
        </button>
        ${
          // On the service a project is deleted, for everyone, by its
          // manager alone, who is asked first; anyone else leaves it.
          project.shared
            ? project.members.some(
                (member) =>
                  member.personId === view.library.me &&
                  member.role === "owner",
              )
              ? html`<button
                  class="sri-button sri-danger"
                  data-act="delete-project"
                  data-id="${project.id}"
                  title="Deletes the project for everyone in it"
                >
                  Delete…
                </button>`
              : html`<button
                  class="sri-button sri-danger"
                  data-act="delete-project"
                  data-id="${project.id}"
                  data-confirm="Really leave?"
                  title="Takes you out of the project; it stays for the others. Only its manager can delete it."
                >
                  Leave
                </button>`
            : html`<button
                class="sri-button sri-danger"
                data-act="delete-project"
                data-id="${project.id}"
                data-confirm="Really delete?"
              >
                Delete
              </button>`
        }
      </div>
    </div>
    ${
      view.projectInfo
        ? html`<div class="sri-project-info" role="note">
            ${
              project.channel === ""
                ? none
                : html`<p class="sri-lede sri-project-channel">
                    ${channelName(view, project.channel)}${
                      project.meetings === ""
                        ? none
                        : html`; its meetings are posted in
                          ${reference(project.meetings)}`
                    }
                  </p>`
            }
            ${shareLine(view, project)}
          </div>`
        : none
    }
    ${membersSection(view, project)}
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">Topics</h2>
      </div>
      ${askForm("Open a topic of this project", `ask-${project.id}`)}
      ${join(questions.toReversed().map((item) => questionItem(view, item)))}
    </section>
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">To-dos</h2>
        <span class="sri-count">${open} open</span>
      </div>
      <ul class="sri-steps">
        ${join(
          project.tasks.map((task) =>
            stepRow(view, project, task, {plan: true}),
          ),
        )}
      </ul>
      ${stepForm(view, project, undefined, nextMeetingDay(view, project.id, toDay(new Date())))}
    </section>
    ${projectTimeline(view, project)}
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">Meetings</h2>
        <span class="sri-head-links">
          <button class="sri-link" data-act="plan-meeting" data-id="">
            Plan a (recurring) meeting
          </button>
          <button
            class="sri-link"
            data-act="plan-sprint"
            data-id="${project.id}"
            title="Lays out a sprint's meetings in one go: a kick-off, a checkpoint for each week between, and a round-off"
          >
            Plan sprint meetings
          </button>
          <button
            class="sri-link"
            data-act="link-event"
            data-id="${project.id}"
            title="Make a meeting in this project, or a series, of an event that is in your Google Calendar already; nobody is invited again"
          >
            From Google Calendar…
          </button>
        </span>
      </div>
      ${planRows(
        view,
        view.library.plans.filter((plan) => plan.projectId === project.id),
        "No meeting is planned in this project.",
      )}
    </section>
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">Artifacts</h2>
        <button class="sri-link" data-act="upload">Add artifacts</button>
      </div>
      ${
        papers.length === 0
          ? html`<p class="sri-empty">
              No artifacts in this project. Add files here, or choose this
              project on an artifact's own page.
            </p>`
          : html`${paperHead("Kind")}
              <ul class="sri-rows">
                ${join(
                  papers
                    .toReversed()
                    .map((paper) =>
                      paperRow(
                        paper,
                        paper.kind === null ? "" : sriPaperKinds[paper.kind],
                      ),
                    ),
                )}
              </ul>`
      }
    </section>
    <div class="sri-columns">
      <section class="sri-section">
        <div class="sri-section-head">
          <h2 class="sri-heading">Notes</h2>
          ${
            view.editingNotes
              ? html`<span class="sri-count sri-notes-state">Saved</span>`
              : html`<button class="sri-link" data-act="edit-notes">
                  Edit
                </button>`
          }
        </div>
        ${
          view.editingNotes
            ? html`<textarea
                class="sri-textarea sri-notes"
                data-notes="${project.id}"
                rows="9"
                maxlength="200000"
                placeholder="Notes for this project. Saved as you type."
                aria-label="Project notes"
              ></textarea>`
            : html`<div
                class="sri-notes-view"
                data-act="edit-notes"
                title="Click to edit"
              >
                ${
                  project.notes === ""
                    ? html`<span class="sri-row-meta"
                        >Click to write notes. A link to a Zulip thread becomes
                        a reference you can open.</span
                      >`
                    : linked(project.notes)
                }
              </div>`
        }
      </section>
    </div>
    <section class="sri-section sri-project-links">
      <div class="sri-section-head">
        <h2 class="sri-heading">Relevant threads and pages</h2>
        <span class="sri-count">${project.links.length}</span>
      </div>
      <p class="sri-row-meta sri-help">
        ${
          project.channel === ""
            ? "Conversations in Zulip and pages elsewhere (the wiki) that bear on this project."
            : html`Everything in ${reference(project.channel)} is the project's;
              here go conversations elsewhere in Zulip, and pages elsewhere (the
              wiki), that bear on it.`
        }
      </p>
      ${
        project.links.length === 0
          ? none
          : html`<ul class="sri-rows sri-links">
              ${join(
                project.links.map(
                  (link) =>
                    html`<li class="sri-row sri-member">
                      <span class="sri-member-name"
                        >${
                          zulipTopic(link.url) === undefined &&
                          zulipChannel(link.url) === undefined
                            ? html`<button
                                class="sri-link sri-ref"
                                data-act="open-link"
                                data-id="${link.url}"
                                title="${link.url}"
                              >
                                ${link.title === "" ? link.url : link.title}
                              </button>`
                            : reference(link.url)
                        }
                        ${
                          link.title === "" ||
                          (zulipTopic(link.url) === undefined &&
                            zulipChannel(link.url) === undefined)
                            ? none
                            : html`<span class="sri-row-meta"
                                >${link.title}</span
                              >`
                        }</span
                      >
                      <button
                        class="sri-link sri-danger"
                        data-act="project-unlink"
                        data-id="${link.id}"
                        aria-label="Take this link off the project"
                        title="Take off the project"
                      >
                        ×
                      </button>
                    </li>`,
                ),
              )}
            </ul>`
      }
      <form class="sri-inline-form" data-form="add-link">
        <input
          class="sri-input"
          name="text"
          maxlength="2300"
          placeholder="A link to a Zulip thread or a page, then what it is called"
          aria-label="A link that bears on this project"
          data-draft="link-${project.id}"
          required
        />
        <button class="sri-button">Add</button>
      </form>
      <form class="sri-inline-form sri-link-pick" data-form="add-link">
        <span class="sri-row-meta">or find a Zulip thread:</span>
        ${threadPick(view, "text")}
        <button class="sri-button">Add</button>
      </form>
    </section>
  `;
}

// `draft` names what is typed into it, so that it is kept while the page
// is drawn afresh (see SriWorkspace.render).
function askForm(placeholder: string, draft: string): Html {
  return html`<form class="sri-inline-form" data-form="ask">
    <input
      class="sri-input sri-ask-input"
      name="text"
      maxlength="240"
      placeholder="${placeholder}"
      aria-label="New topic"
      data-draft="${draft}"
      required
    />
    <button class="sri-button sri-primary">Add</button>
  </form>`;
}

// A named block: a label over what it holds. The detail of a question is
// made of these, so each part can be found at a glance.
function block(label: string, body: Html): Html {
  return html`<section class="sri-block">
    <h3 class="sri-block-label">${label}</h3>
    <div class="sri-block-body">${body}</div>
  </section>`;
}

function verdictPill(answer: SriAnswer | undefined): Html {
  const verdict = answer?.verdict ?? null;
  return verdict === null
    ? none
    : html`<span class="sri-verdict" data-verdict="${verdict}"
        >${sriVerdicts[verdict]}</span
      >`;
}

// An answer in full, as on the pages of Iliad's question list: who gave it
// and its verdict, the paper to open, its key points each in a block of its
// own ("Covered: what it covers" is the block Covered; a line without such
// a name is a Note), and the abstract.
function answerCard(view: View, answer: SriAnswer): Html {
  const paper = view.library.papers.find((item) => item.id === answer.paperId);
  const model = answer.from !== "self";
  const given = answeredDay(
    answer,
    view.library.questions.find((item) => item.id === answer.questionId),
  );
  const by = [answerers[answer.from], given === undefined ? "" : agoDay(given)]
    .filter(Boolean)
    .join(" · ");
  const points = answer.summary
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const cut = /^(?<label>[^:]{1,30}):\s*(?<rest>\S.*)$/v.exec(line);
      return block(
        cut?.groups?.label ?? "Note",
        linked(cut?.groups?.rest ?? line),
      );
    });
  // What a model wrote is told apart from what a person wrote by the ground
  // the whole answer stands on, and by these words in the same tone.
  return html`<section
    class="sri-answer-card"
    data-written="${model ? "model" : "person"}"
  >
    <div class="sri-answer-head">
      <h2 class="sri-paper-title">
        ${answer.title === "" ? "Answer" : answer.title}
      </h2>
      ${verdictPill(answer)}
    </div>
    <p class="sri-row-meta">
      ${model ? `${by} · ` : by}${
        model
          ? html`<span class="sri-origin">unverified model output</span>`
          : none
      }
    </p>
    ${
      paper
        ? html`<p class="sri-files">
            <button
              class="sri-file"
              data-act="read-paper"
              data-id="${paper.id}"
              title="Read ${paper.title} here"
            >
              <strong>${model ? "Read the paper" : "Read the file"}</strong>
              <small
                >${fileKind(paper.fileName)}, ${fileSize(paper.size)}</small
              >
            </button>
          </p>`
        : none
    }
    ${
      points.length === 0
        ? none
        : html`<div class="sri-blocks">${join(points)}</div>`
    }
    ${block(model ? "Abstract" : "Answer", linked(answer.text))}
    <div class="sri-answer-meta">
      <span class="sri-spacer"></span>
      <button class="sri-link" data-act="edit-answer" data-id="${answer.id}">
        Edit
      </button>
      <button
        class="sri-link sri-danger"
        data-act="delete-answer"
        data-id="${answer.id}"
        data-confirm="Really remove?"
      >
        Remove
      </button>
    </div>
  </section>`;
}

// The latest answer to a question, if it has one.
function latestAnswer(
  view: View,
  question: SriQuestion,
): SriAnswer | undefined {
  return view.library.answers.findLast(
    (item) => item.questionId === question.id,
  );
}

// Where a question stands, in a few words. Who answered is set in the tone
// of a model's writing where a model did.
function questionStatus(view: View, question: SriQuestion): Html {
  const answers = view.library.answers.filter(
    (item) => item.questionId === question.id,
  );
  const latest = answers.at(-1);
  if (latest) {
    const who =
      latest.from === "self"
        ? html`here`
        : html`by <span class="sri-origin">${answerers[latest.from]}</span>`;
    const given = answeredDay(latest, question);
    return html`${
      answers.length === 1 ? "Answered" : `${answers.length} answers, latest`
    }
    ${who} ${given === undefined ? "" : agoDay(given)}`;
  }

  // When an example was sent is not known.
  return html`${
    question.sentTo === null
      ? "Not sent yet"
      : `Sent to ${sriDestinations[question.sentTo]}${
          question.sample
            ? ""
            : ` ${ago(question.sentAt ?? question.createdAt)}`
        }`
  }`;
}

// Where a question stands, who asked it and when, and its project. An
// example says that it is one, in place of the days nobody knows.
function questionMeta(view: View, question: SriQuestion): Html {
  const asked = askedDay(question);
  return html`${question.sample ? "Example · " : ""}${questionStatus(
    view,
    question,
  )}
  ·
  ${[
    [
      "asked",
      question.askedBy === "" ? "" : `by ${question.askedBy}`,
      asked === undefined ? "" : agoDay(asked),
    ]
      .filter(Boolean)
      .join(" "),
    projectName(view, question.projectId),
  ]
    .filter(Boolean)
    .join(" · ")}`;
}

// Who is working on a question, each name a small tag.
function peopleTags(question: SriQuestion): Html {
  return question.people.length === 0
    ? none
    : html`<span class="sri-people" aria-label="Working on it"
        >${join(
          question.people.map(
            (name) => html`<span class="sri-person">${name}</span>`,
          ),
        )}</span
      >`;
}

export function choices(
  labels: Record<string, string>,
  selected?: string,
): Html {
  return join(
    Object.entries(labels).map(
      ([value, label]) =>
        html`<option
          value="${value}"
          ${value === selected ? html`selected` : none}
        >
          ${label}
        </option>`,
    ),
  );
}

// A question in a list: its title, where it stands and, once answered, the
// verdict. It opens only as far as its statement; everything else is on
// its own page, one click on.
function questionItem(view: View, question: SriQuestion): Html {
  const latest = latestAnswer(view, question);
  return html`<details
    class="sri-question"
    data-expand="${question.id}"
    ${view.expanded.has(question.id) ? html`open` : none}
  >
    <summary class="sri-question-summary">
      <span class="sri-question-text">${question.text}</span>
      <span class="sri-entry-meta">
        <span class="sri-row-meta">${questionMeta(view, question)}</span>
        ${peopleTags(question)} ${verdictPill(latest)}
      </span>
    </summary>
    <div class="sri-question-body">
      ${
        question.detail === ""
          ? html`<p class="sri-empty">No statement yet.</p>`
          : html`<p class="sri-statement">${linked(question.detail)}</p>`
      }
      <div class="sri-form-row">
        ${join(question.threads.map((url) => reference(url)))}
        <span class="sri-spacer"></span>
        <button
          class="sri-button"
          data-act="show-question"
          data-id="${question.id}"
        >
          ${latest ? "Details and answer" : "Details"}
        </button>
      </div>
    </div>
  </details>`;
}

// Everyone who works on some question, in the order of the alphabet.
function questionPeople(library: SriLibrary): string[] {
  return [
    ...new Set(library.questions.flatMap((item) => item.people)),
  ].toSorted((a, b) => a.localeCompare(b));
}

// What the list of questions is narrowed to, without what is no longer
// there to choose: a project since deleted, a name on no question now.
function narrowing(view: View): {
  inProjects: ReadonlySet<string>;
  ofPeople: ReadonlySet<string>;
} {
  const names = new Set(questionPeople(view.library));
  return {
    inProjects: new Set(
      [...view.inProjects].filter(
        (id) =>
          id === "none" || view.library.projects.some((item) => item.id === id),
      ),
    ),
    ofPeople: names.intersection(view.ofPeople),
  };
}

// The questions in the chosen projects that the chosen people work on.
export function narrowed(view: View): SriQuestion[] {
  const {inProjects, ofPeople} = narrowing(view);
  return view.library.questions.filter(
    (item) =>
      (inProjects.size === 0 || inProjects.has(item.projectId ?? "none")) &&
      (ofPeople.size === 0 || item.people.some((name) => ofPeople.has(name))),
  );
}

// The project the list is narrowed to, if it is exactly one: a question
// posed there is posed in that project.
export function soleProject(view: View): SriProject | undefined {
  const {inProjects} = narrowing(view);
  const [id] = inProjects;
  return inProjects.size === 1
    ? view.library.projects.find((item) => item.id === id)
    : undefined;
}

// A row of choices that narrow a list, any number of them at once: "All",
// then one for each, with how many it holds.
function chips(
  label: string,
  act: string,
  chosen: ReadonlySet<string>,
  items: Array<{id: string; name: string; count: number}>,
): Html {
  return html`<div class="sri-narrow" role="group" aria-label="${label}">
    <span class="sri-narrow-label">${label}</span>
    <button
      class="sri-chip"
      data-act="${act}"
      data-id=""
      aria-pressed="${chosen.size === 0}"
    >
      All
    </button>
    ${join(
      items.map(
        (item) =>
          html`<button
            class="sri-chip"
            data-act="${act}"
            data-id="${item.id}"
            aria-pressed="${chosen.has(item.id)}"
          >
            ${item.name}
            <span class="sri-segment-count">${item.count}</span>
          </button>`,
      ),
    )}
  </div>`;
}

// Questions and their answers in one list. A question says where it stands
// and, once answered, by whom and with what verdict; its page has the
// answers in full. Among the answered, counts by verdict also filter, in
// the manner of Iliad's question list.
function questionsPanel(view: View): Html {
  const everyQuestion = view.library.questions;
  const {projects} = view.library;
  const {inProjects, ofPeople} = narrowing(view);
  const questions = narrowed(view);
  const names = questionPeople(view.library);
  const only = soleProject(view);
  const counts: Record<Filter, number> = {
    all: questions.length,
    open: 0,
    sent: 0,
    answered: 0,
  };
  for (const question of questions) {
    counts[questionState(view, question)] += 1;
  }

  const answered = questions.filter((item) => isAnswered(view, item));
  const byVerdict = view.filter === "answered" && view.verdict !== "all";
  const shown = questions
    .filter(
      (item) =>
        (view.filter === "all" || questionState(view, item) === view.filter) &&
        (!byVerdict || latestAnswer(view, item)?.verdict === view.verdict),
    )
    .toReversed();
  const empty: Record<Filter, string> = {
    all:
      everyQuestion.length === 0
        ? "No topics yet. Open one above: a short title now, its statement with Edit. A topic is a conversation in Zulip: in a project that has a channel its thread is made there, or it links to one that is there."
        : "No topic is in the projects and of the people chosen above.",
    open:
      questions.length === 0
        ? "No topics yet."
        : "No open topics. Every one has been sent or answered.",
    sent: "Nothing is out for an answer. Bundle open topics to send them.",
    answered: byVerdict
      ? "No answer has this verdict."
      : "No topic has an answer yet. What comes back from Anthropic or from our swarm is posted under its topic.",
  };
  return html`
    <div class="sri-head">
      <h1 class="sri-title">Topics</h1>
      <div class="sri-head-actions">
        <button
          class="sri-button"
          data-act="bundle"
          title="Send the open topics to Anthropic or to our swarm"
        >
          Bundle open topics
        </button>
        <div class="sri-segments" role="group" aria-label="Show">
          ${join(
            filters.map(
              ([name, label]) =>
                html`<button
                  class="sri-segment"
                  data-act="filter"
                  data-id="${name}"
                  aria-pressed="${view.filter === name}"
                >
                  ${label}
                  <span class="sri-segment-count">${counts[name]}</span>
                </button>`,
            ),
          )}
        </div>
      </div>
    </div>
    ${askForm(
      only ? `Open a topic in ${only.title}` : "Open a topic",
      "ask-questions",
    )}
    ${
      projects.length === 0
        ? none
        : chips("Projects", "in-project", inProjects, [
            ...projects.map((project) => ({
              id: project.id,
              name: project.title,
              count: everyQuestion.filter(
                (item) => item.projectId === project.id,
              ).length,
            })),
            {
              id: "none",
              name: "No project",
              count: everyQuestion.filter((item) => item.projectId === null)
                .length,
            },
          ])
    }
    ${
      names.length === 0
        ? none
        : chips(
            "People",
            "of-person",
            ofPeople,
            names.map((name) => ({
              id: name,
              name,
              count: everyQuestion.filter((item) => item.people.includes(name))
                .length,
            })),
          )
    }
    ${
      view.filter === "answered" && answered.length > 0
        ? html`<div
              class="sri-tally"
              role="group"
              aria-label="Show answered topics by verdict"
            >
              <button
                class="sri-tally-item"
                data-act="verdict"
                data-id="all"
                aria-pressed="${view.verdict === "all"}"
              >
                <strong>${answered.length}</strong> All
              </button>
              ${join(
                Object.entries(sriVerdicts).map(
                  ([name, label]) =>
                    html`<button
                      class="sri-tally-item sri-verdict"
                      data-verdict="${name}"
                      data-act="verdict"
                      data-id="${name}"
                      aria-pressed="${view.verdict === name}"
                    >
                      <strong
                        >${
                          answered.filter(
                            (item) =>
                              latestAnswer(view, item)?.verdict === name,
                          ).length
                        }</strong
                      >
                      ${label}
                    </button>`,
                ),
              )}
            </div>
            <p class="sri-unverified">
              Answers from Anthropic and from our swarm are unverified model
              output: an answer may be labelled solved and still have a gap.
            </p>`
        : none
    }
    ${
      shown.length === 0
        ? html`<p class="sri-empty">${empty[view.filter]}</p>`
        : join(shown.map((item) => questionItem(view, item)))
    }
  `;
}

// One question on a page of its own: its statement, the Zulip threads it
// came out of, and each answer in full.
function questionPanel(view: View): Html {
  const question = view.library.questions.find(
    (item) => item.id === view.questionId,
  );
  if (!question) {
    return questionsPanel(view);
  }

  const answers = view.library.answers.filter(
    (item) => item.questionId === question.id,
  );
  return html`
    <button class="sri-back" data-act="back">‹ Back</button>
    <div class="sri-head">
      <div class="sri-head-text">
        <h1 class="sri-title">${question.text}</h1>
        <p class="sri-lede">${questionMeta(view, question)}</p>
      </div>
      <div class="sri-head-actions">
        <button
          class="sri-button"
          data-act="edit-question"
          data-id="${question.id}"
        >
          Edit
        </button>
        <button
          class="sri-button sri-danger"
          data-act="delete-question"
          data-id="${question.id}"
          data-confirm="Really delete?"
        >
          Delete
        </button>
      </div>
    </div>
    ${block(
      "Statement",
      question.detail === ""
        ? html`<span class="sri-row-meta"
            >No statement yet. Add one with Edit.</span
          >`
        : linked(question.detail),
    )}
    ${block(
      "Zulip threads",
      question.threads.length === 0
        ? // A topic is a conversation in Zulip; one that has none yet (it
          // was added before its project had a channel, or with no Zulip
          // tab open) gets one on request.
          html`<span class="sri-row-meta">None yet.</span>
            <button
              class="sri-link"
              data-act="topic-thread"
              data-id="${question.id}"
            >
              Open one in its project's channel
            </button>`
        : html`<span class="sri-threads"
            >${join(question.threads.map((url) => reference(url)))}</span
          >`,
    )}
    ${block(
      "Working on it",
      html`<div class="sri-people sri-people-edit">
        ${join(
          question.people.map(
            (name) =>
              html`<span class="sri-person"
                >${name}<button
                  class="sri-person-drop"
                  data-act="drop-person"
                  data-id="${name}"
                  aria-label="Take ${name} off this topic"
                  title="Take off this topic"
                >
                  ×
                </button></span
              >`,
          ),
        )}
        <form class="sri-inline-form sri-person-form" data-form="add-person">
          <input
            class="sri-input sri-person-input"
            name="text"
            maxlength="120"
            list="sri-people-known"
            placeholder="${
              question.people.length === 0
                ? "Nobody yet. Add a name"
                : "Add a name"
            }"
            aria-label="Someone working on this topic"
            data-draft="person-${question.id}"
            autocomplete="off"
            required
          />
          <button class="sri-button sri-small">Add</button>
        </form>
        <datalist id="sri-people-known">
          ${join(
            view.people
              .filter((name) => !question.people.includes(name))
              .map((name) => html`<option value="${name}"></option>`),
          )}
        </datalist>
      </div>`,
    )}
    ${block("Meetings", questionMeetings(view, question))}
    ${join(answers.map((answer) => answerCard(view, answer)))}
    <div class="sri-form-row sri-detail-foot">
      <button class="sri-link" data-act="write-answer" data-id="${question.id}">
        Post an answer
      </button>
      ${
        question.sentTo === null
          ? none
          : html`<button
              class="sri-link"
              data-act="unsend-question"
              data-id="${question.id}"
            >
              Mark as not sent
            </button>`
      }
    </div>
  `;
}

// --------------------------------------------------------- planned meetings

// When a planned meeting is: its day and time, or that it has none yet.
function planWhen(plan: SriPlan): string {
  if (plan.date === null) {
    return "No day yet";
  }

  if (plan.time === null) {
    return fullDay(plan.date);
  }

  // Said in its own time zone, and where that is not this computer's,
  // in this computer's time as well.
  const here = localZone();
  const moment = zonedMoment(plan.date, plan.time, plan.zone);
  return plan.zone === "" || plan.zone === here
    ? `${fullDay(plan.date)}, ${plan.time}`
    : `${fullDay(plan.date)}, ${plan.time} ${zonePlace(plan.zone)} time (${clockIn(
        moment,
        here,
      )}${toDay(moment) === plan.date ? "" : ` on ${shortDay(toDay(moment))}`} your time)`;
}

// A planned meeting in a list: when it is, its name, and what it is about.
function planRow(view: View, plan: SriPlan, project = false): Html {
  const people = planPeople(view.library, plan).length;
  const lead = planLead(view.library, plan);
  return html`<li class="sri-row">
    <button
      class="sri-row-main sri-event-row"
      data-act="show-plan"
      data-id="${plan.id}"
    >
      <span class="sri-event-day"
        >${plan.date === null ? "No day yet" : shortDay(plan.date)}${
          plan.time === null ? "" : `, ${plan.time}`
        }</span
      >
      <span class="sri-row-title"
        >${projectDot(view, plan.projectId)}${plan.title}</span
      >
      <span class="sri-row-meta"
        >${[
          plan.type === "plain" ? undefined : sriPlanTypes[plan.type],
          plan.held ? "Held" : undefined,
          project ? projectName(view, plan.projectId) : undefined,
          lead ? `led by ${lead.name}` : undefined,
          plural(plan.items.length, "topic"),
          plural(people, "person", "people"),
        ]
          .filter(Boolean)
          .join(" · ")}</span
      >
    </button>
  </li>`;
}

// Planned meetings, those still to be held first and the nearest of them
// first, then those held, the latest first.
function planRows(
  view: View,
  plans: SriPlan[],
  empty: string,
  project = false,
): Html {
  const byDay = (a: SriPlan, b: SriPlan): number =>
    (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
    (a.time ?? "").localeCompare(b.time ?? "");
  const ordered = [
    ...plans.filter((plan) => !plan.held).toSorted(byDay),
    ...plans
      .filter((plan) => plan.held)
      .toSorted(byDay)
      .toReversed(),
  ];
  return ordered.length === 0
    ? html`<p class="sri-row-meta sri-plans-none">${empty}</p>`
    : html`<ul class="sri-rows sri-plans">
        ${join(ordered.map((plan) => planRow(view, plan, project)))}
      </ul>`;
}

// On a question's page: when the next meeting about it is and when the
// last one was held, and the way to plan one.
function questionMeetings(view: View, question: SriQuestion): Html {
  const {next, last} = questionPlans(view.library, question.id);
  const line = (label: string, plan: SriPlan): Html =>
    html`<span class="sri-plan-line"
      >${label}
      <button class="sri-link" data-act="show-plan" data-id="${plan.id}">
        ${plan.title}</button
      ><span class="sri-row-meta">${planWhen(plan)}</span></span
    >`;
  return html`<div class="sri-question-meetings">
    ${next ? line("Next:", next) : none}
    ${last ? line("Last held:", last) : none}
    ${
      !next && !last
        ? html`<span class="sri-row-meta"
            >No meeting about this topic yet.</span
          >`
        : none
    }
    ${
      question.projectId === null
        ? html`<span class="sri-row-meta"
            >A meeting is planned in a project: give this topic a project with
            Edit, and one can be planned about it.</span
          >`
        : html`<button
            class="sri-button sri-small"
            data-act="plan-meeting"
            data-id="${question.id}"
          >
            Plan a meeting
          </button>`
    }
  </div>`;
}

// ---------------------------------------- memo, charter and the record

// A box of a memo or a charter, typed into where it stands and kept when
// it is left. Its text is put in after the markup (see render).
function fieldBox(change: string, field: string, label: string): Html {
  return html`<label class="sri-field sri-plan-field"
    >${label}
    <textarea
      class="sri-textarea"
      rows="2"
      maxlength="${change === "plan-memo" ? 2000 : 3000}"
      data-change="${change}"
      data-field="${field}"
    ></textarea>
  </label>`;
}

// A checkpoint's weekly memo: a few lines on where the project stands,
// written before the meeting. Without one a day before, the meeting's
// owner's app reminds the project's people, once.
function memoSection(view: View, plan: SriPlan): Html {
  if (plan.type !== "checkpoint") {
    return none;
  }

  const due = memoDue(plan);
  const owner = view.library.people.find((one) => one.id === plan.ownerId);
  const late = due !== undefined && due.getTime() < Date.now();
  const when =
    due === undefined
      ? ""
      : due.toLocaleString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  return html`<section class="sri-section sri-plan-memo">
    <div class="sri-section-head">
      <h2 class="sri-heading">Weekly memo</h2>
      <span class="sri-count"
        >${
          plan.memo
            ? `Written${plan.memo.by === "" ? "" : ` by ${plan.memo.by}`}, ${ago(plan.memo.at)}`
            : due === undefined
              ? "None yet"
              : `None yet · ${late ? "was due" : "due"} ${when}`
        }</span
      >
    </div>
    <p class="sri-row-meta sri-memo-note">
      Three to five lines in all, a day before the meeting. It is read before
      the meeting, and its blockers stand in the agenda.
      ${
        plan.memo
          ? ""
          : plan.reminded === ""
            ? due === undefined
              ? "Give the meeting a day and a time, and its people are reminded a day before it if there is no memo."
              : owner
                ? remindable(view, plan)
                  ? plan.scheduled === null
                    ? `If there is none by then, each other person of the project gets a direct message in Zulip from ${owner.name}, whose meeting this is. It is put in Zulip ahead of time once ${owner.name}'s app has run, and Zulip then sends it whether or not any app is open.`
                    : `If there is none by then, Zulip sends each other person of the project a direct message from ${owner.name}, whose meeting this is: ${plural(plan.scheduled.ids.length, "message waits", "messages wait")} there, and ${plan.scheduled.ids.length === 1 ? "is" : "are"} taken back once the memo is written and ${owner.name}'s app has run.`
                  : "Nobody is reminded of it: reminders go only to the people of a project whose Zulip channel is private."
                : "This meeting has nobody whose it is, so nobody is reminded: choose someone under Add members."
            : `The project's people were reminded ${ago(plan.reminded)}.`
      }
    </p>
    <div class="sri-block-body sri-plan-fields">
      ${join(
        Object.entries(sriMemoParts).map(([field, label]) =>
          fieldBox("plan-memo", field, label),
        ),
      )}
    </div>
    ${
      plan.memo
        ? html`<button
            class="sri-link sri-danger"
            data-act="memo-clear"
            data-id="${plan.id}"
            data-confirm="Really take away?"
          >
            Take the memo away
          </button>`
        : none
    }
  </section>`;
}

// A sprint's charter as it is read, on the meetings held against it.
function charterShown(charter: SriCharter, of: SriPlan): Html {
  return html`<div class="sri-charter-shown">
    <p class="sri-row-meta">
      The sprint's
      charter${
        charter.approvedBy === ""
          ? ", not approved yet"
          : `, approved by ${charter.approvedBy}`
      }.
      <button class="sri-link" data-act="show-plan" data-id="${of.id}">
        On the kick-off
      </button>
    </p>
    <dl class="sri-charter">
      ${join(
        Object.entries(sriCharterParts).flatMap(([field, label]) => {
          const text = charter[field as keyof typeof sriCharterParts];
          return text.trim() === ""
            ? []
            : [
                html`<dt>${label}</dt>
                  <dd>${text}</dd>`,
              ];
        }),
      )}
      ${
        charter.decisionDay === null
          ? none
          : html`<dt>Decision meeting</dt>
              <dd>${fullDay(charter.decisionDay)}</dd>`
      }
    </dl>
  </div>`;
}

// On a kick-off: the charter of the sprint it opens, written after it
// from what was noted, changed where it stands, and approved by a person.
function charterSection(view: View, plan: SriPlan): Html {
  if (plan.type !== "kickoff" && plan.charter === null) {
    return none;
  }

  const {charter} = plan;
  return html`<section class="sri-section sri-plan-charter">
    <div class="sri-section-head">
      <h2 class="sri-heading">Sprint charter</h2>
      <span class="sri-count"
        >${
          charter === null
            ? "None yet"
            : charter.approvedBy === ""
              ? "Not approved yet"
              : `Approved by ${charter.approvedBy}, ${ago(charter.approvedAt)}`
        }</span
      >
    </div>
    ${
      charter === null
        ? html`<p class="sri-row-meta">
              What the sprint studies, its hypothesis for the month, what counts
              as success, what is delivered in four weeks, by what the decision
              is taken, and the day of the decision meeting. It is written after
              the kick-off, and the round-off is held against it.
            </p>
            <div class="sri-form-row">
              <button
                class="sri-button"
                data-act="charter-start"
                data-id="${plan.id}"
              >
                Start it from this meeting's notes
              </button>
            </div>`
        : html`<div class="sri-block-body sri-plan-fields">
              ${join(
                Object.entries(sriCharterParts).map(([field, label]) =>
                  fieldBox("plan-charter", field, label),
                ),
              )}
              <label class="sri-field sri-plan-field"
                >Day of the decision meeting
                <input
                  class="sri-input"
                  type="date"
                  max="9999-12-31"
                  data-change="plan-charter-day"
                  value="${charter.decisionDay ?? ""}"
                />
              </label>
            </div>
            <div class="sri-form-row">
              ${
                charter.approvedBy === ""
                  ? html`<button
                      class="sri-button sri-primary"
                      data-act="charter-approve"
                      data-id="${plan.id}"
                    >
                      Approve
                    </button>`
                  : html`<span class="sri-row-meta"
                      >If it is changed, it is to be approved again.</span
                    >`
              }
              <button
                class="sri-link sri-danger"
                data-act="charter-clear"
                data-id="${plan.id}"
                data-confirm="Really take away?"
              >
                Take the charter away
              </button>
            </div>`
    }
  </section>`;
}

// A meeting's record, once it was held: what it came to and what it
// decided. The to-dos it made are the project's, and where an earlier one
// stands after it is in that to-do's history.
function recordSection(view: View, plan: SriPlan): Html {
  if (!plan.held && plan.summary === "" && plan.decisions.length === 0) {
    return none;
  }

  return html`<section class="sri-section sri-plan-record">
    <div class="sri-section-head">
      <h2 class="sri-heading">Record</h2>
      <span class="sri-count"
        >${plural(plan.decisions.length, "decision")}</span
      >
    </div>
    <label class="sri-field sri-plan-field"
      >Summary
      <textarea
        class="sri-textarea sri-plan-summary"
        rows="3"
        maxlength="5000"
        data-change="plan-summary"
        placeholder="What the meeting came to, in a few lines."
      ></textarea>
    </label>
    ${
      plan.decisions.length === 0
        ? none
        : html`<ul class="sri-rows sri-decisions">
            ${join(
              plan.decisions.map(
                (one) =>
                  html`<li class="sri-row sri-member">
                    <span class="sri-member-name"
                      >${one.text}
                      <span class="sri-row-meta"
                        >${one.by === "" ? "" : `${one.by}, `}${ago(one.at)}</span
                      ></span
                    >
                    <button
                      class="sri-link sri-danger"
                      data-act="plan-undecide"
                      data-id="${one.id}"
                      aria-label="Take this decision off the record"
                      title="Take off the record"
                    >
                      ×
                    </button>
                  </li>`,
              ),
            )}
          </ul>`
    }
    <form class="sri-inline-form" data-form="add-decision">
      <input
        class="sri-input"
        name="text"
        maxlength="1000"
        placeholder="Add a decision the meeting took"
        aria-label="A decision the meeting took"
        data-draft="decision-${plan.id}"
        required
      />
      <button class="sri-button">Add</button>
    </form>
  </section>`;
}

// ------------------------------------------------- what follows a meeting

// The notes Muse can be given to read for a held meeting: the research
// meetings with a transcript that are kept on this computer, the one
// nearest the meeting's day first (whether its notes are approved is seen
// when it is chosen), and what is typed in by hand.
export function followSources(
  view: Pick<View, "meetings">,
  plan: SriPlan,
): Array<{id: string; label: string}> {
  const held =
    view.meetings?.state === "ready"
      ? view.meetings.meetings.filter(
          (one) =>
            one.research.value === true &&
            !["preparing", "preparation_failed", "skipped"].includes(
              one.status,
            ),
        )
      : [];
  const day = plan.date ?? toDay(new Date());
  const far = (meeting: SriMeeting): number =>
    Math.abs(daysBetween(day, toDay(new Date(meeting.start))));
  return [
    ...held
      .toSorted((a, b) => far(a) - far(b))
      .slice(0, 8)
      .map((one) => ({
        id: one.id,
        label: `The approved notes of ${one.title} (${shortDay(toDay(new Date(one.start)))})`,
      })),
    {id: "paste", label: "Notes typed or pasted here"},
  ];
}

// One thing Muse proposes after a meeting: what it would do, in the words
// it would use, the words of the notes it rests on, and yes, edit or no.
// Once decided it says so, and who decided.
function followCardRow(view: View, plan: SriPlan, card: SriFollowCard): Html {
  const {library} = view;
  const question = library.questions.find((one) => one.id === card.questionId);
  const about = question
    ? html`<span class="sri-row-meta sri-follow-about">${question.text}</span>`
    : none;
  const made = library.plans.find((one) => one.id === card.made);
  let what: Html;
  switch (card.kind) {
    case "todo": {
      what = html`<span class="sri-follow-text">${card.text}</span>
        <span class="sri-row-meta"
          >${card.owner === "" ? "nobody's yet" : card.owner}${
            card.date === null ? "" : ` · due ${shortDay(card.date)}`
          }${
            card.owner !== "" && !personNamed(library, card.owner)
              ? " (not someone the app knows: it would be nobody's)"
              : ""
          }</span
        >`;
      break;
    }

    case "meeting": {
      const agenda = card.questions.flatMap(
        (id) => library.questions.find((one) => one.id === id)?.text ?? [],
      );
      what = html`<span class="sri-follow-text">${card.text}</span>
        <span class="sri-row-meta"
          >${[
            card.date === null
              ? "no day yet"
              : `${fullDay(card.date)}${card.time === null ? "" : `, ${card.time}`}`,
            agenda.length === 0 ? "" : `about: ${agenda.join("; ")}`,
            card.people.length === 0
              ? ""
              : `with ${card.people
                  .map((one) =>
                    one.role === "" ? one.name : `${one.name} (${one.role})`,
                  )
                  .join(", ")}`,
          ]
            .filter(Boolean)
            .join(" · ")}</span
        >`;
      break;
    }

    case "status": {
      const step = library.projects
        .flatMap((one) => one.tasks)
        .find((one) => one.id === card.stepId);
      what = html`<span class="sri-follow-text"
          >${step?.text ?? "A to-do that is gone"}</span
        >
        <span class="sri-row-meta"
          >${
            card.state === "accepted"
              ? "Set to"
              : `${step ? sriStepStatuses[step.status] : ""} →`
          }
          <strong
            >${card.status === null ? "" : sriStepStatuses[card.status]}</strong
          >${
            card.state !== "accepted" &&
            card.status === "renegotiated" &&
            (card.text !== "" || card.date !== null)
              ? `: ${[
                  card.text === "" ? "" : `“${card.text}”`,
                  card.date === null ? "" : `due ${shortDay(card.date)}`,
                ]
                  .filter(Boolean)
                  .join(", ")}`
              : ""
          }</span
        >`;
      break;
    }

    case "charter": {
      what = html`<dl class="sri-charter">
        ${join(
          Object.entries(sriCharterParts).flatMap(([field, label]) => {
            const text = card.fields[field as keyof typeof sriCharterParts];
            return text.trim() === ""
              ? []
              : [
                  html`<dt>${label}</dt>
                    <dd>${text}</dd>`,
                ];
          }),
        )}
        ${
          card.date === null
            ? none
            : html`<dt>Decision meeting</dt>
                <dd>${fullDay(card.date)}</dd>`
        }
      </dl>`;
      break;
    }

    default: {
      what = html`${about}<span class="sri-follow-text">${card.text}</span>`;
    }
  }

  const who = card.decidedBy === "" ? "" : ` by ${card.decidedBy}`;
  return html`<li
    class="sri-follow-card"
    data-state="${card.state}"
    data-kind="${card.kind}"
  >
    <div class="sri-follow-main">
      <span class="sri-kind">${sriFollowKinds[card.kind]}</span>
      <div class="sri-follow-what">
        ${what}
        ${
          card.source === ""
            ? none
            : html`<span class="sri-follow-source"
                >From the notes: “${card.source}”</span
              >`
        }
      </div>
    </div>
    <span class="sri-row-actions sri-follow-actions">
      ${
        card.state === "proposed"
          ? html`<button
                class="sri-button sri-small sri-primary"
                data-act="follow-yes"
                data-id="${card.id}"
              >
                Yes
              </button>
              ${
                card.kind === "status"
                  ? none
                  : html`<button
                      class="sri-button sri-small"
                      data-act="follow-edit"
                      data-id="${card.id}"
                    >
                      Edit
                    </button>`
              }
              <button
                class="sri-button sri-small"
                data-act="follow-no"
                data-id="${card.id}"
              >
                No
              </button>`
          : card.state === "accepted"
            ? html`<span class="sri-row-meta sri-follow-decided"
                  >✓ Done${who}</span
                >
                ${
                  card.kind === "meeting" && made
                    ? html`<button
                        class="sri-link"
                        data-act="show-plan"
                        data-id="${made.id}"
                      >
                        Open it
                      </button>`
                    : none
                }
                ${
                  card.kind === "post" && card.made !== ""
                    ? reference(card.made)
                    : none
                }`
            : html`<span class="sri-row-meta sri-follow-decided">No${who}</span>
                <button
                  class="sri-link"
                  data-act="follow-back"
                  data-id="${card.id}"
                >
                  Put back
                </button>`
      }
    </span>
  </li>`;
}

// On a held meeting's page: what follows from it. Muse drafts it from
// notes a person has reviewed, and nothing is changed until a person says
// yes, card by card or to all that are open.
function followSection(view: View, plan: SriPlan): Html {
  if (!plan.held) {
    return none;
  }

  const sources = followSources(view, plan);
  const source = view.followSource === "" ? sources[0]!.id : view.followSource;
  const draft = plan.follow;
  const open = draft?.cards.filter((card) => card.state === "proposed") ?? [];
  const owner = view.library.people.find((one) => one.id === plan.ownerId);
  const ask = html`<div class="sri-follow-ask">
    <label class="sri-field"
      >What Muse reads
      <select
        class="sri-select sri-follow-source-choice"
        data-change="follow-source"
      >
        ${join(
          sources.map(
            (one) =>
              html`<option
                value="${one.id}"
                ${one.id === source ? html`selected` : none}
              >
                ${one.label}
              </option>`,
          ),
        )}
      </select>
    </label>
    ${
      source === "paste"
        ? html`<textarea
            class="sri-textarea sri-follow-notes"
            rows="6"
            maxlength="60000"
            placeholder="The notes of this meeting, as you would let the project read them."
            aria-label="Notes of the meeting for Muse to read"
            data-draft="follow-notes-${plan.id}"
          ></textarea>`
        : none
    }
    <div class="sri-form-row">
      <button
        class="sri-button ${draft ? "" : "sri-primary"}"
        data-act="follow-draft"
        data-id="${plan.id}"
        ${view.followBusy === "" ? none : html`disabled`}
      >
        ${draft ? "Draft again" : "Draft the follow-up"}
      </button>
      <span class="sri-row-meta sri-follow-busy">${view.followBusy}</span>
    </div>
  </div>`;
  return html`<section class="sri-section sri-follow">
    <div class="sri-section-head">
      <h2 class="sri-heading">After the meeting</h2>
      <span
        class="sri-count sri-follow-state"
        data-state="${draft ? (open.length > 0 ? "drafted" : "decided") : "waiting"}"
        >${
          draft
            ? open.length > 0
              ? `Drafted · ${open.length} open`
              : "Decided"
            : "Waiting for the transcript"
        }</span
      >
    </div>
    ${
      draft
        ? html`<p class="sri-row-meta sri-follow-lede">
              Drafted by a model from
              ${draft.from}${draft.by === "" ? "" : `, asked for by ${draft.by}`},
              ${ago(draft.draftedAt)}. It is a model's reading: nothing below is
              done until someone says yes to it.
            </p>
            ${
              open.length > 1
                ? html`<div class="sri-form-row">
                    <button
                      class="sri-button sri-primary"
                      data-act="follow-all"
                    >
                      Accept all ${open.length}
                    </button>
                  </div>`
                : none
            }
            <ul class="sri-follow-cards">
              ${join(draft.cards.map((card) => followCardRow(view, plan, card)))}
            </ul>
            <details class="sri-follow-again">
              <summary>Draft again, or take the draft off</summary>
              <p class="sri-row-meta">
                A new draft takes the place of what is still open or was said no
                to. What was said yes to is done and stays.
              </p>
              ${ask}
              <button
                class="sri-link sri-danger"
                data-act="follow-clear"
                data-id="${plan.id}"
              >
                Take the draft off this meeting
              </button>
            </details>`
        : html`<p class="sri-row-meta sri-follow-lede">
              Waiting for proposals. Once the meeting's transcript is there, the
              agent of whoever the meeting is ${owner ? `(${owner.name})` : ""}
              reads it and proposes here what follows: new to-dos with whose
              they are and their day, where each earlier to-do stands, the
              decisions, and a summary. You say yes or no to each. Muse can also
              draft from notes you choose here; those notes, this meeting's
              agenda and the names of the project's people and topics are then
              sent to Muse's service.
            </p>
            ${ask}`
    }
  </section>`;
}

// A box of a planned meeting that is typed into where it stands and kept
// when it is left. Its text is put in after the markup (see render).
function planBox(
  label: string,
  field: string,
  questionId: string,
  rows = 2,
): Html {
  return html`<label class="sri-field sri-plan-field"
    >${label}
    <textarea
      class="sri-textarea"
      rows="${rows}"
      maxlength="${field === "outcome" ? 5000 : 2000}"
      data-change="plan-item"
      data-field="${field}"
      data-id="${questionId}"
    ></textarea>
  </label>`;
}

// A planned meeting and Google Calendar: who would be invited and the way
// to put it there, or the event it is, with the ways to bring that up to
// date and to cancel it.
function planCalendar(view: View, plan: SriPlan): Html {
  const {invited, unlinked} = planInvited(view.library, plan);
  const guests =
    plan.guests.length === 0
      ? ""
      : ` Also invited, by email: ${plan.guests.join(", ")}.`;
  const names = (people: SriPerson[]): string =>
    people.map((one) => one.name).join(", ");
  const who = html`${
    invited.length === 0
      ? plan.guests.length === 0
        ? "Nobody in this meeting has a Google account linked, so nobody is invited."
        : "Nobody in this meeting has a Google account linked."
      : `Invited: ${names(invited)}.`
  }${guests}
  ${
    unlinked.length === 0
      ? ""
      : `Not invited, because no Google account is linked to them: ${names(
          unlinked,
        )}. Link one on the project's page, under People.`
  }`;
  const {event} = plan;
  // The meetings of its series that are still to come: they go into the
  // calendar together, as one event that repeats.
  const still =
    plan.series === null
      ? []
      : seriesOf(view.library, plan).filter((one) => !one.held);
  // Where the rest of the series is in the calendar and this meeting is
  // not (its own occurrence was cancelled), it goes in as an event of its
  // own.
  const alone = event === null && still.some((one) => one.event !== null);
  const inSeries = alone ? [] : still;
  // An event is in the calendar of whoever put it there, and theirs alone
  // to change.
  const organizer = view.library.people.find((one) => one.id === event?.by);
  if (event !== null && event.foreign) {
    return html`<section class="sri-section sri-plan-calendar">
      <div class="sri-section-head">
        <h2 class="sri-heading">Google Calendar</h2>
      </div>
      <p class="sri-row-meta">
        Linked to an event that was in Google Calendar already, in the calendar
        of
        ${organizer?.name ?? (event.organiser === "" ? "its organiser" : event.organiser)},
        whose it is to change. Nothing was sent from here, and nothing is.
        ${event.url === "" ? none : reference(event.url)}
        ${event.meet === "" ? none : reference(event.meet)}
      </p>
      <div class="sri-form-row">
        <button
          class="sri-link"
          data-act="plan-event-cancel"
          data-id="${plan.id}"
          title="The meeting stays here, and the event stays in the calendar"
        >
          Unlink it
        </button>
      </div>
    </section>`;
  }

  if (event !== null && organizer && organizer.id !== view.library.me) {
    return html`<section class="sri-section sri-plan-calendar">
      <div class="sri-section-head">
        <h2 class="sri-heading">Google Calendar</h2>
      </div>
      <p class="sri-row-meta">
        In the Google Calendar of ${organizer.name}, who sent the invitations
        ${ago(event.sentAt)} and is the one who can change or cancel the event.
        ${event.url === "" ? none : reference(event.url)}
        ${event.meet === "" ? none : reference(event.meet)}
      </p>
    </section>`;
  }

  const {addresses} = planInvited(view.library, plan);
  const changed =
    event !== null &&
    (event.invited.length !== addresses.length ||
      addresses.some((address) => !event.invited.includes(address)));
  return html`<section class="sri-section sri-plan-calendar">
    <div class="sri-section-head">
      <h2 class="sri-heading">Google Calendar</h2>
    </div>
    ${
      event === null
        ? html`<p class="sri-row-meta">
              ${
                inSeries.length > 1
                  ? `Not in the calendar. Putting the series there makes one event that repeats, with one Meet link, in your Google Calendar: those invited get one invitation for its ${inSeries.length} meetings that are still to come. Each meeting is its own occurrence of it, with its own agenda, and its own time, length and people where it differs from the others.`
                  : alone
                    ? still.some((one) => one.event?.foreign)
                      ? "Not linked to the calendar any more, while others of its series are. Putting it there now makes an event of its own in your calendar, beside the one it was linked to, and Google invites the people."
                      : still.every(
                            (one) =>
                              one.event === null || one.event.master === "",
                          )
                        ? "Not in the calendar, while other meetings of its series each have an event of their own there. Putting it there makes an event of its own too, with its own Meet link, and Google invites the people; or link it to an event that is there already."
                        : "Not in the calendar: this meeting's own occurrence was cancelled, while others of its series are there. Putting it there now makes an event of its own, with its own Meet link, and Google invites the people."
                    : "Not in the calendar. Putting it there makes an event with a Meet link in your Google Calendar, and Google invites the people."
              }
              ${who}
            </p>
            ${
              view.meetingsSetUp === false
                ? html`<p class="sri-row-meta">
                      You are not signed in to Google yet.
                    </p>
                    ${googleSignIn(view, view.googleClient ?? "built-in")}`
                : none
            }
            <div
              class="sri-form-row"
              ${view.meetingsSetUp === false ? html`hidden` : none}
            >
              <button
                class="sri-button sri-primary"
                data-act="${inSeries.length > 1 ? "plan-event-series" : "plan-event"}"
                data-id="${plan.id}"
                ${view.planBusy ? html`disabled` : none}
              >
                ${
                  view.planBusy
                    ? "Asking Google…"
                    : inSeries.length > 1
                      ? `Put the series of ${inSeries.length} in Google Calendar and invite`
                      : "Put in Google Calendar and invite"
                }
              </button>
              <button
                class="sri-link"
                data-act="plan-attach"
                data-id="${plan.id}"
                title="Link this meeting to an event that is in your Google Calendar already: it takes the event's day, time and length, and nobody is invited again"
              >
                Link to an event that is there already…
              </button>
              ${
                (inSeries.length > 1 ? inSeries : [plan]).some(
                  (one) => one.date === null || one.time === null,
                )
                  ? html`<span class="sri-row-meta"
                      >${
                        inSeries.length > 1
                          ? "Every meeting of the series needs a day and a time first."
                          : "It needs a day and a time first."
                      }</span
                    >`
                  : none
              }
            </div>`
        : html`<p class="sri-row-meta">
              In your Google Calendar,
              ${event.organiser === "" ? "last sent" : "linked or last sent"}
              ${ago(event.sentAt)}.
              ${event.url === "" ? none : reference(event.url)}
              ${event.meet === "" ? none : reference(event.meet)}
            </p>
            <p class="sri-row-meta">
              ${who}
              ${
                changed
                  ? "Who is invited has changed since it was sent: update the invitation."
                  : ""
              }
              Changes made here reach the calendar when you update the
              invitation, and Google then tells those invited.
            </p>
            <div class="sri-form-row">
              <button
                class="sri-button"
                data-act="plan-event"
                data-id="${plan.id}"
                ${view.planBusy ? html`disabled` : none}
              >
                ${view.planBusy ? "Asking Google…" : "Update the invitation"}
              </button>
              <button
                class="sri-button sri-danger"
                data-act="plan-event-cancel"
                data-id="${plan.id}"
                data-confirm="Delete it there and email those invited?"
                title="Deletes the event from your Google Calendar. Google emails everyone invited that it is cancelled. The meeting stays here."
                ${view.planBusy ? html`disabled` : none}
              >
                ${event.master === "" ? "Delete the calendar event" : "Delete this meeting's calendar event"}
              </button>
            </div>
            ${
              event.master === ""
                ? none
                : html`<p class="sri-row-meta sri-plan-series-event">
                      This is one occurrence of the series' repeating event.
                    </p>
                    <div class="sri-form-row">
                      <button
                        class="sri-button"
                        data-act="plan-event-series"
                        data-id="${plan.id}"
                        ${view.planBusy ? html`disabled` : none}
                      >
                        Update the whole series
                      </button>
                      <button
                        class="sri-button sri-danger"
                        data-act="plan-event-cancel-series"
                        data-id="${plan.id}"
                        data-confirm="Delete every occurrence and email those invited?"
                        title="Deletes the whole repeating event from your Google Calendar, with every time it is held, also those that are no meeting here. Google emails everyone invited that it is cancelled. The meetings stay here."
                        ${view.planBusy ? html`disabled` : none}
                      >
                        Delete the whole repeating calendar event
                      </button>
                    </div>`
            }`
    }
  </section>`;
}

// A planned meeting on a page of its own: when it is, the questions it is
// about, each with what the meeting is to reach on it, and who is in it.
function planPanel(view: View): Html {
  const plan = view.library.plans.find((item) => item.id === view.planId);
  if (!plan) {
    return meetingsPanel(view);
  }

  const {library} = view;
  const project = library.projects.find((item) => item.id === plan.projectId);
  const people = planPeople(library, plan);
  const inIt = new Set(people.map((one) => one.person.id));
  const members = new Set(project?.members.map((one) => one.personId));
  // Whoever is in the project or in the meeting can own a goal.
  const candidates = library.people.filter(
    (one) => members.has(one.id) || inIt.has(one.id),
  );
  // Whoever is in the project's Zulip channel and not yet in the meeting
  // is suggested first.
  const suggested = library.people.filter(
    (one) =>
      one.zulipId !== null &&
      view.channelMembers?.has(one.zulipId) === true &&
      !inIt.has(one.id),
  );
  const onIt = new Set(plan.items.map((item) => item.questionId));
  const more = library.questions.filter(
    (question) =>
      question.projectId === plan.projectId && !onIt.has(question.id),
  );
  const steps = planSteps(library, plan.id);
  // Its place in its series: the commitments checked at a checkpoint are
  // those of the meeting before it, and a to-do made here is due by the
  // one after it.
  const place = seriesNeighbours(library, plan);
  const sprint = sprintCharter(library, plan);
  const owner = library.people.find((one) => one.id === plan.ownerId);
  const commitments = place.before ? planSteps(library, place.before.id) : [];
  const dueNext =
    place.after?.date ??
    (plan.date === null
      ? ""
      : nextMeetingDay(
          {
            ...view,
            library: {
              ...library,
              plans: library.plans.filter((one) => one.id !== plan.id),
            },
          },
          plan.projectId,
          plan.date,
        ));
  const minutes = plan.parts.reduce(
    (sum, part) => sum + (part.minutes ?? 0),
    0,
  );
  const attached = new Set(plan.reading.map((one) => one.paperId));
  const papers = artifactsOf(library).filter((one) => !attached.has(one.id));
  // Who is in the meeting, across its top: the middle of the page is the
  // agenda's and the to-dos'. In full, with what each is there as and the
  // ways to add to them, once asked for.
  const peopleBar = html`<div class="sri-plan-pills">
    ${join(
      people.map(
        ({person, role}) =>
          html`<span class="sri-pill"
            >${person.name}${person.id === library.me ? " (you)" : ""}${
              role === ""
                ? none
                : html` <span class="sri-pill-role">${role}</span>`
            }</span
          >`,
      ),
    )}
    ${join(
      plan.guests.map(
        (email) =>
          html`<span class="sri-pill sri-pill-guest" title="Invited by email"
            >${email}</span
          >`,
      ),
    )}
    ${
      people.length === 0 && plan.guests.length === 0
        ? html`<span class="sri-row-meta">Nobody is in this meeting yet.</span>`
        : none
    }
    <button
      class="sri-button sri-small sri-plan-add-members"
      data-act="plan-people"
      aria-expanded="${view.planPeopleOpen}"
    >
      ${view.planPeopleOpen ? "Done" : "Add members"}
    </button>
    ${
      !view.planPeopleOpen && suggested.length > 0
        ? html`<span class="sri-row-meta"
            >${suggested.length} more in
            ${threadLabel(project?.channel ?? "")}</span
          >`
        : none
    }
  </div>`;
  const peoplePanel = html`<section
    class="sri-section sri-section-first sri-plan-people"
  >
    <div class="sri-section-head">
      <h2 class="sri-heading">People</h2>
      <span class="sri-count">${people.length}</span>
      <button class="sri-link" data-act="plan-people">Done</button>
    </div>
    ${
      people.length === 0
        ? html`<p class="sri-empty">
            Nobody is in this meeting yet. Add people by name.
          </p>`
        : html`<ul class="sri-rows sri-members">
            ${join(
              people.map(
                ({person, role, owns, added}) =>
                  html`<li class="sri-row sri-member">
                    <span class="sri-row-title sri-member-name"
                      >${person.name}${person.id === library.me ? " (you)" : ""}
                      <span class="sri-row-meta"
                        >${[
                          owns ? "owns a goal" : "",
                          person.google === ""
                            ? "no Google account linked"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}</span
                      ></span
                    >
                    <input
                      class="sri-input sri-plan-role"
                      maxlength="40"
                      list="sri-plan-roles"
                      data-change="plan-role"
                      data-id="${person.id}"
                      value="${role}"
                      placeholder="Role, if any"
                      aria-label="What ${person.name} is in this meeting as"
                    />
                    ${
                      added
                        ? html`<button
                            class="sri-link sri-danger"
                            data-act="plan-drop-person"
                            data-id="${person.id}"
                            aria-label="Take ${person.name} out of this meeting"
                            title="${
                              owns
                                ? "Take the role away; as owner of a goal they stay in the meeting"
                                : "Take out of this meeting"
                            }"
                          >
                            ×
                          </button>`
                        : html`<span class="sri-member-fixed"></span>`
                    }
                  </li>`,
              ),
            )}
          </ul>`
    }
    ${
      plan.guests.length === 0
        ? none
        : html`<ul class="sri-rows sri-members sri-guests">
            ${join(
              plan.guests.map(
                (email) =>
                  html`<li class="sri-row sri-member">
                    <span class="sri-row-title sri-member-name"
                      >${email}
                      <span class="sri-row-meta"
                        >invited by email, for this meeting only</span
                      ></span
                    >
                    <button
                      class="sri-link sri-danger"
                      data-act="plan-drop-guest"
                      data-id="${email}"
                      aria-label="Take ${email} off this meeting"
                      title="Take off this meeting"
                    >
                      ×
                    </button>
                  </li>`,
              ),
            )}
          </ul>`
    }
    ${
      suggested.length === 0
        ? none
        : html`<div class="sri-narrow sri-plan-suggested">
            <span class="sri-narrow-label"
              >In ${threadLabel(project?.channel ?? "")}</span
            >
            ${join(
              suggested.map(
                (one) =>
                  html`<button
                    class="sri-chip"
                    data-act="plan-add"
                    data-id="${one.name}"
                    title="Put ${one.name} in this meeting"
                  >
                    + ${one.name}
                  </button>`,
              ),
            )}
            ${
              suggested.length > 1
                ? html`<button class="sri-link" data-act="plan-add-all">
                    Add all ${suggested.length}
                  </button>`
                : none
            }
          </div>`
    }
    <form class="sri-inline-form" data-form="plan-person">
      <input
        class="sri-input sri-plan-person-input"
        name="text"
        maxlength="200"
        list="sri-plan-directory"
        placeholder="Add someone by name, or by email if they are not on Zulip"
        aria-label="Someone to add to this meeting"
        data-draft="plan-person-${plan.id}"
        autocomplete="off"
        required
      />
      <button class="sri-button">Add</button>
    </form>
    <datalist id="sri-plan-directory">
      ${join(
        [
          ...suggested,
          ...library.people.filter(
            (one) => members.has(one.id) && !suggested.includes(one),
          ),
          ...library.people.filter(
            (one) => !members.has(one.id) && !suggested.includes(one),
          ),
        ]
          .filter((one) => !inIt.has(one.id))
          .map((one) => html`<option value="${one.name}"></option>`),
      )}
    </datalist>
    <datalist id="sri-plan-roles">
      ${join(sriPlanRoles.map((role) => html`<option value="${role}"></option>`))}
    </datalist>
    <label class="sri-field sri-plan-owner-choice"
      >Whose meeting it is: their app reminds people of the memo, and their
      agent reads the transcript
      <select class="sri-select" data-change="plan-whose">
        <option value="">Nobody</option>
        ${join(
          candidates.map(
            (one) =>
              html`<option
                value="${one.id}"
                ${one.id === plan.ownerId ? html`selected` : none}
              >
                ${one.name}
              </option>`,
          ),
        )}
      </select>
    </label>
    ${
      plan.series === null
        ? none
        : html`<p class="sri-row-meta sri-plan-people-copy">
            These are the people of this meeting alone. Use them for
            <button
              class="sri-link"
              data-act="plan-people-copy"
              data-id="following"
            >
              the meetings after it
            </button>
            or
            <button class="sri-link" data-act="plan-people-copy" data-id="all">
              all meetings of the series
            </button>
            that were not held yet.
          </p>`
    }
  </section>`;
  return html`
    <button class="sri-back" data-act="back">‹ Back</button>
    <div class="sri-head">
      <div class="sri-head-text">
        <h1 class="sri-title">${plan.title}</h1>
        <p class="sri-lede">
          ${
            plan.type === "plain"
              ? none
              : html`<span class="sri-plan-type"
                    >${sriPlanTypes[plan.type]}</span
                  >
                  · `
          }${plan.held ? "Held" : "Planned"}
          ·
          ${planWhen(plan)}${
            plan.date !== null && plan.time !== null
              ? `, ${plan.minutes} minutes`
              : ""
          }
          ·
          <button
            class="sri-link"
            data-act="show-project"
            data-id="${plan.projectId}"
          >
            ${projectDot(view, plan.projectId)}${project?.title ?? "Project"}
          </button>
          ${plan.place === "" ? none : html`· ${plan.place}`} ·
          <span class="sri-plan-owner"
            >${owner ? `${owner.name}'s meeting` : "nobody's meeting yet"}</span
          >
        </p>
        ${
          plan.series === null
            ? none
            : html`<p class="sri-lede sri-plan-series">
                ${place.at} of ${place.of} in a series, every
                ${plan.series.weeks === 1 ? "week" : `${plan.series.weeks} weeks`}.
                ${
                  place.before
                    ? html`<button
                        class="sri-link"
                        data-act="show-plan"
                        data-id="${place.before.id}"
                        title="${place.before.date ?? ""}"
                      >
                        ‹ The one before
                      </button>`
                    : none
                }
                ${
                  place.after
                    ? html`<button
                        class="sri-link"
                        data-act="show-plan"
                        data-id="${place.after.id}"
                        title="${place.after.date ?? ""}"
                      >
                        The next ›
                      </button>`
                    : none
                }
              </p>`
        }
      </div>
      <div class="sri-head-actions">
        <button class="sri-button" data-act="edit-plan" data-id="${plan.id}">
          ${plan.date === null ? "Set the time, or make it repeat" : "Edit"}
        </button>
        <button
          class="sri-button sri-danger"
          data-act="delete-plan"
          data-id="${plan.id}"
        >
          Delete…
        </button>
      </div>
    </div>
    ${peopleBar} ${view.planPeopleOpen ? peoplePanel : none}
    <label class="sri-field sri-plan-field sri-plan-objectives"
      >Objectives and deliverables of this meeting
      <textarea
        class="sri-textarea"
        rows="2"
        maxlength="5000"
        data-change="plan-objectives"
        placeholder="What it is to bring."
      ></textarea>
    </label>
    ${memoSection(view, plan)}
    <section class="sri-section sri-section-first sri-plan-agenda">
      <div class="sri-section-head">
        <h2 class="sri-heading">Agenda</h2>
        <span class="sri-count"
          >${[
            plan.parts.length === 0 ? "" : plural(plan.parts.length, "part"),
            plural(plan.items.length, "topic"),
            minutes === 0 ? "" : `${minutes} of ${plan.minutes} minutes`,
          ]
            .filter(Boolean)
            .join(" · ")}</span
        >
      </div>
      ${
        plan.type === "roundoff" && sprint && sprint.of.id !== plan.id
          ? charterShown(sprint.charter, sprint.of)
          : none
      }
      ${join(
        plan.parts.map((part) => {
          // What the part shows besides what is noted under it.
          let body: Html = none;
          switch (part.kind) {
            case "commitments": {
              body =
                commitments.length === 0
                  ? html`<p class="sri-row-meta sri-plans-none">
                      ${
                        place.before
                          ? `No to-do came out of ${place.before.title} on ${place.before.date ?? "its day"}.`
                          : "This is the first meeting of its series: there are no to-dos from one before it. The project's open to-dos are on the project's page."
                      }
                    </p>`
                  : html`<p class="sri-row-meta">
                        The to-dos of the meeting
                        before${
                          place.before?.date
                            ? ` (${shortDay(place.before.date)})`
                            : ""
                        },
                        and where each stands.
                      </p>
                      <ul class="sri-steps sri-commitments">
                        ${join(
                          project
                            ? commitments.map((step) =>
                                stepRow(view, project, step),
                              )
                            : [],
                        )}
                      </ul>`;
              break;
            }

            case "next": {
              body = html`<div class="sri-plan-todos">
                ${
                  steps.length === 0
                    ? html`<p class="sri-row-meta sri-plans-none">
                        Who does what, by when. Each is a to-do of
                        ${project?.title ?? "the project"} and shows up on its
                        owner's overview.
                      </p>`
                    : html`<ul class="sri-steps">
                        ${join(
                          project
                            ? steps.map((step) => stepRow(view, project, step))
                            : [],
                        )}
                      </ul>`
                }
                ${project ? stepForm(view, project, plan.id, dueNext) : none}
              </div>`;
              break;
            }

            case "decision": {
              body = html`<label class="sri-field sri-plan-field"
                >What was decided
                <select
                  class="sri-select sri-plan-decision"
                  data-change="plan-decision"
                >
                  <option value="">Not decided yet</option>
                  ${choices(sriDecisions, plan.decision)}
                </select>
              </label>`;
              break;
            }

            case "blockers": {
              body = html`<p class="sri-row-meta">
                  The two or three that matter most this week.
                </p>
                ${
                  plan.memo && plan.memo.blockers.trim() !== ""
                    ? html`<p class="sri-memo-blockers">
                        <span class="sri-row-meta"
                          >From the
                          memo${plan.memo.by === "" ? "" : ` of ${plan.memo.by}`}:</span
                        >
                        ${plan.memo.blockers}
                      </p>`
                    : none
                }`;
              break;
            }

            default: {
              break;
            }
          }

          return html`<section
            class="sri-block sri-plan-part"
            data-kind="${part.kind}"
          >
            <h3 class="sri-block-label sri-plan-item-head sri-part-head">
              <input
                class="sri-input sri-part-title"
                maxlength="240"
                data-change="part-title"
                data-id="${part.id}"
                value="${part.title}"
                aria-label="What this part of the agenda is"
              />
              <input
                class="sri-input sri-part-minutes"
                type="number"
                min="0"
                max="600"
                step="5"
                data-change="part-minutes"
                data-id="${part.id}"
                value="${part.minutes ?? ""}"
                placeholder="min"
                aria-label="Minutes given to it"
                title="Minutes given to it"
              />
              <button
                class="sri-link sri-danger"
                data-act="plan-drop-part"
                data-id="${part.id}"
                aria-label="Take this part off the agenda"
                title="Take off the agenda"
              >
                ×
              </button>
            </h3>
            <div class="sri-block-body">
              ${body}
              <textarea
                class="sri-textarea sri-part-notes"
                rows="2"
                maxlength="5000"
                data-change="part-notes"
                data-id="${part.id}"
                placeholder="Notes"
                aria-label="Notes on ${part.title}"
              ></textarea>
            </div>
          </section>`;
        }),
      )}
      ${
        plan.items.length === 0 && plan.parts.length === 0
          ? html`<p class="sri-empty">
              This meeting is about no topic yet. Add the topics of
              ${project?.title ?? "its project"} it is to discuss.
            </p>`
          : none
      }
      ${join(
        plan.items.map((item) => {
          const question = library.questions.find(
            (one) => one.id === item.questionId,
          );
          return html`<section class="sri-block sri-plan-item">
            <h3 class="sri-block-label sri-plan-item-head">
              <button
                class="sri-link"
                data-act="show-question"
                data-id="${item.questionId}"
              >
                ${question?.text ?? "Topic"}
              </button>
              <button
                class="sri-link sri-danger"
                data-act="plan-drop-question"
                data-id="${item.questionId}"
                aria-label="Take this topic off the meeting"
                title="Take off this meeting"
              >
                ×
              </button>
            </h3>
            <div class="sri-block-body sri-plan-fields">
              ${planBox(
                "Objectives and deliverables: what the meeting is to bring on it",
                "goal",
                item.questionId,
              )}
              ${
                plan.held
                  ? planBox(
                      "What was agreed, and what happens next",
                      "outcome",
                      item.questionId,
                      3,
                    )
                  : none
              }
            </div>
          </section>`;
        }),
      )}
      ${
        more.length === 0
          ? none
          : html`<div class="sri-form-row">
              <select
                class="sri-select sri-plan-add"
                data-change="plan-add-question"
                aria-label="Add a topic of this project to the meeting"
              >
                <option value="">Add a topic of this project…</option>
                ${join(
                  more.map(
                    (question) =>
                      html`<option value="${question.id}">
                        ${question.text}
                      </option>`,
                  ),
                )}
              </select>
            </div>`
      }
      <form class="sri-inline-form sri-part-add" data-form="add-part">
        <input
          class="sri-input"
          name="text"
          maxlength="240"
          placeholder="Add a part to the agenda"
          aria-label="A new part of the agenda"
          data-draft="part-${plan.id}"
          required
        />
        <button class="sri-button">Add</button>
      </form>
    </section>
    ${charterSection(view, plan)} ${recordSection(view, plan)}
    ${followSection(view, plan)}
    <section
      class="sri-section sri-plan-todos"
      ${plan.parts.some((part) => part.kind === "next") ? html`hidden` : none}
    >
      <div class="sri-section-head">
        <h2 class="sri-heading">To-dos</h2>
        <span class="sri-count"
          >${steps.filter((step) => !step.done).length} open</span
        >
      </div>
      ${
        steps.length === 0
          ? html`<p class="sri-row-meta sri-plans-none">
              What is to be done after this meeting, and by whom. Each is a
              to-do of ${project?.title ?? "the project"} and shows up on its
              owner's overview.
            </p>`
          : html`<ul class="sri-steps">
              ${join(
                project
                  ? steps.map((step) => stepRow(view, project, step))
                  : [],
              )}
            </ul>`
      }
      ${
        project && !plan.parts.some((part) => part.kind === "next")
          ? stepForm(view, project, plan.id, dueNext)
          : none
      }
    </section>
    <section class="sri-section sri-plan-reading">
      <div class="sri-section-head">
        <h2 class="sri-heading">To read beforehand</h2>
        <span class="sri-count"
          >${plan.reading.length + (plan.memo ? 1 : 0)}</span
        >
      </div>
      ${
        plan.memo
          ? html`<div class="sri-memo-read">
              <p class="sri-row-meta">
                The weekly
                memo${plan.memo.by === "" ? "" : `, by ${plan.memo.by}`},
                ${ago(plan.memo.at)}
              </p>
              <dl class="sri-charter">
                ${join(
                  Object.entries(sriMemoParts).flatMap(([field, label]) => {
                    const text = plan.memo![field as keyof typeof sriMemoParts];
                    return text.trim() === ""
                      ? []
                      : [
                          html`<dt>${label}</dt>
                            <dd>${text}</dd>`,
                        ];
                  }),
                )}
              </dl>
            </div>`
          : none
      }
      ${
        plan.reading.length === 0
          ? html`<p class="sri-row-meta sri-plans-none">
              Reports and other artifacts the people in the meeting should look
              at before it.
            </p>`
          : html`<ul class="sri-rows sri-reading">
              ${join(
                plan.reading.map((one) => {
                  const here = artifactsOf(library).find(
                    (paper) => paper.id === one.paperId,
                  );
                  return html`<li class="sri-row sri-member">
                    <span class="sri-member-name"
                      >${
                        here
                          ? html`<button
                              class="sri-link"
                              data-act="open-paper"
                              data-id="${here.id}"
                            >
                              ${one.title}
                            </button>`
                          : html`<span class="sri-row-title"
                              >${one.title}</span
                            >`
                      }
                      <span class="sri-row-meta"
                        >${
                          one.url === ""
                            ? here
                              ? plan.thread === ""
                                ? "on this computer; the others get it when the meeting is posted as a thread"
                                : "on this computer; post the meeting again and the others get it"
                              : "its file is on the computer of whoever added it"
                            : // The file itself is opened in Zulip, from the thread
                              // that links to it.
                              plan.thread === ""
                              ? "for the others: in Zulip, once the meeting is posted as a thread"
                              : html`for the others: in
                                ${reference(plan.thread)}`
                        }</span
                      ></span
                    >
                    <button
                      class="sri-link sri-danger"
                      data-act="plan-drop-reading"
                      data-id="${one.id}"
                      aria-label="Take ${one.title} off this meeting"
                      title="Take off this meeting; the artifact stays"
                    >
                      ×
                    </button>
                  </li>`;
                }),
              )}
            </ul>`
      }
      <div class="sri-form-row">
        ${
          papers.length === 0
            ? none
            : html`<select
                class="sri-select sri-plan-add"
                data-change="plan-attach"
                aria-label="Add one of your artifacts to read before the meeting"
              >
                <option value="">Add one of your artifacts…</option>
                ${join(
                  [
                    ...papers.filter((paper) =>
                      paperProjects(paper).includes(plan.projectId),
                    ),
                    ...papers.filter(
                      (paper) => !paperProjects(paper).includes(plan.projectId),
                    ),
                  ].map(
                    (paper) =>
                      html`<option value="${paper.id}">${paper.title}</option>`,
                  ),
                )}
              </select>`
        }
        <button class="sri-button sri-small" data-act="plan-upload">
          Add a file…
        </button>
      </div>
    </section>
    ${planCalendar(view, plan)}
    <div class="sri-form-row sri-detail-foot sri-plan-foot">
      <button
        class="sri-button"
        data-act="${plan.held ? "plan-unheld" : "plan-held"}"
        data-id="${plan.id}"
      >
        ${plan.held ? "Not held after all" : "Mark as held"}
      </button>
      ${
        plan.thread === ""
          ? html`<button
                class="sri-button"
                data-act="plan-post"
                data-id="${plan.id}"
                title="${
                  project?.channel === ""
                    ? "Give the project its Zulip channel first, with Edit on its page"
                    : "Posts this meeting, as it stands here, in the one thread of the project's Zulip channel that its meetings are posted in, under your name; a project that has none gets one, named Meetings"
                }"
              >
                Post in the project's meetings thread
              </button>
              ${
                project && project.meetings !== ""
                  ? html`<span class="sri-plan-thread"
                      >The meetings thread: ${reference(project.meetings)}</span
                    >`
                  : none
              }`
          : html`<span class="sri-plan-thread"
                >${
                  project &&
                  zulipTopic(plan.thread) === zulipTopic(project.meetings)
                    ? "In the meetings thread:"
                    : "Posted in its own thread:"
                }
                ${reference(plan.thread)}</span
              >
              <button
                class="sri-link"
                data-act="plan-post"
                data-id="${plan.id}"
                title="Posts this meeting as it stands now into the same thread"
              >
                Post it again as it stands now
              </button>`
      }
    </div>
  `;
}

// An artifact's own page, which says what it is before it is opened: its
// name, a description in the person's words, and what else is known about
// it. All of that is changed where it stands. The file itself is opened
// from here (see readingPanel). An answer's file is no artifact and has no
// such page.
function artifactPanel(view: View): Html {
  const paper = artifactsOf(view.library).find(
    (item) => item.id === view.reader?.id,
  );
  if (!paper) {
    return papersPanel(view);
  }

  const shown = sriViewable.some((extension) =>
    paper.fileName.toLowerCase().endsWith(extension),
  );
  const kind = (name: "own" | "context", title: string): Html =>
    html`<button
      class="sri-segment"
      data-act="paper-${name}"
      data-id="${paper.id}"
      aria-pressed="${paper.kind === name}"
      title="${title}"
    >
      ${sriPaperKinds[name]}
    </button>`;
  return html`
    <button class="sri-back" data-act="back">‹ Back</button>
    <div class="sri-head">
      <div class="sri-head-text sri-head-wide">
        <input
          class="sri-title sri-title-input"
          data-change="paper-title"
          data-id="${paper.id}"
          value="${paper.title}"
          maxlength="240"
          spellcheck="false"
          aria-label="Name"
          title="Click to rename"
        />
        <p class="sri-lede">
          ${[
            fileKind(paper.fileName),
            fileSize(paper.size),
            `added ${ago(paper.createdAt)}`,
            paper.openedAt === null
              ? "not opened yet"
              : `last opened ${ago(paper.openedAt)}`,
          ].join(" · ")}
        </p>
      </div>
      <div class="sri-head-actions">
        ${
          shown
            ? html`<button
                class="sri-button sri-primary"
                data-act="read-paper"
                data-id="${paper.id}"
                title="Show it here, inside the app"
              >
                Open
              </button>`
            : none
        }
        <button
          class="sri-button ${shown ? "" : "sri-primary"}"
          data-act="open-outside"
          data-id="${paper.id}"
        >
          Open in its default app
        </button>
        <button
          class="sri-button sri-danger"
          data-act="delete-paper"
          data-id="${paper.id}"
          data-confirm="Really remove?"
        >
          Remove
        </button>
      </div>
    </div>
    <section class="sri-section sri-section-first">
      <div class="sri-section-head">
        <h2 class="sri-heading">Description</h2>
        ${
          view.editingText
            ? html`<span class="sri-count">Saved when you leave the box</span>`
            : html`<button class="sri-link" data-act="edit-description">
                Edit
              </button>`
        }
      </div>
      ${
        view.editingText
          ? html`<textarea
              class="sri-textarea sri-notes"
              data-description="${paper.id}"
              rows="7"
              maxlength="5000"
              placeholder="What it is, what it shows, why you keep it."
              aria-label="Description of the artifact"
            ></textarea>`
          : html`<div
              class="sri-notes-view sri-description"
              data-act="edit-description"
              title="Click to edit"
            >
              ${
                paper.description === ""
                  ? html`<span class="sri-row-meta"
                      >No description yet. Click to say what it is, what it
                      shows and why you keep it.</span
                    >`
                  : linked(paper.description)
              }
            </div>`
      }
    </section>
    <section class="sri-section">
      <div class="sri-section-head">
        <h2 class="sri-heading">Details</h2>
      </div>
      <div class="sri-facts">
        <span class="sri-fact-name">Self-made or context</span>
        <div
          class="sri-segments"
          role="group"
          aria-label="Self-made or context"
        >
          ${kind("own", "Your own work")}
          ${kind("context", "Someone else's work that you keep as context")}
        </div>
        <label class="sri-fact-name" for="sri-paper-project">Project</label>
        <select
          class="sri-select"
          id="sri-paper-project"
          data-change="paper-project"
          data-id="${paper.id}"
        >
          <option value="">None</option>
          ${join(
            view.library.projects.map(
              (project) =>
                html`<option
                  value="${project.id}"
                  ${project.id === paper.projectId ? html`selected` : none}
                >
                  ${project.title}
                </option>`,
            ),
          )}
        </select>
        <span class="sri-fact-name">Also shared in</span>
        <div class="sri-paper-shares">
          ${join(
            paper.shares.map(
              (id) =>
                html`<span class="sri-tag"
                  >${projectName(view, id) ?? "A project"}
                  <button
                    class="sri-link sri-danger"
                    data-act="paper-unshare"
                    data-id="${id}"
                    title="Take it out of this project"
                    aria-label="Take it out of ${projectName(view, id) ?? "this project"}"
                  >
                    ×
                  </button></span
                >`,
            ),
          )}
          <select
            class="sri-select"
            data-change="paper-share"
            data-id="${paper.id}"
            aria-label="Share it in another project as well"
          >
            <option value="">Share in another project…</option>
            ${join(
              view.library.projects
                .filter((project) => !paperProjects(paper).includes(project.id))
                .map(
                  (project) =>
                    html`<option value="${project.id}">
                      ${project.title}
                    </option>`,
                ),
            )}
          </select>
          <p class="sri-row-meta">
            ${
              paperProjects(paper).length === 0
                ? "In no project, it is on this computer alone."
                : paper.here
                  ? "Everyone in a project it is in can open it: its file is kept on Iliad's server for them, once, however many projects share it."
                  : "Shared with you through its project. Its file is on Iliad's server, and is fetched to this computer when you open it."
            }
          </p>
        </div>
        <label class="sri-fact-name" for="sri-paper-tags">Tags</label>
        <input
          class="sri-input"
          id="sri-paper-tags"
          data-change="paper-tags"
          data-id="${paper.id}"
          value="${paper.tags.join(", ")}"
          placeholder="alignment, to read"
          spellcheck="false"
        />
      </div>
    </section>
  `;
}

// A file shown inside the app, in a web view of its own that shares nothing
// with the Zulip side: an artifact, opened from its page, or an answer's
// file, opened from the question's. Back leads to where it was opened.
function readingPanel(view: View): Html {
  const paper = view.library.papers.find((item) => item.id === view.reader?.id);
  const url = view.reader?.url ?? null;
  if (!paper || url === null) {
    return artifactPanel(view);
  }

  return html`
    <div class="sri-reader-bar">
      <button class="sri-back" data-act="back">‹ Back</button>
      <strong class="sri-reader-title">${paper.title}</strong>
      <button class="sri-link" data-act="open-outside" data-id="${paper.id}">
        Open in its default app
      </button>
    </div>
    <webview
      class="sri-reader"
      src="${url}"
      partition="sri-reader"
      plugins
    ></webview>
  `;
}

// ---------------------------------------------------------------- meetings
// Meetings are fetched from Google Meet and prepared by the app itself (see
// app/main/sri-meetings.ts). These panels list them, say which are research
// meetings, let the notes be edited where they are read, show what was
// said, and for a research meeting take it through what is censored,
// approval and saving.

// Where a meeting stands, in words.
const meetingStatus = new Map([
  ["prepared", "Ready to review"],
  ["reviewing", "In review"],
  ["preparing", "Being prepared"],
  ["preparation_failed", "Could not be prepared"],
  ["fetched", "Not prepared"],
  ["published", "Saved"],
  ["done", "Done"],
  ["skipped", "Skipped"],
]);
const closedMeetings = new Set(["published", "done", "skipped"]);

export function isWaiting(meeting: SriMeeting): boolean {
  return !closedMeetings.has(meeting.status);
}

function meetingMeta(meeting: SriMeeting): string {
  const date = new Date(meeting.start);
  return [
    Number.isNaN(date.getTime())
      ? undefined
      : date.toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
    meeting.participants.join(", "),
    meetingStatus.get(meeting.status) ?? "Needs attention",
  ]
    .filter(Boolean)
    .join(" · ");
}

// Research or private, and whether that is still only the model's proposal.
function kindChip(meeting: SriMeeting): Html {
  const {value, by} = meeting.research;
  if (value === null) {
    return none;
  }

  return html`<span
    class="sri-meeting-kind"
    data-kind="${value ? "research" : "private"}"
    >${value ? "Research" : "Private"}${by === "model" ? " · suggested" : ""}</span
  >`;
}

// Before there are meetings to list: still reading them, or unable to.
function meetingsSetup(inbox: SriMeetings | undefined): Html {
  const head = html`<div class="sri-head">
    <h1 class="sri-title">Meetings</h1>
  </div>`;
  if (inbox?.state !== "error") {
    return html`${head}
      <p class="sri-empty">Reading your meetings…</p>`;
  }

  return html`${head}
    <p class="sri-empty">The meetings on this computer could not be read.</p>
    <p class="sri-problem">${inbox.message}</p>
    <div class="sri-quick">
      <button class="sri-button sri-primary" data-act="meetings" data-id="list">
        Try again
      </button>
    </div>`;
}

type Inbox = Extract<SriMeetings, {state: "ready"}>;

// Signing in to Google, where nobody is signed in: one button. The same
// sign-in serves the calendar (planned meetings are put there and people
// invited) and the meetings with a transcript. Where this copy of the app
// does not carry the file that describes it to Google, the button asks for
// that file first, once.
function googleSignIn(
  view: View,
  client: "own" | "built-in" | "missing",
): Html {
  const busy = view.meetingBusy;
  return html`<div class="sri-google-sign-in">
    <button
      class="sri-button sri-primary"
      data-act="google-sign-in"
      ${busy === "" ? "" : "disabled"}
    >
      ${
        busy === "sign-in"
          ? "Waiting for the sign-in in your browser…"
          : "Sign in with Google"
      }
    </button>
    ${
      busy === "sign-in"
        ? html`<p class="sri-row-meta sri-google-waiting">
            Lost the page, or it opened in the wrong browser?
            <button class="sri-link" data-act="google-waiting" data-id="again">
              Open it again
            </button>
            ·
            <button class="sri-link" data-act="google-waiting" data-id="copy">
              Copy its link
            </button>
            to paste where you want it ·
            <button class="sri-link" data-act="google-waiting" data-id="cancel">
              Give up
            </button>
          </p>`
        : none
    }
    ${
      client === "missing"
        ? html`<p class="sri-row-meta sri-google-client">
            This copy of the app does not carry Iliad's Google client, so the
            button first asks for the file google-client.json, once. Garrett or
            a colleague who has meetings set up has it.
          </p>`
        : none
    }
  </div>`;
}

// What stands on the Meetings page until someone is signed in to Google,
// and, apart from that, what Codex still needs before notes are written.
function meetingsSteps(view: View, inbox: Inbox): Html {
  const busy = view.meetingBusy;
  const {setup, connected} = inbox;
  return html`${
    connected
      ? none
      : html`<section class="sri-section sri-setup">
          <div class="sri-section-head">
            <h2 class="sri-heading">Google</h2>
          </div>
          <p class="sri-setup-lede">
            One sign-in is all it takes. With it the app puts the meetings you
            plan here in your Google Calendar and invites the people, and
            fetches the transcripts of your Google Meet meetings so that notes
            can be written from them. Google opens in your browser.
          </p>
          ${
            inbox.problem === ""
              ? none
              : html`<p class="sri-problem">${inbox.problem}</p>`
          }
          ${googleSignIn(view, setup.client)}
        </section>`
  }
  ${
    setup.codex === "ready"
      ? none
      : html`<section class="sri-section sri-codex-note">
          <div class="sri-section-head">
            <h2 class="sri-heading">Notes from transcripts</h2>
          </div>
          <p class="sri-setup-lede">
            ${
              setup.codex === "signed-out"
                ? html`Codex, which writes the notes of a meeting from its
                    transcript on this computer, is installed but not signed in.
                    Run <code>codex login</code> in a terminal.`
                : html`The notes of a meeting are written from its transcript by
                    Codex, on this computer, and Codex is not installed here:
                    for example <code>npm install -g @openai/codex</code> in a
                    terminal, then <code>codex login</code>.`
            }
            The calendar and planned meetings do not need it.
            <button
              class="sri-link"
              data-act="meetings"
              data-id="codex"
              ${busy === "" ? "" : "disabled"}
            >
              ${busy === "codex" ? "Checking…" : "Check again"}
            </button>
            ·
            <button class="sri-link" data-act="meetings" data-id="codex-page">
              Codex's page
            </button>
          </p>
        </section>`
  }`;
}

// Whether new meetings arrive: Google connected or not, and what went
// wrong the last time it was asked.
function googleLine(
  view: View,
  connected: boolean,
  problem: string,
  account = "",
  calendar = true,
): Html {
  const busy = view.meetingBusy;
  return html`
    ${problem === "" ? none : html`<p class="sri-problem">${problem}</p>`}
    ${
      connected && !calendar
        ? html`<p class="sri-problem sri-calendar-missing">
            This sign-in to Google does not include your calendar (it is from
            before the app asked for it, or the box for the calendar was left
            unticked on Google's page), so planned meetings cannot be put there
            or linked to its events yet.
            <button class="sri-button sri-small" data-act="google-sign-in">
              Allow the calendar too
            </button>
            Google asks once more, with the calendar included; you stay signed
            in, and what else uses this sign-in keeps working.
          </p>`
        : none
    }
    <p class="sri-detail-foot sri-row-meta">
      ${
        connected
          ? html`Signed in to Google${account === "" ? "" : ` as ${account}`}:
              planned meetings go into its calendar, and new transcripts are
              fetched and prepared while this app is open ·
              <button
                class="sri-link"
                data-act="meetings"
                data-id="check"
                ${busy === "" ? "" : "disabled"}
              >
                ${busy === "check" ? "Looking…" : "Look now"}
              </button>
              ·
              <button
                class="sri-link"
                data-act="meetings"
                data-id="disconnect"
                data-confirm="Sign out of Google?"
              >
                Sign out
              </button>`
          : none
      }
    </p>
  `;
}

// A line with the words searched for marked in it.
function marked(line: string, query: string): Html {
  const lower = line.toLowerCase();
  const words = [
    ...new Set(
      query
        .toLowerCase()
        .split(/\s+/v)
        .filter((word) => word !== ""),
    ),
  ];
  if (lower.length !== line.length || words.length === 0) {
    return html`${line}`;
  }

  const pieces: Html[] = [];
  let at = 0;
  while (at < line.length) {
    let next = -1;
    let length = 0;
    for (const word of words) {
      const found = lower.indexOf(word, at);
      if (
        found !== -1 &&
        (next === -1 ||
          found < next ||
          (found === next && word.length > length))
      ) {
        next = found;
        length = word.length;
      }
    }

    if (next === -1) {
      pieces.push(html`${line.slice(at)}`);
      break;
    }

    pieces.push(
      html`${line.slice(at, next)}<mark class="sri-hit-mark"
          >${line.slice(next, next + length)}</mark
        >`,
    );
    at = next + length;
  }

  return join(pieces);
}

// Where a meeting's words were found, shortly: "Notes 3 · Transcript 12".
function foundIn(counts: SriMeetingHit["counts"]): string {
  const sides: Array<[string, number]> = [
    ["Brief", counts.brief],
    ["Notes", counts.notes],
    ["Transcript", counts.transcript],
  ];
  return sides
    .filter(([, count]) => count > 0)
    .map(([side, count]) => `${side} ${count}`)
    .join(" · ");
}

// A meeting in the list; one found by a search with where its words are.
function meetingRow(meeting: SriMeeting, hit?: SriMeetingHit): Html {
  return html`<li class="sri-row">
    <button
      class="sri-row-main"
      data-act="show-meeting"
      data-id="${meeting.id}"
    >
      <span class="sri-row-title">${meeting.title}</span>
      <span class="sri-entry-meta">
        <span class="sri-row-meta">${meetingMeta(meeting)}</span>
        ${kindChip(meeting)}
        ${
          hit === undefined
            ? none
            : html`<span class="sri-row-meta sri-hit-where"
                >${foundIn(hit.counts)}</span
              >`
        }
      </span>
      ${
        hit === undefined || hit.line === ""
          ? none
          : html`<span class="sri-hit">${marked(hit.line, hit.find)}</span>`
      }
    </button>
    ${
      meeting.research.value === null && meeting.status !== "preparing"
        ? html`<span class="sri-row-actions">
            <span class="sri-row-meta">Research?</span>
            <button
              class="sri-link"
              data-act="meeting-research"
              data-id="${meeting.id}"
            >
              Yes
            </button>
            <button
              class="sri-link"
              data-act="meeting-private"
              data-id="${meeting.id}"
            >
              No
            </button>
          </span>`
        : none
    }
  </li>`;
}

// The meetings found by a search, or why there are none yet.
function meetingHits(view: View, meetings: SriMeeting[], query: string): Html {
  const hits = view.meetingHits;
  if (hits === undefined) {
    return html`<p class="sri-empty">Searching…</p>`;
  }

  const rows = hits.flatMap((hit) => {
    const meeting = meetings.find((one) => one.id === hit.id);
    return meeting === undefined ? [] : [meetingRow(meeting, hit)];
  });
  return rows.length === 0
    ? html`<p class="sri-empty">No meeting mentions “${query}”.</p>`
    : html`<p class="sri-row-meta sri-hits-count">
          ${rows.length === 1 ? "1 meeting mentions" : `${rows.length} meetings mention`}
          “${query}”
        </p>
        <ul class="sri-rows">
          ${join(rows)}
        </ul>`;
}

function meetingsPanel(view: View): Html {
  const inbox = view.meetings;
  if (inbox?.state !== "ready") {
    return html`${meetingsSetup(inbox)}${aheadSection(view)}${pastSection(view)}`;
  }

  const ready = inbox.connected && inbox.setup.codex === "ready";
  const query = view.meetingQuery.trim();
  const waiting = inbox.meetings.filter((meeting) => isWaiting(meeting));
  const shown = view.meetingFilter === "waiting" ? waiting : inbox.meetings;
  const segment = (name: View["meetingFilter"], label: string, count: number) =>
    html`<button
      class="sri-segment"
      data-act="meeting-filter"
      data-id="${name}"
      aria-pressed="${query === "" && view.meetingFilter === name}"
    >
      ${label} <span class="sri-segment-count">${count}</span>
    </button>`;
  return html`
    <div class="sri-head">
      <div class="sri-head-text">
        <h1 class="sri-title">Meetings</h1>
        <p class="sri-lede">
          What is planned and coming up, and the meetings that were held: a
          research meeting's notes are censored before they are saved or added
          to SRI; any other meeting stays as your private notes.
        </p>
      </div>
      <div class="sri-head-actions">
        <input
          class="sri-input sri-meeting-search"
          type="search"
          data-search
          placeholder="Search meetings"
          aria-label="Search meetings"
          title="Finds the meetings that mention every word: in the title, among who was there, in the brief, the notes or the transcript"
          autocomplete="off"
          spellcheck="false"
        />
        <div class="sri-segments" role="group" aria-label="Show meetings">
          ${segment("waiting", "To do", waiting.length)}
          ${segment("all", "All", inbox.meetings.length)}
        </div>
      </div>
    </div>
    ${aheadSection(view)} ${ready ? none : meetingsSteps(view, inbox)}
    ${
      !ready && inbox.meetings.length === 0
        ? none
        : html`<div class="sri-section-head sri-held-head">
            <h2 class="sri-heading">Held, with a transcript</h2>
          </div>`
    }
    ${
      query === ""
        ? shown.length === 0
          ? !ready && inbox.meetings.length === 0
            ? none
            : html`<p class="sri-empty">
                ${
                  inbox.meetings.length === 0
                    ? "No meetings yet. A meeting arrives here a few minutes after it ends, if Google Meet made a transcript of it, and stays on this computer."
                    : "Nothing left to do. Every meeting is saved, done or skipped."
                }
              </p>`
          : html`<ul class="sri-rows">
              ${join(shown.map((meeting) => meetingRow(meeting)))}
            </ul>`
        : meetingHits(view, inbox.meetings, query)
    }
    ${
      ready || inbox.connected
        ? googleLine(
            view,
            inbox.connected,
            inbox.connected ? inbox.problem : "",
            inbox.account,
            inbox.calendar !== false,
          )
        : none
    }
    ${pastSection(view)}
  `;
}

// A summary is Markdown, shown with its headings, bold words and tables set
// as such and everything else as written. It is edited where it is shown,
// so what is shown must be readable back into the same Markdown. Every line
// is one piece of the page that remembers the marks it began with ("## ",
// "> "); a table is one piece whose rows remember the line they came from,
// so a row nobody touched is written back exactly as it was; and bold words
// are the only thing inside a line or a cell that is not plain text. The
// pieces are spans, since the whitespace in them is part of the text.

// The cells of one row of a Markdown table, or undefined if the line is not
// such a row. A bar written as "\|" is part of a cell.
export function tableCells(line: string): string[] | undefined {
  const row = line.trim();
  if (!row.startsWith("|") || row.length < 2) {
    return undefined;
  }

  return row
    .slice(
      1,
      row.endsWith("|") && !row.endsWith(String.raw`\|`) ? -1 : undefined,
    )
    .split(/(?<!\\)\|/v)
    .map((cell) => cell.trim().replaceAll(String.raw`\|`, "|"));
}

// The line under a table's first row: bars, dashes and colons only.
const tableRule = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/v;

function boldWords(line: string): Html {
  return join(
    line
      .split(/(?<bold>\*\*[^*]+\*\*)/v)
      .map((part) =>
        /^\*\*[^*]+\*\*$/v.test(part)
          ? html`<strong>${part.slice(2, -2)}</strong>`
          : html`${part}`,
      ),
  );
}

function tableRow(line: string, head: boolean): Html {
  return html`<span
    class="sri-md-row${head ? " sri-md-head" : ""}"
    data-source="${line}"
    >${join(
      (tableCells(line) ?? []).map(
        (cell) =>
          html`<span class="sri-md-cell"
            >${cell === "" ? html`<br />` : boldWords(cell)}</span
          >`,
      ),
    )}</span
  >`;
}

function summaryLine(line: string): Html {
  const quote = /^> ?/v.exec(line)?.[0] ?? "";
  const rest = line.slice(quote.length);
  const heading = /^(?<marks>#{1,4})\s+(?<title>\S.*)$/v.exec(rest)?.groups;
  if (heading) {
    // A heading carries the mark that folds what is under it (see
    // foldSections). The mark holds no text, so it is not read back.
    return html`<span
      class="sri-md-heading"
      data-marks="${quote}${heading.marks} "
      ><span
        class="sri-md-fold"
        contenteditable="false"
        data-fold
        title="Fold or unfold this part"
      ></span
      >${boldWords(heading.title!)}</span
    >`;
  }

  // What the notes say about themselves (that they are a draft, that a
  // model wrote them) is set small, so that the notes begin with the notes.
  const label = [
    "**Draft — awaiting ",
    "AI-written ",
    "Local copy; not for publication",
  ].some((start) => rest.startsWith(start));
  const bullet = /^\s*[*\-] /v.test(rest);
  return html`<span
    class="sri-md-line${label ? " sri-md-label" : ""}${bullet ? " sri-md-bullet" : ""}"
    data-marks="${quote}"
    >${rest.trim() === "" ? html`<br />` : boldWords(rest)}</span
  >`;
}

function summaryText(text: string): Html {
  const lines = text.trim().split("\n");
  const pieces: Html[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const rule = lines[index + 1];
    // A table is a row, a rule under it, and the rows that follow.
    if (rule !== undefined && tableRule.test(rule) && tableCells(line)) {
      let end = index + 2;
      while (end < lines.length && tableCells(lines[end]!)) {
        end += 1;
      }

      pieces.push(
        html`<span class="sri-md-table" data-rule="${rule}"
          >${tableRow(line, true)}${join(
            lines.slice(index + 2, end).map((row) => tableRow(row, false)),
          )}</span
        >`,
      );
      index = end;
    } else {
      pieces.push(summaryLine(line));
      index += 1;
    }
  }

  return join(pieces);
}

// The text of a piece of the page, with bold words marked as in Markdown.
function writtenWords(node: Node): string {
  if (node.nodeName === "BR") {
    return "\n";
  }

  if (node.childNodes.length === 0) {
    return node.textContent ?? "";
  }

  const inner = [...node.childNodes]
    .map((child) => writtenWords(child))
    .join("");
  return (node.nodeName === "STRONG" || node.nodeName === "B") &&
    inner.trim() !== ""
    ? `**${inner}**`
    : inner;
}

// A table as Markdown. A row whose cells are as they came is written as it
// came; a changed or new row is written plainly; a new row left empty is
// not written at all.
function writtenTable(table: HTMLElement): string {
  const lines: string[] = [];
  for (const [index, row] of [...table.children].entries()) {
    const cells = [...row.children].map((cell) =>
      writtenWords(cell).replaceAll(/\s+/gv, " ").trim(),
    );
    const source = row instanceof HTMLElement ? row.dataset.source : undefined;
    const before = source === undefined ? undefined : tableCells(source);
    if (
      source !== undefined &&
      before?.length === cells.length &&
      before.every((cell, at) => cell.replaceAll(/\s+/gv, " ") === cells[at])
    ) {
      lines.push(source);
    } else if (cells.some((cell) => cell !== "")) {
      lines.push(
        `| ${cells.map((cell) => cell.replaceAll("|", String.raw`\|`)).join(" | ")} |`,
      );
    }

    if (index === 0) {
      lines.push(table.dataset.rule ?? "");
    }
  }

  return lines.join("\n");
}

// The Markdown of a summary as it now stands on the page, after typing.
export function summaryMarkdown(shown: Element): string {
  return (
    [...shown.childNodes]
      .map((piece) => {
        if (
          piece instanceof HTMLElement &&
          piece.classList.contains("sri-md-table")
        ) {
          return writtenTable(piece);
        }

        // A line break that only holds an empty line open is not text.
        const text = writtenWords(piece).replace(
          piece.lastChild?.nodeName === "BR" ? /\n$/v : /$^/v,
          "",
        );
        const marks =
          piece instanceof HTMLElement ? (piece.dataset.marks ?? "") : "";
        return marks + text;
      })
      .join("\n")
      .replaceAll(" ", " ")
      // However it was typed, one empty line separates as well as several.
      .replaceAll(/\n{3,}/gv, "\n\n")
      .trim()
  );
}

// A part of a meeting's notes as it stands on the page: a heading and the
// lines under it, up to the next heading. The first heading is the title
// if the headings after it are of a lower rank.
export type NotesPart = {
  heading: HTMLElement;
  title: string;
  isTitle: boolean;
  lines: HTMLElement[];
};

// A line that only labels something: "- Date: 4 Dec 2026".
const labelled = /^(?:- )?[^:]{1,30}: /v;

// Whether a part of the notes starts folded. The lines under the title do
// if they only say what the page says already (the date, who was there);
// so does the long tail of a meeting, its open questions and its
// discussion. What the person chose for a part goes before this (sri.ts).
export function foldedAtFirst(part: NotesPart): boolean {
  if (!part.isTitle) {
    return /^(?:open questions|discussion)\b/iv.test(part.title.trim());
  }

  const written = part.lines.filter(
    (line) => (line.textContent ?? "").trim() !== "",
  );
  return (
    written.length > 0 &&
    written.every(
      (line) =>
        line.classList.contains("sri-md-label") ||
        labelled.test((line.textContent ?? "").trim()),
    )
  );
}

// Folds the notes where they stand: for every heading, `folded` says
// whether the lines under it are put out of sight. Nothing is taken out of
// the page, so what is read back from it (summaryMarkdown) is the same
// folded or not. A heading is told how many lines it has under it, which
// it shows while they are out of sight. This is done again whenever the
// notes are drawn or a part is folded, not while they are typed into.
export function foldSections(
  shown: Element,
  folded: (part: NotesPart) => boolean,
): void {
  const pieces = [...shown.children].filter(
    (piece): piece is HTMLElement => piece instanceof HTMLElement,
  );
  const rank = (heading: HTMLElement): number =>
    (heading.dataset.marks ?? "").replace(/^> ?/v, "").trim().length;
  const headings = pieces.filter((piece) =>
    piece.classList.contains("sri-md-heading"),
  );
  const [first, ...others] = headings;
  const title =
    first !== undefined &&
    rank(first) === 1 &&
    others.some((heading) => rank(heading) > 1)
      ? first
      : undefined;
  const parts: NotesPart[] = [];
  for (const piece of pieces) {
    if (piece.classList.contains("sri-md-heading")) {
      parts.push({
        heading: piece,
        title: piece.textContent ?? "",
        isTitle: piece === title,
        lines: [],
      });
    } else {
      parts.at(-1)?.lines.push(piece);
    }
  }

  for (const part of parts) {
    let count = 0;
    for (const line of part.lines) {
      if (line.classList.contains("sri-md-table")) {
        count += Math.max(0, line.children.length - 1);
      } else if ((line.textContent ?? "").trim() !== "") {
        count += 1;
      }
    }

    const fold = count > 0 && folded(part);
    part.heading.dataset.count = String(count);
    part.heading.dataset.folded = String(fold);
    part.heading.dataset.part = part.isTitle ? "title" : "section";
    for (const [index, line] of part.lines.entries()) {
      line.classList.toggle("sri-md-folded", fold);
      // The empty line Markdown has under a heading takes no room.
      line.classList.toggle(
        "sri-md-gap",
        index === 0 && (line.textContent ?? "").trim() === "",
      );
    }
  }
}

// ------------------------------------------------------------------ brief
// A meeting opens on its notes in brief: what the meeting came to, at a
// glance. The brief is written by the model, from the notes, in a few
// words a point (writtenBrief). Until it is there, the notes themselves
// are shown cut down (briefParts): every point one line, cut off where the
// line ends and shown whole when clicked, the long tail (open questions,
// discussion) only a heading and a count until it is opened. Either way
// what the notes say about themselves, their title and the date are left
// out, since the page has them, and nothing is typed into here: the notes
// in full are the next side of the page.

// A point of the notes: its words, or for a row of a table its cells.
type BriefPoint = {text: string; cells?: string[]; nested: boolean};
type BriefPart = {title: string; prose: boolean; points: BriefPoint[]};

const briefLabels = [
  "**Draft — awaiting ",
  "AI-written ",
  "Local copy; not for publication",
];

// The parts of a meeting's notes and the points of each, read out of their
// Markdown. The title is left out, and so are the lines under it that only
// label something (the date, who was there); what else stands there, and
// notes without parts, are a part without a name.
export function briefParts(text: string): BriefPart[] {
  const lines = text
    .trim()
    .split("\n")
    .map((line) => line.replace(/^> ?/v, ""));
  const headed = lines.some((line) => /^#{2,4}\s+\S/v.test(line));
  const label = /^(?:\*\*[^*]{1,30}\*\*:?|[^*:]{1,30}:) /v;
  const parts: BriefPart[] = [];
  let part: BriefPart | undefined;
  let titled = false; // Under the title, until the first part
  const points = (): BriefPoint[] => {
    if (!part) {
      part = {title: "", prose: false, points: []};
      parts.push(part);
    }

    return part.points;
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const heading = /^(?<marks>#{1,4})\s+(?<title>\S.*)$/v.exec(line)?.groups;
    const next = lines[index + 1];
    if (heading) {
      if (headed && heading.marks === "#") {
        titled = true;
        part = undefined;
      } else {
        titled = false;
        const title = heading.title!.replaceAll("**", "").trim();
        part = {
          title,
          prose: /^(?:in short|summary|tl;?dr)\b/iv.test(title),
          points: [],
        };
        parts.push(part);
      }

      index += 1;
    } else if (next !== undefined && tableRule.test(next) && tableCells(line)) {
      // A table: every row under its first is a point.
      index += 2;
      while (index < lines.length && tableCells(lines[index]!)) {
        const cells = tableCells(lines[index]!)!;
        if (cells.some((cell) => cell !== "")) {
          points().push({text: cells.join(" "), cells, nested: false});
        }

        index += 1;
      }
    } else {
      const bullet = /^(?<indent>\s*)[*\-] (?<words>.*)$/v.exec(line)?.groups;
      const words = (bullet?.words ?? line).trim();
      if (
        words !== "" &&
        briefLabels.every((start) => !words.startsWith(start)) &&
        !(titled && label.test(words))
      ) {
        points().push({
          text: words,
          nested: (bullet?.indent ?? "").length >= 2,
        });
      }

      index += 1;
    }
  }

  return parts.filter((one) => one.points.length > 0);
}

function briefPoint(point: BriefPoint, prose: boolean): Html {
  if (prose) {
    return html`<li class="sri-brief-prose">${boldWords(point.text)}</li>`;
  }

  if (point.cells && point.cells.length >= 2) {
    // A row of a table: who, what, and when if the table says.
    const [who, ...rest] = point.cells;
    const when = rest.length >= 2 ? rest.at(-1)! : "";
    const what = (rest.length >= 2 ? rest.slice(0, -1) : rest).join(" · ");
    return html`<li
      class="sri-brief-point sri-brief-row"
      data-clamp
      title="${point.cells.filter(Boolean).join(" · ")}"
    >
      <span class="sri-brief-who">${boldWords(who!)}</span
      ><span class="sri-brief-what">${boldWords(what)}</span
      ><span class="sri-brief-when">${boldWords(when)}</span>
    </li>`;
  }

  return html`<li
    class="sri-brief-point${point.nested ? " sri-brief-nested" : ""}"
    data-clamp
    title="${point.text.replaceAll("**", "")}"
  >
    <span class="sri-brief-what">${boldWords(point.text)}</span>
  </li>`;
}

// The brief the model wrote of the notes (see SriBrief): what the meeting
// came to, then its points in a few words each, a discussion point as what
// it is about and what was said. Every piece of it is typed into where it
// stands; what stands on the page is read back by readBrief. The mark at
// the end of a point shows the point of the notes it was taken from, in
// full, under it.
function writtenBrief(notes: SriMeetingNotes, brief: SriBrief): Html {
  const parts = briefParts(notes.summary);
  const whole = (title: RegExp, from: number): string => {
    const point = parts.find((part) => title.test(part.title))?.points[
      from - 1
    ];
    return (
      point?.cells?.filter(Boolean).join(" · ") ??
      point?.text ??
      ""
    ).replaceAll("**", "");
  };

  // A piece that is typed into: which of the item's things it is.
  const typed = (kind: string, field: string, words: string): Html =>
    html`<span
      class="sri-brief-${kind}"
      data-field="${field}"
      contenteditable="plaintext-only"
      spellcheck="true"
      role="textbox"
      >${words}</span
    >`;
  // A point: its pieces, the mark that shows the point of the notes it was
  // taken from, and the mark that takes it away.
  const line = (from: number, cells: Html, full: string): Html =>
    html`<li class="sri-brief-point" data-from="${from}">
      ${cells}${
        full === ""
          ? none
          : html`<button
              class="sri-brief-more"
              data-more
              title="The point of the notes this is taken from"
              aria-label="Show the point of the notes this is taken from"
            >
              ⋯
            </button>`
      }<button
        class="sri-brief-drop"
        data-drop
        title="Remove this point"
        aria-label="Remove this point"
      >
        ×</button
      >${full === "" ? none : html`<span class="sri-brief-full">${full}</span>`}
    </li>`;
  // The pieces of a point of each kind.
  const stated = (text: string): Html => typed("what", "text", text);
  const owed = (owner: string, task: string, due: string): Html =>
    html`${typed("who", "owner", owner)}${typed("what", "task", task)}${typed(
      "when",
      "due",
      due,
    )}`;
  const talked = (topic: string, gist: string): Html =>
    html`${typed("topic", "topic", topic)}${typed("what", "gist", gist)}`;
  // A part whose points stand alone on their lines has them numbered.
  const numbered = new Set(["decisions", "questions"]);
  // Every part is on the page: one without points is not shown until a
  // point is added to it. With each comes a point without words, which
  // new points are made of. "Add" at the end of the heading adds one.
  const part = (
    name: string,
    title: string,
    lines: Html[],
    blank: Html,
  ): Html =>
    html`<section
      class="sri-brief-part${lines.length === 0 ? " sri-brief-none" : ""}"
      data-part="${name}"
    >
      <h3 class="sri-brief-heading">
        ${title}
        <span class="sri-brief-count">${lines.length}</span>
        <button class="sri-brief-add" data-add title="Add a point here">
          Add
        </button>
      </h3>
      <ul
        class="sri-brief-points${numbered.has(name) ? " sri-brief-numbered" : ""}"
      >
        ${join(lines)}
      </ul>
      <template>${line(0, blank, "")}</template>
    </section>`;
  // The parts that have no point yet are named under the brief.
  const missing = [
    {name: "decisions", label: "Decision", points: brief.decisions},
    {name: "actions", label: "Action item", points: brief.actions},
    {name: "questions", label: "Open question", points: brief.questions},
    {name: "discussion", label: "Discussion point", points: brief.discussion},
  ].filter((one) => one.points.length === 0);
  return html`<div class="sri-brief sri-brief-terse" data-brief="${notes.id}">
    <span
      class="sri-brief-gist"
      data-field="inShort"
      contenteditable="plaintext-only"
      spellcheck="true"
      role="textbox"
      aria-label="What the meeting came to"
      >${brief.inShort}</span
    >
    ${part(
      "decisions",
      "Decisions",
      brief.decisions.map((one) =>
        line(one.from, stated(one.text), whole(/^decisions\b/iv, one.from)),
      ),
      stated(""),
    )}
    ${part(
      "actions",
      "Action items",
      brief.actions.map((one) =>
        line(
          one.from,
          owed(one.owner, one.task, one.due),
          whole(/^action items\b/iv, one.from),
        ),
      ),
      owed("", "", ""),
    )}
    ${part(
      "questions",
      "Open questions",
      brief.questions.map((one) =>
        line(
          one.from,
          stated(one.text),
          whole(/^open questions\b/iv, one.from),
        ),
      ),
      stated(""),
    )}
    ${part(
      "discussion",
      "Discussion",
      brief.discussion.map((one) =>
        line(
          one.from,
          talked(one.topic, one.gist),
          whole(/^discussion\b/iv, one.from),
        ),
      ),
      talked("", ""),
    )}
    ${
      missing.length === 0
        ? none
        : html`<p class="sri-brief-adds">
            Add
            ${join(
              missing.map(
                (one) =>
                  html`<button class="sri-brief-add" data-add="${one.name}">
                    ${one.label}
                  </button>`,
              ),
            )}
          </p>`
    }
  </div>`;
}

// The brief as it now stands on the page, after typing: every piece on one
// line, and without the points that were emptied.
export function readBrief(shown: Element): SriBrief {
  const said = (piece: Element | null): string =>
    (piece?.textContent ?? "").split(/\s+/v).filter(Boolean).join(" ");
  const named = (
    within: Element,
    key: "part" | "field",
    name: string,
  ): HTMLElement | null =>
    [...within.children].find(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.dataset[key] === name,
    ) ?? null;
  const rows = (part: string): HTMLElement[] => [
    ...(named(shown, "part", part)?.querySelectorAll<HTMLElement>(
      ":scope .sri-brief-point",
    ) ?? []),
  ];
  const piece = (row: Element, field: string): string =>
    said(named(row, "field", field));
  const from = (row: HTMLElement): number => {
    const point = Number(row.dataset.from);
    return Number.isSafeInteger(point) && point > 0 ? point : 0;
  };

  return {
    inShort: said(named(shown, "field", "inShort")),
    decisions: rows("decisions")
      .map((row) => ({text: piece(row, "text"), from: from(row)}))
      .filter((one) => one.text !== ""),
    actions: rows("actions")
      .map((row) => ({
        owner: piece(row, "owner"),
        task: piece(row, "task"),
        due: piece(row, "due"),
        from: from(row),
      }))
      .filter((one) => one.task !== ""),
    questions: rows("questions")
      .map((row) => ({text: piece(row, "text"), from: from(row)}))
      .filter((one) => one.text !== ""),
    discussion: rows("discussion")
      .map((row) => ({
        topic: piece(row, "topic"),
        gist: piece(row, "gist"),
        from: from(row),
      }))
      .filter((one) => one.topic !== "" || one.gist !== ""),
  };
}

// What stands under a brief about the brief itself: that a shorter one is
// being written, or can be; that the one shown is of earlier notes; that a
// person changed it, so that it is theirs until they ask for another.
function briefNote(notes: SriMeetingNotes): Html {
  const again = (words: string, sure = ""): Html =>
    html`<button
      class="sri-link"
      data-act="meeting-brief"
      ${sure === "" ? none : html`data-confirm="${sure}"`}
    >
      ${words}
    </button>`;
  if (notes.brief === null) {
    return html`<p class="sri-row-meta sri-brief-note">
      ${
        notes.briefing
          ? "A shorter brief is being written. Until it is here: the notes, a line a point."
          : again("Write a shorter brief")
      }
    </p>`;
  }

  if (notes.briefing) {
    return html`<p class="sri-row-meta sri-brief-note">Being written anew.</p>`;
  }

  if (notes.briefEdited) {
    return html`<p class="sri-row-meta sri-brief-note">
      ${
        notes.briefStale
          ? "You changed this brief, and the notes have changed since"
          : "You changed this brief"
      }
      · ${again("Have it written anew", "Your changes go. Write it anew?")}
    </p>`;
  }

  if (!notes.briefStale) {
    return none;
  }

  return html`<p class="sri-row-meta sri-brief-note">
    Written from an earlier version of the notes · ${again("Write it anew")}
  </p>`;
}

function briefBody(view: View, meeting: SriMeeting): Html {
  const notes = view.meetingNotes;
  if (notes === undefined) {
    return html`<p class="sri-row-meta">Reading the notes…</p>`;
  }

  const parts = briefParts(view.meetingTyped ?? notes.summary);
  if (parts.length === 0) {
    return html`<p class="sri-row-meta">
      ${
        meeting.status === "preparing"
          ? "The model is reading the transcript and writing the notes. That takes a few minutes; they appear here by themselves."
          : "No notes yet."
      }
    </p>`;
  }

  if (notes.brief !== null && view.meetingTyped === undefined) {
    return html`${writtenBrief(notes, notes.brief)} ${briefNote(notes)}`;
  }

  return html`${briefNote(notes)}
    <div class="sri-brief">
      ${join(
        parts.map((part) => {
          const list = html`<ul class="sri-brief-points">
            ${join(part.points.map((point) => briefPoint(point, part.prose)))}
          </ul>`;
          // The long tail of a meeting is a heading and a count until opened.
          if (/^(?:open questions|discussion)\b/iv.test(part.title)) {
            const name = `brief ${notes.id} ${part.title.toLowerCase()}`;
            return html`<details
              class="sri-brief-part"
              data-expand="${name}"
              ${view.expanded.has(name) ? html`open` : none}
            >
              <summary class="sri-brief-heading">
                ${part.title}
                <span class="sri-brief-count">${part.points.length}</span>
              </summary>
              ${list}
            </details>`;
          }

          return html`<section class="sri-brief-part">
            ${
              part.title === ""
                ? none
                : html`<h3 class="sri-brief-heading">${part.title}</h3>`
            }
            ${list}
          </section>`;
        }),
      )}
    </div>`;
}

// Who approved the shared version of a meeting's notes, if anyone has; an
// approval is of one version, so it is gone once that version is changed.
export function notesState(notes: SriMeetingNotes | undefined): string {
  return notes?.shared && notes.approved && notes.summary !== ""
    ? `Approved by ${notes.reviewer}`
    : "";
}

// The notes, typed into where they are read.
function notesBody(view: View, meeting: SriMeeting): Html {
  const notes = view.meetingNotes;
  if (notes === undefined) {
    return html`<div class="sri-block-body sri-row-meta">
      Reading the notes…
    </div>`;
  }

  if (notes.summary === "") {
    return html`<div class="sri-block-body sri-row-meta">
      ${
        meeting.status === "preparing"
          ? "The model is reading the transcript and writing the notes. That takes a few minutes; they appear here by themselves."
          : "No notes yet."
      }
    </div>`;
  }

  return html`<div class="sri-block-body">
    <span
      class="sri-summary-view"
      data-summary="${notes.id}"
      contenteditable="${
        ["shorten", "rewrite", "longer"].includes(view.meetingBusy)
          ? "false"
          : "plaintext-only"
      }"
      spellcheck="true"
      role="textbox"
      aria-multiline="true"
      aria-label="Meeting notes"
      >${summaryText(view.meetingTyped ?? notes.summary)}</span
    >
  </div>`;
}

// What the shared version of a research meeting leaves out: one line, which
// opens into the passages, each with the choice to keep it after all.
function censoredBlock(view: View, notes: SriMeetingNotes): Html {
  const removed = notes.censored.filter((flag) => flag.removed).length;
  const name = `censored ${notes.id}`;
  return html`<details
    class="sri-censored"
    data-expand="${name}"
    ${view.expanded.has(name) ? html`open` : none}
  >
    <summary>
      Censored in the shared version · ${plural(removed, "passage")}
    </summary>
    ${
      notes.censored.length === 0
        ? none
        : html`<ul>
            ${join(
              notes.censored.map(
                (flag) =>
                  html`<li data-removed="${flag.removed}">
                    <span class="sri-tag">${flag.category}</span>
                    <span class="sri-censored-quote"
                      >${
                        flag.whole
                          ? `Whole turn: ${flag.quote}`
                          : `“${flag.quote}”`
                      }</span
                    >
                    ${
                      notes.locked
                        ? none
                        : html`<button
                            class="sri-link"
                            data-act="${flag.removed ? "censor-keep" : "censor-remove"}"
                            data-id="${flag.id}"
                          >
                            ${flag.removed ? "Keep after all" : "Remove again"}
                          </button>`
                    }
                  </li>`,
              ),
            )}
          </ul>`
    }
    <p class="sri-row-meta">
      ${
        notes.locked
          ? "This version is saved, so what it censors can no longer change."
          : "To censor more, select the words in the transcript."
      }
    </p>
  </details>`;
}

// A transcript line by line: who, when, and what they said, with what was
// censored shown as a mark where it was.
function transcriptText(text: string): Html {
  const said = (words: string): Html =>
    join(
      words
        .split(/(?<mark>\[(?:turn )?removed: [^\]]*\])/v)
        .map((part, index) =>
          index % 2 === 1
            ? html`<span class="sri-removed"
                >${part.slice(1, -1).replace("turn removed", "whole turn removed")}</span
              >`
            : html`${part}`,
        ),
    );
  return join(
    text
      .split("\n")
      .filter(
        (line, index) =>
          line.trim() !== "" && !(index === 0 && line.startsWith("# ")),
      )
      .map((line) => {
        const turn =
          /^\*\*(?<who>[^*]+)\*\* \[(?<at>[0-9:]+)\]: (?<words>.*)$/v.exec(
            line,
          )?.groups;
        return turn
          ? html`<span class="sri-turn"
              ><span class="sri-turn-who">${turn.who}</span>
              <span class="sri-turn-at">${turn.at}</span>
              <span class="sri-turn-said">${said(turn.words ?? "")}</span></span
            >`
          : html`<span class="sri-turn sri-turn-note"
              >${line.replace(/^- /v, "")}</span
            >`;
      }),
  );
}

// What was said: as it is shared, or as it was said.
function transcriptBlock(view: View): Html {
  const transcript = view.meetingTranscript;
  if (transcript === undefined) {
    return html`<div class="sri-block">
      <div class="sri-block-label">Transcript</div>
      <div class="sri-block-body sri-row-meta">Reading the transcript…</div>
    </div>`;
  }

  const notes = view.meetingNotes;

  const shared = transcript.shared !== null && !view.transcriptOriginal;
  const which = (label: string, id: string, on: boolean): Html =>
    html`<button
      class="sri-segment"
      data-act="transcript-version"
      data-id="${id}"
      aria-pressed="${on}"
    >
      ${label}
    </button>`;
  return html`<div class="sri-block">
    <div class="sri-block-label sri-block-bar">
      <span
        >${
          transcript.shared === null
            ? "As said, kept on this computer"
            : shared
              ? "As shared, with the censored passages taken out"
              : "As said; this version never leaves this computer"
        }</span
      >
      <span class="sri-transcript-tools">
        ${
          transcript.original === ""
            ? none
            : html`<button
                class="sri-link"
                data-act="meeting-download"
                title="Save this transcript, as it is shown, to a file on this computer"
              >
                Download
              </button>`
        }
        ${
          shared && notes?.locked === false
            ? html`<button
                class="sri-link sri-censor-selection"
                data-act="censor-selection"
                disabled
              >
                Censor the selected words
              </button>`
            : none
        }
        ${
          transcript.shared === null
            ? none
            : html`<span
                class="sri-segments"
                role="group"
                aria-label="Which transcript"
              >
                ${which("As shared", "shared", shared)}
                ${which("As said", "original", !shared)}
              </span>`
        }
      </span>
    </div>
    <div class="sri-block-body">
      ${
        transcript.original === ""
          ? html`<span class="sri-row-meta"
              >The transcript of this meeting is not on this computer.</span
            >`
          : html`<span class="sri-transcript" data-shared="${shared}"
              >${transcriptText(shared ? (transcript.shared ?? "") : transcript.original)}</span
            >`
      }
    </div>
  </div>`;
}

// The one row of things to do at the foot of a meeting's page. For a
// research meeting that is approving its shared version and then saving
// it; for any meeting still waiting, saying that one is done with it.
function meetingFoot(view: View, meeting: SriMeeting): Html {
  const notes = view.meetingNotes;
  const busy = view.meetingBusy;
  const shared =
    notes !== undefined &&
    notes.shared &&
    notes.summary !== "" &&
    meeting.research.value === true;
  let sharing = none;
  if (shared && !notes.approved) {
    sharing = html`<form class="sri-approve" data-form="approve-meeting">
        <input
          class="sri-input sri-approve-name"
          name="text"
          value="${notes.reviewer}"
          placeholder="Your name"
          aria-label="Reviewed by"
          maxlength="120"
          autocomplete="name"
        />
        <button
          class="sri-button sri-primary"
          title="Records that you have read these notes, the transcript as shared and what is censored. It saves nothing anywhere; a later change needs approving again."
          ${busy === "" && notes.approvable ? "" : "disabled"}
        >
          ${busy === "approve" ? "Approving…" : "Approve this version"}
        </button>
      </form>
      ${
        notes.approvable
          ? none
          : html`<span class="sri-row-meta">${notes.reason}</span>`
      }`;
  } else if (shared) {
    sharing = html`${
      notes.driveUrl === null
        ? html`<button
            class="sri-button"
            data-act="meeting-drive"
            data-id="${meeting.id}"
            ${busy === "" ? "" : "disabled"}
            title="A Google Doc in your Drive folder “SRI meeting summaries” that only you can open"
          >
            ${busy === "drive" ? "Saving to Drive…" : "Save to my Google Drive"}
          </button>`
        : html`<button
            class="sri-link"
            data-act="open-thread"
            data-id="${notes.driveUrl}"
            title="${notes.driveUrl}"
          >
            Open in Google Drive ↗
          </button>`
    }
    ${
      notes.artifactId === null
        ? html`<button
            class="sri-button"
            data-act="meeting-sri"
            data-id="${meeting.id}"
            ${busy === "" ? "" : "disabled"}
          >
            Add to Artifacts
          </button>`
        : html`<button
            class="sri-link"
            data-act="open-paper"
            data-id="${notes.artifactId}"
          >
            Open in Artifacts
          </button>`
    }
    ${
      notes.sriUrl === null
        ? none
        : html`<button
            class="sri-link"
            data-act="open-thread"
            data-id="${notes.sriUrl}"
            title="${notes.sriUrl}"
          >
            In the earlier SRI ↗
          </button>`
    }`;
  }

  const done = isWaiting(meeting)
    ? html`<button
          class="sri-button${meeting.research.value === false ? " sri-primary" : ""}"
          data-act="meeting-done"
          data-id="${meeting.id}"
        >
          ${meeting.research.value === false ? "Done, keep private" : "Done"}
        </button>
        <button
          class="sri-button"
          data-act="meeting-skip"
          data-id="${meeting.id}"
          data-confirm="Skip this meeting?"
        >
          Skip
        </button>`
    : none;
  return html`<div class="sri-meeting-foot">
    <span class="sri-notes-where">${notesState(notes)}</span>
    ${sharing}
    <span class="sri-spacer"></span>
    ${done}
  </div>`;
}

// Having the notes written again, shorter, and putting them back as they
// were. The model that shortens them is given the notes only.
function shortening(view: View): Html {
  const notes = view.meetingNotes;
  if (notes === undefined || notes.summary === "") {
    return none;
  }

  const busy = view.meetingBusy;
  if (busy === "shorten" || busy === "rewrite") {
    return html`<span class="sri-row-meta sri-shortening"
      >${
        busy === "rewrite"
          ? "Writing the notes again from the transcript, which takes a few minutes…"
          : "Shortening the notes, which takes a minute or two…"
      }</span
    >`;
  }

  // The model can write the notes again from the transcript, or shorter
  // from the notes; the notes from before it first did either are kept.
  const off = busy === "" ? "" : "disabled";
  // Download saves the side that is open.
  const brief = view.meetingTab === "brief";
  return html`<span class="sri-notes-tools">
    ${
      brief && notes.brief === null
        ? none
        : html`<button
            class="sri-link"
            data-act="meeting-download"
            title="Save ${brief ? "this brief" : "these notes"}, as they stand, to a file on this computer"
          >
            Download
          </button>`
    }
    ${
      notes.longer
        ? html`<button
            class="sri-link"
            data-act="meeting-longer"
            title="Put back the notes as they were before the model wrote them again"
            ${off}
          >
            Put the earlier notes back
          </button>`
        : none
    }
    <button
      class="sri-link"
      data-act="meeting-rewrite"
      title="Have the model write these notes again from the transcript (for a research meeting, the transcript as censored). The notes as they are now are kept, and can be put back."
      ${off}
    >
      Write again
    </button>
    <button
      class="sri-link"
      data-act="meeting-shorten"
      title="Have the model write these notes again so that they can be read in a minute. It is given the notes only, never the transcript. The notes as they are now are kept, and can be put back."
      ${off}
    >
      Shorten
    </button>
  </span>`;
}

// What choosing either kind of meeting means, said when pointed at.
const kindMeans = {
  research:
    "The shared version is censored, and only that version can be saved or added to SRI.",
  private: "Kept as your private notes. Nothing of it is shared.",
};

// One meeting on a page of its own. It opens on the notes in brief; the
// notes in full and what was said are its other sides. Above them is one
// line that says which kind of meeting it is, and below them one line for
// what is censored and one row of things to do.
function meetingPanel(view: View): Html {
  const inbox = view.meetings;
  const meeting =
    inbox?.state === "ready"
      ? inbox.meetings.find((item) => item.id === view.meetingId)
      : undefined;
  if (meeting === undefined) {
    return meetingsPanel(view);
  }

  const notes = view.meetingNotes;
  const {value, by, reason} = meeting.research;
  const pick = (
    label: string,
    act: string,
    id: string,
    on: boolean,
    title = "",
  ): Html =>
    html`<button
      class="sri-segment"
      data-act="${act}"
      data-id="${id}"
      aria-pressed="${on}"
      title="${title}"
    >
      ${label}
    </button>`;
  const side = view.meetingTab;
  const transcript = side === "transcript";
  let hint = "";
  if (value === null) {
    hint =
      "Say which it is: a research meeting is censored and can be shared, any other stays private.";
  } else if (by === "model") {
    hint = `Suggested by the model${reason === "" ? "" : `: ${reason}`}`;
  }

  return html`
    <button class="sri-back" data-act="back">‹ Back</button>
    <div class="sri-head">
      <div class="sri-head-text">
        <h1 class="sri-title">${meeting.title}</h1>
        <p class="sri-lede">${meetingMeta(meeting)}</p>
      </div>
      <div class="sri-head-actions">
        <div class="sri-segments" role="group" aria-label="Show">
          ${pick(
            "Brief",
            "meeting-tab",
            "brief",
            side === "brief",
            "The notes at a glance: one line a point",
          )}
          ${pick(
            "Notes",
            "meeting-tab",
            "notes",
            side === "notes",
            "The notes in full, to read and to type into",
          )}
          ${pick("Transcript", "meeting-tab", "transcript", transcript)}
        </div>
      </div>
    </div>
    ${
      meeting.status === "preparation_failed"
        ? html`<p class="sri-problem">
            ${meeting.problem}
            <button
              class="sri-link"
              data-act="meeting-retry"
              data-id="${meeting.id}"
            >
              Try again
            </button>
          </p>`
        : none
    }
    <div class="sri-meeting-choice">
      <div class="sri-segments" role="group" aria-label="Research meeting?">
        ${pick(
          "Research",
          "meeting-research",
          meeting.id,
          value === true,
          kindMeans.research,
        )}
        ${pick(
          "Not research",
          "meeting-private",
          meeting.id,
          value === false,
          kindMeans.private,
        )}
      </div>
      <span class="sri-row-meta">${hint}</span>
      <span class="sri-spacer"></span>
      <span class="sri-count sri-notes-saved">${view.meetingSaved}</span>
      ${transcript ? none : shortening(view)}
    </div>
    ${
      transcript
        ? transcriptBlock(view)
        : html`${
            side === "brief"
              ? briefBody(view, meeting)
              : html`<div class="sri-block sri-meeting-notes">
                  ${notesBody(view, meeting)}
                </div>`
          }
          ${
            value !== false && notes?.shared && notes.summary !== ""
              ? censoredBlock(view, notes)
              : none
          }`
    }
    ${meetingFoot(view, meeting)}
  `;
}

export const panels = {
  home: homePanel,
  meetings: meetingsPanel,
  meeting: meetingPanel,
  papers: papersPanel,
  projects: projectsPanel,
  project: projectPanel,
  questions: questionsPanel,
  question: questionPanel,
  plan: planPanel,
  artifact: artifactPanel,
  reading: readingPanel,
  events: meetingsPanel,
  agents: agentsPanel,
  event: eventPanel,
} satisfies Record<string, (view: View) => Html>;

export type Page = keyof typeof panels;
