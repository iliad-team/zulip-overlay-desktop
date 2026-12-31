import {Buffer} from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";

import {
  type SriAction,
  type SriLibrary,
  type SriPaper,
  type SriFollowCard,
  type SriPerson,
  type SriPlan,
  type SriPlanEventMade,
  type SriPlanMade,
  type SriPlanPart,
  type SriPlanType,
  addDays,
  daysBetween,
  emptyLibrary,
  personNamed,
  planTemplate,
  seriesOf,
  seriesScope,
  sriActionSchema,
  toDay,
  sriGoogleDomain,
  paperProjects,
  sriLibrarySchema,
  sriOneManager,
  sriPlanSchema,
  sriViewable,
} from "../common/sri.ts";
import {offReading, sharedDocs, unshare} from "../common/sri-share.ts";

import {effectOpen, effectProject} from "../common/sri-due.ts";

import {sampleRound, sriSamples} from "./sri-samples.ts";

// What was owed and has been done since, or is no longer wanted, is owed
// no more: the project has its meetings conversation, the topic its
// thread, the meeting its event (see `effectOpen`). The reminder of a memo
// is never owed (`sriOwable`): a record of one goes too. In a project the
// person at this computer only observes, the list is left as it is: it is
// part of what the project holds, which an observer does not change, and
// taking a record off there would have the library refuse whatever the
// person was doing, in whichever project. The others' apps tidy it.
function tidyOwed(library: SriLibrary, now: Date): void {
  for (const project of library.projects) {
    if (
      project.owed.length > 0 &&
      !project.members.some(
        (member) => member.personId === library.me && member.as === "observer",
      )
    ) {
      project.owed = project.owed.filter(
        (one) => one.what !== "memo-reminder" && effectOpen(library, one, now),
      );
    }
  }
}

// What an artifact may be: documents, data and figures. Nothing a click on
// "open" could run.
export const sriExtensions = [
  ".pdf",
  ".md",
  ".txt",
  ".tex",
  ".ipynb",
  ".csv",
  ".json",
  ".png",
  ".jpg",
  ".jpeg",
];
const extensions = new Set(sriExtensions);

const viewable = new Set(sriViewable);

function find<Item extends {id: string}>(
  items: Item[],
  id: string,
  what: string,
): Item {
  const item = items.find((candidate) => candidate.id === id);
  if (item === undefined) {
    throw new Error(`${what} not found.`);
  }

  return item;
}

function remove<Item extends {id: string}>(
  items: Item[],
  id: string,
  what: string,
): void {
  items.splice(items.indexOf(find(items, id, what)), 1);
}

// Changes where a next step stands, its words or its day, and keeps who
// did so when and on which meeting's page (`at`). Where it stands is said
// outright, or by the tick that says done. Renegotiated, it keeps the
// words and the day it had before.
function changeStep(
  step: SriLibrary["projects"][number]["tasks"][number],
  change: {
    status?: typeof step.status | undefined;
    done?: boolean | undefined;
    text?: string | undefined;
    due?: string | null | undefined;
    by: string;
    at: string | null;
  },
  now: string,
): void {
  const status =
    change.status ??
    (change.done === undefined
      ? undefined
      : change.done
        ? "done"
        : step.status === "done"
          ? "open"
          : step.status);
  const renegotiated = change.status === "renegotiated";
  const reworded =
    (change.text !== undefined && change.text !== step.text) ||
    (change.due !== undefined && change.due !== step.due);
  if (
    status !== undefined &&
    (status !== step.status || (renegotiated && reworded))
  ) {
    step.history = [
      ...step.history,
      {
        at: now,
        by: change.by,
        status,
        planId: change.at,
        // What it said and when it was due, before it was renegotiated.
        text: renegotiated && reworded ? step.text : "",
        due: renegotiated && reworded ? step.due : null,
      },
    ].slice(-60);
    step.status = status;
    step.done = status === "done";
  }

  if (change.text !== undefined) {
    step.text = change.text;
  }

  if (change.due !== undefined) {
    step.due = change.due;
  }
}

// The meeting of a series that holds its sprint's charter, or is to: its
// kick-off, failing that its first.
function charterHolder(library: SriLibrary, plan: SriPlan): SriPlan {
  const all = seriesOf(library, plan);
  return (
    all.find((one) => one.charter !== null) ??
    all.find((one) => one.type === "kickoff") ??
    all[0] ??
    plan
  );
}

// A meeting as it is kept: what was left out of it is filled in.
function madePlan(plan: SriPlanMade): SriPlan {
  return sriPlanSchema.parse(plan);
}

// The parts a meeting of a type starts out with.
function partsFor(type: SriPlanType): SriPlanPart[] {
  return planTemplate(type).map((part) => ({
    id: crypto.randomUUID(),
    notes: "",
    ...part,
  }));
}

// Gives a meeting a type: the parts of the type it had that nothing was
// noted under go, what was noted stays, and the new type's parts stand
// before it.
function retype(plan: SriPlan, type: SriPlanType): void {
  if (plan.type === type) {
    return;
  }

  const fresh = partsFor(type);
  const kinds = new Set(fresh.map((part) => part.kind));
  const noted = plan.parts
    .filter((part) => part.notes.trim() !== "")
    // What the new type shows in a part of its own (the to-dos, the
    // commitments, the decision) is not shown twice: the old part keeps
    // its name and its notes.
    .map((part) =>
      part.kind !== "text" && kinds.has(part.kind)
        ? {...part, kind: "text" as const}
        : part,
    );
  // What was noted always stays; the new parts as far as there is room.
  plan.parts = [...fresh.slice(0, Math.max(0, 30 - noted.length)), ...noted];
  plan.type = type;
}

// A day so many days after another.
function dayAfter(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return toDay(addDays(new Date(year!, month! - 1, date, 12), days));
}

// A card of what follows from a held meeting.
function followCard(
  library: SriLibrary,
  planId: string,
  cardId: string,
): SriFollowCard {
  return find(
    find(library.plans, planId, "Meeting").follow?.cards ?? [],
    cardId,
    "That proposal",
  );
}

// The person the library knows under a name, or a new one under it.
function personFor(library: SriLibrary, name: string): SriPerson {
  let person = personNamed(library, name);
  if (!person) {
    person = {id: crypto.randomUUID(), name, zulipId: null, google: ""};
    library.people.push(person);
  }

  return person;
}

// A meeting is about questions of its own project: one that is deleted or
// filed elsewhere is off every meeting it no longer belongs to.
function tidyPlans(library: SriLibrary): void {
  const projectOf = new Map(
    library.questions.map((question) => [question.id, question.projectId]),
  );
  for (const plan of library.plans) {
    plan.items = plan.items.filter(
      (item) => projectOf.get(item.questionId) === plan.projectId,
    );
  }
}

// A project's papers and questions stay, no longer filed under a project.
// The meetings planned in it go with it.
// The SHA-256 of a file's bytes, read a piece at a time.
export async function fileHash(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const piece of fs.createReadStream(file)) {
    hash.update(piece as Buffer);
  }

  return hash.digest("hex");
}

// The same thing with every half character taken out of its texts.
function sound<Thing>(thing: Thing): Thing {
  if (typeof thing === "string") {
    return thing.replaceAll(/\p{Cs}/gv, "") as Thing;
  }

  if (Array.isArray(thing)) {
    return thing.map((one: unknown) => sound(one)) as Thing;
  }

  if (typeof thing === "object" && thing !== null) {
    return Object.fromEntries(
      Object.entries(thing).map(([key, value]) => [key, sound(value)]),
    ) as Thing;
  }

  return thing;
}

// What a project holds for the people in it, as one text to compare: the
// documents that are shared of it, without what is said of each person
// (whose own Google account is theirs to link).
function projectHolds(library: SriLibrary, id: string): string {
  return JSON.stringify(
    [...sharedDocs(library, id)].filter(([key]) => !key.startsWith("person/")),
  );
}

