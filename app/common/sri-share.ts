// Shared projects: what of a project is kept on the overlay service for the
// people in it, and how what they changed there is brought together with
// what was changed here.
//
// A shared project is a set of documents, each a small JSON object with a
// kind and an id: the project itself, each of its questions, their answers,
// each planned meeting, and for each person in it the Google account linked
// to them. The service does not look inside a document; this file alone says
// what they hold. Files (artifacts, an answer's file) are not shared.
//
// People are known here by a library's own ids, which differ from computer
// to computer, so a document names a person by their Zulip number and name
// (`Who`) and each library finds or makes its own person for it.

import {z} from "zod";

import {
  type SriLibrary,
  type SriPerson,
  paperProjects,
  sriAnswerSchema,
  sriEventSchema,
  sriFollowCardSchema,
  sriPaperSchema,
  sriPlanSchema,
  sriProjectSchema,
  sriQuestionSchema,
  sriScheduleSchema,
} from "./sri.ts";

export type ShareBody = Record<string, unknown>;
// What a project is made of to the service: bodies by "kind/id".
export type ShareDocs = Map<string, ShareBody>;

const whoSchema = z.object({
  z: z.number().int().positive().nullable().catch(null),
  n: z.string().catch(""),
});
type Who = z.infer<typeof whoSchema>;

export const shareKey = (kind: string, id: string): string => `${kind}/${id}`;
export function splitKey(key: string): {kind: string; id: string} {
  const at = key.indexOf("/");
  return {kind: key.slice(0, at), id: key.slice(at + 1)};
}

// ------------------------------------------------------------ a library out

// A project of this library as the documents that are shared of it.
export function sharedDocs(library: SriLibrary, projectId: string): ShareDocs {
  const docs: ShareDocs = new Map();
  const project = library.projects.find((one) => one.id === projectId);
  if (!project) {
    return docs;
  }

  const who = (id: string | null): Who | null => {
    const person = library.people.find((one) => one.id === id);
    return person ? {z: person.zulipId, n: person.name} : null;
  };

  const named = new Set<string>(project.members.map((one) => one.personId));
  docs.set(shareKey("project", project.id), {
    title: project.title,
    description: project.description,
    notes: project.notes,
    // Whose a next step is, is said as people are everywhere here.
    tasks: project.tasks.map(({ownerId, ...task}) => {
      if (ownerId !== null) {
        named.add(ownerId);
      }

      return {...task, owner: who(ownerId)};
    }),
    channel: project.channel,
    meetings: project.meetings,
    links: project.links,
    owed: project.owed,
    // What a member is beside manager or member: the scientific lead, an
    // observer. Who is in the project at all is the service's to say.
    seats: project.members.flatMap((member) => {
      const person = who(member.personId);
      return person && member.as !== "" ? [{who: person, as: member.as}] : [];
    }),
    createdAt: project.createdAt,
  });
  const questions = new Set<string>();
  for (const question of library.questions) {
    if (question.projectId === project.id) {
      const {id, projectId: _, ...body} = question;
      questions.add(id);
      docs.set(shareKey("question", id), body);
    }
  }

  for (const answer of library.answers) {
    if (questions.has(answer.questionId)) {
      // Its file stays on the computer it was attached on.
      const {id, paperId: _, ...body} = answer;
      docs.set(shareKey("answer", id), body);
    }
  }

  for (const plan of library.plans) {
    if (plan.projectId !== project.id) {
      continue;
    }

    const {
      id,
      projectId: _,
      people,
      items,
      event,
      reading,
      ownerId,
      ...rest
    } = plan;
    if (ownerId !== null) {
      named.add(ownerId);
    }

    for (const one of people) {
      named.add(one.personId);
    }

    docs.set(shareKey("plan", id), {
      ...rest,
      owner: who(ownerId),
      people: people.flatMap((one) => {
        const person = who(one.personId);
        return person ? [{who: person, role: one.role}] : [];
      }),
      items: items.map(({ownerId, ...item}) => {
        if (ownerId !== null) {
          named.add(ownerId);
        }

        return {...item, owner: who(ownerId)};
      }),
      event: event === null ? null : {...event, by: who(event.by)},
      // What is to be read: its name and where it is in Zulip, and which
      // artifact it is where that artifact is shared in this project (it
      // is then the same one on every computer). Otherwise which artifact
      // of this library it is, is this computer's own.
      reading: reading.map(({paperId, ...one}) => ({
        ...one,
        ...(paperId !== null &&
          library.papers.some(
            (paper) =>
              paper.id === paperId &&
              !paper.ofAnswer &&
              paperProjects(paper).includes(project.id),
          ) && {paper: paperId}),
      })),
    });
  }

  // The artifacts shared in it: what is said of each. The file itself is
  // kept with the project on the service, under the artifact's id
  // (app/main/sri-files.ts).
  for (const paper of library.papers) {
    if (!paper.ofAnswer && paperProjects(paper).includes(project.id)) {
      docs.set(shareKey("paper", paper.id), {
        title: paper.title,
        fileName: paper.fileName,
        size: paper.size,
        tags: paper.tags,
        kind: paper.kind,
        description: paper.description,
        by: paper.by,
        sha256: paper.sha256,
        createdAt: paper.createdAt,
      });
    }
  }

  // The Google account linked to each person of the project who has a Zulip
  // account: known to everyone in the project.
  for (const person of library.people) {
    if (named.has(person.id) && person.zulipId !== null) {
      docs.set(shareKey("person", String(person.zulipId)), {
        name: person.name,
        google: person.google,
      });
    }
  }

  return docs;
}

