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

// Who is signed in to Zulip in this page, by Zulip number; that nobody is;
// or null if Zulip could not be asked just now.
export async function zulipMe(): Promise<unknown> {
  const response = await fetch("/json/users/me");
  if (response.status === 401 || response.status === 403) {
    return {signedOut: true};
  }

  if (!response.ok) {
    return null;
  }

  const me: {user_id?: number} = await response.json();
  return {id: me.user_id};
}

// Who is in a channel, by Zulip number; null if Zulip does not say.
export async function zulipChannelMembers(channel: number): Promise<unknown> {
  const response = await fetch(`/json/streams/${channel}/members`);
  if (!response.ok) {
    return null;
  }

  const said: {subscribers?: unknown} = await response.json();
  return {members: said.subscribers ?? []};
}

// Makes a private channel with these people in it (the one signed in must
// be among them), or joins them to the channel of that name if there is
// one already. Says its number and where the organization is.
export async function zulipCreateChannel(channel: {
  name: string;
  description: string;
  members: number[];
}): Promise<unknown> {
  const token = document.querySelector<HTMLInputElement>(
    'input[name="csrfmiddlewaretoken"]',
  )?.value;
  if (token === undefined) {
    return {ok: false, error: "Nobody is signed in to Zulip there."};
  }

  const response = await fetch("/json/users/me/subscriptions", {
    method: "POST",
    headers: {"X-CSRFToken": token},
    body: new URLSearchParams({
      subscriptions: JSON.stringify([
        {name: channel.name, description: channel.description},
      ]),
      invite_only: "true",
      announce: "false",
      ...(channel.members.length > 0 && {
        principals: JSON.stringify(channel.members),
      }),
    }),
  });
  const said: {msg?: string; subscribed?: Record<string, unknown>} =
    await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      ok: false,
      error: said.msg ?? `Zulip refused it (${response.status}).`,
    };
  }

  const found = await fetch(
    `/json/get_stream_id?stream=${encodeURIComponent(channel.name)}`,
  );
  const which: {stream_id?: number} = await found.json().catch(() => ({}));
  return typeof which.stream_id === "number"
    ? {
        ok: true,
        id: which.stream_id,
        origin: location.origin,
        // Nobody was newly put in it: it was there, with them in it.
        existed: Object.keys(said.subscribed ?? {}).length === 0,
      }
    : {ok: false, error: "The channel was made, but Zulip did not say which."};
}

// Asks the overlay service something, with the sign-in to it that the
// overlay's script holds in this page, through the same relay the overlay
// uses. Hands back {status, body} as the relay does; a status of -1 says the
// overlay is not signed in to its service here.
export async function zulipService(request: {
  method: string;
  path: string;
  body: unknown;
}): Promise<unknown> {
  const page = globalThis as {
    __zulipOverlay?: {state?: {token?: string}};
    zulip_overlay?: {
      request: (
        method: string,
        path: string,
        body: unknown,
        token: string,
      ) => Promise<unknown>;
    };
  };
  const token = page.__zulipOverlay?.state?.token;
  if (!page.zulip_overlay || token === undefined) {
    return {status: -1, body: null};
  }

  return page.zulip_overlay.request(
    request.method,
    request.path,
    request.body ?? undefined,
    token,
  );
}

// The sign-in to the overlay service that the overlay's script holds in
// the page, or null. The main process sends the library's files with it,
// which are too large to go through the page.
export async function zulipToken(): Promise<unknown> {
  const page = globalThis as {
    __zulipOverlay?: {state?: {token?: string}};
  };
  return page.__zulipOverlay?.state?.token ?? null;
}

// A function of this file as a script for the page, with its argument.
export function zulipScript<Argument>(
  run: (argument: Argument) => Promise<unknown>,
  argument?: Argument,
): string {
  return `(${run.toString()})(${JSON.stringify(argument ?? null)})`;
}
