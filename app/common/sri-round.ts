// One bringing up to date of everything a library keeps on the overlay
// service, and the two things that are the service's to do rather than the
// library's: putting a project there, and saying who is in it.
//
// Whoever runs it says how the service is asked (`ask`) and how the library
// is told what the service said (`step`, which is `SriShare.step` in
// app/main/sri-share.ts). The app's window asks through the Zulip page,
// where the sign-in to the service is, and steps through the main process;
// the tool for agents (sri-cli) asks with an agent's sign-in and steps on a
// library of its own. Both run this code, so neither does it differently.

import {
  type ShareStepAsked,
  type ShareStepDone,
  shareListSchema,
  sharePulledSchema,
  sharePushedSchema,
} from "./sri-share.ts";
import type {SriLibrary} from "./sri.ts";

export type ServiceAnswer = {status: number; body: unknown};
export type ServiceAsk = (
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
) => Promise<ServiceAnswer>;
export type ShareStepper = (step: ShareStepAsked) => Promise<ShareStepDone>;
// Why the service did not do what was asked, in words.
export type ServiceRefusal = (answer: ServiceAnswer) => string;

// Puts a project on the overlay service for the people in it: the service
// is told of it and of them, and everything of it is sent with the next
// bringing up to date. Says why it could not be (`problem`), and how many
// of its people have no Zulip account and so are not in it there.
export async function putOnService(
  ask: ServiceAsk,
  step: ShareStepper,
  refusal: ServiceRefusal,
  id: string,
  noAccount: string,
): Promise<{problem: string; without: number}> {
  const {library} = await step({step: "revs"});
  const project = library.projects.find((one) => one.id === id);
  const me = library.people.find((one) => one.id === library.me);
  if (!project) {
    return {problem: "", without: 0};
  }

  if (me?.zulipId === null || me === undefined) {
    return {problem: noAccount, without: 0};
  }

  const made = await ask("POST", "/projects", {id});
  // 409: there already, perhaps from here and cut short; go on.
  if (made.status !== 200 && made.status !== 409) {
    return {problem: refusal(made), without: 0};
  }

  const others = project.members.flatMap((member) => {
    const person = library.people.find((one) => one.id === member.personId);
    return person && person.id !== me.id ? [{person, role: member.role}] : [];
  });
  for (const {person, role} of others) {
    if (person.zulipId !== null) {
      // eslint-disable-next-line no-await-in-loop
      await ask("PUT", `/projects/${id}/members/${person.zulipId}`, {role});
    }
  }

  await step({step: "begin", id});
  return {
    problem: "",
    without: others.filter((one) => one.person.zulipId === null).length,
  };
}

// Who is in a project that is kept on the service is the service's to say:
// an owner puts someone in, changes what they are, or takes them out
// (`role` null), and anyone takes themselves out. Undefined for someone
// without a Zulip account, who cannot be in a project there.
export async function memberOnService(
  ask: ServiceAsk,
  library: SriLibrary,
  projectId: string,
  personId: string,
  role: "owner" | "member" | null,
): Promise<ServiceAnswer | undefined> {
  const person = library.people.find((one) => one.id === personId);
  if (person?.zulipId === null || person === undefined) {
    return undefined;
  }

  return ask("PUT", `/projects/${projectId}/members/${person.zulipId}`, {
    role,
  });
}

// Brings every project that is kept on the service up to date: a project
// that is not there yet is put there, what the others changed is fetched
// and brought together with what is here, and what was changed here is
// sent. Projects the person was put in meanwhile arrive, and one they are
// no longer in ends being shared here. `problem` is "" if all of it went
// through; `put` names the projects that were put there now.
export async function shareRound(
  ask: ServiceAsk,
  step: ShareStepper,
  refusal: ServiceRefusal,
  noAccount: string,
): Promise<{
  problem: string;
  put: Array<{title: string; without: number}>;
}> {
  let problem = "";
  const put = [];
  const {library} = await step({step: "revs"});
  // A project is kept on the service from when it is made.
  for (const project of library.projects) {
    if (!project.shared && !project.left) {
      // eslint-disable-next-line no-await-in-loop
      const done = await putOnService(
        ask,
        step,
        refusal,
        project.id,
        noAccount,
      );
      problem = done.problem === "" ? problem : done.problem;
      if (done.problem === "") {
        put.push({title: project.title, without: done.without});
      }
    }
  }

  const listed = await ask("GET", "/projects");
  const list = shareListSchema.safeParse(listed.body);
  if (listed.status !== 200 || !list.success) {
    return {problem: refusal(listed), put};
  }

  let at = await step({step: "revs"});
  const mine = new Set(list.data.projects.map((one) => one.id));
  for (const id of new Set([...mine, ...Object.keys(at.revs)])) {
    if (!mine.has(id)) {
      // Left, taken out, or the project is gone.
      // eslint-disable-next-line no-await-in-loop
      at = await step({step: "end", id});
      continue;
    }

    if (!(id in at.revs)) {
      // eslint-disable-next-line no-await-in-loop
      at = await step({step: "begin", id});
    }

    // eslint-disable-next-line no-await-in-loop
    const pulled = await ask(
      "GET",
      `/projects/${id}?since=${at.revs[id] ?? 0}`,
    );
    const answer = sharePulledSchema.safeParse(pulled.body);
    if (pulled.status !== 200 || !answer.success) {
      problem = refusal(pulled);
      continue;
    }

    // eslint-disable-next-line no-await-in-loop
    at = await step({step: "pulled", id, answer: answer.data});
    // What the service refuses because someone else was first comes back
    // brought together, and is sent again: a few rounds settle it.
    for (let round = 0; round < 4 && at.changes.length > 0; round++) {
      const sent = at.changes;
      // eslint-disable-next-line no-await-in-loop
      const pushed = await ask("POST", `/projects/${id}/docs`, {
        changes: sent,
      });
      const taken = sharePushedSchema.safeParse(pushed.body);
      if (pushed.status !== 200 || !taken.success) {
        problem = refusal(pushed);
        break;
      }

      // eslint-disable-next-line no-await-in-loop
      at = await step({step: "pushed", id, sent, answer: taken.data});
    }
  }

  return {problem, put};
}
