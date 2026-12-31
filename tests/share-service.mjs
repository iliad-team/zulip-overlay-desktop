// A stand-in for the part of the overlay service that keeps shared projects
// (`service/overlay_service.py` of the service's repository, "shared
// projects"), for the tests of the app's side. It answers as the service
// does: {status, body}, as the app's relay hands an answer on.
import crypto from "node:crypto";

export class FakeShareService {
  projects = new Map(); // Id -> {rev, members: Map(user -> role), docs: Map}
  asked = []; // Every request: [user, method, path]
  copy; // Whether a file can be asked to be copied by its hash
  // What the bot was asked to post for a person's agent, and why it would
  // not, where a test says so (`refusePosts`).
  posts = [];
  refusePosts;
  // The votes: "kind/id" -> Map(user -> {value, via}).
  votes = new Map();
  // The people who have no sign-in of their own on the service: the bot
  // writes them nothing for an agent.
  unsigned = new Set();

  // `copy: false` is a service from before a file could be asked to be
  // copied by its hash: it knows no such route.
  constructor({copy = true} = {}) {
    this.copy = copy;
  }

  // `via` is what the agent calls itself, when an agent asks for `user`.
  request(user, method, address, body, via = "") {
    this.asked.push([user, method, address]);
    const url = new URL(address, "https://service.invalid");
    const parts = url.pathname.split("/").filter(Boolean);
    const answer = (status, value) => ({status, body: value});
    if (url.pathname === "/health") {
      return answer(200, {ok: true, projects: true});
    }

    // Votes: a person's one vote on a topic or a message, which their
    // agent may cast for them, marked as cast through it.
    const scoreOf = (key) => {
      const cast = this.votes.get(key) ?? new Map();
      return {
        score: [...cast.values()].reduce((sum, one) => sum + one.value, 0),
        my_vote: cast.get(user)?.value ?? 0,
        my_vote_via: cast.get(user)?.via ?? "",
      };
    };

    if (parts[0] === "votes" && method === "PUT") {
      const key = `${parts[1]}/${parts[2]}`;
      const cast = this.votes.get(key) ?? new Map();
      this.votes.set(key, cast);
      if (body.value === 0) {
        cast.delete(user);
      } else {
        cast.set(user, {value: body.value, via});
      }

      return answer(200, scoreOf(key));
    }

    if (parts[0] === "votes" && parts[1] === "agents" && method === "GET") {
      return answer(200, {
        votes: [...this.votes].flatMap(([key, cast]) => {
          const mine = cast.get(user);
          return mine && mine.via !== ""
            ? [
                {
                  kind: key.split("/")[0],
                  target_id: Number(key.split("/")[1]),
                  value: mine.value,
                  via: mine.via,
                  updated: 1_800_000_000,
                  stream_id: 5,
                },
              ]
            : [];
        }),
      });
    }

    if (parts[0] === "scores" && method === "POST") {
      const rows = (kind, ids) =>
        Object.fromEntries(ids.map((id) => [id, scoreOf(`${kind}/${id}`)]));
      return answer(200, {
        topics: rows("topic", body.topics),
        messages: rows("message", body.messages),
      });
    }

    if (parts[0] === "top" && method === "GET") {
      const kind = url.searchParams.get("kind") ?? "topic";
      return answer(200, {
        kind,
        targets: [...this.votes.keys()]
          .filter((key) => key.startsWith(`${kind}/`))
          .map((key) => ({
            target_id: Number(key.split("/")[1]),
            stream_id: 5,
            score: scoreOf(key).score,
          }))
          .filter((one) => one.score > 0),
      });
    }

    if (parts[0] !== "projects") {
      return answer(404, {detail: "Not Found"});
    }

    if (parts.length === 1 && method === "GET") {
      return answer(200, {
        projects: [...this.projects]
          .filter(([, project]) => project.members.has(user))
          .map(([id, project]) => ({
            id,
            role: project.members.get(user),
            rev: project.rev,
          })),
      });
    }

    if (parts.length === 1 && method === "POST") {
      if (this.projects.has(body.id)) {
        return answer(409, {
          detail: "a project with this id is shared already",
        });
      }

      this.projects.set(body.id, {
        rev: 0,
        members: new Map([[user, "owner"]]),
        docs: new Map(),
      });
      return answer(200, {id: body.id, role: "owner", rev: 0});
    }

    const project = this.projects.get(parts[1]);
    if (!project?.members.has(user)) {
      return answer(404, {detail: "no such project, or you are not in it"});
    }

    const members = () =>
      [...project.members].map(([id, role]) => ({user_id: id, role}));
    // Files: bytes under an id, for the people in the project.
    if (parts[2] === "files") {
      project.files ??= new Map();
      const listed = () => ({
        files: [...project.files].map(([id, file]) => ({
          id,
          size: file.bytes.length,
          sha256: file.sha256,
          updated: file.updated,
          updated_by: file.by,
          updated_via: file.via,
        })),
      });
      const id =
        parts[3] === undefined ? undefined : decodeURIComponent(parts[3]);
      if (id === undefined && method === "GET") {
        return answer(200, listed());
      }

      // The same bytes, kept already for a project the person is in, are
      // made this project's file under this id without being sent again.
      if (
        this.copy &&
        id !== undefined &&
        parts[4] === "copy" &&
        method === "POST"
      ) {
        const found = [...this.projects.values()]
          .filter((one) => one.members.has(user))
          .flatMap((one) => [...(one.files?.values() ?? [])])
          .find((file) => file.sha256 === body?.sha256);
        if (!found) {
          return answer(404, {
            detail: "no file with this hash in a project of yours",
          });
        }

        project.files.set(id, {
          bytes: Buffer.from(found.bytes),
          sha256: found.sha256,
          updated: Date.now() / 1000,
          by: user,
          via,
        });
        return answer(200, {
          id,
          size: found.bytes.length,
          sha256: found.sha256,
        });
      }

      if (id !== undefined && parts.length === 4 && method === "PUT") {
        const bytes = Buffer.from(body);
        project.files.set(id, {
          bytes,
          sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
          updated: Date.now() / 1000,
          by: user,
          via,
        });
        return answer(200, {id, size: body.length});
      }

      if (id !== undefined && parts.length === 4 && method === "GET") {
        const file = project.files.get(id);
        return file
          ? {status: 200, body: undefined, bytes: file.bytes}
          : answer(404, {detail: "no such file in this project"});
      }

      if (id !== undefined && parts.length === 4 && method === "DELETE") {
        project.files.delete(id);
        return answer(200, listed());
      }
    }

    if (parts[2] === "posts" && method === "GET") {
      return answer(200, {
        posts: this.posts
          .filter((one) => one.project === parts[1] && one.for === user)
          .map((one) => ({
            id: one.id,
            via: one.via,
            stream_id: one.stream_id ?? null,
            topic: one.topic ?? null,
            user_ids: one.user_ids ?? null,
            state: "sent",
            created: 1_800_000_000,
            updated: 1_800_000_000,
          })),
      });
    }

    // The bot posts for a person whose agent asks, once for each name a
    // post is asked under.
    if (parts[2] === "posts" && method === "POST") {
      if (via === "") {
        return answer(403, {
          detail: "the app posts as the person, from Zulip itself",
        });
      }

      if (this.refusePosts !== undefined) {
        return answer(403, {detail: this.refusePosts});
      }

      const before = this.posts.find(
        (one) => one.project === parts[1] && one.id === body.id,
      );
      if (before) {
        return answer(200, before.answer);
      }

      const number = 9000 + this.posts.length;
      // A mention of many is made silent, and the answer says which.
      const many =
        /@(\*\*(?:all|everyone|channel|stream|topic)\*\*|\*[^*\n]+\*)/g;
      const silenced = [...new Set(body.content.match(many) ?? [])].toSorted();
      body = {...body, content: body.content.replaceAll(many, "@_$1")};
      const written = (body.user_ids ?? []).filter(
        (to) => !this.unsigned.has(to),
      );
      const without = (body.user_ids ?? [])
        .filter((to) => this.unsigned.has(to))
        .map((to) => ({
          user_id: to,
          detail:
            "has no sign-in of their own on the overlay service, so the bot does not write to them for an agent",
        }));
      if (body.user_ids !== undefined && written.length === 0) {
        return answer(403, {
          detail: `none of these people has a sign-in of their own on the overlay service, so the bot writes to none of them for an agent: ${body.user_ids.join(", ")}`,
        });
      }

      const said =
        body.user_ids === undefined
          ? {id: body.id, message_id: number, silenced}
          : {
              id: body.id,
              sent: written.map((to, at) => ({
                user_id: to,
                message_id: number + at,
              })),
              refused: without,
              // The one message that tells the person what was sent.
              copy: {message_id: number + written.length},
              silenced,
            };
      this.posts.push({
        project: parts[1],
        for: user,
        via,
        ...body,
        answer: said,
      });
      return answer(200, said);
    }

    if (parts.length === 2 && method === "GET") {
      const since = Number(url.searchParams.get("since") ?? 0);
      return answer(200, {
        id: parts[1],
        role: project.members.get(user),
        rev: project.rev,
        members: members(),
        docs: [...project.docs.values()]
          .filter((doc) => doc.rev > since)
          .toSorted((a, b) => a.rev - b.rev)
          .map(({rev, ...doc}) => structuredClone(doc)),
      });
    }

    if (parts[2] === "docs" && method === "POST") {
      const results = body.changes.map((change) => {
        const key = `${change.kind}/${change.id}`;
        const doc = project.docs.get(key);
        const version = doc?.version ?? 0;
        const result = {kind: change.kind, id: change.id};
        if (change.base !== version) {
          return {
            ...result,
            accepted: false,
            version,
            current: structuredClone(doc?.body ?? null),
          };
        }

        if (!doc && change.body === null) {
          return {...result, accepted: true, version: 0};
        }

        project.rev += 1;
        project.docs.set(key, {
          ...result,
          version: version + 1,
          body: structuredClone(change.body),
          rev: project.rev,
          updated: Date.now() / 1000,
          updated_by: user,
          updated_via: via,
        });
        return {...result, accepted: true, version: version + 1};
      });
      return answer(200, {rev: project.rev, results});
    }

    if (parts[2] === "members" && method === "PUT") {
      const member = Number(parts[3]);
      const leaving = member === user && body.role === null;
      if (project.members.get(user) !== "owner" && !leaving) {
        return answer(403, {
          detail: "only an owner of the project says who is in it",
        });
      }

      const owners = members().filter((one) => one.role === "owner");
      if (
        project.members.has(member) &&
        owners.length === 1 &&
        owners[0].user_id === member &&
        body.role !== "owner"
      ) {
        if (project.members.size > 1) {
          return answer(409, {
            detail:
              "the project's only owner: make someone else an owner first",
          });
        }

        if (via !== "") {
          return answer(403, {
            detail:
              "this would delete the project for good, which an agent cannot do: the person does it in the app",
          });
        }

        this.projects.delete(parts[1]);
        return answer(200, {deleted: true, members: []});
      }

      if (body.role === null) {
        project.members.delete(member);
      } else {
        project.members.set(member, body.role);
      }

      return answer(200, {members: members()});
    }

    return answer(404, {detail: "Not Found"});
  }
}