// ------------------------------------------------------------- bringing together

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, at) => same(item, b[at]));
  }

  if (plain(a) && plain(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) => same(a[key], b[key]));
  }

  return false;
}

// What tells one item of a list from another: a next step's id, the
// question a meeting's item is about, the person a role is of.
function identity(item: unknown): string | undefined {
  if (!plain(item)) {
    return undefined;
  }

  if (typeof item.id === "string") {
    return item.id;
  }

  if (typeof item.questionId === "string") {
    return item.questionId;
  }

  // A change of where a next step stands: told apart by when it was made,
  // by whom and to what, so that two made at once on two computers are
  // both kept.
  if (typeof item.at === "string" && typeof item.status === "string") {
    return `${item.at}/${String(item.by)}/${item.status}`;
  }

  const who = whoSchema.safeParse(item.who);
  return who.success ? String(who.data.z ?? who.data.n) : undefined;
}

// The lines two texts have in common, in order: pairs of where each is in
// `a` and in `b`. The ends they share are matched as they stand, and only
// what lies between is compared line against line; where that is too much
// to compare, it counts as changed in one piece.
function commonLines(a: string[], b: string[]): Array<[number, number]> {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    head++;
  }

  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a.at(-1 - tail) === b.at(-1 - tail)
  ) {
    tail++;
  }

  const pairs: Array<[number, number]> = [];
  for (let at = 0; at < head; at++) {
    pairs.push([at, at]);
  }

  const rows = a.length - head - tail;
  const columns = b.length - head - tail;
  if (rows > 0 && columns > 0 && rows * columns <= 4_000_000) {
    // The longest run of lines in common, from each place to the end.
    const width = columns + 1;
    const longest = new Uint16Array((rows + 1) * width);
    for (let row = rows - 1; row >= 0; row--) {
      for (let column = columns - 1; column >= 0; column--) {
        longest[row * width + column] =
          a[head + row] === b[head + column]
            ? longest[(row + 1) * width + column + 1]! + 1
            : Math.max(
                longest[(row + 1) * width + column]!,
                longest[row * width + column + 1]!,
              );
      }
    }

    let row = 0;
    let column = 0;
    while (row < rows && column < columns) {
      if (a[head + row] === b[head + column]) {
        pairs.push([head + row, head + column]);
        row++;
        column++;
      } else if (
        longest[(row + 1) * width + column]! >=
        longest[row * width + column + 1]!
      ) {
        row++;
      } else {
        column++;
      }
    }
  }

  for (let at = tail; at > 0; at--) {
    pairs.push([a.length - at, b.length - at]);
  }

  return pairs;
}

const sameLines = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((line, at) => line === b[at]);
const startsWith = (lines: string[], start: string[]): boolean =>
  sameLines(lines.slice(0, start.length), start);
const endsWith = (lines: string[], end: string[]): boolean =>
  end.length <= lines.length &&
  sameLines(lines.slice(lines.length - end.length), end);

// A stretch of a text that both sides changed, each from `base`. Where one
// only wrote before or after what the other changed, both are taken, in
// that order. Otherwise neither is dropped: the server's lines stand first
// and this side's after them, for a person to make one of.
function bothChanged(
  base: string[],
  local: string[],
  server: string[],
): string[] {
  if (sameLines(local, server)) {
    return local;
  }

  if (base.length > 0) {
    if (startsWith(server, base)) {
      return [...local, ...server.slice(base.length)];
    }

    if (endsWith(server, base)) {
      return [...server.slice(0, server.length - base.length), ...local];
    }

    if (startsWith(local, base)) {
      return [...server, ...local.slice(base.length)];
    }

    if (endsWith(local, base)) {
      return [...local.slice(0, local.length - base.length), ...server];
    }
  }

  return [...server, ...local];
}

// A text of several lines (notes, a question's statement) that was changed
// here and there at once, brought together line by line: what only one
// side changed is taken from it, and where both changed the same lines
// nothing that either wrote is lost (`bothChanged`).
export function mergeText(base: string, local: string, server: string): string {
  if (local === base || local === server) {
    return server;
  }

  if (server === base) {
    return local;
  }

  const from = base.split("\n");
  const here = local.split("\n");
  const there = server.split("\n");
  const inLocal = new Map(commonLines(from, here));
  const inServer = new Map(commonLines(from, there));
  const merged: string[] = [];
  let b = 0;
  let l = 0;
  let s = 0;
  const stretch = (toBase: number, toLocal: number, toServer: number): void => {
    const was = from.slice(b, toBase);
    const mine = here.slice(l, toLocal);
    const theirs = there.slice(s, toServer);
    if (sameLines(mine, was)) {
      merged.push(...theirs);
    } else if (sameLines(theirs, was)) {
      merged.push(...mine);
    } else {
      merged.push(...bothChanged(was, mine, theirs));
    }
  };

  for (let at = 0; at < from.length; at++) {
    const atLocal = inLocal.get(at);
    const atServer = inServer.get(at);
    // A line that all three have: what lies before it is settled first.
    if (atLocal !== undefined && atServer !== undefined) {
      stretch(at, atLocal, atServer);
      merged.push(from[at]!);
      b = at + 1;
      l = atLocal + 1;
      s = atServer + 1;
    }
  }

  stretch(from.length, here.length, there.length);
  return merged.join("\n");
}

