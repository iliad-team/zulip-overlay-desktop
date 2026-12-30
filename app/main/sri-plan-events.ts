// Planned meetings in Google Calendar: the event of a meeting is made,
// changed and cancelled from here, in the calendar of whoever is signed in
// to Google, and Google invites the people and tells them of changes.

import {
  type SriLibrary,
  type SriPlan,
  eventLinked,
  planAgenda,
  planInvited,
  planMarkdown,
  planName,
  planTimes,
  seriesOf,
} from "../common/sri.ts";

import type {Google} from "./sri-meetings-google.ts";
import {MeetingError} from "./sri-meetings-text.ts";
import type {SriStore} from "./sri-store.ts";

// What is said when an event that was only linked to would be rewritten
// without the person having been asked.
const linkedUnasked =
  "This event was in Google Calendar before it was linked here, so it is not rewritten without asking: press “Update the invitation” or “Update the whole series” on the meeting's page, which says first what changes and how many guests Google emails.";

// Puts a planned meeting in the calendar, or brings its event up to date:
// its name and time, what it is about as its description, and everyone in
// it who has a Google account linked as those invited. `zone` is the time
// zone the meeting's time is in. An event that was only linked to is
// rewritten only if `sure`: the person was asked first, by the event's name
// and the number of guests Google emails. So no caller that did not ask,
// an agent's request among them, changes an event the app did not make.
export async function sendPlanEvent(
  store: SriStore,
  google: Google,
  id: string,
  zone: string,
  sure = false,
): Promise<SriLibrary> {
  // The person's own account is linked by their being signed in to it.
  const own = await google.account().catch(() => "");
  store.linkOwnGoogle(own);
  const library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  if (!plan) {
    throw new MeetingError("Meeting not found.");
  }

  if (
    plan.event &&
    (plan.event.foreign ||
      (plan.event.by !== null && plan.event.by !== library.me))
  ) {
    throw new MeetingError(
      "This event is in the calendar of whoever put it there. Only they can change it.",
    );
  }

  if (eventLinked(plan.event) && !sure) {
    throw new MeetingError(linkedUnasked);
  }

  const times = planTimes(plan);
  if (!times) {
    throw new MeetingError(
      "Give the meeting a day and a time first, with Edit.",
    );
  }

  const invited = planInvited(library, plan).addresses;
  const saved = await google.saveEvent({
    id: plan.event?.id ?? null,
    // Its name in a calendar says what it is about and who leads it, and
    // what it shows there begins with the agenda in a few lines.
    title: planName(library, plan),
    description: [
      planAgenda(library, plan),
      "",
      planMarkdown(library, plan).replaceAll("**", ""),
      ...(plan.thread === "" ? [] : ["", `Thread: ${plan.thread}`]),
    ].join("\n"),
    start: times.start,
    end: times.end,
    // The zone its time was said in, so that the calendar shows it so.
    zone: plan.zone === "" ? zone : plan.zone,
    attendees: invited,
    own,
  });
  return store.setPlanEvent(id, {
    id: saved.id,
    url: saved.url,
    // A change to an event does not always say its Meet link again.
    meet: saved.meet === "" ? (plan.event?.meet ?? "") : saved.meet,
    invited,
    sentAt: new Date().toISOString(),
    by: library.me,
    // One of a series stays the occurrence of its repeating event, and one
    // that was linked to stays whose it was.
    master: plan.event?.master ?? "",
    organiser: plan.event?.organiser ?? "",
    foreign: false,
  });
}

// What a meeting is in the calendar: its name there, what the calendar
// shows of it, and who is invited.
function eventOf(
  library: SriLibrary,
  plan: SriPlan,
): {title: string; description: string; attendees: string[]} {
  return {
    title: planName(library, plan),
    description: [
      planAgenda(library, plan),
      "",
      planMarkdown(library, plan).replaceAll("**", ""),
      ...(plan.thread === "" ? [] : ["", `Thread: ${plan.thread}`]),
    ].join("\n"),
    attendees: planInvited(library, plan).addresses,
  };
}

// What most of a list is: the value that comes up most often.
function mostly<Value>(values: Value[]): Value {
  const counts = new Map<string, {value: Value; count: number}>();
  for (const value of values) {
    const key = JSON.stringify(value);
    counts.set(key, {value, count: (counts.get(key)?.count ?? 0) + 1});
  }

  return [...counts.values()].toSorted((a, b) => b.count - a.count)[0]!.value;
}