// The projects the person at this computer is an observer of, each with
// what it holds now.
function observedProjects(
  library: SriLibrary,
): Map<string, {title: string; holds: string}> {
  return new Map(
    library.projects
      .filter((project) =>
        project.members.some(
          (member) =>
            member.personId === library.me && member.as === "observer",
        ),
      )
      .map((project) => [
        project.id,
        {title: project.title, holds: projectHolds(library, project.id)},
      ]),
  );
}

function removeProject(library: SriLibrary, id: string): void {
  remove(library.projects, id, "Project");
  library.plans = library.plans.filter((plan) => plan.projectId !== id);
  for (const item of library.questions) {
    if (item.projectId === id) {
      item.projectId = null;
    }
  }

  // Its artifacts are shared in it no more. One of the person's own stays,
  // in no project or in another it is shared in; one that came from the
  // project and is in no other goes with it.
  for (const paper of [...library.papers]) {
    unshare(library, paper.id, id);
  }
}

// Answers that cited the paper stay, without a source.
function removePaper(library: SriLibrary, id: string): void {
  remove(library.papers, id, "Paper");
  for (const answer of library.answers) {
    if (answer.paperId === id) {
      answer.paperId = null;
    }
  }

  // Off the meetings it was to be read before, unless its file is in Zulip
  // for the others: then its name and that place stay.
  for (const plan of library.plans) {
    plan.reading = plan.reading.flatMap((one) =>
      one.paperId === id
        ? one.url === ""
          ? []
          : [{...one, paperId: null}]
        : [one],
    );
  }
}

// Metadata is replaced atomically. Imported files are copies, so moving the
// original never breaks the library. Nothing in this store uses the network.
export class SriStore {
  private directory: string;
  // Nobody is signed in to Zulip: there is no library to show or to change
  // (see sri-accounts.ts).
  private nobody = false;
  // Files just attached for answers that are still being written.
  private readonly attached = new Set<string>();

  constructor(directory: string) {
    this.directory = directory;
  }

  // From now on the library is the one in `directory`: another account's.
  // Undefined when nobody is signed in: then it reads as empty and nothing
  // can be written.
  use(directory: string | undefined): void {
    this.nobody = directory === undefined;
    this.directory = directory ?? this.directory;
    this.attached.clear();
  }

  // Where the library is kept.
  where(): string {
    return this.directory;
  }

  signedOut(): boolean {
    return this.nobody;
  }

  private open(): void {
    if (this.nobody) {
      throw new Error(
        "Nobody is signed in to Zulip. Sign in on the Zulip side: SRI is the library of whoever is signed in there.",
      );
    }
  }

  private write(library: SriLibrary): SriLibrary {
    this.open();
    let validated = sriLibrarySchema.parse(library);
    let text = JSON.stringify(validated, null, 2);
    // Half of a character that is written as two (an emoji cut through
    // where a name was shortened) cannot be sent to the service, which
    // would then refuse the whole project for everyone. JSON writes such a
    // half as an escape, which is how it is seen; it is taken out.
    if (/\\ud[89a-f][\da-f]{2}/v.test(text)) {
      validated = sriLibrarySchema.parse(sound(validated));
      text = JSON.stringify(validated, null, 2);
    }

    fs.mkdirSync(this.directory, {recursive: true});
    const temporary = path.join(this.directory, "library.json.tmp");
    fs.writeFileSync(temporary, text, {
      mode: 0o600,
    });
    fs.renameSync(temporary, path.join(this.directory, "library.json"));
    return validated;
  }

  // Where a paper's copy is kept. The name comes from the metadata file, so
  // it is checked rather than trusted: it must be the paper's own id plus a
  // supported extension, which keeps the path inside the library.
  private fileOf(paper: SriPaper): string {
    const extension = path.extname(paper.fileName);
    if (paper.fileName !== paper.id + extension || !extensions.has(extension)) {
      throw new Error("Paper not found.");
    }

    return path.join(this.directory, "papers", paper.fileName);
  }

  read(): SriLibrary {
    const file = path.join(this.directory, "library.json");
    return !this.nobody && fs.existsSync(file)
      ? sriLibrarySchema.parse(JSON.parse(fs.readFileSync(file, "utf8")))
      : emptyLibrary();
  }

  // A library that never had a schedule gets an empty one: no sprint and no
  // event is made up, since the bar would count down to it as if it were
  // real. The one event that older libraries kept in the schedule becomes
  // an event.
  seedSchedule(): SriLibrary {
    const library = this.read();
    if (library.schedule === null) {
      library.schedule = {event: null, sprint: null, dismissed: false};
      return this.write(library);
    }

    const {event, dismissed} = library.schedule;
    if (event === null) {
      return library;
    }

    library.events.push({
      id: crypto.randomUUID(),
      label: event.label,
      date: event.date,
      end: null,
      place: "",
      detail: "",
      dismissed,
    });
    library.schedule = {...library.schedule, event: null, dismissed: false};
    return this.write(library);
  }

  // The files that answers name are the answers' own. Libraries from when
  // an answer named an artifact have them among the artifacts; this takes
  // them out, once.
  adoptAnswerFiles(): SriLibrary {
    const library = this.read();
    const named = new Set(library.answers.map((answer) => answer.paperId));
    const strays = library.papers.filter(
      (paper) => named.has(paper.id) && !paper.ofAnswer,
    );
    if (strays.length === 0) {
      return library;
    }

    for (const paper of strays) {
      paper.ofAnswer = true;
    }

    return this.write(library);
  }

  // A library that has never had them gets the sample questions, each sent
  // to Anthropic and answered, so both panels have something to show. One
  // that got them before their answers had key points is given those, once;
  // and one that got them stamped with the day it was seeded, as if they
  // had been asked and answered that day, has them marked as the examples
  // they are, which show no day.
  seedSamples(): SriLibrary {
    const library = this.read();
    if (library.sampled && library.sampleRound >= sampleRound) {
      return library;
    }

    const now = new Date().toISOString();
    for (const sample of sriSamples) {
      const earlier = library.answers.find(
        (answer) =>
          answer.title === sample.answer.title && answer.from === "anthropic",
      );
      if (library.sampled) {
        if (earlier?.summary === "") {
          earlier.summary = sample.answer.summary;
        }

        const asked = library.questions.find(
          (question) =>
            question.id === earlier?.questionId &&
            question.text === sample.question.text &&
            question.askedBy === sample.question.askedBy,
        );
        if (asked) {
          asked.sample = true;
        }

        continue;
      }

      const id = crypto.randomUUID();
      library.questions.push({
        ...sample.question,
        id,
        projectId: null,
        createdAt: now,
        sentTo: "anthropic",
        sentAt: now,
        askedOn: null,
        people: [],
        sample: true,
      });
      library.answers.push({
        ...sample.answer,
        id: crypto.randomUUID(),
        questionId: id,
        paperId: null,
        createdAt: now,
        from: "anthropic",
        answeredOn: null,
      });
    }

    library.sampled = true;
    library.sampleRound = sampleRound;
    return this.write(library);
  }