// A document as it is sent by the tool for agents, which may have been
// built from an older state of this code than the app that wrote the
// document: whatever the document had (`base`) that the tool's forms do not
// keep (`local` is without it) stays as it was. Every field these forms
// know is always written, so one that is missing is one they do not know.
// Things of a list are matched as everywhere here; one that is gone from
// the list is gone.
export function withUnknown(base: unknown, local: unknown): unknown {
  if (plain(base) && plain(local)) {
    const whole: Record<string, unknown> = {...local};
    for (const [key, value] of Object.entries(base)) {
      whole[key] = key in local ? withUnknown(value, local[key]) : value;
    }

    return whole;
  }

  if (Array.isArray(base) && Array.isArray(local)) {
    const was = new Map<string, unknown>();
    for (const item of base) {
      const id = identity(item);
      if (id !== undefined) {
        was.set(id, item);
      }
    }

    return local.map((item: unknown) => {
      const id = identity(item);
      return id !== undefined && was.has(id)
        ? withUnknown(was.get(id), item)
        : item;
    });
  }

  return local;
}

// What was changed here (`local`) and what was changed there (`server`),
// both from the same earlier state (`base`), as one. `undefined` is "not
// there". Whatever only one side changed is taken from that side. Objects
// are brought together field by field, lists of things with an identity
// item by item, lists of plain values as sets, and a text of several lines
// line by line (`mergeText`). Where both changed the same plain value
// otherwise, the server's stands: it was there first.
export function merge3(
  base: unknown,
  local: unknown,
  server: unknown,
): unknown {
  if (same(local, base)) {
    return server;
  }

  if (same(server, base) || same(local, server)) {
    return local;
  }

  // A name of one line is one thing and cannot be two people's at once; a
  // text of several lines can.
  if (
    typeof local === "string" &&
    typeof server === "string" &&
    (base === undefined || typeof base === "string") &&
    [base ?? "", local, server].some((text) => text.includes("\n"))
  ) {
    return mergeText(base ?? "", local, server);
  }

  if (plain(local) && plain(server)) {
    const from = plain(base) ? base : {};
    const merged: Record<string, unknown> = {};
    for (const key of new Set([
      ...Object.keys(server),
      ...Object.keys(local),
    ])) {
      const value = merge3(from[key], local[key], server[key]);
      if (value !== undefined) {
        merged[key] = value;
      }
    }

    return merged;
  }

  if (Array.isArray(local) && Array.isArray(server)) {
    const from = Array.isArray(base) ? base : [];
    const all: unknown[] = [...from, ...local, ...server];
    if (all.every((item) => identity(item) !== undefined)) {
      const find = (list: unknown[], id: string): unknown =>
        list.find((item) => identity(item) === id);
      const order = [
        ...new Set([...server, ...local].map((item) => identity(item)!)),
      ];
      return order.flatMap((id) => {
        const value = merge3(find(from, id), find(local, id), find(server, id));
        return value === undefined ? [] : [value];
      });
    }

    if (all.every((item) => typeof item !== "object" || item === null)) {
      // Plain values: what the server has, with what was added here and
      // without what was taken away here.
      const added = local.filter((item) => !from.includes(item));
      const removed = new Set(from.filter((item) => !local.includes(item)));
      return [
        ...new Set([...server.filter((item) => !removed.has(item)), ...added]),
      ];
    }
  }

  // Deleted there and changed here, the deletion stands; deleted here and
  // changed there, the change does.
  return server;
}

// -------------------------------------------------------------- a library in

// The person of this library a document means: the one with that Zulip
// number, or of that name, or a new one.
function personOf(library: SriLibrary, who: unknown): SriPerson | undefined {
  const read = whoSchema.safeParse(who);
  if (!read.success || (read.data.z === null && read.data.n.trim() === "")) {
    return undefined;
  }

  const {z: zulipId, n} = read.data;
  const name = n.trim().slice(0, 120);
  let person =
    zulipId === null
      ? undefined
      : library.people.find((one) => one.zulipId === zulipId);
  person ??= library.people.find(
    (one) =>
      (zulipId === null || one.zulipId === null) &&
      one.name.toLowerCase() === name.toLowerCase(),
  );
  if (!person) {
    person = {
      id: crypto.randomUUID(),
      name: name === "" ? `Zulip account ${zulipId}` : name,
      zulipId,
      google: "",
    };
    library.people.push(person);
  } else if (person.zulipId === null && zulipId !== null) {
    person.zulipId = zulipId;
  }

  return person;
}

