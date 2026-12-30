// What the app does outside the library after a change, and by the clock:
// a post in Zulip, a reminder, the meeting's event in the calendar. Here
// is when each is due, what it says and where, and what is written down
// once it is done. Who does it is not said here: the window posts as the
// person from their own Zulip session, and the tool for agents (sri-cli)
// asks the overlay service's bot, with the person's app closed. Both read
// the same conditions and the same words from this file.
//
// What could not be done where the change was made is noted on the project
// as owed (`owed` in sri.ts) and done later by whichever of the two comes
// first. Nothing is skipped without a record.

import {
  type SriAction,
  type SriEffect,
  type SriLibrary,
  type SriOwed,
  type SriPerson,
  type SriPlan,
  memoDue,
  planAgenda,
  planInvited,
  planMarkdown,
  planName,
  planTimes,
  sriFollowKinds,
  workspaceName,
  zonePlace,
  zulipChannel,
  zulipTopic,
  zulipTopicLink,
} from "./sri.ts";

export type Effect = {what: SriEffect; about: string};

type Channel = NonNullable<ReturnType<typeof zulipChannel>>;
// What is to be said and where: in a conversation of a channel, or to
// people one by one.
export type EffectPost =
  | {to: "channel"; channel: Channel; topic: string; content: string}
  | {to: "people"; people: SriPerson[]; content: string};

// The conversation a project's meetings are posted in, where it is made
// for the project.
export const meetingsTopic = "Meetings";

// What a change that was just made brings with it: a project's first
// meeting gives the project its meetings conversation, and a topic that
// was opened in a project gets a conversation of its own. `library` is the
// library after the change. `effectAfter` says of which actions that is
// so, for whoever lists the actions.
export const effectAfter: Partial<Record<SriAction["type"], SriEffect>> = {
  "plan-meeting": "meetings-thread",
  "plan-link": "meetings-thread",
  "plan-sprint": "meetings-thread",
  ask: "topic-thread",
};

export function effectsOf(action: SriAction, library: SriLibrary): Effect[] {
  if (
    action.type === "plan-meeting" ||
    action.type === "plan-link" ||
    action.type === "plan-sprint"
  ) {
    return [{what: effectAfter[action.type]!, about: action.projectId}];
  }

  if (action.type === "ask" && action.projectId !== null) {
    const made = library.questions.at(-1);
    return made && made.threads.length === 0
      ? [{what: "topic-thread", about: made.id}]
      : [];
  }

  return [];
}

// The project an effect belongs to, which is where it is noted when owed.
export function effectProject(
  library: SriLibrary,
  effect: Effect,
): string | undefined {
  if (effect.what === "meetings-thread") {
    return library.projects.some((one) => one.id === effect.about)
      ? effect.about
      : undefined;
  }

  if (effect.what === "topic-thread") {
    return (
      library.questions.find((one) => one.id === effect.about)?.projectId ??
      undefined
    );
  }

  return library.plans.find((one) => one.id === effect.about)?.projectId;
}

// Whether an effect is still to be done as things stand, whoever would do
// it: the project still has no meetings conversation, the topic no thread,
// the checkpoint no memo and no reminder and has not begun, the proposals
// are not announced, the meeting has no event.
export function effectOpen(
  library: SriLibrary,
  effect: Effect,
  now: Date,
): boolean {
  switch (effect.what) {
    case "meetings-thread": {
      const project = library.projects.find((one) => one.id === effect.about);
      return (
        project !== undefined &&
        zulipChannel(project.channel) !== undefined &&
        zulipTopic(project.meetings) === undefined
      );
    }

    case "topic-thread": {
      const question = library.questions.find((one) => one.id === effect.about);
      const project = library.projects.find(
        (one) => one.id === question?.projectId,
      );
      return (
        question !== undefined &&
        question.threads.length === 0 &&
        zulipChannel(project?.channel ?? "") !== undefined
      );
    }

    case "memo-reminder": {
      const plan = library.plans.find((one) => one.id === effect.about);
      const due = plan && memoDue(plan);
      const times = plan && planTimes(plan);
      return (
        plan !== undefined &&
        due !== undefined &&
        times !== undefined &&
        !plan.held &&
        plan.memo === null &&
        plan.reminded === "" &&
        now.getTime() < times.start.getTime()
      );
    }

    case "proposals-ready": {
      const plan = library.plans.find((one) => one.id === effect.about);
      return (
        plan !== undefined &&
        plan.follow !== null &&
        !plan.follow.announced &&
        plan.follow.cards.some((card) => card.state === "proposed")
      );
    }

    case "calendar": {
      const plan = library.plans.find((one) => one.id === effect.about);
      return plan !== undefined && plan.event === null && !plan.held;
    }
  }
}

