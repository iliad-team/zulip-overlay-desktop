import {shell} from "electron/common";
import {
  type BrowserWindow,
  type IpcMainInvokeEvent,
  Notification,
  app,
  clipboard,
  dialog,
  session,
  webContents,
} from "electron/main";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import {z} from "zod";

import {isOverlayUrl, overlayServiceUrl} from "../common/overlay-config.ts";

import {
  type HeldMeeting,
  agentRequestSchema,
  shareStepSchema,
} from "../common/sri-share.ts";
import {
  type SriMeetingsSetup,
  emptyLibrary,
  sriBriefSchema,
  sriMeetingDownloads,
  sriMeetingsSteps,
  sriProjectDraftSchema,
  sriQuestionDraftSchema,
} from "../common/sri.ts";

import {Google, googleEndpoints} from "./sri-meetings-google.ts";
import {codexModel, codexStatus, stopModels} from "./sri-meetings-prepare.ts";
import {Meetings} from "./sri-meetings.ts";
import {
  cancelPlanEvent,
  cancelSeriesEvent,
  sendPlanEvent,
  sendSeriesEvent,
} from "./sri-plan-events.ts";
import {SriAccounts} from "./sri-accounts.ts";
import {
  type FilesSettled,
  fetchPaperFile,
  filesAsk,
  sendProjectFiles,
} from "./sri-files.ts";
import {SriShare} from "./sri-share.ts";
import {SriStore, sriExtensions} from "./sri-store.ts";
import {ipcMain, send} from "./typed-ipc-main.ts";