// The kinds of document this version of the app writes, in a project and
// in the library's own place. Any other kind is a later version's.
export const shareKinds = new Set([
  "project",
  "question",
  "answer",
  "plan",
  "person",
  "paper",
  "space",
  "event",
  "sprint",
  "held",
  "transcript",
  "transcript-shared",
  "request",
]);

// Takes a project out of a library with what is the project's: its
// meetings, its topics and their answers. The person's own artifacts stay,
// in no project; those that came from it go.
export function forgetProject(library: SriLibrary, projectId: string): void {
  library.projects = library.projects.filter((one) => one.id !== projectId);
  library.plans = library.plans.filter((one) => one.projectId !== projectId);
  const topics = new Set(
    library.questions
      .filter((one) => one.projectId === projectId)
      .map((one) => one.id),
  );
  library.questions = library.questions.filter((one) => !topics.has(one.id));
  const files = new Set(
    library.answers
      .filter((one) => topics.has(one.questionId))
      .flatMap((one) => (one.paperId === null ? [] : [one.paperId])),
  );
  library.answers = library.answers.filter(
    (one) => !topics.has(one.questionId),
  );
  // An answer's own file goes with its answer.
  library.papers = library.papers.filter(
    (one) => !(one.ofAnswer && files.has(one.id)),
  );
  for (const paper of [...library.papers]) {
    unshare(library, paper.id, projectId);
  }
}

// Takes an artifact out of a project, as the project's documents say: one
// that came from a project and is in none any more goes; the person's own
// stays, filed under another project it is shared in or under none.
// Returns whether the artifact itself went.
export function unshare(
  library: SriLibrary,
  id: string,
  projectId: string,
): boolean {
  const paper = library.papers.find((one) => one.id === id);
  if (!paper || !paperProjects(paper).includes(projectId)) {
    return false;
  }

  paper.shares = paper.shares.filter((one) => one !== projectId);
  if (paper.projectId === projectId) {
    paper.projectId = paper.shares.shift() ?? null;
  }

  offReading(library, id, projectId);
  if (paper.origin !== "shared" || paper.projectId !== null) {
    return false;
  }

  library.papers = library.papers.filter((one) => one.id !== id);
  for (const answer of library.answers) {
    if (answer.paperId === id) {
      answer.paperId = null;
    }
  }

  offReading(library, id);
  return true;
}

// Takes an artifact off what is to be read before the meetings of a
// project, or of every project: unless its file is in Zulip for the
// others, in which case its name and that place stay.
export function offReading(
  library: SriLibrary,
  id: string,
  projectId?: string,
): void {
  for (const plan of library.plans) {
    if (projectId === undefined || plan.projectId === projectId) {
      plan.reading = plan.reading.flatMap((one) =>
        one.paperId === id
          ? one.url === ""
            ? []
            : [{...one, paperId: null}]
          : [one],
      );
    }
  }
}

function put<Item extends {id: string}>(items: Item[], item: Item): void {
  const at = items.findIndex((one) => one.id === item.id);
  if (at === -1) {
    items.push(item);
  } else {
    items[at] = item;
  }
}