// What an effect says and where, if it is due now and is the person's of
// this library to do: a meeting's reminder and announcement are its
// owner's. Undefined where it is not (yet, or any more).
export function effectPost(
  library: SriLibrary,
  effect: Effect,
  now: Date,
): EffectPost | undefined {
  if (!effectOpen(library, effect, now)) {
    return undefined;
  }

  const me = library.people.find((one) => one.id === library.me);
  switch (effect.what) {
    case "meetings-thread": {
      const project = library.projects.find((one) => one.id === effect.about)!;
      return {
        to: "channel",
        channel: zulipChannel(project.channel)!,
        topic: meetingsTopic,
        content: `**The meetings of ${project.title}** are posted in this thread from ${workspaceName}: each as it is planned, and what it came to once it was held.`,
      };
    }

    case "topic-thread": {
      const question = library.questions.find(
        (one) => one.id === effect.about,
      )!;
      const project = library.projects.find(
        (one) => one.id === question.projectId,
      )!;
      return {
        to: "channel",
        channel: zulipChannel(project.channel)!,
        topic: question.text.slice(0, 60).trim(),
        content: `**${question.text}**\n${
          question.detail.trim() === ""
            ? `A topic of ${project.title}, opened in ${workspaceName}${
                me === undefined ? "" : ` by ${me.name}`
              }.`
            : question.detail.trim()
        }`,
      };
    }

    case "memo-reminder": {
      const plan = library.plans.find((one) => one.id === effect.about)!;
      if (
        me === undefined ||
        plan.ownerId !== me.id ||
        now.getTime() < memoDue(plan)!.getTime()
      ) {
        return undefined;
      }

      const project = library.projects.find((one) => one.id === plan.projectId);
      return {
        to: "people",
        people: (project?.members ?? []).flatMap((member) => {
          const person = library.people.find(
            (one) => one.id === member.personId,
          );
          // An observer follows the project and writes no memo.
          return person &&
            person.id !== me.id &&
            person.zulipId !== null &&
            member.as !== "observer"
            ? [person]
            : [];
        }),
        content: [
          `The weekly memo for **${project?.title ?? "the project"}** is due: its checkpoint **${plan.title}** is on ${plan.date ?? ""} at ${plan.time ?? ""}${
            plan.zone === "" ? "" : ` (${zonePlace(plan.zone)} time)`
          }, and nobody has written the memo yet.`,
          "It is three to five lines in all: current state, what changed, blockers, next week's to-dos.",
          `Write it in ${workspaceName}, on that meeting's page (Meetings, then ${plan.title}). This reminder is sent by the app for ${me.name}, whose meeting it is.`,
        ].join("\n"),
      };
    }

    case "proposals-ready": {
      const plan = library.plans.find((one) => one.id === effect.about)!;
      const project = library.projects.find((one) => one.id === plan.projectId);
      const channel = zulipChannel(project?.channel ?? "");
      const topic = zulipTopic(plan.thread);
      if (
        me === undefined ||
        plan.ownerId !== me.id ||
        !plan.follow ||
        !channel ||
        topic === undefined
      ) {
        return undefined;
      }

      const open = plan.follow.cards.filter(
        (card) => card.state === "proposed",
      );
      const counts = (
        Object.keys(sriFollowKinds) as Array<keyof typeof sriFollowKinds>
      )
        .flatMap((kind) => {
          const many = open.filter((card) => card.kind === kind).length;
          return many === 0
            ? []
            : [`${many} × ${sriFollowKinds[kind].toLowerCase()}`];
        })
        .join(", ");
      return {
        to: "channel",
        channel,
        topic,
        content: `**Proposals for what follows from this meeting are ready** in ${workspaceName}, on the meeting's page (Meetings, then ${plan.title}): ${counts}. They were drafted by a model from ${plan.follow.from}; nothing is done until someone says yes to each.`,
      };
    }

    // An event is made in a calendar, not said anywhere.
    case "calendar": {
      return undefined;
    }
  }
}