  // With `ofAnswer` the files are to be answers' own, and no artifacts.
  async importFiles(
    files: string[],
    projectId: string | null,
    ofAnswer = false,
  ): Promise<SriLibrary> {
    this.open();
    const initial = this.read();
    // Whoever adds a file is whoever is at this computer.
    const me = initial.people.find((one) => one.id === initial.me)?.name ?? "";
    if (
      projectId !== null &&
      initial.projects.every((project) => project.id !== projectId)
    ) {
      throw new Error("This project no longer exists.");
    }

    // An observer adds nothing to the project they observe.
    const observing = initial.projects.find(
      (project) =>
        project.id === projectId &&
        project.members.some(
          (member) =>
            member.personId === initial.me && member.as === "observer",
        ),
    );
    if (observing) {
      throw new Error(
        `You are an observer of ${observing.title}: an observer reads a project and changes nothing in it.`,
      );
    }

    // Validate the entire selection before copying any file.
    await Promise.all(
      files.map(async (file) => {
        if (
          !extensions.has(path.extname(file).toLowerCase()) ||
          !(await fs.promises.stat(file)).isFile()
        ) {
          throw new Error(
            "Choose documents, data or figures: PDF, Markdown, text, TeX, notebooks, CSV, JSON, PNG or JPEG.",
          );
        }
      }),
    );

    const copied: string[] = [];
    const papers: SriPaper[] = [];
    try {
      await fs.promises.mkdir(path.join(this.directory, "papers"), {
        recursive: true,
      });
      const results = await Promise.allSettled(
        files.map(async (file) => {
          const id = crypto.randomUUID();
          const extension = path.extname(file).toLowerCase();
          const destination = path.join(
            this.directory,
            "papers",
            id + extension,
          );
          await fs.promises.copyFile(
            file,
            destination,
            fs.constants.COPYFILE_EXCL,
          );
          copied.push(destination);
          const title = path
            .basename(file, path.extname(file))
            .replaceAll(/[\-_]/gv, " ")
            .trim()
            .slice(0, 240);
          return {
            id,
            title: title === "" ? "Untitled artifact" : title,
            fileName: id + extension,
            size: (await fs.promises.stat(destination)).size,
            tags: [],
            projectId,
            createdAt: new Date().toISOString(),
            openedAt: null,
            kind: null,
            description: "",
            ofAnswer,
            by: me,
            shares: [],
            sha256: await fileHash(destination),
            here: true,
            origin: "own" as const,
          };
        }),
      );
      for (const result of results) {
        if (result.status === "rejected") {
          throw result.reason instanceof Error
            ? result.reason
            : new Error("Could not import the file.");
        }

        papers.push(result.value);
        if (ofAnswer) {
          this.attached.add(result.value.id);
        }
      }

      const library = this.read();
      library.papers.push(...papers);
      return this.write(library);
    } catch (error) {
      await Promise.all(
        copied.map(async (file) => fs.promises.rm(file, {force: true})),
      );
      throw error;
    }
  }

