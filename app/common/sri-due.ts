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
//
// The reminder of a checkpoint's memo is the one exception: it is the app's
// alone, of whoever the meeting is. It goes only to the people of a project
// whose Zulip channel is private, which only the app can ask Zulip, and it
// is kept waiting in Zulip as scheduled messages from that person's own
// account (`plan.scheduled`), or sent by that app. It is described here for
// the window (when it is due, to whom, in what words); the tool and the bot
// never send it, schedule it or note it as owed (`sriOwable`).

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

    // Sent from the app of whoever the meeting is, and only where the
    // app finds the project's channel private (which is not known here).
    // One that waits in Zulip (`scheduled`) is Zulip's to send.
    case "memo-reminder": {
      const plan = library.plans.find((one) => one.id === effect.about)!;
      if (
        me === undefined ||
        plan.ownerId !== me.id ||
        plan.scheduled !== null ||
        now.getTime() < memoDue(plan)!.getTime()
      ) {
        return undefined;
      }

      return {to: "people", ...memoReminder(library, plan, me.id, false)};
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

// Whom the reminder of a meeting's memo goes to, and what it says: sent
// now, or written `ahead` for Zulip to send when the memo is due. `me` is
// the person whose meeting it is, from whose account it goes.
export function memoReminder(
  library: SriLibrary,
  plan: SriPlan,
  me: string,
  ahead: boolean,
): {people: SriPerson[]; content: string} {
  const project = library.projects.find((one) => one.id === plan.projectId);
  const name = library.people.find((one) => one.id === me)?.name ?? "";
  return {
    people: (project?.members ?? []).flatMap((member) => {
      const person = library.people.find((one) => one.id === member.personId);
      // An observer follows the project and writes no memo.
      return person &&
        person.id !== me &&
        person.zulipId !== null &&
        member.as !== "observer"
        ? [person]
        : [];
    }),
    content: [
      `The weekly memo for **${project?.title ?? "the project"}** is due: its checkpoint **${plan.title}** is on ${plan.date ?? ""} at ${plan.time ?? ""}${
        plan.zone === "" ? "" : ` (${zonePlace(plan.zone)} time)`
      }${ahead ? "." : ", and nobody has written the memo yet."}`,
      "It is three to five lines in all: current state, what changed, blockers, next week's to-dos.",
      `Write it in ${workspaceName}, on that meeting's page (Meetings, then ${plan.title}). ${
        ahead
          ? `This reminder was scheduled by the app for ${name}, whose meeting it is; if the memo has been written since, nothing is needed.`
          : `This reminder is sent by the app for ${name}, whose meeting it is.`
      }`,
    ].join("\n"),
  };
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

// What is owed for the person whose library this is, and still to do. A
// memo's reminder is never owed (a record of one, from a tool that still
// noted them, counts for nothing). Nor is anything theirs to do in a
// project they only observe: an observer changes nothing in it, so what
// was done could not be noted there, and would be done again and again.
export function owedFor(library: SriLibrary, now: Date): SriOwed[] {
  const me = library.people.find((one) => one.id === library.me);
  return me?.zulipId === null || me === undefined
    ? []
    : library.projects.flatMap((project) =>
        project.members.some(
          (member) => member.personId === me.id && member.as === "observer",
        )
          ? []
          : project.owed.filter(
              (one) =>
                one.for === me.zulipId &&
                one.what !== "memo-reminder" &&
                effectOpen(library, one, now),
            ),
      );
}

// The checkpoints that are the person's own and whose memo is due and not
// written, with nobody noted as reminded yet. Their reminder is the
// person's app's to see to, and never the tool's: whoever lists them says
// so, and whether it waits in Zulip (`scheduled` on each).
export function memoReminders(library: SriLibrary, now: Date): SriPlan[] {
  return library.plans.filter((plan) => {
    const due = memoDue(plan);
    return (
      plan.ownerId !== null &&
      plan.ownerId === library.me &&
      due !== undefined &&
      now.getTime() >= due.getTime() &&
      effectOpen(library, {what: "memo-reminder", about: plan.id}, now)
    );
  });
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

// Everything that is the person's to do now and that the tool for agents
// can have done for them: what is owed for them, and what the clock has
// made due for the meetings that are theirs (proposals that are not yet
// announced). `owed` is the record where there is one. A checkpoint's
// reminder is not among them: it is the app's alone (`memoReminders` lists
// those, for whoever wants to say so).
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
    for (const what of ["proposals-ready"] as const) {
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