export function registerSri(window: BrowserWindow): void {
  // The library is that of whoever is signed in to Zulip, as last told by
  // the window (sri-accounts.ts).
  const directory = path.join(app.getPath("userData"), "sri");
  const accounts = new SriAccounts(directory);
  const store = new SriStore(directory);
  store.use(accounts.directory());
  const share = new SriShare(store);
  const authorize = (event: IpcMainInvokeEvent): void => {
    if (
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    ) {
      throw new Error("SRI is only available to the desktop workspace.");
    }
  };

  // Who is signed in to Zulip now, by their Zulip number, or null: nobody.
  // The library is theirs from here on. True if somebody is.
  ipcMain.handle("sri-account", (event, id) => {
    authorize(event);
    const who = z.number().int().positive().nullable().parse(id);
    if (who !== accounts.last()) {
      store.use(accounts.use(who));
    }

    return who !== null;
  });
  // The other libraries on this computer, for someone whose own is empty,
  // and taking a copy of one of them for the account that is signed in.
  ipcMain.handle("sri-other-libraries", (event) => {
    authorize(event);
    return store.signedOut() ? [] : accounts.others();
  });
  ipcMain.handle("sri-adopt-library", (event, id) => {
    authorize(event);
    accounts.adopt(z.number().int().positive().nullable().parse(id));
    store.use(accounts.directory());
    return store.read();
  });
  ipcMain.handle("sri-read", (event) => {
    authorize(event);
    if (store.signedOut()) {
      return emptyLibrary();
    }

    store.seedSchedule();
    store.adoptAnswerFiles();
    return store.seedSamples();
  });
  // Shared projects. The window carries what the overlay service said
  // here and takes back what to send there; see sri-share.ts.
  ipcMain.handle("sri-share", (event, step) => {
    authorize(event);
    const asked = shareStepSchema.parse(step);
    switch (asked.step) {
      case "revs": {
        return {library: store.read(), changes: [], revs: share.revs()};
      }

      case "begin": {
        return {...share.begin(asked.id), revs: share.revs()};
      }

      case "end": {
        return {library: share.end(asked.id), changes: [], revs: share.revs()};
      }

      case "gone": {
        return {library: share.gone(asked.id), changes: [], revs: share.revs()};
      }

      case "pulled": {
        return {...share.pulled(asked.id, asked.answer), revs: share.revs()};
      }

      case "pushed": {
        return {
          ...share.pushed(asked.id, asked.sent, asked.answer),
          revs: share.revs(),
        };
      }
    }
  });
  // The library's files, for the person's agents: kept with the library's
  // own place on the service, each under its artifact's id. The window
  // asks for this in every bringing up to date; a few files go at a time,
  // so that a library full of papers does not hold everything else up.
  const filesAt = (space: string): string =>
    `${overlayServiceUrl}/projects/${space}/files`;
  ipcMain.handle("sri-paper-data", async (event, id, most) => {
    authorize(event);
    const paper = store
      .read()
      .papers.find((one) => one.id === z.uuid().parse(id) && !one.ofAnswer);
    if (!paper || paper.size > z.number().int().positive().parse(most)) {
      return undefined;
    }

    try {
      const body = await fs.promises.readFile(store.paperPath(paper.id));
      // Named as the artifact is, not as its copy in the library.
      const ending = path.extname(paper.fileName);
      const name = paper.title.replaceAll(/[\\\/:*?"<>\|\p{Cc}]/gv, " ").trim();
      return {
        name: name.toLowerCase().endsWith(ending.toLowerCase())
          ? name
          : `${name}${ending}`,
        data: body.toString("base64"),
      };
    } catch {
      return undefined;
    }
  });
  ipcMain.handle("sri-files-mirror", async (event, token, limit) => {
    authorize(event);
    const sign = z.string().min(1).max(400).parse(token);
    const most = z.number().int().positive().parse(limit);
    const library = store.read();
    const {space, see} = library.agents;
    const done = {sent: 0, left: 0, tooLarge: 0, problem: ""};
    if (!see || space === null) {
      return done;
    }

    const headers = {Authorization: `Bearer ${sign}`};
    try {
      const listed = await fetch(filesAt(space), {headers});
      const there = z
        .object({
          files: z.array(
            z.object({id: z.string(), size: z.number(), updated: z.number()}),
          ),
        })
        .safeParse(listed.ok ? await listed.json() : undefined);
      if (!there.success) {
        return {...done, problem: `the service's files (${listed.status})`};
      }

      const kept = new Map(there.data.files.map((file) => [file.id, file]));
      // Only what is on this computer can be sent: an artifact someone
      // else shared, not opened here yet, has its file in its project.
      const wanting = library.papers.filter(
        (paper) => paper.here && kept.get(paper.id)?.size !== paper.size,
      );
      done.tooLarge = wanting.filter((paper) => paper.size > most).length;
      const sending = wanting.filter((paper) => paper.size <= most);
      let bytes = 0;
      for (const paper of sending) {
        if (done.sent >= 4 || bytes > 60_000_000) {
          break;
        }

        // eslint-disable-next-line no-await-in-loop
        const body = await fs.promises.readFile(store.paperPath(paper.id));
        // eslint-disable-next-line no-await-in-loop
        const put = await fetch(`${filesAt(space)}/${paper.id}`, {
          method: "PUT",
          headers: {...headers, "Content-Type": "application/octet-stream"},
          body,
        });
        if (!put.ok) {
          done.problem = `a file was not taken (${put.status})`;
          break;
        }

        done.sent += 1;
        bytes += body.length;
      }

      done.left = sending.length - done.sent;
      // Taken away there: the file of an artifact that is gone here, and
      // what an agent put there a day ago and never asked to have added.
      const papers = new Set(library.papers.map((paper) => paper.id));
      for (const [id, file] of kept) {
        if (
          !papers.has(id) &&
          (!id.startsWith("upload-") ||
            file.updated < Date.now() / 1000 - 86_400)
        ) {
          // eslint-disable-next-line no-await-in-loop
          await fetch(`${filesAt(space)}/${encodeURIComponent(id)}`, {
            method: "DELETE",
            headers,
          });
        }
      }
    } catch (error) {
      done.problem = error instanceof Error ? error.message : "not reached";
    }

    return done;
  });
  // Artifacts shared in projects: their files go to the service for the
  // people of the project, and one someone else shared is fetched when it
  // is first opened (sri-files.ts).
  const filesSettled: FilesSettled = new Map();
  ipcMain.handle("sri-project-files", async (event, token, limit) => {
    authorize(event);
    const sign = z.string().min(1).max(400).parse(token);
    const most = z.number().int().positive().parse(limit);
    try {
      return await sendProjectFiles(
        store,
        filesAsk(overlayServiceUrl, sign),
        most,
        filesSettled,
      );
    } catch (error) {
      return {
        sent: 0,
        left: 0,
        tooLarge: 0,
        problem: error instanceof Error ? error.message : "not reached",
      };
    }
  });
  ipcMain.handle("sri-paper-fetch", async (event, token, id) => {
    authorize(event);
    return fetchPaperFile(
      store,
      filesAsk(overlayServiceUrl, z.string().min(1).max(400).parse(token)),
      z.uuid().parse(id),
    );
  });
  ipcMain.handle("sri-file-add", async (event, token, file) => {
    authorize(event);
    const sign = z.string().min(1).max(400).parse(token);
    const asked = z
      .object({
        upload: z.string().regex(/^upload-[\w.:\-]{1,70}$/v),
        fileName: z.string().min(1).max(200),
        projectId: z.uuid().nullable(),
        ofAnswer: z.boolean(),
      })
      .parse(file);
    const {space} = store.read().agents;
    if (space === null) {
      throw new Error("The library has no place on the service.");
    }

    const headers = {Authorization: `Bearer ${sign}`};
    const address = `${filesAt(space)}/${asked.upload}`;
    const got = await fetch(address, {headers});
    if (!got.ok) {
      throw new Error(
        got.status === 404
          ? "The file is not on the service: it has to be put there first."
          : `The file could not be fetched (${got.status}).`,
      );
    }

    // Under its own name, in a folder of its own, for the copying in to
    // name the artifact after it and to check what kind of file it is.
    const folder = await fs.promises.mkdtemp(
      path.join(app.getPath("temp"), "sri-agent-file-"),
    );
    try {
      const name = path.basename(asked.fileName.replaceAll("\\", "/"));
      const arrived = path.join(folder, name);
      await fs.promises.writeFile(
        arrived,
        Buffer.from(await got.arrayBuffer()),
      );
      const before = new Set(store.read().papers.map((paper) => paper.id));
      const library = await store.importFiles(
        [arrived],
        asked.projectId,
        asked.ofAnswer,
      );
      const added = library.papers.find((paper) => !before.has(paper.id));
      if (!added) {
        throw new Error("The file was not added.");
      }

      await fetch(address, {method: "DELETE", headers}).catch(() => undefined);
      return {library, paper: added.id};
    } finally {
      await fs.promises.rm(folder, {recursive: true, force: true});
    }
  });
  ipcMain.handle("sri-agent-requests", (event, answer) => {
    authorize(event);
    if (answer !== undefined) {
      const said = z
        .object({id: z.string().max(80), request: agentRequestSchema})
        .parse(answer);
      share.answer(said.id, said.request);
    }

    return share.requests();
  });
  ipcMain.handle("sri-action", (event, action) => {
    authorize(event);
    return store.act(action);
  });
  ipcMain.handle("sri-import", async (event, paths, projectId, forAnswer) => {
    authorize(event);
    let files = z.array(z.string()).max(100).parse(paths);
    const project = z.uuid().nullable().parse(projectId);
    const ofAnswer = z.boolean().optional().parse(forAnswer) ?? false;
    if (files.length === 0) {
      const result = await dialog.showOpenDialog(window, {
        title: ofAnswer
          ? "Attach a file to the answer"
          : "Add artifacts to SRI",
        properties: ofAnswer ? ["openFile"] : ["openFile", "multiSelections"],
        filters: [
          {
            name: "Artifacts",
            extensions: sriExtensions.map((extension) => extension.slice(1)),
          },
        ],
      });
      if (result.canceled) {
        return store.read();
      }

      files = result.filePaths;
    }

    return store.importFiles(
      ofAnswer ? files.slice(0, 1) : files,
      project,
      ofAnswer,
    );
  });
  // Where the window can show this artifact itself, or null if it cannot.
  ipcMain.handle("sri-view", (event, id) => {
    authorize(event);
    const paperId = z.uuid().parse(id);
    const url = store.viewUrl(paperId);
    if (url === undefined) {
      return null;
    }

    store.markOpened(paperId);
    return url;
  });
  ipcMain.handle("sri-open", async (event, id) => {
    authorize(event);
    const paperId = z.uuid().parse(id);
    const error = await shell.openPath(store.paperPath(paperId));
    if (error !== "") {
      throw new Error(error);
    }

    return store.markOpened(paperId);
  });

  // A Zulip message to make a question of comes from the overlay's script
  // in a Zulip page, and from nowhere else. It is checked and handed to the
  // window, where the person decides what becomes of it.
  ipcMain.handle("sri-question-from-post", (event, draft) => {
    if (!isOverlayUrl(event.senderFrame?.url ?? "")) {
      throw new Error("Only a Zulip page of the overlay may do this.");
    }

    if (!window.isDestroyed()) {
      send(
        window.webContents,
        "sri-draft-question",
        sriQuestionDraftSchema.parse(draft),
      );
    }
  });

  // And so does a Zulip channel to make a project of.
  ipcMain.handle("sri-project-from-channel", (event, draft) => {
    if (!isOverlayUrl(event.senderFrame?.url ?? "")) {
      throw new Error("Only a Zulip page of the overlay may do this.");
    }

    if (!window.isDestroyed()) {
      send(
        window.webContents,
        "sri-draft-project",
        sriProjectDraftSchema.parse(draft),
      );
    }
  });

  // An artifact is read in a page of its own, which gets the keys pressed
  // while it has the focus. Those for finding words are handed back to the
  // window, whose find bar asks that page to do the finding.
  const reader = session.fromPartition("sri-reader");
  app.on("web-contents-created", (_event, contents) => {
    if (contents.getType() === "webview" && contents.session === reader) {
      contents.on("before-input-event", (event, input) => {
        const key = input.key.toLowerCase();
        if (
          input.type === "keyDown" &&
          (input.meta || input.control) &&
          !input.alt &&
          (key === "f" || key === "g") &&
          !window.isDestroyed()
        ) {
          event.preventDefault();
          send(
            window.webContents,
            "sri-find",
            key === "f" ? "open" : input.shift ? "previous" : "next",
          );
        }
      });
      contents.on("found-in-page", (_found, result) => {
        if (result.finalUpdate && !window.isDestroyed()) {
          send(
            window.webContents,
            "sri-found",
            result.matches,
            result.activeMatchOrdinal,
          );
        }
      });
    }
  });
  ipcMain.handle("sri-reader-find", (event, words, step) => {
    authorize(event);
    const text = z.string().max(500).parse(words);
    const how = z.enum(["new", "next", "previous", "stop"]).parse(step);
    // The page the artifact on screen is read in: the newest one this
    // window holds. The window's own code cannot tell which that is.
    const guest = webContents
      .getAllWebContents()
      .filter(
        (one) =>
          !one.isDestroyed() &&
          one.getType() === "webview" &&
          one.session === reader &&
          one.hostWebContents === window.webContents,
      )
      .toSorted((one, other) => one.id - other.id)
      .at(-1);
    if (guest === undefined) {
      return;
    }

    if (how === "stop" || text === "") {
      guest.stopFindInPage("clearSelection");
    } else {
      guest.findInPage(text, {
        findNext: how === "new",
        forward: how !== "previous",
      });
    }
  });

  // Meetings: fetched from Google Meet, prepared by a model and reviewed
  // here. Nothing of a meeting leaves this computer except its transcript
  // to that model and, once the person has approved a version and asks,
  // that version to their own Drive.
  const home = os.homedir();
  // A release can be built with the description of Iliad's Google client
  // among its resources (see "Setting up meetings" in development.md); a
  // person's own description comes first.
  const google = new Google(
    home,
    googleEndpoints,
    path.join(process.resourcesPath, "google-client.json"),
  );
  // Whether Codex is ready is asked of Codex itself, which takes a moment.
  // Once it is ready, that is remembered until the person asks again.
  let codex: SriMeetingsSetup["codex"] | undefined;
  const setup = async (again = false): Promise<SriMeetingsSetup> => {
    if (again || codex !== "ready") {
      codex = await codexStatus({home});
    }

    return {client: google.client(), codex};
  };

  const meetings = new Meetings({
    home,
    settingsFile: path.join(app.getPath("userData"), "sri", "meetings.json"),
    google,
    model: codexModel({
      home,
      work: path.join(home, ".local", "share", "sri", "meetings", ".model"),
    }),
    addArtifact: (title, markdown) =>
      store.addDocument(title, markdown, "meeting"),
    hasArtifact: (id) => store.hasPaper(id),
    changed() {
      if (!window.isDestroyed()) {
        send(window.webContents, "sri-meetings-changed");
      }
    },
    ready(meeting) {
      // Who and when, never what about: a title can itself be private.
      const when = new Date(meeting.start);
      new Notification({
        title: "Meeting notes are ready to review",
        body: [
          meeting.participants.length > 0
            ? `With ${meeting.participants.slice(0, 4).join(", ")}`
            : "",
          Number.isNaN(when.getTime())
            ? ""
            : when.toLocaleString("en-GB", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              }),
        ]
          .filter(Boolean)
          .join(" · "),
      }).show();
    },
  });

  // The meetings that were held, for the library's own place on the
  // service (sri-share.ts): each with its notes and what was said. Read
  // from the disk at most once a minute.
  let heldRead = 0;
  let held: HeldMeeting[] = [];
  share.held = () => {
    if (Date.now() - heldRead < 60_000) {
      return held;
    }

    heldRead = Date.now();
    try {
      held = meetings.list().map((one) => {
        const about = {
          id: one.id,
          title: one.title,
          start: one.start,
          status: one.status,
          participants: one.participants,
          research: one.research.value,
          problem: one.problem,
        };
        try {
          const notes = meetings.notes(one.id);
          const said = meetings.transcript(one.id);
          return {
            ...about,
            notes: notes.summary,
            notesShared: notes.shared,
            approved: notes.approved,
            brief: notes.brief,
            driveUrl: notes.driveUrl,
            censored: notes.censored,
            approvable: notes.approvable,
            reason: notes.reason,
            reviewer: notes.reviewer,
            locked: notes.locked,
            sriUrl: notes.sriUrl,
            transcript: said.original,
            transcriptShared: said.shared,
          };
        } catch {
          // Not prepared yet, or its files cannot be read: what is known.
          return {
            ...about,
            notes: "",
            notesShared: false,
            approved: false,
            brief: null,
            driveUrl: null,
            censored: [],
            approvable: false,
            reason: "",
            reviewer: "",
            locked: false,
            sriUrl: null,
            transcript: "",
            transcriptShared: null,
          };
        }
      });
    } catch {
      held = [];
    }

    return held;
  };
  // While the app is open it looks for new transcripts every two minutes.
  const look = (): void => {
    void meetings.check();
  };

  const first = setTimeout(look, 10_000);
  const regular = setInterval(look, 120_000);
  app.on("before-quit", () => {
    clearTimeout(first);
    clearInterval(regular);
    stopModels();
  });

  ipcMain.handle("sri-meetings-open", async (event, first_) => {
    authorize(event);
    const step = z.enum(sriMeetingsSteps).parse(first_);
    let problem = "";
    try {
      switch (step) {
        case "client": {
          const chosen = await dialog.showOpenDialog(window, {
            title: "Choose the Google client description",
            properties: ["openFile"],
            filters: [
              {name: "Google client description", extensions: ["json"]},
            ],
          });
          if (!chosen.canceled && chosen.filePaths[0] !== undefined) {
            google.useClient(chosen.filePaths[0]);
          }

          break;
        }

        case "codex-page": {
          await shell.openExternal("https://github.com/openai/codex");
          break;
        }

        case "check": {
          await meetings.check();
          break;
        }

        // One sign-in: the file that describes the app to Google is
        // asked for only where this copy of the app has none, then Google's
        // page opens. The account that signed in is the person's own, and
        // is linked to them among the library's people.
        case "sign-in":
        case "connect": {
          if (step === "sign-in" && google.client() === "missing") {
            const chosen = await dialog.showOpenDialog(window, {
              title:
                "This copy of the app needs Iliad's Google client file once: google-client.json",
              properties: ["openFile"],
              filters: [
                {name: "Google client description", extensions: ["json"]},
              ],
            });
            if (chosen.canceled || chosen.filePaths[0] === undefined) {
              break;
            }

            google.useClient(chosen.filePaths[0]);
          }

          store.linkOwnGoogle(
            await meetings.connect(async (url) => shell.openExternal(url)),
          );
          await meetings.check();
          break;
        }

        case "disconnect": {
          await meetings.disconnect();
          break;
        }

        case "codex":
        case "list": {
          break;
        }
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : "That did not work.";
    }

    const opened = meetings.open();
    if (opened.state !== "ready") {
      return opened;
    }

    const ready = {...opened, setup: await setup(step === "codex")};
    return problem === "" ? ready : {...ready, problem};
  });
  // While Google's sign-in is waited for: its page is opened again, its
  // link copied (for the browser profile the person means to use), or the
  // waiting given up. False if no sign-in is under way.
  ipcMain.handle("sri-google-sign-in", async (event, what) => {
    authorize(event);
    const page = google.signInPage();
    if (page === undefined) {
      return false;
    }

    switch (z.enum(["again", "copy", "cancel"]).parse(what)) {
      case "again": {
        await shell.openExternal(page);
        break;
      }

      case "copy": {
        clipboard.writeText(page);
        break;
      }

      case "cancel": {
        google.cancelSignIn();
        break;
      }
    }

    return true;
  });
  ipcMain.handle("sri-meetings-waiting", async (event) => {
    authorize(event);
    return {
      count: meetings.waiting() ?? null,
      // Signed in to Google: all it takes for the calendar and for
      // meetings to arrive.
      ready: google.connected(),
    };
  });
  const meetingId = z.string().min(1).max(400);
  const digest = z.string().max(200);
  ipcMain.handle("sri-meeting-notes", (event, id) => {
    authorize(event);
    return meetings.notesWithBrief(meetingId.parse(id));
  });
  ipcMain.handle("sri-meeting-brief", (event, id) => {
    authorize(event);
    return meetings.notesWithBrief(meetingId.parse(id), true);
  });
  ipcMain.handle("sri-meeting-brief-save", async (event, id, brief) => {
    authorize(event);
    return meetings.saveBrief(meetingId.parse(id), sriBriefSchema.parse(brief));
  });
  ipcMain.handle("sri-meeting-transcript", (event, id) => {
    authorize(event);
    return meetings.transcript(meetingId.parse(id));
  });
  ipcMain.handle("sri-meeting-search", (event, query) => {
    authorize(event);
    return meetings.search(z.string().max(500).parse(query));
  });
  ipcMain.handle("sri-meeting-save", async (event, id, version, summary) => {
    authorize(event);
    return meetings.saveNotes(
      meetingId.parse(id),
      digest.parse(version),
      z.string().min(1).max(24_000).parse(summary),
    );
  });
  ipcMain.handle("sri-meeting-shorten", async (event, id, version, back) => {
    authorize(event);
    return z.boolean().parse(back)
      ? meetings.longer(meetingId.parse(id), digest.parse(version))
      : meetings.shorten(meetingId.parse(id), digest.parse(version));
  });
  ipcMain.handle("sri-meeting-rewrite", async (event, id, version) => {
    authorize(event);
    return meetings.rewrite(meetingId.parse(id), digest.parse(version));
  });
  ipcMain.handle("sri-meeting-download", async (event, id, which) => {
    authorize(event);
    const meeting = meetingId.parse(id);
    const what = z.enum(sriMeetingDownloads).parse(which);
    const text = meetings.download(meeting, what);
    const entry = meetings.list().find((one) => one.id === meeting);
    // A name the file system takes: none of the characters it forbids.
    const named = `${entry?.start.slice(0, 10) ?? ""} ${entry?.title ?? ""}`
      .replaceAll(/[\p{Control}"*\/:<>?\\\|]/gv, " ")
      .replaceAll(/\s+/gv, " ")
      .trim()
      .slice(0, 100);
    const name = named === "" ? "Meeting" : named;
    const result = await dialog.showSaveDialog(window, {
      title: `Save the ${what === "transcript-shared" ? "transcript" : what}`,
      defaultPath: path.join(
        app.getPath("downloads"),
        `${name} ${what === "transcript-shared" ? "transcript as shared" : what}.md`,
      ),
      filters: [
        {name: "Markdown", extensions: ["md"]},
        {name: "Text", extensions: ["txt"]},
      ],
    });
    if (result.canceled || result.filePath === "") {
      return null;
    }

    fs.writeFileSync(result.filePath, text, {mode: 0o600});
    return result.filePath;
  });
  ipcMain.handle("sri-meeting-research", async (event, id, research) => {
    authorize(event);
    await meetings.setResearch(
      meetingId.parse(id),
      z.boolean().nullable().parse(research),
    );
    return meetings.list();
  });
  ipcMain.handle("sri-meeting-status", async (event, id, status) => {
    authorize(event);
    await meetings.setStatus(
      meetingId.parse(id),
      z.enum(["done", "skipped"]).parse(status),
    );
    return meetings.list();
  });
  ipcMain.handle("sri-meeting-retry", async (event, id) => {
    authorize(event);
    await meetings.retry(meetingId.parse(id));
    return meetings.list();
  });
  ipcMain.handle("sri-meeting-censor", async (event, id, version, change) => {
    authorize(event);
    return meetings.censor(
      meetingId.parse(id),
      digest.parse(version),
      z
        .union([
          z.object({flag: z.number().int(), removed: z.boolean()}),
          z.object({quote: z.string().min(1).max(4000)}),
        ])
        .parse(change),
    );
  });
  ipcMain.handle("sri-meeting-approve", async (event, id, version, name) => {
    authorize(event);
    return meetings.approve(
      meetingId.parse(id),
      digest.parse(version),
      z.string().max(200).parse(name),
    );
  });
  // A planned meeting is put in Google Calendar or brought up to date
  // there ("send"), or its event is cancelled.
  ipcMain.handle("sri-open-link", async (event, url) => {
    authorize(event);
    await shell.openExternal(
      z
        .url({protocol: /^https$/v})
        .max(2000)
        .parse(url),
    );
  });
  ipcMain.handle("sri-calendar-upcoming", async (event) => {
    authorize(event);
    return google.upcoming(70);
  });
  ipcMain.handle("sri-plan-event", async (event, id, what) => {
    authorize(event);
    const planId = z.uuid().parse(id);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    switch (
      z.enum(["send", "cancel", "send-series", "cancel-series"]).parse(what)
    ) {
      case "send": {
        return sendPlanEvent(store, google, planId, zone);
      }

      case "send-series": {
        return sendSeriesEvent(store, google, planId, zone);
      }

      case "cancel-series": {
        return cancelSeriesEvent(store, google, planId);
      }

      default: {
        return cancelPlanEvent(store, google, planId);
      }
    }
  });
  ipcMain.handle("sri-meeting-publish", async (event, id, version, to) => {
    authorize(event);
    return z.enum(["drive", "sri"]).parse(to) === "drive"
      ? meetings.saveToDrive(meetingId.parse(id), digest.parse(version))
      : meetings.addToSri(meetingId.parse(id), digest.parse(version));
  });
}