// What is written down once an effect was done: where the conversation is
// (`message` is the post that opened it), or that the people were told.
// Undefined for the calendar, whose event is noted by whoever made it.
export function effectDone(
  library: SriLibrary,
  effect: Effect,
  post: EffectPost,
  message: number | undefined,
): SriAction | undefined {
  const link =
    post.to === "channel"
      ? zulipTopicLink(post.channel, post.topic, message)
      : "";
  switch (effect.what) {
    case "meetings-thread": {
      return {type: "project-meetings", id: effect.about, thread: link};
    }

    case "topic-thread": {
      const question = library.questions.find((one) => one.id === effect.about);
      return question && question.threads.length === 0
        ? {
            type: "save-question",
            id: question.id,
            text: question.text,
            detail: question.detail,
            projectId: question.projectId,
            askedBy: question.askedBy,
            threads: [link],
          }
        : undefined;
    }

    case "memo-reminder": {
      return {type: "plan-reminded", id: effect.about};
    }

    case "proposals-ready": {
      return {type: "follow-announced", id: effect.about};
    }

    case "calendar": {
      return undefined;
    }
  }
}

// What is owed for the person whose library this is, and still to do.
export function owedFor(library: SriLibrary, now: Date): SriOwed[] {
  const me = library.people.find((one) => one.id === library.me);
  return me?.zulipId === null || me === undefined
    ? []
    : library.projects.flatMap((project) =>
        project.owed.filter(
          (one) => one.for === me.zulipId && effectOpen(library, one, now),
        ),
      );
}

// The meetings that have proposals nobody has decided and that are
// nobody's: the note that proposals are ready is its owner's app's to
// post, so for these nobody is told. Whoever looks at what is due is shown
// them apart, since they are due of nobody.
export function unownedProposals(library: SriLibrary, now: Date): SriPlan[] {
  return library.plans.filter(
    (plan) =>
      plan.ownerId === null &&
      effectOpen(library, {what: "proposals-ready", about: plan.id}, now),
  );
}

// Everything that is the person's to do now: what is owed for them, and
// what the clock has made due for the meetings that are theirs (a
// checkpoint's reminder from a day before it, proposals that are not yet
// announced). `owed` is the record where there is one.
export function dueNow(
  library: SriLibrary,
  now: Date,
): Array<Effect & {owed: SriOwed | undefined}> {
  const owed = owedFor(library, now);
  const due: Array<Effect & {owed: SriOwed | undefined}> = owed.map((one) => ({
    what: one.what,
    about: one.about,
    owed: one,
  }));
  for (const plan of library.plans) {
    for (const what of ["memo-reminder", "proposals-ready"] as const) {
      const effect = {what, about: plan.id};
      if (
        effectPost(library, effect, now) !== undefined &&
        !owed.some((one) => one.what === what && one.about === plan.id)
      ) {
        due.push({...effect, owed: undefined});
      }
    }
  }

  return due;
}

// What a meeting is in the calendar: its name there, what the calendar
// shows of it, and who is invited.
export function planEventOf(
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
