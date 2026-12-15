// What SRI asks of Zulip. Each function here is run inside the Zulip page of
// the organization, with the session of whoever is signed in there (see
// ServerManagerView.inZulip in main.ts): it is handed over as its own text,
// so it may use nothing but its argument and what a page has. What comes
// back is whatever Zulip said, and is checked where it is used.

// The organization's accounts that are people and still active, and which
// of them is signed in. An address is given as far as Zulip shows it.
export async function zulipPeople(): Promise<unknown> {
  const [users, me] = await Promise.all([
    fetch("/json/users"),
    fetch("/json/users/me"),
  ]);
  if (!users.ok || !me.ok) {
    return null;
  }

  type Account = {
    user_id?: number;
    full_name?: string;
    email?: string;
    delivery_email?: string | null;
    is_bot?: boolean;
    is_active?: boolean;
  };
  const listed: {members?: Account[]} = await users.json();
  const own: Account = await me.json();
  return {
    me: own.user_id ?? null,
    people: (listed.members ?? [])
      .filter(
        (account) => account.is_bot !== true && account.is_active !== false,
      )
      .map((account) => ({
        zulipId: account.user_id,
        name: account.full_name,
        email: account.delivery_email ?? account.email ?? "",
      })),
  };
}

// Posts a message in a topic of a channel, as whoever is signed in. Says
// whether Zulip took it, and the message's number or why not.
export async function zulipPost(message: {
  channel: number;
  topic: string;
  content: string;
}): Promise<unknown> {
  const token = document.querySelector<HTMLInputElement>(
    'input[name="csrfmiddlewaretoken"]',
  )?.value;
  if (token === undefined) {
    return {ok: false, error: "Nobody is signed in to Zulip there."};
  }

  const response = await fetch("/json/messages", {
    method: "POST",
    headers: {"X-CSRFToken": token},
    body: new URLSearchParams({
      type: "stream",
      to: String(message.channel),
      topic: message.topic,
      content: message.content,
    }),
  });
  const said: {id?: number; msg?: string} = await response
    .json()
    .catch(() => ({}));
  return response.ok && typeof said.id === "number"
    ? {ok: true, id: said.id}
    : {ok: false, error: said.msg ?? `Zulip refused it (${response.status}).`};
}

// A function of this file as a script for the page, with its argument.
export function zulipScript<Argument>(
  run: (argument: Argument) => Promise<unknown>,
  argument?: Argument,
): string {
  return `(${run.toString()})(${JSON.stringify(argument ?? null)})`;
}
