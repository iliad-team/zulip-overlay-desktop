// A stand-in for the part of the overlay service that keeps shared projects
// (`service/overlay_service.py` of the service's repository, "shared
// projects"), for the tests of the app's side. It answers as the service
// does: {status, body}, as the app's relay hands an answer on.
import crypto from "node:crypto";

export class FakeShareService {
  projects = new Map(); // Id -> {rev, members: Map(user -> role), docs: Map}
  asked = []; // Every request: [user, method, path]
  copy; // Whether a file can be asked to be copied by its hash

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