// Writes documents into a library: each as it now is, or `undefined` for one
// that is gone. A document that does not have the form of its kind is left
// out, so that a library is never made invalid by what the service sends.
// `members`, when given, is who is in the project according to the service,
// which alone says so for a shared project.
export function applyDocs(
  library: SriLibrary,
  projectId: string,
  docs: Map<string, ShareBody | undefined>,
  members?: Array<{user_id: number; role: "owner" | "member"}>,
): void {
  const ordered = [...docs].toSorted(([a], [b]) => {
    // The project before what is in it, people before what names them,
    // questions before their answers and meetings.
    const rank = ["project", "person", "paper", "question", "answer", "plan"];
    return rank.indexOf(splitKey(a).kind) - rank.indexOf(splitKey(b).kind);
  });
  for (const [key, body] of ordered) {
    const {kind, id} = splitKey(key);
    switch (kind) {
      case "project": {
        const known = library.projects.find((one) => one.id === projectId);
        const tasks = z
          .array(z.looseObject({owner: z.unknown().optional()}))
          .catch([])
          .parse(body?.tasks);
        const read = sriProjectSchema.safeParse({
          openedAt: null,
          createdAt: new Date().toISOString(),
          // A document written by an app from before these were kept says
          // nothing of them, which is not to say that they are gone.
          ...(known && {
            meetings: known.meetings,
            links: known.links,
            owed: known.owed,
          }),
          ...body,
          tasks: tasks.map(({owner, ...task}) => ({
            ...task,
            ownerId: personOf(library, owner)?.id ?? null,
          })),
          id: projectId,
          members: known?.members ?? [],
          shared: true,
          left: false,
          channelPeople: known?.channelPeople ?? [],
          ...(known && {openedAt: known.openedAt}),
        });
        if (body !== undefined && id === projectId && read.success) {
          // The same link put there on two computers at once is one link.
          const urls = new Set<string>();
          read.data.links = read.data.links.filter((link) => {
            const first = !urls.has(link.url);
            urls.add(link.url);
            return first;
          });
          put(library.projects, read.data);
        }

        break;
      }

      case "person": {
        const person = personOf(library, {z: Number(id), n: body?.name});
        const google = z
          .union([z.literal(""), z.email().max(200)])
          .safeParse(body?.google);
        if (person && body !== undefined && google.success) {
          person.google = google.data.toLowerCase();
          if (typeof body.name === "string" && body.name.trim() !== "") {
            person.name = body.name.trim().slice(0, 120);
          }
        }

        break;
      }

      case "question": {
        if (body === undefined) {
          library.questions = library.questions.filter(
            (one) => one.id !== id || one.projectId !== projectId,
          );
          break;
        }

        const read = sriQuestionSchema.safeParse({...body, id, projectId});
        if (read.success) {
          put(library.questions, read.data);
        }

        break;
      }

      case "answer": {
        const known = library.answers.find((one) => one.id === id);
        if (body === undefined) {
          library.answers = library.answers.filter((one) => one.id !== id);
          break;
        }

        const read = sriAnswerSchema.safeParse({
          ...body,
          id,
          paperId: known?.paperId ?? null,
        });
        if (
          read.success &&
          library.questions.some(
            (one) =>
              one.id === read.data.questionId && one.projectId === projectId,
          )
        ) {
          put(library.answers, read.data);
        }

        break;
      }

      case "plan": {
        if (body === undefined) {
          library.plans = library.plans.filter(
            (one) => one.id !== id || one.projectId !== projectId,
          );
          break;
        }

        const people = z
          .array(
            z.object({
              who: z.unknown().optional(),
              role: z.string().catch(""),
            }),
          )
          .catch([])
          .parse(body.people);
        const items = z
          .array(z.looseObject({owner: z.unknown().optional()}))
          .catch([])
          .parse(body.items);
        const event = z
          .looseObject({by: z.unknown().optional()})
          .nullable()
          .catch(null)
          .parse(body.event);
        const here = library.plans.find((one) => one.id === id);
        const reading = z
          .array(z.looseObject({id: z.string()}))
          .catch([])
          .parse(body.reading);
        // A card of what follows that cannot be read (written by a tool, or
        // by a later version) is left out; the meeting and its other cards
        // stand.
        const follow = z
          .looseObject({
            cards: z.array(z.unknown()).catch([]),
            by: z.string().catch(""),
            from: z.string().catch(""),
          })
          .nullable()
          .catch(null)
          .parse(body.follow);
        const read = sriPlanSchema.safeParse({
          // As with a project: an app from before these were kept writes
          // the meeting without them, and they stay as they are here.
          ...(here && {
            objectives: here.objectives,
            place: here.place,
            // Nor does it know of a reminder that waits in Zulip, which
            // forgotten would be scheduled a second time.
            scheduled: here.scheduled,
          }),
          ...body,
          // That the meeting's people were reminded of its memo is never
          // taken back: not by a document that leaves it out (an app from
          // before reminders), nor by one that says nobody was (a service
          // put back to an earlier day). Either way they would be written
          // to again. Of two times, the later stands.
          reminded:
            [here?.reminded, body.reminded]
              .filter(
                (one): one is string => typeof one === "string" && one !== "",
              )
              .toSorted()
              .at(-1) ?? "",
          id,
          projectId,
          ownerId: personOf(library, body.owner)?.id ?? null,
          follow:
            follow === null
              ? null
              : {
                  ...follow,
                  // Longer than is kept, they are cut, not refused.
                  by: follow.by.slice(0, 120),
                  from: follow.from.slice(0, 300),
                  cards: follow.cards
                    .filter(
                      (card) => sriFollowCardSchema.safeParse(card).success,
                    )
                    .slice(0, 80),
                },
          reading: reading.map((one) => ({
            ...one,
            // The artifact it is here; failing that the shared artifact
            // the document names, which is the same one everywhere.
            paperId:
              here?.reading.find((mine) => mine.id === one.id)?.paperId ??
              (typeof one.paper === "string" &&
              library.papers.some((paper) => paper.id === one.paper)
                ? one.paper
                : null),
          })),
          people: people.flatMap((one) => {
            const person = personOf(library, one.who);
            return person ? [{personId: person.id, role: one.role}] : [];
          }),
          items: items.map(({owner, ...item}) => ({
            ...item,
            ownerId: personOf(library, owner)?.id ?? null,
          })),
          event:
            event === null
              ? null
              : {...event, by: personOf(library, event.by)?.id ?? null},
        });
        if (read.success) {
          put(library.plans, read.data);
        }

        break;
      }

      // An artifact shared in the project. What is said of it is the
      // same for everyone; whether its file is on this computer, when it
      // was last opened here and which other projects it is in are this
      // library's own.
      case "paper": {
        const known = library.papers.find((one) => one.id === id);
        if (body === undefined) {
          if (known) {
            unshare(library, known.id, projectId);
          }

          break;
        }

        const read = sriPaperSchema.safeParse({
          openedAt: null,
          ...body,
          id,
          // Filed where it is filed here, or under this project if it is
          // filed nowhere; a further project only where it is filed under
          // another one.
          projectId: known?.projectId ?? projectId,
          shares: [
            ...new Set([
              ...(known?.shares ?? []),
              ...(known && known.projectId !== null ? [projectId] : []),
            ]),
          ].filter((one) => one !== (known?.projectId ?? projectId)),
          ofAnswer: false,
          here: known?.here ?? false,
          origin: known?.origin ?? "shared",
          ...(known && {openedAt: known.openedAt}),
          // The hash worked out here stands over none said there.
          ...(known &&
            known.sha256 !== "" &&
            body.sha256 === "" && {sha256: known.sha256}),
        });
        // The file is named after the artifact, wherever it is kept.
        if (read.success && read.data.fileName.startsWith(`${id}.`)) {
          put(library.papers, read.data);
        }

        break;
      }

      default: {
        // A kind a later version of the app shares: not this one's to keep.
        break;
      }
    }
  }

  const project = library.projects.find((one) => one.id === projectId);
  if (project && members) {
    const had = new Map(project.members.map((one) => [one.personId, one.as]));
    project.members = members.flatMap((member) => {
      const person = personOf(library, {z: member.user_id, n: ""});
      return person
        ? [
            {
              personId: person.id,
              role: member.role,
              as: member.role === "owner" ? "" : (had.get(person.id) ?? ""),
            },
          ]
        : [];
    });
  }

  // What each is beside manager or member, as the project's document says.
  const seats = z
    .array(z.object({who: z.unknown(), as: z.enum(["lead", "observer"])}))
    .safeParse(docs.get(shareKey("project", projectId))?.seats);
  if (project && seats.success) {
    // Two made the scientific lead on two computers at once: the first the
    // document names is the lead, the same one on every computer.
    let led = false;
    const said = new Map(
      seats.data.flatMap((seat) => {
        const person = personOf(library, seat.who);
        if (!person || (seat.as === "lead" && led)) {
          return [];
        }

        led ||= seat.as === "lead";
        return [[person.id, seat.as] as const];
      }),
    );
    for (const member of project.members) {
      member.as =
        member.role === "owner" ? "" : (said.get(member.personId) ?? "");
    }
  }

  // Answers of questions that are gone go with them, and a meeting is about
  // questions of its own project.
  const questions = new Map(
    library.questions.map((one) => [one.id, one.projectId]),
  );
  library.answers = library.answers.filter((one) =>
    questions.has(one.questionId),
  );
  for (const plan of library.plans) {
    plan.items = plan.items.filter(
      (item) => questions.get(item.questionId) === plan.projectId,
    );
  }
}