// Puts a series of meetings in the calendar as one event that repeats, so
// that those invited get one invitation and not one for each meeting. Each
// meeting is then an occurrence of that event, with its own name and
// agenda, and its own time, length and people where it differs from the
// rest; where only the words differ nobody is told. A series that is in
// the calendar already is brought up to date, meeting by meeting.
export async function sendSeriesEvent(
  store: SriStore,
  google: Google,
  id: string,
  zone: string,
  sure = false,
): Promise<SriLibrary> {
  const own = await google.account().catch(() => "");
  store.linkOwnGoogle(own);
  let library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  if (!plan) {
    throw new MeetingError("Meeting not found.");
  }

  if (plan.series === null) {
    return sendPlanEvent(store, google, id, zone, sure);
  }

  // The meetings still to come are what is put there; those held are the
  // record, and stay as they are.
  const all = seriesOf(library, plan).filter((one) => !one.held);
  const without = all.filter((one) => planTimes(one) === undefined);
  if (without.length > 0) {
    throw new MeetingError(
      `Every meeting of the series needs a day and a time first; ${
        without.length === 1 ? "one has" : `${without.length} have`
      } none.`,
    );
  }

  if (all.some((one) => one.event?.by != null && one.event.by !== library.me)) {
    throw new MeetingError(
      "This series is in the calendar of whoever put it there. Only they can change it.",
    );
  }

  // In the calendar already: each meeting's occurrence is brought up to
  // date, and those invited are told of each that changed.
  const masters = new Set(all.map((one) => one.event?.master ?? ""));
  if (all.every((one) => one.event !== null)) {
    // Refused before the first of them is sent, not part of the way through.
    // (Someone else's is refused below, as theirs alone to change.)
    if (
      all.some((one) => eventLinked(one.event) && !one.event?.foreign) &&
      !sure
    ) {
      throw new MeetingError(linkedUnasked);
    }

    for (const one of all) {
      // eslint-disable-next-line no-await-in-loop
      library = await sendPlanEvent(store, google, one.id, zone, sure);
    }

    return library;
  }

  if (all.some((one) => one.event !== null) || masters.size > 1) {
    throw new MeetingError(
      "Some meetings of this series are in the calendar and some are not. Cancel the events that are there, then put the series in.",
    );
  }

  const {weeks} = plan.series;
  const slots = all.map((one) => one.series!.slot).toSorted();
  const first = slots[0]!;
  const last = slots.at(-1)!;
  const [year, month, date] = first.split("-").map(Number);
  const day = (ahead: number): string => {
    const at = new Date(Date.UTC(year!, month! - 1, date! + ahead));
    return at.toISOString().slice(0, 10);
  };

  // As many occurrences as reach from the first place of the series to
  // its last; a place no meeting has is taken out again below.
  let count = 1;
  while (day((count - 1) * weeks * 7) < last && count < 60) {
    count += 1;
  }

  // Each meeting has its place among them, unless the places do not fit
  // the rule (or two meetings have one): then the meetings take the
  // occurrences in the order they come, one each.
  const places = new Set(
    Array.from({length: count}, (_, at) => day(at * weeks * 7)),
  );
  const fits =
    new Set(slots).size === slots.length &&
    slots.every((slot) => places.has(slot));
  if (!fits) {
    count = all.length;
  }

  const placeOf = new Map(
    all.map((one, at) => [
      one.id,
      fits ? one.series!.slot : day(at * weeks * 7),
    ]),
  );

  // What most of its meetings share is the series'; what one has otherwise
  // is that occurrence's own.
  const usual = {
    time: mostly(all.map((one) => one.time!)),
    minutes: mostly(all.map((one) => one.minutes)),
    zone: mostly(all.map((one) => (one.zone === "" ? zone : one.zone))),
  };
  const invitedTo = new Map<string, number>();
  for (const one of all) {
    for (const address of planInvited(library, one).addresses) {
      invitedTo.set(address, (invitedTo.get(address) ?? 0) + 1);
    }
  }

  const usualPeople = [...invitedTo]
    .filter(([, times]) => times * 2 > all.length)
    .map(([address]) => address);
  const project =
    library.projects.find((one) => one.id === plan.projectId)?.title ?? "";
  const start = planTimes({
    ...all[0]!,
    date: first,
    time: usual.time,
    minutes: usual.minutes,
    zone: usual.zone,
  })!;
  const master = await google.saveEvent({
    id: null,
    title: [project, plan.title].filter(Boolean).join(": "),
    description: `A series of ${all.length} meetings planned in ${project === "" ? "a project" : project}. Each has its own agenda, which its own occurrence shows.`,
    start: start.start,
    end: start.end,
    zone: usual.zone,
    attendees: usualPeople,
    own,
    recurrence: [`RRULE:FREQ=WEEKLY;INTERVAL=${weeks};COUNT=${count}`],
  });

  // From here on the series is in the calendar: if it cannot be finished,
  // it is taken out again, so that no half of it is left there.
  try {
    const occurrences = await google.instances(master.id, usual.zone);
    const sentAt = new Date().toISOString();
    for (const occurrence of occurrences) {
      const one = all.find((each) => placeOf.get(each.id) === occurrence.slot);
      if (!one) {
        // No meeting has this place in the series: it is not held.
        // eslint-disable-next-line no-await-in-loop
        await google.cancelEvent(occurrence.id, "none");
        continue;
      }

      const event = eventOf(library, one);
      const times = planTimes(one)!;
      const same =
        one.date === occurrence.slot &&
        one.time === usual.time &&
        one.minutes === usual.minutes &&
        (one.zone === "" ? zone : one.zone) === usual.zone &&
        event.attendees.length === usualPeople.length &&
        event.attendees.every((address) => usualPeople.includes(address));
      // eslint-disable-next-line no-await-in-loop
      const saved = await google.saveEvent(
        {
          id: occurrence.id,
          ...event,
          start: times.start,
          end: times.end,
          zone: one.zone === "" ? zone : one.zone,
          own,
        },
        // Those invited were told of the series; they are told again only
        // of a meeting that is at another time or has other people.
        same ? "none" : "all",
      );
      library = store.setPlanEvent(one.id, {
        id: saved.id,
        url: saved.url === "" ? occurrence.url : saved.url,
        meet: saved.meet === "" ? occurrence.meet || master.meet : saved.meet,
        invited: event.attendees,
        sentAt,
        by: library.me,
        master: master.id,
      });
    }

    const now = library;
    if (
      all.some(
        (one) => now.plans.find((each) => each.id === one.id)?.event == null,
      )
    ) {
      throw new MeetingError(
        "The calendar did not show every meeting of the series, so the series was taken out of it again. Try again.",
      );
    }
  } catch (error) {
    await google.cancelEvent(master.id, "none").catch(() => undefined);
    for (const one of all) {
      store.setPlanEvent(one.id, null);
    }

    throw error;
  }

  return library;
}

