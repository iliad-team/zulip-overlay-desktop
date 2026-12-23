// Planned meetings in Google Calendar: the event of a meeting is made,
// changed and cancelled from here, in the calendar of whoever is signed in
// to Google, and Google invites the people and tells them of changes.

import {
  type SriLibrary,
  planAgenda,
  planInvited,
  planMarkdown,
  planName,
  planTimes,
} from "../common/sri.ts";

import type {Google} from "./sri-meetings-google.ts";
import {MeetingError} from "./sri-meetings-text.ts";
import type {SriStore} from "./sri-store.ts";

// Puts a planned meeting in the calendar, or brings its event up to date:
// its name and time, what it is about as its description, and everyone in
// it who has a Google account linked as those invited. `zone` is the time
// zone the meeting's time is in.
export async function sendPlanEvent(
  store: SriStore,
  google: Google,
  id: string,
  zone: string,
): Promise<SriLibrary> {
  // The person's own account is linked by their being signed in to it.
  const own = await google.account().catch(() => "");
  store.linkOwnGoogle(own);
  const library = store.read();
  const plan = library.plans.find((one) => one.id === id);
  if (!plan) {
    throw new MeetingError("Meeting not found.");
  }

  if (plan.event && plan.event.by !== null && plan.event.by !== library.me) {
    throw new MeetingError(
      "This event is in the calendar of whoever put it there. Only they can change it.",
    );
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
  });
}

// Cancels a planned meeting's event; the meeting itself stays planned.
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
    if (plan.event.by !== null && plan.event.by !== me) {
      throw new MeetingError(
        "This event is in the calendar of whoever put it there. Only they can cancel it.",
      );
    }

    await google.cancelEvent(plan.event.id);
  }

  return store.setPlanEvent(id, null);
}