// ---------------------------------------------- the library's own place
//
// Where the person says so (`agents.see`), everything of the library that
// is in no project is kept on the service too, for the person's agents
// alone: in a project of its own that only the person is in (`agents.space`
// is its id). A document of kind "space" marks it. It is kept up to date
// like any shared project, with these differences:
//
// - Events, the sprint, questions that are in no project, their answers and
//   what is said about an artifact go both ways: an agent changes them
//   there, and they are brought together with what is here.
// - Meetings that were held, with their notes and what was said, go one
//   way: they are written there as they are here, and what an agent writes
//   over them is written over again.
// - A "request" is an agent asking this app to do what only it can (see
//   `agentRequestSchema`). The app answers by writing the outcome into it.
//
// The files themselves (an artifact's, an answer's) are kept with that
// project on the service, each under its artifact's id: the main process
// sends them (`sri-files-mirror` in app/main/sri.ts). A document of kind
// "paper" says what is said about one, and which answer it is the file of.

// The kinds of that place an agent may write as well as the app.
export const spaceBothWays = new Set([
  "event",
  "sprint",
  "question",
  "answer",
  "paper",
]);

// A meeting that was held, as an agent is given it.
export type HeldMeeting = {
  id: string;
  title: string;
  start: string;
  status: string;
  participants: string[];
  research: boolean | null;
  problem: string;
  notes: string;
  // The notes are the version that may be shared, not private ones.
  notesShared: boolean;
  approved: boolean;
  brief: unknown;
  driveUrl: string | null;
  // Where a research meeting's shared notes stand: each passage marked in
  // what was said (taken out, or kept after all), whether the notes can be
  // approved and why not, who approved them, whether they were saved
  // elsewhere (and so cannot change), and where in the collection.
  censored: Array<{
    id: number;
    quote: string;
    category: string;
    whole: boolean;
    removed: boolean;
  }>;
  approvable: boolean;
  reason: string;
  reviewer: string;
  locked: boolean;
  sriUrl: string | null;
  transcript: string;
  // What was said as it is shared, for a research meeting.
  transcriptShared: string | null;
};

// The service takes a document of at most 300 kB: a long text goes in parts.
const partLength = 150_000;
const parts = (text: string): string[] =>
  Array.from({length: Math.ceil(text.length / partLength)}, (_, at) =>
    text.slice(at * partLength, (at + 1) * partLength),
  );

// An id the service takes, for a thing whose own id may not be one.
const docId = (id: string): string =>
  id.replaceAll(/[^\w.:\-]/gv, "_").slice(0, 60);

