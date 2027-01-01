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

// Sends a direct message to one person, as whoever is signed in. Says
// whether Zulip took it.
export async function zulipDirect(message: {
  to: number;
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
      type: "direct",
      to: JSON.stringify([message.to]),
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

// The conversations of a channel, by name, the one last written in first:
// for choosing one without a link being pasted. Null if Zulip did not say.
export async function zulipTopics(channel: number): Promise<unknown> {
  const response = await fetch(`/json/users/me/${channel}/topics`);
  if (!response.ok) {
    return null;
  }

  const said: {topics?: Array<{name?: string; max_id?: number}>} =
    await response.json().catch(() => ({}));
  return {
    topics: (said.topics ?? [])
      .toSorted((one, other) => (other.max_id ?? 0) - (one.max_id ?? 0))
      .flatMap((one) => (typeof one.name === "string" ? [one.name] : []))
      .slice(0, 300),
  };
}

// Schedules a direct message to one person, from whoever is signed in, for
// Zulip to send at `at` (seconds since 1970, in the future): it is sent
// then whether or not an app is open. Says Zulip's number for it.
export async function zulipSchedule(message: {
  to: number;
  content: string;
  at: number;
}): Promise<unknown> {
  const token = document.querySelector<HTMLInputElement>(
    'input[name="csrfmiddlewaretoken"]',
  )?.value;
  if (token === undefined) {
    return {ok: false, error: "Nobody is signed in to Zulip there."};
  }

  const response = await fetch("/json/scheduled_messages", {
    method: "POST",
    headers: {"X-CSRFToken": token},
    body: new URLSearchParams({
      type: "direct",
      to: JSON.stringify([message.to]),
      content: message.content,
      scheduled_delivery_timestamp: String(Math.round(message.at)),
    }),
  });
  const said: {scheduled_message_id?: number; msg?: string} = await response
    .json()
    .catch(() => ({}));
  return response.ok && typeof said.scheduled_message_id === "number"
    ? {ok: true, id: said.scheduled_message_id}
    : {ok: false, error: said.msg ?? `Zulip refused it (${response.status}).`};
}

// The messages of whoever is signed in that wait in Zulip to be sent: for
// each its number and whether Zulip could not send it. Null if Zulip
// could not be asked.
export async function zulipScheduled(): Promise<unknown> {
  const response = await fetch("/json/scheduled_messages");
  if (!response.ok) {
    return null;
  }

  const said: {
    scheduled_messages?: Array<{
      scheduled_message_id?: number;
      failed?: boolean;
    }>;
  } = await response.json().catch(() => ({}));
  // An answer that does not list them says nothing: not that none waits.
  if (!Array.isArray(said.scheduled_messages)) {
    return null;
  }

  return {
    waiting: said.scheduled_messages.flatMap((one) =>
      typeof one.scheduled_message_id === "number"
        ? [{id: one.scheduled_message_id, failed: one.failed === true}]
        : [],
    ),
  };
}

// Takes back a message that waits in Zulip to be sent. One that is there
// no more (sent, or taken back already) is as good as taken back.
export async function zulipUnschedule(id: number): Promise<unknown> {
  const token = document.querySelector<HTMLInputElement>(
    'input[name="csrfmiddlewaretoken"]',
  )?.value;
  if (token === undefined) {
    return {ok: false};
  }

  const response = await fetch(`/json/scheduled_messages/${id}`, {
    method: "DELETE",
    headers: {"X-CSRFToken": token},
  });
  return {ok: response.ok || response.status === 404};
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
// be among them). Zulip, asked to make a channel of a name that is taken,
// puts the people in the channel of that name instead, private or not, so
// that is asked first: where one is there, nothing is done, and `taken`
// says its name and whether everyone in the organization can read it
// (`open`; null where Zulip does not say). Says its number and where the
// organization is. A new one
// goes into the organization's channel folder with the number `folder`, or
// into none, which Zulip shows under "Other" (`filed` says whether it was
// put in one).
export async function zulipCreateChannel(channel: {
  name: string;
  description: string;
  members: number[];
  folder: number | null;
}): Promise<unknown> {
  const token = document.querySelector<HTMLInputElement>(
    'input[name="csrfmiddlewaretoken"]',
  )?.value;
  if (token === undefined) {
    return {ok: false, error: "Nobody is signed in to Zulip there."};
  }

  const folder = channel.folder ?? undefined;
  const address = `/json/get_stream_id?stream=${encodeURIComponent(channel.name)}`;
  const before = await fetch(address);
  const there: {stream_id?: number} = await before.json().catch(() => ({}));
  if (before.ok && typeof there.stream_id === "number") {
    const about = await fetch(`/json/streams/${there.stream_id}`);
    const one: {stream?: {name?: unknown; invite_only?: unknown}} = await about
      .json()
      .catch(() => ({}));
    return {
      ok: false,
      error: "A channel of that name is there already.",
      taken: {
        name:
          typeof one.stream?.name === "string" ? one.stream.name : channel.name,
        open:
          typeof one.stream?.invite_only === "boolean"
            ? !one.stream.invite_only
            : null,
      },
    };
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
      ...(folder !== undefined && {folder_id: String(folder)}),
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

  const found = await fetch(address);
  const which: {stream_id?: number} = await found.json().catch(() => ({}));
  return typeof which.stream_id === "number"
    ? {
        ok: true,
        id: which.stream_id,
        origin: location.origin,
        // Nobody was newly put in it: it was there, with them in it.
        existed: Object.keys(said.subscribed ?? {}).length === 0,
        filed: folder !== undefined,
      }
    : {ok: false, error: "The channel was made, but Zulip did not say which."};
}

// The colour each channel has for whoever is signed in, by channel number:
// Zulip gives everyone their own. Null if Zulip does not say.
export async function zulipColors(): Promise<unknown> {
  const response = await fetch("/json/users/me/subscriptions");
  if (!response.ok) {
    return null;
  }

  const said: {
    subscriptions?: Array<{
      stream_id?: number;
      color?: string;
      folder_id?: number | null;
      invite_only?: boolean;
      name?: string;
    }>;
  } = await response.json();
  // The organization's channel folders, by number; none on an older Zulip.
  let names: Array<[number, string]> = [];
  try {
    const listed = await fetch("/json/channel_folders");
    const folders: {
      channel_folders?: Array<{
        id?: number;
        name?: string;
        is_archived?: boolean;
      }>;
    } = listed.ok ? await listed.json() : {};
    names = (folders.channel_folders ?? []).flatMap((one) =>
      one.is_archived !== true &&
      typeof one.id === "number" &&
      typeof one.name === "string"
        ? [[one.id, one.name]]
        : [],
    );
  } catch {
    names = [];
  }

  return {
    colors: (said.subscriptions ?? []).flatMap((one) =>
      typeof one.stream_id === "number" && typeof one.color === "string"
        ? [[one.stream_id, one.color]]
        : [],
    ),
    // Which folder each channel is in, and what the folders are called.
    filed: (said.subscriptions ?? []).flatMap((one) =>
      typeof one.stream_id === "number" && typeof one.folder_id === "number"
        ? [[one.stream_id, one.folder_id]]
        : [],
    ),
    folders: names,
    // What each channel is called, and where the organization is: for
    // choosing a channel, and linking to it, without a link being pasted.
    names: (said.subscriptions ?? []).flatMap((one) =>
      typeof one.stream_id === "number" && typeof one.name === "string"
        ? [[one.stream_id, one.name]]
        : [],
    ),
    origin: location.origin,
    // The channels only those invited can read.
    closed: (said.subscriptions ?? []).flatMap((one) =>
      typeof one.stream_id === "number" && one.invite_only === true
        ? [one.stream_id]
        : [],
    ),
  };
}

// Puts people into a channel (`in` true) or takes them out of it, as
// whoever is signed in, if Zulip lets them. Says whether it was done, or
// why not.
export async function zulipChannelPeople(change: {
  channel: number;
  people: number[];
  in: boolean;
}): Promise<unknown> {
  const token = document.querySelector<HTMLInputElement>(
    'input[name="csrfmiddlewaretoken"]',
  )?.value;
  if (token === undefined) {
    return {ok: false, error: "Nobody is signed in to Zulip there."};
  }

  // Zulip takes the channel by its name here.
  const asked = await fetch(`/json/streams/${change.channel}`);
  const found: {stream?: {name?: string}} = asked.ok ? await asked.json() : {};
  const name = found.stream?.name;
  if (typeof name !== "string") {
    return {ok: false, error: "Zulip did not say which channel that is."};
  }

  const response = await fetch("/json/users/me/subscriptions", {
    method: change.in ? "POST" : "DELETE",
    headers: {"X-CSRFToken": token},
    body: new URLSearchParams({
      subscriptions: JSON.stringify(change.in ? [{name}] : [name]),
      principals: JSON.stringify(change.people),
    }),
  });
  const said: {msg?: string} = await response.json().catch(() => ({}));
  return response.ok
    ? {ok: true}
    : {ok: false, error: said.msg ?? `Zulip refused it (${response.status}).`};
}

// Puts a file into Zulip, as whoever is signed in, and says where it is
// there. `data` is the file in base64. Others can open it once a message
// they can read links to it.
export async function zulipUpload(file: {
  name: string;
  data: string;
}): Promise<unknown> {
  const token = document.querySelector<HTMLInputElement>(
    'input[name="csrfmiddlewaretoken"]',
  )?.value;
  if (token === undefined) {
    return {ok: false, error: "Nobody is signed in to Zulip there."};
  }

  const raw = atob(file.data);
  const bytes = new Uint8Array(raw.length);
  for (let at = 0; at < raw.length; at += 1) {
    bytes[at] = raw.codePointAt(at) ?? 0;
  }

  const form = new FormData();
  form.append("file", new File([bytes], file.name));
  const response = await fetch("/json/user_uploads", {
    method: "POST",
    headers: {"X-CSRFToken": token},
    body: form,
  });
  const said: {url?: string; uri?: string; msg?: string} = await response
    .json()
    .catch(() => ({}));
  const where = said.url ?? said.uri;
  return response.ok && typeof where === "string"
    ? {ok: true, url: new URL(where, location.origin).href}
    : {ok: false, error: said.msg ?? `Zulip refused it (${response.status}).`};
}

// Asks Muse's compose API something, with the overlay's sign-in, through the
// relay the overlay's own Ask Muse uses. Hands back {status, body}; a
// status of -1 says the overlay is not signed in to its service here, or
// this copy of the app has no way to Muse.
export async function zulipMuse(request: {
  method: string;
  path: string;
  body: unknown;
}): Promise<unknown> {
  const page = globalThis as {
    __zulipOverlay?: {state?: {token?: string}};
    zulip_overlay?: {
      muse?: (
        method: string,
        path: string,
        body: unknown,
        token: string,
      ) => Promise<unknown>;
    };
  };
  const token = page.__zulipOverlay?.state?.token;
  if (!page.zulip_overlay?.muse || token === undefined) {
    return {status: -1, body: undefined};
  }

  return page.zulip_overlay.muse(
    request.method,
    request.path,
    request.body ?? undefined,
    token,
  );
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