// Lets go of the whole repeating event a meeting is an occurrence of:
// every meeting that was linked to it has no event any more. Nothing is
// asked of Google, so the event stays in the calendar as it is and nobody
// is told.
export function unlinkSeriesEvent(store: SriStore, id: string): SriLibrary {
  let library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  const master = plan?.event?.master ?? "";
  if (!plan || master === "") {
    return unlinkPlanEvent(store, id);
  }

  mayLetGo(library, plan);
  for (const one of library.plans) {
    if (one.event?.master === master) {
      library = store.setPlanEvent(one.id, null);
    }
  }

  return library;
}

// Lets go of a planned meeting's event without touching Google Calendar:
// the meeting stays planned with no event, and the event stays in the
// calendar as it is, with everyone who is invited to it.
export function unlinkPlanEvent(store: SriStore, id: string): SriLibrary {
  const library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  if (!plan) {
    throw new MeetingError("Meeting not found.");
  }

  mayLetGo(library, plan);
  return store.setPlanEvent(id, null);
}

// An event that someone else put in the calendar from the app is theirs to
// let go of, as it is theirs to cancel; one that was only linked to is
// anyone's to let go of.
function mayLetGo(library: SriLibrary, plan: SriPlan): void {
  if (
    plan.event !== null &&
    !eventLinked(plan.event) &&
    plan.event.by !== null &&
    plan.event.by !== library.me
  ) {
    throw new MeetingError(
      "This event is in the calendar of whoever put it there. Only they can unlink or cancel it.",
    );
  }
}

// Cancels the whole repeating event a meeting is an occurrence of; the
// meetings themselves stay planned. An event the app did not make (one
// that was linked to, the person's own or someone else's) is never
// deleted from the calendar: it is only let go of.
export async function cancelSeriesEvent(
  store: SriStore,
  google: Google,
  id: string,
): Promise<SriLibrary> {
  let library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  const master = plan?.event?.master ?? "";
  if (!plan || master === "") {
    return cancelPlanEvent(store, google, id);
  }

  // Linked to, whoever's it is: let go of, nothing is deleted. That one
  // meeting of it says so is enough, so that no doubt deletes a series.
  if (
    library.plans.some(
      (one) => one.event?.master === master && eventLinked(one.event),
    )
  ) {
    for (const one of library.plans) {
      if (one.event?.master === master) {
        library = store.setPlanEvent(one.id, null);
      }
    }

    return library;
  }

  if (plan.event?.by != null && plan.event.by !== library.me) {
    throw new MeetingError(
      "This series is in the calendar of whoever put it there. Only they can cancel it.",
    );
  }

  await google.cancelEvent(master);
  for (const one of library.plans) {
    if (one.event?.master === master) {
      library = store.setPlanEvent(one.id, null);
    }
  }

  return library;
}

// Cancels a planned meeting's event; the meeting itself stays planned. An
// event the app did not make is never deleted: it is only let go of.
export async function cancelPlanEvent(
  store: SriStore,
  google: Google,
  id: string,
): Promise<SriLibrary> {
  const plan = store.read().plans.find((one) => one.id === id);
  if (!plan) {
    throw new MeetingError("Meeting not found.");
  }

  if (plan.event !== null) {
    const {me} = store.read();
    // One that was only linked to is let go of, the person's own as much
    // as someone else's: nothing is deleted from any calendar, and nobody
    // is told.
    if (eventLinked(plan.event)) {
      return store.setPlanEvent(id, null);
    }

    if (plan.event.by !== null && plan.event.by !== me) {
      throw new MeetingError(
        "This event is in the calendar of whoever put it there. Only they can cancel it.",
      );
    }

    await google.cancelEvent(plan.event.id);
  }

  return store.setPlanEvent(id, null);
}