export function spaceDocs(
  library: SriLibrary,
  held: HeldMeeting[],
  seenAt: string,
): ShareDocs {
  const docs: ShareDocs = new Map();
  const {space, see, act, approve} = library.agents;
  if (space === null || !see) {
    return docs;
  }

  const me = library.people.find((one) => one.id === library.me);
  docs.set(shareKey("space", space), {
    of: me?.zulipId ?? null,
    name: me?.name ?? "",
    act,
    // Whether an agent may say the person's own yes (`sriApprovals`).
    approve,
    // When this app last brought it up to date, to the quarter of an hour:
    // an agent tells from it whether the app is there to do what it asks.
    seenAt,
  });
  for (const {id, ...event} of library.events) {
    docs.set(shareKey("event", id), event);
  }

  if (library.schedule?.sprint) {
    docs.set(shareKey("sprint", "sprint"), {...library.schedule.sprint});
  }

  const loose = new Set<string>();
  for (const question of library.questions) {
    if (question.projectId === null) {
      const {id, projectId: _, ...body} = question;
      loose.add(id);
      docs.set(shareKey("question", id), body);
    }
  }

  for (const answer of library.answers) {
    if (loose.has(answer.questionId)) {
      const {id, paperId: _, ...body} = answer;
      docs.set(shareKey("answer", id), body);
    }
  }

  for (const {id, openedAt: _, ...paper} of library.papers) {
    docs.set(shareKey("paper", id), {
      ...paper,
      // The answer it is the file of, for one that is an answer's.
      answerId:
        library.answers.find((answer) => answer.paperId === id)?.id ?? null,
    });
  }

  for (const meeting of held) {
    const {id, transcript, transcriptShared, ...rest} = meeting;
    const said = parts(transcript);
    const shared = parts(transcriptShared ?? "");
    docs.set(shareKey("held", docId(id)), {
      ...rest,
      meeting: id,
      transcriptParts: said.length,
      transcriptSharedParts: transcriptShared === null ? null : shared.length,
    });
    for (const [at, text] of said.entries()) {
      docs.set(shareKey("transcript", `${docId(id)}.${at + 1}`), {
        meeting: id,
        part: at + 1,
        of: said.length,
        text,
      });
    }

    for (const [at, text] of shared.entries()) {
      docs.set(shareKey("transcript-shared", `${docId(id)}.${at + 1}`), {
        meeting: id,
        part: at + 1,
        of: shared.length,
        text,
      });
    }
  }

  return docs;
}

// Writes into the library what an agent changed in its own place: each
// document as it now is, or `undefined` for one that is gone. Only the
// kinds that go both ways are taken; one that has not its form is left out.
// On an agent's side (`agent`) it is what the app wrote that is taken in,
// into the library the agent's tool keeps: there an artifact is known by
// what is said about it alone, since its file stays on the service.
export function applySpaceDocs(
  library: SriLibrary,
  docs: Map<string, ShareBody | undefined>,
  agent = false,
): void {
  const ordered = [...docs].toSorted(([a], [b]) => {
    const rank = ["event", "sprint", "paper", "question", "answer"];
    return rank.indexOf(splitKey(a).kind) - rank.indexOf(splitKey(b).kind);
  });
  for (const [key, body] of ordered) {
    const {kind, id} = splitKey(key);
    switch (kind) {
      case "event": {
        if (body === undefined) {
          library.events = library.events.filter((one) => one.id !== id);
          break;
        }

        const read = sriEventSchema.safeParse({...body, id});
        if (read.success) {
          put(library.events, read.data);
        }

        break;
      }

      case "sprint": {
        const read = sriScheduleSchema.safeParse({
          event: null,
          sprint: body ?? null,
          dismissed: library.schedule?.dismissed ?? false,
        });
        if (read.success) {
          library.schedule = read.data;
        }

        break;
      }

      // What is said about an artifact that is here; its file is not the
      // service's to give or to take away.
      case "paper": {
        const known = library.papers.find((one) => one.id === id);
        if (agent) {
          const read = sriPaperSchema.safeParse({openedAt: null, ...body, id});
          if (body === undefined) {
            library.papers = library.papers.filter((one) => one.id !== id);
          } else if (read.success) {
            put(library.papers, {
              ...read.data,
              openedAt: known?.openedAt ?? null,
            });
          }

          break;
        }

        if (!known || body === undefined) {
          break;
        }

        const read = sriPaperSchema.safeParse({
          ...known,
          title: body.title,
          tags: body.tags,
          kind: body.kind,
          description: body.description,
          projectId: library.projects.some((one) => one.id === body.projectId)
            ? body.projectId
            : null,
        });
        if (read.success) {
          // Filed anew by an agent, it follows what holds when a person
          // files it: in the project it is filed under once, filed under
          // another it is shared in where it is filed under none, and one
          // that came from a project and is in none any more goes.
          const filed = read.data;
          filed.shares = filed.shares.filter((one) => one !== filed.projectId);
          filed.projectId ??= filed.shares.shift() ?? null;
          if (filed.origin === "shared" && filed.projectId === null) {
            library.papers = library.papers.filter((one) => one.id !== id);
            offReading(library, id);
          } else {
            put(library.papers, filed);
            if (
              known?.projectId != null &&
              !paperProjects(filed).includes(known.projectId)
            ) {
              offReading(library, id, known.projectId);
            }
          }
        }

        break;
      }

      case "question": {
        const known = library.questions.find((one) => one.id === id);
        if (known && known.projectId !== null) {
          break; // A project's question: not this place's to change.
        }

        if (body === undefined) {
          library.questions = library.questions.filter((one) => one.id !== id);
          break;
        }

        const read = sriQuestionSchema.safeParse({
          ...body,
          id,
          projectId: null,
        });
        if (read.success) {
          put(library.questions, read.data);
        }

        break;
      }

      case "answer": {
        const known = library.answers.find((one) => one.id === id);
        if (body === undefined) {
          const question = library.questions.find(
            (one) => one.id === known?.questionId,
          );
          if (question?.projectId === null) {
            library.answers = library.answers.filter((one) => one.id !== id);
          }

          break;
        }

        const read = sriAnswerSchema.safeParse({
          ...body,
          id,
          paperId: known?.paperId ?? null,
        });
        if (
          read.success &&
          library.questions.some(
            (one) => one.id === read.data.questionId && one.projectId === null,
          )
        ) {
          put(library.answers, read.data);
        }

        break;
      }

      default: {
        break;
      }
    }
  }

  const questions = new Set(library.questions.map((one) => one.id));
  library.answers = library.answers.filter((one) =>
    questions.has(one.questionId),
  );
}