  // Adds a Markdown document written here, rather than copied from a file,
  // and says which artifact it became.
  addDocument(title: string, markdown: string, tag: string): string {
    this.open();
    const id = crypto.randomUUID();
    const fileName = `${id}.md`;
    const file = path.join(this.directory, "papers", fileName);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, markdown, {flag: "wx", mode: 0o600});
    try {
      const library = this.read();
      library.papers.push({
        id,
        title:
          title.trim() === ""
            ? "Untitled artifact"
            : title.trim().slice(0, 240),
        fileName,
        size: Buffer.byteLength(markdown),
        tags: [tag],
        projectId: null,
        createdAt: new Date().toISOString(),
        openedAt: null,
        kind: "own",
        description: "",
        ofAnswer: false,
        by: library.people.find((one) => one.id === library.me)?.name ?? "",
        shares: [],
        sha256: crypto.createHash("sha256").update(markdown).digest("hex"),
        here: true,
        origin: "own",
      });
      this.write(library);
      return id;
    } catch (error) {
      fs.rmSync(file, {force: true});
      throw error;
    }
  }

  hasPaper(id: string): boolean {
    return this.read().papers.some((paper) => paper.id === id);
  }

  paperPath(id: string): string {
    return this.fileOf(find(this.read().papers, id, "Paper"));
  }

  // The address of an artifact's copy for showing it inside the app, or
  // undefined for a kind the app cannot show.
  viewUrl(id: string): string | undefined {
    const file = this.paperPath(id);
    return viewable.has(path.extname(file))
      ? pathToFileURL(file).href
      : undefined;
  }

  markOpened(id: string): SriLibrary {
    const library = this.read();
    find(library.papers, id, "Paper").openedAt = new Date().toISOString();
    return this.write(library);
  }

  // A change made to the library as a whole, by the code that brings
  // shared projects together with it (sri-share.ts).
  change(mutate: (draft: SriLibrary) => void): SriLibrary {
    const library = this.read();
    const had = [...library.papers];
    mutate(library);
    const written = this.write(library);
    this.dropFiles(had, written);
    return written;
  }

  // The copies of artifacts that are in the library no more (one that came
  // from a project which shares it no longer) are deleted, once the
  // library that no longer names them is written.
  private dropFiles(had: SriPaper[], now: SriLibrary): void {
    const kept = new Set(now.papers.map((paper) => paper.id));
    for (const paper of had) {
      if (!kept.has(paper.id)) {
        try {
          fs.rmSync(this.fileOf(paper), {force: true});
        } catch {
          // Not a file of the library's: nothing to delete.
        }
      }
    }
  }

  // Notes that an artifact's file is on this computer now, or what its
  // hash is, without anything else of it changing.
  notePaper(
    id: string,
    noted: {here?: boolean; sha256?: string; size?: number},
  ): SriLibrary {
    const library = this.read();
    const paper = library.papers.find((one) => one.id === id);
    if (!paper) {
      return library;
    }

    Object.assign(paper, noted);
    return this.write(library);
  }

  // Where an artifact's copy is or would be, whether or not it is there.
  paperFile(paper: SriPaper): string {
    return this.fileOf(paper);
  }

  // Notes the event a planned meeting is in Google Calendar, or with null
  // that it is in the calendar no longer.
  setPlanEvent(id: string, event: SriPlanEventMade): SriLibrary {
    const library = this.read();
    const plan = find(library.plans, id, "Meeting");
    plan.event = madePlan({...plan, event}).event;
    tidyOwed(library, new Date());
    return this.write(library);
  }

  // Links a Google account to the person at this computer, if Zulip has
  // said who that is and no account is linked to them yet.
  linkOwnGoogle(address: string): void {
    const library = this.read();
    const me = library.people.find((one) => one.id === library.me);
    if (me?.google === "" && address.includes("@")) {
      me.google = address.trim().toLowerCase();
      this.write(library);
    }
  }

  act(input: SriAction): SriLibrary {
    const action = sriActionSchema.parse(input);
    const library = this.read();
    const now = new Date().toISOString();
    // What the projects the person only observes hold, before the change.
    const observed = observedProjects(library);
    const hadPapers = [...library.papers];
    const checkProject = (projectId: string | null): void => {
      if (projectId !== null) {
        find(library.projects, projectId, "Project");
      }
    };

    const checkPaper = (paperId: string | null): void => {
      if (paperId !== null) {
        find(library.papers, paperId, "Paper");
      }
    };

    // A removed paper's copy is deleted only after the metadata that no
    // longer names it has been written.
    const orphans: string[] = [];
    switch (action.type) {
      // Whoever makes a project is in it, as its owner, once Zulip has
      // said who that is.
      case "create-project": {
        library.projects.push({
          id: crypto.randomUUID(),
          title: action.title,
          description: action.description,
          notes: "",
          tasks: [],
          createdAt: now,
          openedAt: null,
          members:
            library.me === null
              ? []
              : [{personId: library.me, role: "owner", as: ""}],
          channel: action.channel,
          shared: false,
          left: false,
          channelPeople: [],
          meetings: "",
          links: [],
          owed: [],
        });
        break;
      }

      case "add-task": {
        const project = find(library.projects, action.projectId, "Project");
        if (action.planId !== null) {
          const plan = find(library.plans, action.planId, "Meeting");
          if (plan.projectId !== project.id) {
            throw new Error("A meeting's to-dos are its own project's.");
          }
        }

        if (action.ownerId !== null) {
          find(library.people, action.ownerId, "Person");
        }

        project.tasks.push({
          id: crypto.randomUUID(),
          text: action.text,
          done: false,
          ownerId: action.ownerId,
          planId: action.planId,
          due: action.due,
          status: "open",
          history: [],
        });
        break;
      }

      case "set-task": {
        const step = find(
          find(library.projects, action.projectId, "Project").tasks,
          action.id,
          "To-do",
        );
        if (action.ownerId !== undefined) {
          if (action.ownerId !== null) {
            find(library.people, action.ownerId, "Person");
          }

          step.ownerId = action.ownerId;
        }

        changeStep(step, action, now);
        break;
      }

      case "delete-task": {
        remove(
          find(library.projects, action.projectId, "Project").tasks,
          action.id,
          "To-do",
        );
        break;
      }

      case "channel-people": {
        find(library.projects, action.id, "Project").channelPeople = [
          ...new Set(action.people),
        ];
        break;
      }

      case "plan-follow": {
        const plan = find(library.plans, action.id, "Meeting");
        if (action.follow === null) {
          plan.follow = null;
          break;
        }

        // What was said yes to has been done: it stays, above the new draft.
        const done = (plan.follow?.cards ?? []).filter(
          (card) => card.state === "accepted",
        );
        plan.follow = {
          draftedAt: now,
          by: action.follow.by,
          from: action.follow.from,
          cards: [...done, ...action.follow.cards].slice(0, 80),
          announced: false,
        };
        break;
      }

      case "follow-card": {
        const card = followCard(library, action.id, action.cardId);
        if (card.state === "accepted") {
          throw new Error("That was said yes to already.");
        }

        const {state, by, text, owner, date, time, fields} = action;
        // A change of status and a charter need no words of their own.
        if (
          text !== undefined &&
          text.trim() === "" &&
          card.kind !== "status" &&
          card.kind !== "charter"
        ) {
          throw new Error("Say what it is, or say no to it.");
        }

        Object.assign(card, {
          ...(fields !== undefined && {fields}),
          ...(text !== undefined && {text}),
          ...(owner !== undefined && {owner}),
          ...(date !== undefined && {date}),
          ...(time !== undefined && {time}),
        });
        if (state !== undefined) {
          card.state = state;
          card.decidedBy = state === "rejected" ? (by ?? "") : "";
          card.decidedAt = state === "rejected" ? now : "";
        }

        break;
      }

      // Saying yes does what the card says, as a person would by hand.
      case "follow-accept": {
        const plan = find(library.plans, action.id, "Meeting");
        const card = followCard(library, action.id, action.cardId);
        if (card.state === "accepted") {
          break;
        }

        const words = card.text.trim();
        if (
          card.kind === "status"
            ? card.stepId === null || card.status === null
            : card.kind === "charter"
              ? Object.values(card.fields).every((one) => one.trim() === "")
              : words === ""
        ) {
          throw new Error("There is nothing in it to say yes to.");
        }

        switch (card.kind) {
          case "outcome": {
            const item = plan.items.find(
              (one) => one.questionId === card.questionId,
            );
            if (!item) {
              throw new Error("That topic is not on this meeting's agenda.");
            }

            item.outcome = (
              item.outcome.trim() === "" || item.outcome.includes(words)
                ? item.outcome.trim() === ""
                  ? words
                  : item.outcome
                : `${item.outcome.trimEnd()}\n${words}`
            ).slice(0, 5000);
            card.made = item.questionId;
            break;
          }

          // What a card makes has the card's own id: two people saying yes
          // to it at the same moment, each on their computer, then make the
          // same thing, once.
          case "todo": {
            const {tasks} = find(library.projects, plan.projectId, "Project");
            card.made = card.id;
            if (tasks.some((one) => one.id === card.id)) {
              break;
            }

            const step = {
              id: card.id,
              text: words.slice(0, 240),
              done: false,
              ownerId: personNamed(library, card.owner)?.id ?? null,
              planId: plan.id,
              due: card.date,
              status: "open" as const,
              history: [],
            };
            tasks.push(step);
            break;
          }

          // Where a next step of the project stands, as a person would set
          // it on this meeting's page.
          case "status": {
            const step = find(
              library.projects,
              plan.projectId,
              "Project",
            ).tasks.find((one) => one.id === card.stepId);
            if (!step || card.status === null) {
              throw new Error("That to-do is not this project's any more.");
            }

            changeStep(
              step,
              {
                status: card.status,
                ...(card.status === "renegotiated" && {
                  ...(words !== "" && {text: words.slice(0, 240)}),
                  ...(card.date !== null && {due: card.date}),
                }),
                by: action.by,
                at: plan.id,
              },
              now,
            );
            card.made = step.id;
            break;
          }

          // Into the meeting's record, once.
          case "decision": {
            card.made = card.id;
            if (!plan.decisions.some((one) => one.id === card.id)) {
              plan.decisions.push({
                id: card.id,
                text: words.slice(0, 1000),
                by: action.by,
                at: now,
              });
            }

            break;
          }

          // The charter of the sprint, on its kick-off: said yes to, it is
          // approved by whoever said so.
          case "charter": {
            const holder = charterHolder(library, plan);
            const was = holder.charter;
            // A part the card says nothing of stays as it was.
            const part = (name: keyof typeof card.fields): string =>
              card.fields[name].trim() === ""
                ? (was?.[name] ?? "")
                : card.fields[name];
            holder.charter = {
              object: part("object"),
              hypothesis: part("hypothesis"),
              success: part("success"),
              deliverables: part("deliverables"),
              criteria: part("criteria"),
              decisionDay: card.date ?? was?.decisionDay ?? null,
              // Whoever had it drafted, as the draft says.
              by: (plan.follow?.by ?? "").slice(0, 120),
              at: now,
              approvedBy: action.by,
              approvedAt: now,
            };
            card.made = holder.id;
            break;
          }

          case "answer": {
            const question = library.questions.find(
              (one) =>
                one.id === card.questionId && one.projectId === plan.projectId,
            );
            if (!question) {
              throw new Error("That topic is not of this meeting's project.");
            }

            card.made = card.id;
            if (library.answers.some((one) => one.id === card.id)) {
              break;
            }

            const answer = {
              id: card.id,
              questionId: question.id,
              text: words,
              paperId: null,
              createdAt: now,
              title: `From the meeting ${plan.title}`.slice(0, 240),
              from: "self" as const,
              verdict: null,
              summary:
                `Source: drafted by a model from ${plan.follow?.from ?? "the notes of the meeting"}, and accepted by ${action.by === "" ? "someone in it" : action.by}.`.slice(
                  0,
                  5000,
                ),
              answeredOn: plan.date,
            };
            library.answers.push(answer);
            break;
          }

          case "meeting": {
            card.made = card.id;
            if (library.plans.some((one) => one.id === card.id)) {
              break;
            }

            const next = madePlan({
              id: card.id,
              projectId: plan.projectId,
              ownerId: plan.ownerId,
              title: words.slice(0, 240),
              date: card.date,
              time: card.date === null ? null : card.time,
              zone: plan.zone,
              minutes: plan.minutes,
              // Those named who are known here, each once.
              people: [
                ...new Map(
                  card.people.flatMap((one) => {
                    const person = personNamed(library, one.name);
                    return person
                      ? [[person.id, {personId: person.id, role: one.role}]]
                      : [];
                  }),
                ).values(),
              ],
              guests: [],
              // The questions named that are this project's, each once.
              items: [...new Set(card.questions)]
                .filter((id) =>
                  library.questions.some(
                    (one) => one.id === id && one.projectId === plan.projectId,
                  ),
                )
                .map((questionId) => ({
                  questionId,
                  goal: "",
                  ownerId: null,
                  success: "",
                  toTry: "",
                  tried: "",
                  outcome: "",
                })),
              type: "plain" as const,
              parts: [],
              decision: "" as const,
              series: null,
              reading: [],
              held: false,
              follow: null,
              thread: "",
              event: null,
              createdAt: now,
            });
            library.plans.push(next);
            break;
          }

          // The meeting's summary: kept on the meeting, which is the
          // record; `made` says where the copy in its thread is, if the
          // window posted one.
          case "post": {
            plan.summary = words;
            card.made = action.made ?? "";
            break;
          }
        }

        card.state = "accepted";
        card.decidedBy = action.by;
        card.decidedAt = now;
        break;
      }

      case "plan-reading": {
        const plan = find(library.plans, action.id, "Meeting");
        const paper = find(library.papers, action.paperId, "Artifact");
        if (paper.ofAnswer) {
          throw new Error("An answer's file is no artifact.");
        }

        if (!plan.reading.some((one) => one.paperId === paper.id)) {
          plan.reading.push({
            id: crypto.randomUUID(),
            title: paper.title,
            paperId: paper.id,
            url: "",
          });
        }

        // What a meeting's people are to read is shared with them: it is
        // an artifact of the meeting's project from now on, filed there if
        // it was filed nowhere.
        if (!paperProjects(paper).includes(plan.projectId)) {
          if (paper.projectId === null) {
            paper.projectId = plan.projectId;
          } else {
            paper.shares.push(plan.projectId);
          }
        }

        break;
      }

      case "plan-drop-reading": {
        const plan = find(library.plans, action.id, "Meeting");
        plan.reading = plan.reading.filter(
          (one) => one.id !== action.readingId,
        );
        break;
      }

      case "plan-reading-url": {
        const one = find(library.plans, action.id, "Meeting").reading.find(
          (each) => each.id === action.readingId,
        );
        if (one) {
          one.url = action.url;
        }

        break;
      }

      // A Zulip account is known by its number: its name follows Zulip's,
      // and someone added by hand under that name turns out to be it. A new
      // one whose address is in the organization's Google domain is taken
      // to have that Google account. Nobody is taken out of the library.
      case "sync-people": {
        for (const account of action.people) {
          const known =
            library.people.find((one) => one.zulipId === account.zulipId) ??
            library.people.find(
              (one) =>
                one.zulipId === null &&
                one.name.toLowerCase() === account.name.toLowerCase(),
            );
          const address = account.email.trim().toLowerCase();
          const google = address.endsWith(`@${sriGoogleDomain}`) ? address : "";
          if (known) {
            if (known.zulipId === null && known.google === "") {
              known.google = google;
            }

            known.name = account.name;
            known.zulipId = account.zulipId;
          } else {
            library.people.push({
              id: crypto.randomUUID(),
              name: account.name,
              zulipId: account.zulipId,
              google,
            });
          }
        }

        library.me =
          library.people.find((one) => one.zulipId === action.me)?.id ??
          library.me;
        break;
      }

      case "link-google": {
        find(library.people, action.personId, "Person").google = action.google;
        break;
      }

      case "add-member": {
        const project = find(library.projects, action.id, "Project");
        const {id} = personFor(library, action.name);
        if (project.members.every((one) => one.personId !== id)) {
          // A project nobody is in yet gets its first owner.
          project.members.push({
            personId: id,
            role: project.members.length === 0 ? "owner" : "member",
            as: "",
          });
        }

        break;
      }

      case "member-role": {
        const project = find(library.projects, action.id, "Project");
        const member = project.members.find(
          (one) => one.personId === action.personId,
        );
        if (!member) {
          throw new Error("Member not found.");
        }

        // A project has one manager, always: whoever is that stays that
        // until someone else is appointed, and is then a member.
        // (A project from before this held, with several managers, is
        // brought to one by making all but one of them something else.)
        if (
          member.role === "owner" &&
          action.role !== "owner" &&
          project.members.every((one) => one === member || one.role !== "owner")
        ) {
          throw new Error(sriOneManager);
        }

        if (action.role === "owner") {
          for (const one of project.members) {
            if (one.role === "owner") {
              one.role = "member";
            }
          }

          // A manager is that, and nothing beside it.
          member.as = "";
        }

        member.role = action.role;
        break;
      }

      case "member-as": {
        const project = find(library.projects, action.id, "Project");
        const member = project.members.find(
          (one) => one.personId === action.personId,
        );
        if (!member) {
          throw new Error("Member not found.");
        }

        // There is one scientific lead: whoever was, is a member again.
        if (action.as === "lead" && member.role !== "owner") {
          for (const one of project.members) {
            if (one.as === "lead") {
              one.as = "";
            }
          }
        }

        member.as = member.role === "owner" ? "" : action.as;
        break;
      }

      case "project-meetings": {
        find(library.projects, action.id, "Project").meetings = action.thread;
        break;
      }

      case "project-link": {
        const project = find(library.projects, action.id, "Project");
        if (!project.links.some((one) => one.url === action.url)) {
          project.links.push({
            id: crypto.randomUUID(),
            url: action.url,
            title: action.title,
          });
        }

        break;
      }

      case "project-unlink": {
        remove(
          find(library.projects, action.id, "Project").links,
          action.linkId,
          "That link",
        );
        break;
      }

      // The meetings of a sprint, as they were laid out: one series, each
      // meeting of the type it was given.
      case "plan-sprint": {
        const project = find(library.projects, action.projectId, "Project");
        const id = action.meetings.length > 1 ? crypto.randomUUID() : null;
        const days = action.meetings.map((one) => one.date).toSorted();
        // How many weeks lie between its meetings, as most of them do.
        const weeks =
          days.length > 1
            ? Math.max(
                1,
                Math.min(
                  52,
                  Math.round(daysBetween(days[0]!, days[1]!) / 7) || 1,
                ),
              )
            : 1;
        for (const one of action.meetings) {
          library.plans.push(
            madePlan({
              id: crypto.randomUUID(),
              projectId: action.projectId,
              title: one.title ?? action.title,
              date: one.date,
              time: one.time,
              zone: action.zone,
              minutes: one.minutes,
              // Everyone of the project who works in it, and whoever plans it.
              people: [
                ...new Set([
                  ...(library.me === null ? [] : [library.me]),
                  ...project.members
                    .filter((member) => member.as !== "observer")
                    .map((member) => member.personId),
                ]),
              ].map((personId) => ({personId, role: ""})),
              items: [],
              type: one.planType,
              objectives: one.objectives ?? action.objectives,
              place: action.place,
              parts: partsFor(one.planType),
              series: id === null ? null : {id, weeks, slot: one.date},
              ownerId: library.me,
              createdAt: now,
            }),
          );
        }

        break;
      }

      case "drop-member": {
        const project = find(library.projects, action.id, "Project");
        project.members = project.members.filter(
          (one) => one.personId !== action.personId,
        );
        break;
      }

      case "save-project": {
        Object.assign(find(library.projects, action.id, "Project"), {
          title: action.title,
          description: action.description,
          notes: action.notes,
          tasks: action.tasks,
          ...(action.channel !== undefined && {channel: action.channel}),
        });
        break;
      }

      case "plan-meeting": {
        find(library.projects, action.projectId, "Project");
        const question =
          action.questionId === null
            ? undefined
            : find(library.questions, action.questionId, "Question");
        if (question && question.projectId !== action.projectId) {
          throw new Error("A meeting is about topics of its own project.");
        }

        library.plans.push(
          madePlan({
            id: crypto.randomUUID(),
            projectId: action.projectId,
            title:
              action.title ??
              (question
                ? `Meeting on ${question.text}`.slice(0, 240)
                : "Meeting"),
            date: null,
            time: null,
            zone: "",
            minutes: 60,
            // Whoever plans a meeting is in it, once Zulip has said who that
            // is; they can take themselves out like anyone else.
            people:
              library.me === null ? [] : [{personId: library.me, role: ""}],
            guests: [],
            items: question
              ? [
                  {
                    questionId: question.id,
                    goal: "",
                    ownerId: null,
                    success: "",
                    toTry: "",
                    tried: "",
                    outcome: "",
                  },
                ]
              : [],
            type: action.planType ?? "plain",
            parts: partsFor(action.planType ?? "plain"),
            decision: "",
            series: null,
            reading: [],
            held: false,
            ownerId: library.me,
            follow: null,
            thread: "",
            event: null,
            createdAt: now,
          }),
        );
        break;
      }

      case "save-plan": {
        const plan = find(library.plans, action.id, "Meeting");
        const was = {...plan};
        // By how many days it is moved, which the others of its series in
        // the scope are moved by too.
        const moved =
          was.date !== null && action.date !== null
            ? daysBetween(was.date, action.date)
            : 0;
        for (const one of seriesScope(library, plan, action.scope)) {
          if (one.id === plan.id) {
            Object.assign(one, {
              title: action.title,
              date: action.date,
              time: action.time,
              minutes: action.minutes,
              ...(action.zone !== undefined && {zone: action.zone}),
              ...(action.objectives !== undefined && {
                objectives: action.objectives,
              }),
              ...(action.place !== undefined && {place: action.place}),
            });
          } else {
            // What was changed of this one is changed of that one.
            Object.assign(one, {
              ...(action.title !== was.title && {title: action.title}),
              // A time that was taken away is this meeting's alone.
              ...(action.time !== was.time &&
                action.time !== null &&
                one.date !== null && {time: action.time}),
              ...(action.minutes !== was.minutes && {minutes: action.minutes}),
              ...(action.zone !== undefined &&
                action.zone !== was.zone && {zone: action.zone}),
              ...(moved !== 0 &&
                one.date !== null && {date: dayAfter(one.date, moved)}),
            });
          }
        }

        // The series as a whole moved: so do the days its rule gives, for
        // every meeting of it, held or not. Moved alone or with those
        // after it, a meeting is elsewhere than its place in the series,
        // which stays.
        if (action.scope === "all" && plan.series !== null && moved !== 0) {
          for (const one of library.plans) {
            if (one.series?.id === plan.series.id) {
              one.series.slot = dayAfter(one.series.slot, moved);
            }
          }
        }

        if (action.planType !== undefined) {
          retype(plan, action.planType);
        }

        break;
      }

      case "plan-repeat": {
        const plan = find(library.plans, action.id, "Meeting");
        if (plan.series !== null) {
          throw new Error("This meeting is one of a series already.");
        }

        if (plan.date === null) {
          throw new Error(
            "Give the meeting a day first: the series starts on it.",
          );
        }

        const id = crypto.randomUUID();
        plan.series = {id, weeks: action.weeks, slot: plan.date};
        // The same meeting again each time: its name and its type. A
        // sprint's kick-off, checkpoints and round-off are laid out with
        // `plan-sprint`.
        const {type} = plan;
        for (let at = 1; at < action.count; at++) {
          const date = dayAfter(plan.date, at * action.weeks * 7);
          library.plans.push(
            madePlan({
              id: crypto.randomUUID(),
              projectId: plan.projectId,
              title: plan.title,
              date,
              time: plan.time,
              zone: plan.zone,
              minutes: plan.minutes,
              people: plan.people.map((one) => ({...one})),
              guests: [...plan.guests],
              items: [],
              type,
              // Where it is held and what it is to bring are the same too.
              objectives: plan.objectives,
              place: plan.place,
              parts: partsFor(type),
              decision: "",
              series: {id, weeks: action.weeks, slot: date},
              reading: [],
              held: false,
              ownerId: plan.ownerId,
              follow: null,
              thread: "",
              event: null,
              createdAt: now,
            }),
          );
        }

        break;
      }

      case "plan-part": {
        const part = find(
          find(library.plans, action.id, "Meeting").parts,
          action.partId,
          "That part of the agenda",
        );
        Object.assign(part, {
          ...(action.title !== undefined && {title: action.title}),
          ...(action.minutes !== undefined && {minutes: action.minutes}),
          ...(action.notes !== undefined && {notes: action.notes}),
        });
        break;
      }

      case "plan-part-add": {
        const plan = find(library.plans, action.id, "Meeting");
        if (plan.parts.length >= 30) {
          throw new Error("The agenda has as many parts as it can hold.");
        }

        plan.parts.push({
          id: crypto.randomUUID(),
          kind: "text",
          title: action.title,
          minutes: null,
          notes: "",
        });
        break;
      }

      case "plan-part-drop": {
        remove(
          find(library.plans, action.id, "Meeting").parts,
          action.partId,
          "That part of the agenda",
        );
        break;
      }

      case "plan-decision": {
        find(library.plans, action.id, "Meeting").decision = action.decision;
        break;
      }

      case "follow-announced": {
        const {follow} = find(library.plans, action.id, "Meeting");
        if (follow) {
          follow.announced = true;
        }

        break;
      }

      case "plan-owner": {
        if (action.ownerId !== null) {
          find(library.people, action.ownerId, "Person");
        }

        const plan = find(library.plans, action.id, "Meeting");
        for (const one of seriesScope(library, plan, action.scope)) {
          one.ownerId = action.ownerId;
        }

        break;
      }

      case "plan-summary": {
        find(library.plans, action.id, "Meeting").summary = action.summary;
        break;
      }

      case "plan-decided": {
        find(library.plans, action.id, "Meeting").decisions.push({
          id: crypto.randomUUID(),
          text: action.text,
          by: action.by,
          at: now,
        });
        break;
      }

      case "plan-undecided": {
        remove(
          find(library.plans, action.id, "Meeting").decisions,
          action.decisionId,
          "That decision",
        );
        break;
      }

      // With a memo there is nothing to remind anyone of; taken away again
      // before its day, its people can be reminded.
      case "plan-memo": {
        const plan = find(library.plans, action.id, "Meeting");
        plan.memo =
          action.memo === null
            ? null
            : {
                ...action.memo,
                by: action.by === "" ? (plan.memo?.by ?? "") : action.by,
                at: now,
              };
        break;
      }

      case "plan-reminded": {
        find(library.plans, action.id, "Meeting").reminded = now;
        break;
      }

      case "plan-scheduled": {
        find(library.plans, action.id, "Meeting").scheduled = action.scheduled;
        break;
      }

      case "plan-charter": {
        const plan = find(library.plans, action.id, "Meeting");
        if (action.charter === null) {
          plan.charter = null;
          break;
        }

        // Started from what was noted under the kick-off's parts, where
        // the charter itself does not say.
        const noted = (title: string): string =>
          plan.parts
            .find((part) => part.title.toLowerCase().includes(title))
            ?.notes.trim() ?? "";
        const from = action.fromNotes
          ? {
              object: noted("object of study"),
              hypothesis: noted("hypothesis"),
              success: noted("success"),
              deliverables: noted("deliverable"),
              criteria: noted("decision criteria"),
            }
          : undefined;
        const last = seriesOf(library, plan).at(-1);
        plan.charter = {
          object: action.charter.object || (from?.object ?? ""),
          hypothesis: action.charter.hypothesis || (from?.hypothesis ?? ""),
          success: action.charter.success || (from?.success ?? ""),
          deliverables:
            action.charter.deliverables || (from?.deliverables ?? ""),
          criteria: action.charter.criteria || (from?.criteria ?? ""),
          // Said, it is as said, also when it is taken away (null); not
          // said, it stays, and for a charter that is started it is the
          // day of the series' last meeting.
          decisionDay:
            action.charter.decisionDay === undefined
              ? (plan.charter?.decisionDay ??
                (last && last.id !== plan.id ? last.date : null))
              : action.charter.decisionDay,
          by: plan.charter?.by ?? action.by,
          at: plan.charter?.at ?? now,
          // Changed, it is to be approved again.
          approvedBy: "",
          approvedAt: "",
        };
        break;
      }

      case "plan-charter-approve": {
        const {charter} = find(library.plans, action.id, "Meeting");
        if (!charter) {
          throw new Error("There is no charter to approve yet.");
        }

        charter.approvedBy = action.by;
        charter.approvedAt = now;
        break;
      }

      // A meeting that is here already is linked to an event that is in
      // the calendar already: it takes the event's day, time and length,
      // and those invited to it join the people it has.
      case "plan-attach": {
        const plan = find(library.plans, action.id, "Meeting");
        if (plan.event !== null) {
          throw new Error("This meeting is in the calendar already.");
        }

        if (
          library.plans.some((one) => one.event?.id === action.occurrence.id)
        ) {
          throw new Error("That event is linked to a meeting already.");
        }

        const invited = new Set(action.people.map((one) => one.toLowerCase()));
        const inIt = new Set(plan.people.map((one) => one.personId));
        for (const person of library.people) {
          if (
            person.google !== "" &&
            invited.has(person.google) &&
            !inIt.has(person.id)
          ) {
            plan.people.push({personId: person.id, role: ""});
          }
        }

        // Those invited whom the library does not know stay invited, as
        // guests by their address.
        const known = new Set(
          library.people.flatMap((one) =>
            one.google === "" ? [] : [one.google],
          ),
        );
        plan.guests = [
          ...new Set([
            ...plan.guests,
            ...[...invited].filter(
              (one) =>
                !known.has(one) &&
                sriPlanSchema.shape.guests.safeParse([one]).success,
            ),
          ]),
        ].slice(0, 100);
        const organiser = library.people.find(
          (one) =>
            one.google !== "" && one.google === action.organiser.toLowerCase(),
        );
        const {occurrence} = action;
        Object.assign(plan, {
          date: occurrence.date,
          time: occurrence.time,
          zone: occurrence.zone,
          minutes: occurrence.minutes,
          // Whose the event is, where the meeting was nobody's yet.
          ownerId:
            plan.ownerId ??
            (action.mine ? library.me : (organiser?.id ?? null)),
          event: madePlan({
            ...plan,
            event: {
              id: occurrence.id,
              url: occurrence.url,
              meet: occurrence.meet,
              invited: action.people,
              sentAt: now,
              by: action.mine ? library.me : (organiser?.id ?? null),
              organiser: action.organiser,
              foreign: !action.mine,
            },
          }).event,
        });
        break;
      }

      // Meetings made of what is in the calendar already: one for an
      // event, a series for one that repeats. Nobody is invited or told.
      case "plan-link": {
        find(library.projects, action.projectId, "Project");
        const taken = new Set(
          library.plans.flatMap((one) => (one.event ? [one.event.id] : [])),
        );
        const fresh = action.occurrences
          .filter((one) => !taken.has(one.id))
          .toSorted(
            (a, b) =>
              a.date.localeCompare(b.date) || a.time.localeCompare(b.time),
          );
        if (fresh.length === 0) {
          throw new Error("That event is linked to a meeting already.");
        }

        // Those invited whom the library knows by their Google account.
        const addresses = new Set(
          action.people.map((one) => one.toLowerCase()),
        );
        const people = library.people
          .filter((one) => one.google !== "" && addresses.has(one.google))
          .map((one) => ({personId: one.id, role: ""}));
        const known = new Set(
          library.people.flatMap((one) =>
            one.google === "" ? [] : [one.google],
          ),
        );
        // Those invited whom the library does not know stay invited, as
        // guests by their address: bringing the event up to date from here
        // must not take anyone off it.
        const guests = [...addresses]
          .filter(
            (one) =>
              !known.has(one) &&
              // As the meeting itself takes an address: one it would
              // refuse is left out, not the whole event.
              sriPlanSchema.shape.guests.safeParse([one]).success,
          )
          .slice(0, 100);
        const organiser = library.people.find(
          (one) =>
            one.google !== "" && one.google === action.organiser.toLowerCase(),
        );
        const owner = action.mine ? library.me : (organiser?.id ?? null);
        const seriesId = fresh.length > 1 ? crypto.randomUUID() : null;
        const weeks =
          fresh.length > 1
            ? Math.max(
                1,
                Math.min(
                  52,
                  Math.round(daysBetween(fresh[0]!.date, fresh[1]!.date) / 7),
                ),
              )
            : 1;
        for (const [at, one] of fresh.entries()) {
          const type =
            seriesId === null
              ? (action.planType ?? "plain")
              : at === 0
                ? "kickoff"
                : at === fresh.length - 1
                  ? "roundoff"
                  : "checkpoint";
          library.plans.push(
            madePlan({
              id: crypto.randomUUID(),
              projectId: action.projectId,
              title: action.title,
              date: one.date,
              time: one.time,
              zone: one.zone,
              minutes: one.minutes,
              people: people.map((each) => ({...each})),
              guests: [...guests],
              items: [],
              type,
              parts: partsFor(type),
              series:
                seriesId === null
                  ? null
                  : {id: seriesId, weeks, slot: one.date},
              ownerId: owner,
              event: {
                id: one.id,
                url: one.url,
                meet: one.meet,
                invited: action.people,
                sentAt: now,
                by: owner,
                master: seriesId === null ? "" : action.master,
                organiser: action.organiser,
                foreign: !action.mine,
              },
              createdAt: now,
            }),
          );
        }

        break;
      }

      case "plan-people-copy": {
        const plan = find(library.plans, action.id, "Meeting");
        for (const one of seriesScope(library, plan, action.scope)) {
          if (one.id !== plan.id) {
            one.people = plan.people.map((each) => ({...each}));
            one.guests = [...plan.guests];
          }
        }

        break;
      }

      case "plan-guest": {
        const plan = find(library.plans, action.id, "Meeting");
        plan.guests = plan.guests.filter((one) => one !== action.email);
        if (action.on) {
          plan.guests.push(action.email);
        }

        break;
      }

      case "plan-question": {
        const plan = find(library.plans, action.id, "Meeting");
        const question = find(library.questions, action.questionId, "Question");
        if (!action.on) {
          plan.items = plan.items.filter(
            (item) => item.questionId !== question.id,
          );
        } else if (question.projectId !== plan.projectId) {
          throw new Error("A meeting is about topics of its own project.");
        } else if (
          plan.items.every((item) => item.questionId !== question.id)
        ) {
          plan.items.push({
            questionId: question.id,
            goal: "",
            ownerId: null,
            success: "",
            toTry: "",
            tried: "",
            outcome: "",
          });
        }

        break;
      }

      case "plan-item": {
        const {type, id, questionId, ...changes} = action;
        const item = find(library.plans, id, "Meeting").items.find(
          (one) => one.questionId === questionId,
        );
        if (!item) {
          throw new Error("That topic is not on this meeting.");
        }

        if (changes.ownerId !== undefined && changes.ownerId !== null) {
          find(library.people, changes.ownerId, "Person");
        }

        Object.assign(
          item,
          Object.fromEntries(
            Object.entries(changes).filter(([, value]) => value !== undefined),
          ),
        );
        break;
      }

      case "plan-person": {
        const plan = find(library.plans, action.id, "Meeting");
        const {id} = personFor(library, action.name);
        if (plan.people.every((one) => one.personId !== id)) {
          plan.people.push({personId: id, role: ""});
        }

        break;
      }

      // Someone who is in the meeting only as the owner of a goal is put in
      // it by being given a role.
      case "plan-role": {
        const plan = find(library.plans, action.id, "Meeting");
        find(library.people, action.personId, "Person");
        const one = plan.people.find(
          (candidate) => candidate.personId === action.personId,
        );
        if (one) {
          one.role = action.role;
        } else {
          plan.people.push({personId: action.personId, role: action.role});
        }

        break;
      }

      case "plan-drop-person": {
        const plan = find(library.plans, action.id, "Meeting");
        plan.people = plan.people.filter(
          (one) => one.personId !== action.personId,
        );
        break;
      }

      case "plan-held": {
        find(library.plans, action.id, "Meeting").held = action.held;
        break;
      }

      case "plan-thread": {
        find(library.plans, action.id, "Meeting").thread = action.thread;
        break;
      }

      // One that is in the calendar is taken out of it first (see
      // cancelPlanEvent), so that no event is left behind without it.
      case "delete-plan": {
        const gone = seriesScope(
          library,
          find(library.plans, action.id, "Meeting"),
          action.scope,
        );
        if (
          action.events !== "keep" &&
          gone.some((one) => one.event !== null)
        ) {
          throw new Error(
            gone.length === 1
              ? "Cancel the meeting's calendar event first."
              : "Cancel the calendar events of these meetings first.",
          );
        }

        for (const one of gone) {
          remove(library.plans, one.id, "Meeting");
        }

        break;
      }

      // Acting needs seeing; the library's place on the service keeps its
      // id once it has one.
      case "agents": {
        library.agents = {
          see: action.see,
          act: action.see && action.act,
          approve: action.see && action.approve,
          space:
            library.agents.space ?? (action.see ? crypto.randomUUID() : null),
          // Seeing switched off, the window has taken them off the service.
          kept: action.see ? library.agents.kept : [],
        };
        break;
      }

      case "agents-keep": {
        find(library.projects, action.id, "Project");
        if (!library.agents.kept.includes(action.id)) {
          library.agents.kept.push(action.id);
        }

        break;
      }

      case "visit-project": {
        find(library.projects, action.id, "Project").openedAt = now;
        break;
      }

      // Its meetings go with it, so none of them may still be in the
      // calendar, where its event would be left behind.
      case "delete-project": {
        if (
          library.plans.some(
            (plan) => plan.projectId === action.id && plan.event !== null,
          )
        ) {
          throw new Error(
            "A meeting of this project is in Google Calendar. Cancel its event first.",
          );
        }

        removeProject(library, action.id);
        break;
      }

      case "save-paper": {
        checkProject(action.projectId);
        const paper = find(library.papers, action.id, "Paper");
        const before = paper.projectId;
        Object.assign(paper, {
          title: action.title,
          tags: action.tags,
          ...(action.kind !== undefined && {kind: action.kind}),
          ...(action.description !== undefined && {
            description: action.description,
          }),
        });
        if (action.projectId !== before) {
          // Filed under another project, or under none: it is in the one
          // it is filed under once, and out of the one it was filed under
          // unless it is shared there as well. Filed under none while it
          // is shared somewhere, it is filed there; one that came from a
          // project and is in none any more leaves the library.
          paper.projectId = action.projectId;
          paper.shares = paper.shares.filter((one) => one !== action.projectId);
          if (before !== null && !paper.shares.includes(before)) {
            offReading(library, paper.id, before);
          }

          if (paper.projectId === null) {
            paper.projectId = paper.shares.shift() ?? null;
          }

          if (paper.origin === "shared" && paper.projectId === null) {
            removePaper(library, paper.id);
          }
        }

        break;
      }

      case "mark-paper": {
        find(library.papers, action.id, "Paper").kind = action.kind;
        break;
      }

      case "paper-share": {
        const paper = find(library.papers, action.id, "Paper");
        if (paper.ofAnswer) {
          throw new Error("An answer's file is the answer's, and no artifact.");
        }

        if (action.on) {
          find(library.projects, action.projectId, "Project");
          if (paper.projectId === null) {
            paper.projectId = action.projectId;
          } else if (!paperProjects(paper).includes(action.projectId)) {
            paper.shares.push(action.projectId);
          }
        } else {
          unshare(library, paper.id, action.projectId);
        }

        break;
      }

      case "delete-paper": {
        orphans.push(this.fileOf(find(library.papers, action.id, "Paper")));
        removePaper(library, action.id);
        break;
      }

      case "ask": {
        checkProject(action.projectId);
        library.questions.push({
          id: crypto.randomUUID(),
          text: action.text,
          detail: action.detail,
          projectId: action.projectId,
          createdAt: now,
          askedBy: action.askedBy,
          threads: action.threads,
          sentTo: null,
          sentAt: null,
          askedOn: action.askedOn,
          people: [],
          sample: false,
        });
        break;
      }

      case "save-question": {
        checkProject(action.projectId);
        Object.assign(find(library.questions, action.id, "Question"), {
          text: action.text,
          detail: action.detail,
          projectId: action.projectId,
          askedBy: action.askedBy,
          threads: action.threads,
          ...(action.askedOn !== undefined && {askedOn: action.askedOn}),
        });
        break;
      }

      // Each name once, whatever its case, as it was first written.
      case "question-people": {
        const seen = new Set<string>();
        find(library.questions, action.id, "Question").people =
          action.people.filter((name) => {
            const key = name.toLowerCase();
            return !seen.has(key) && Boolean(seen.add(key));
          });
        break;
      }

      case "send-questions": {
        for (const id of action.ids) {
          Object.assign(find(library.questions, id, "Question"), {
            sentTo: action.to,
            sentAt: action.to === null ? null : now,
          });
        }

        break;
      }

      // Its answers go with it.
      case "delete-question": {
        remove(library.questions, action.id, "Question");
        library.answers = library.answers.filter(
          (answer) => answer.questionId !== action.id,
        );
        break;
      }

      case "answer": {
        find(library.questions, action.questionId, "Question");
        checkPaper(action.paperId);
        library.answers.push({
          id: crypto.randomUUID(),
          questionId: action.questionId,
          text: action.text,
          paperId: action.paperId,
          createdAt: now,
          title: action.title,
          from: action.from,
          verdict: action.verdict,
          summary: action.summary,
          answeredOn: action.answeredOn,
        });
        break;
      }

      case "save-answer": {
        checkPaper(action.paperId);
        Object.assign(find(library.answers, action.id, "Answer"), {
          text: action.text,
          paperId: action.paperId,
          title: action.title,
          from: action.from,
          verdict: action.verdict,
          summary: action.summary,
          ...(action.answeredOn !== undefined && {
            answeredOn: action.answeredOn,
          }),
        });
        break;
      }

      case "delete-answer": {
        remove(library.answers, action.id, "Answer");
        break;
      }

      case "save-sprint": {
        library.schedule = {
          event: null,
          sprint: action.sprint,
          dismissed: false,
        };
        break;
      }

      // A new or changed event is announced again.
      case "save-event": {
        const event = {
          label: action.label,
          date: action.date,
          end: action.end,
          place: action.place,
          detail: action.detail,
          dismissed: false,
        };
        if (action.id === null) {
          library.events.push({id: crypto.randomUUID(), ...event});
        } else {
          Object.assign(find(library.events, action.id, "Event"), event);
        }

        break;
      }

      case "delete-event": {
        remove(library.events, action.id, "Event");
        break;
      }

      case "dismiss-event": {
        find(library.events, action.id, "Event").dismissed = true;
        break;
      }

      case "owe": {
        const project = find(library.projects, action.projectId, "Project");
        const me = library.people.find((one) => one.id === library.me);
        if (me?.zulipId === null || me === undefined) {
          throw new Error("It is not known whose library this is.");
        }

        const effect = {what: action.what, about: action.about};
        if (
          effectProject(library, effect) !== project.id ||
          !effectOpen(library, effect, new Date(now))
        ) {
          throw new Error("That is not due as things stand.");
        }

        const known = project.owed.find(
          (one) =>
            one.what === action.what &&
            one.about === action.about &&
            one.for === me.zulipId,
        );
        if (known) {
          known.reason = action.reason;
          known.via = action.via;
        } else {
          project.owed.push({
            id: crypto.randomUUID(),
            ...effect,
            for: me.zulipId,
            since: now,
            reason: action.reason,
            via: action.via,
          });
        }

        break;
      }

      case "owed-drop": {
        const project = find(library.projects, action.projectId, "Project");
        find(project.owed, action.owedId, "What is owed");
        project.owed = project.owed.filter((one) => one.id !== action.owedId);
        break;
      }
    }

    tidyPlans(library);
    tidyOwed(library, new Date(now));

    // The file an answer names is that answer's own from then on; and an
    // answer's file that no answer names any more goes, unless it was only
    // just attached for an answer that is still being written.
    const named = new Set(library.answers.map((answer) => answer.paperId));
    for (const paper of library.papers) {
      if (named.has(paper.id)) {
        paper.ofAnswer = true;
        this.attached.delete(paper.id);
      }
    }

    const unnamed = library.papers.filter(
      (one) => one.ofAnswer && !named.has(one.id) && !this.attached.has(one.id),
    );
    for (const paper of unnamed) {
      orphans.push(this.fileOf(paper));
      remove(library.papers, paper.id, "Paper");
    }

    // An observer reads a project and changes nothing in it: not what it
    // says, its to-dos, topics or meetings. Taking oneself out is theirs.
    // Nor is it a change of theirs what the app notes by itself: what
    // people are called in Zulip, that a reminder was sent.
    if (
      !(action.type === "drop-member" && action.personId === library.me) &&
      action.type !== "delete-project" &&
      action.type !== "sync-people" &&
      action.type !== "plan-reminded" &&
      action.type !== "plan-scheduled" &&
      action.type !== "follow-announced"
    ) {
      for (const [id, was] of observed) {
        const project = library.projects.find((one) => one.id === id);
        if (project && projectHolds(library, id) !== was.holds) {
          // By the name it has, not one the refused change would give it.
          throw new Error(
            `You are an observer of ${was.title}: an observer reads a project and changes nothing in it.`,
          );
        }
      }
    }

    const written = this.write(library);
    for (const orphan of orphans) {
      fs.rmSync(orphan, {force: true});
    }

    this.dropFiles(hadPapers, written);
    return written;
  }
}