// An agent asking this app to do what only the app can: `do` says what
// ("calendar", "post-meeting", "delete-project", "act", "held"), `args`
// about what. The app answers in the same document: `state` becomes
// "done", "failed" (it tried) or "refused" (it may not, or cannot tell
// what is meant), and `result` says in words how it went.
// What an agent may ask of a meeting that was held ("held") that is an
// approval of the person's: approving a research meeting's shared notes,
// and publishing them to Drive or to the collection. Like the other things
// that are a person's own yes (`sriApprovals` in sri.ts) these are done for
// an agent only where the person said so (`agents.approve`).
export const heldApprovals: ReadonlySet<string> = new Set([
  "approve",
  "drive",
  "collection",
]);

export const agentRequestSchema = z.object({
  do: z.string().max(40),
  // What is asked, in the agent's words, for the person to read.
  about: z.string().max(300).default(""),
  // Which agent asks, as it calls itself: kept through the app's answer,
  // after which the service names the person as who wrote last.
  by: z.string().max(80).default(""),
  args: z.record(z.string(), z.unknown()).default({}),
  state: z.enum(["asked", "done", "failed", "refused"]).default("asked"),
  askedAt: z.string().max(40).default(""),
  result: z.string().max(20_000).default(""),
  doneAt: z.string().max(40).default(""),
});
export type AgentRequest = z.infer<typeof agentRequestSchema>;

// ------------------------------------------------------- what the service says

const role = z.enum(["owner", "member"]);
const body = z.record(z.string(), z.unknown());

// GET /projects
export const shareListSchema = z.object({
  projects: z.array(
    z.object({id: z.uuid(), role, rev: z.number().int().nonnegative()}),
  ),
});

// GET /projects/<id>?since=<rev>
export const sharePulledSchema = z.object({
  rev: z.number().int().nonnegative(),
  role,
  members: z.array(z.object({user_id: z.number().int().positive(), role})),
  docs: z.array(
    z.object({
      kind: z.string(),
      id: z.string(),
      version: z.number().int().positive(),
      body: body.nullable(),
      // Who changed it last, and through which agent if through one. A
      // service from before agents says neither.
      updated_by: z.number().int().optional(),
      updated_via: z.string().optional(),
    }),
  ),
});
export type SharePulled = z.infer<typeof sharePulledSchema>;

// A change to send: a document as it now is here, or null for one deleted
// here, and the version it was changed from.
export const shareChangeSchema = z.object({
  kind: z.string(),
  id: z.string(),
  body: body.nullable(),
  base: z.number().int().nonnegative(),
});
export type ShareChange = z.infer<typeof shareChangeSchema>;

// POST /projects/<id>/docs
export const sharePushedSchema = z.object({
  rev: z.number().int().nonnegative(),
  results: z.array(
    z.object({
      kind: z.string(),
      id: z.string(),
      accepted: z.boolean(),
      version: z.number().int().nonnegative(),
      current: body.nullable().optional(),
    }),
  ),
});
export type SharePushed = z.infer<typeof sharePushedSchema>;

// What the window asks of the main process about shared projects: the revs
// they were last read at; that one begins or ends being shared here; or
// what the service answered to a reading (`pulled`) or to changes sent
// (`pushed`).
export const shareStepSchema = z.discriminatedUnion("step", [
  z.object({step: z.literal("revs")}),
  z.object({step: z.literal("begin"), id: z.uuid()}),
  z.object({step: z.literal("end"), id: z.uuid()}),
  z.object({step: z.literal("gone"), id: z.uuid()}),
  z.object({
    step: z.literal("pulled"),
    id: z.uuid(),
    answer: sharePulledSchema,
  }),
  z.object({
    step: z.literal("pushed"),
    id: z.uuid(),
    sent: z.array(shareChangeSchema),
    answer: sharePushedSchema,
  }),
]);
export type ShareStepAsked = z.infer<typeof shareStepSchema>;
// And what it is told: the library as it now is, what to send to the
// service for that project, and the rev each shared project was read at.
export type ShareStepDone = {
  library: SriLibrary;
  changes: ShareChange[];
  revs: Record<string, number>;
};
