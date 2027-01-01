# Development Setup

This is a guide to running the Zulip desktop app from source,
in order to contribute to developing it.

## Prerequisites

To build and run the app from source, you'll need the following:

- [Git](http://git-scm.com/book/en/v2/Getting-Started-Installing-Git)
  - Use our [Git Guide](https://zulip.readthedocs.io/en/latest/git/setup.html) to get started with Git and GitHub.
- [Node.js](https://nodejs.org) (latest LTS version)
- [pnpm](https://pnpm.io/installation)
- [Python](https://www.python.org/downloads/)
- A C++ compiler

### Ubuntu/Linux and other Debian-based distributions

On a system running Debian, Ubuntu, or another Debian-based Linux
distribution, you can install all dependencies through the package
manager (see [here][node-debian] for more on the first command):

```sh
$ curl -sL https://deb.nodesource.com/setup_24.x | sudo -E bash -
$ sudo apt install git nodejs python build-essential
$ corepack enable
```

[node-debian]: https://nodejs.org/en/download/package-manager/#debian-and-ubuntu-based-linux-distributions

### MacOS

On a system running MacOS, you can refer to [official nodejs docs][node-mac] to
install nodejs. To ensure Node.js has been installed, run `node -v` in terminal to know your node version.

[node-mac]: https://nodejs.org/en/download/package-manager/#macos

### Windows

- Download Node.js for Windows and install it. You can refer to the official docs [here][node-windows] to do so. To ensure Node.js has been installed, run `node -v` in Git Bash to know your node version.

[node-windows]: https://nodejs.org/en/download/package-manager/#windows

- Also, install Windows-Build-Tools to compile native node modules by using
  ```sh
  $ npm install --global windows-build-tools
  ```

## Download, build, and run

Clone the source locally:

```sh
$ git clone https://github.com/iliad-team/zulip-overlay-desktop
$ cd zulip-overlay-desktop
```

Install project dependencies:

```sh
$ pnpm install
```

Start the app:

```sh
$ node --run dev
```

Run tests:

```sh
$ node --run test
```

## Feature register

[`features.md`](./features.md) lists everything this app and its extension
do beyond stock Zulip, one entry a feature: what it does, where, how it is
switched off, what it keeps and sends, which other features and which parts
of Zulip's page it meets, where its code is, what tests it, and since which
release. Read the entries of what you are about to change, and the table
"Where features meet", before you change it.

**The documentation step.** A pull request to `overlay` that changes code
of the app or the extension (anything under `app/` or `extension/` but
their documents and the extension's tests) is merged only after one of the
two:

1. **It changes `features.md`**, so that the register is true of the app
   as the pull request leaves it. A new feature gets an entry of its own,
   with the next free id of its letter and all eight items; a changed
   feature has its entry changed; a removed one has it removed. Add the
   feature to each line of "Where features meet" that it uses. Write
   **Meets** last and longest: go through the shared places, and say what
   becomes of the feature when what it needs is switched off, signed out or
   not there. Say under **Data** everything that leaves the computer, and
   to whom; if that is new, `PRIVACY.md` and the extension's store answers
   (`extension/store-listing.md`) change too.
2. **It says why `features.md` is still true**, in one line of a commit
   message or of the pull request's description:

   ```
   Features: unchanged, because the sort control already did this in Chromium
   ```

   That is for a fix that makes the app do what its entry already says, a
   refactoring, or a change of looks no entry describes. The reason is at
   least a few words, for the person who reviews to agree with or not. A
   commit that is pushed is not rewritten for this: add the line to the
   description, or in an empty commit (`git commit --allow-empty`).

The check **Feature register** (`.github/workflows/overlay-features.yml`)
fails on a pull request that has done neither, and says which files made it
ask. It also fails when an entry lacks an item, when **Meets** names an id
that has no entry, and when `app/overlay/overlay.js` has a feature or a
switch that no entry names. A pull request that changes only the overlay's
`VERSION`, as a release does, has nothing to document. Run it before you
push:

```sh
$ node --run check-features
```

It compares with `origin/overlay`, so `git fetch origin` first. The check
cannot tell whether what an entry says is true, or whether a reason is a
good one: that is read by whoever reviews and merges, and it is the first
thing to read in a pull request that adds a feature.

## Test builds

A test build is a copy of the app for trying a branch with real people
before it is merged and released, against the **test copy of the overlay
service** (`https://mcp.iliad.ac/overlay-test`: the same sign-in as the real
service, a database of its own that is not backed up and may be emptied).

Make one by starting the workflow **Overlay build** by hand on the branch
with **test** ticked. The run keeps the installers as its artifacts
(`iliad-overlay-test-<system>`), which someone signed in to GitHub downloads
from the run's page; nothing is released and no installed copy updates.

What makes it a test build is `tools/overlay-test-build.mjs`, which the
workflow runs before building: it gives the app its own name ("Iliad Overlay
Test"), application id and version (`<version>-test.<run number>`), takes the
update address out of the packaging settings, and writes
`build/test-build.json`, which is packed among the app's resources. The app
knows itself by that file (`overlayTestBuild` in
`app/common/overlay-config.ts`): it then talks to the test copy, and its
updater does nothing (unless it was made to follow the test builds, below).
It has no label in the bar across the top of the window any more. What a
person can tell it by is the line under SRI's column of panels (`keptWhere`
in `sri.ts`), which reads "Projects are kept on the test copy of Iliad's
server" where a release reads "Projects are kept on Iliad's server"; a copy
pointed at another service with `ZULIP_OVERLAY_SERVICE` names that
service's host there. Its own name gives it its own folder for settings, sign-in and the
SRI library, and its own place among the installed programs, so a released
copy on the same computer is left alone. The Google sign-in and the meetings
are kept under `~/.config/sri` and `~/.local/share/sri`, which both copies
use.

A test build has the Google client description built in (see
[Setting up meetings](#setting-up-meetings)) from the repository secret
`SRI_GOOGLE_CLIENT`, or where that is not set from `SRI_GOOGLE_CLIENT_TEST`,
which only a test build reads: so test builds can carry the client before it
is decided that releases do.

**Test builds that update themselves.** Started with **follow** ticked as
well, the run also publishes the test build as the newest one (the job
`test-release`): its installers and update files become the assets of the
pre-release **Test builds** (tag `overlay-test-builds`, made once and never
moved), and the build is made to look there for newer test builds: the
packaging settings get that address (`build.publish`, with the channel named
`latest`) and the mark gets it too (`updates`), which is what
`overlayUpdateUrl` and the updater's refusal in `autoupdater.ts` go by. So a
person installs a following test build once and gets every later one by
itself, on the terms of a release: Windows and the Linux AppImage at their
next start, macOS once the app is in Applications. A test build made without
**follow** never updates. Neither kind ever updates to a release: a release
is found at `releases/latest`, which is never a pre-release, and no test
build looks there. There is one such place for every branch, so whoever
publishes last is what every following test build becomes: say so where the
people using them will read it before publishing from another branch.

A release cannot be one: the file is ignored by git, the step that writes it
does not run for a tag, the script refuses a tag, and a tag's build fails if
the file is there all the same. Ask Muse does not work in a test build,
since Muse's service does not know the test copy's sign-ins.

To see a test build's behaviour from source, name a mark file in
`ILIAD_OVERLAY_TEST_MARK` (`{"branch": "...", "commit": "..."}`).

## SRI workspace

The bar across the top of the window switches between **Zulip** and **SRI**.
SRI is a research workspace kept on this computer, for whoever is signed in
to Zulip (see "Whose library" below). Every project is also kept on the
overlay service for the people in it, with the artifacts that are in it and
their files; nothing else goes there unless the person lets their agents see
it. Its code is in
`app/renderer/js/pages/sri.ts` (what the page does), `sri-views.ts` (what it
looks like), `app/renderer/css/sri.css`, `app/main/sri-store.ts` (where
it is kept), `app/common/sri-share.ts` and `app/main/sri-share.ts` (what of
a project is shared, and bringing it up to date) and `app/main/sri-files.ts`
(the files of shared artifacts).

- **The timer.** One timer in `SriWorkspace` (the end of its constructor)
  ticks every quarter of a minute for as long as the app runs. It no longer
  stops while the SRI side is hidden (`root.hidden`): who is signed in is
  asked and shared projects are brought up to date at every tick, and once a
  minute the channels' names, colours, folders and people are read
  (`loadColors`, `syncChannelPeople`), memo reminders are sent
  (`remindMemos`) and drafts announced (`announceDrafts`), whichever side
  of the window is shown. Anything hung on it runs while the person is
  reading Zulip, so it must not draw over what they do there or take the
  focus.

- **Whose library.** SRI shows the library of whoever is signed in to
  Zulip. When the SRI side is opened, and every quarter of a minute while
  the app runs, the window asks the Zulip page who is signed in
  (`whoIsSignedIn` in `sri.ts`, `zulipMe`); when that is someone else than
  before, or nobody, it tells the main process (`sri-account`), which
  points the store at that account's folder (`SriAccounts` in
  `app/main/sri-accounts.ts`: `sri/accounts/<Zulip user id>` under the
  app's data folder, each with its own `library.json`, `share.json`,
  `papers` and, once a project has left it, `removed`). Signed out, there is no library: the store reads as empty
  and refuses every change, and the page says that nobody is signed in.
  With no Zulip page to ask, things stay as they were; who was signed in
  last is kept in `sri/account.json`, so the app opens on their library.
  The library from before accounts were told apart is moved to the
  account it says it is of (its `me`), or else to the first account that
  signs in: its files first and `library.json` last, and for as long as
  `library.json` is where it was and no account has a library of its
  own, so that a move that was cut short (a file of it open in another
  program, on Windows) is finished the next time an account is told. An account whose library holds nothing (`libraryIsEmpty`) is
  shown, on its overview, the other libraries on the computer that hold
  something, and can take a copy of one (`SriAccounts.others` and
  `adopt`, `sri-other-libraries`, `sri-adopt-library`): that is how
  someone finds what they made under another account, or what the move of
  an old library filed elsewhere. Nothing here deletes a library.
  Meetings with a transcript and the Google sign-in are not
  part of this: they are kept under the home folder and are this
  computer's.
- The side is called **Central Command** where people read its name
  (`workspaceName` in `app/common/sri.ts`, one place to change it); the
  code, the library's folder, this file and the feature register keep
  "SRI", and so does the tool in `sri-cli/`. The overlay's two lines on
  the Zulip side say the name too ("→ Central Command topic", "→ Central
  Command project"), in words of their own in `overlay.js`, which does not read
  `workspaceName`: a change of the name is made there as well.
- **The words people read and the words the code keeps.** The column of
  panels reads Overview, Meetings, Projects, Topics, Artifacts, Agents
  (`pages` in `sri.ts`). What people read as a **topic** is a `question`
  in the code, the library and the shared documents (`SriQuestion`,
  `questions`, the action `ask`, the pages `questions` and `question`).
  A **to-do** is a `task` in the data (`tasks`, `add-task`, `set-task`)
  and a step in the page's code (`stepForm`, `stepRow`, `planSteps`); the
  part of a checkpoint that goes through them keeps the kind
  `commitments`, and the request to Muse its field of that name. A
  project's **manager** is `role: "owner"`, in the library and on the
  service. **Artifacts** are `papers`. None of these was renamed in the
  data, so older libraries, the service's documents and `sri-cli` read as
  before; a label written for people takes the word people read. This
  file uses the words people read, and the code's where it names code.
- **Overview** is the start page, built around what the person has to do
  and the meetings ahead (`homePanel`). "Your to-dos" are the open to-dos
  of the projects that are the person's or nobody's yet, ticked off
  where they stand; one line under them says what else waits (meetings to
  look at, artifacts not yet marked, topics not sent). "Upcoming
  meetings" are the planned meetings and events ahead (`ahead`), a meeting
  with who leads it, its agenda and what is to be read. "Projects" says
  for each project, in its colour (`projectColor`: the colour Zulip shows
  its channel in, or one of its own by its id), its next meeting, how its
  topics stand and its first open to-dos. Above every page is a command
  line (Cmd/Ctrl+K) that searches everything and runs commands; typing words
  nothing matches offers to add them as a topic or to start a project
  with that name.
- **Topics** is one panel, because a topic and its answers
  are read together. A topic is what the research is built around: a
  short title, a statement, who asked, and links to its Zulip threads.
  The list holds every topic, newest first, and can be
  narrowed to the open, the sent or the answered; each says where it stands
  and, once answered, by whom and with what verdict. In the list a topic
  opens only as far as its statement; **Details** leads to its own page,
  where the statement, the threads and each answer are set out in labelled
  blocks. A topic is open until it goes out in a bundle, to Anthropic or
  to our swarm, and sent until an answer is posted. **Bundle open
  topics** copies the chosen topics as text and marks them sent. A new
  topic is at most 240 characters where it is typed in one line or made
  in bulk: the box that adds one (`askForm`) takes no more, nor do the
  rows of the New project dialog, and the command line's "Ask" is cut to
  that.
  The action `ask` itself still takes 500 (`questionText`), as do the
  dialog that changes a topic and the one that makes a topic of a Zulip
  message.
- **A topic is a conversation in Zulip.** When a topic is added in a
  project whose channel is known and it names no thread, the window opens
  one for it (`topicThread` in `sri.ts`, called from `apply` after an
  `ask` with a project): `zulipPost` into the project's channel, under a
  Zulip topic of the topic's words cut to 60 characters, with the words
  in bold and the statement under them, or a line saying that it is a
  topic of that project, opened in Central Command, and by whom. The link
  is saved on the topic (`save-question`, `threads`). With no project, no
  channel or no Zulip tab signed in, nothing is posted and nothing is
  said; it is not tried again by itself. A topic that comes in from the
  service is not an `ask` here, so the app of whoever added it is the
  only one that posts. The page's act `topic-thread` does the same for a
  topic that has no thread and says why not: the button for it stands on
  the topic's own page, under "Zulip threads", while it has none.
  `apply(action, effects)` takes a second argument, true unless said:
  with `false` the change is made without what it would bring with it
  in Zulip (`effectsOf` is not asked), which is how a topic is made that
  is to have no thread. The New project dialog is the one place that
  passes it (below).
- **A topic's thread is found, not pasted.** The dialog that changes a
  topic (`questionDialog`) keeps its box of links, one to a line
  (`threads`), and has under it a thread finder (`threadPick`, below) in
  an element with `data-pick-into="threads"`: a conversation chosen
  there is added to the box as a line, unless it is there already, and
  the choice is emptied for the next. The finder's own select is named
  `foundThread` and is not read when the dialog is saved.
- **Which topics are listed** is also narrowed by project and by person:
  under the box that adds a topic stand the projects, each with how
  many topics it holds, and "No project"; any number can be chosen at
  once, and "All" lets them go (`narrowed` in `sri-views.ts`). The people
  who work on some topic stand under them in the same way. The counts
  beside Open, Sent and Answered are of what is listed. With exactly one
  project chosen, a topic added there is added in that project
  (`soleProject`). A project deleted while chosen narrows nothing.
- **Who works on a topic** is said on its page, under "Working on it":
  names, added one at a time and taken off with the mark beside each
  (`question-people`; each name once, whatever its case). They are names
  and nothing more: nobody is told. Names already in the library and those of who
  was in the meetings kept here are offered while one is typed
  (`knownPeople`). In the list a topic shows its people as small tags.
- **Days.** A topic is asked on the day it is written down here, and an
  answer given on the day it is posted, unless another day is said: both
  dialogs have the day to change (`askedOn`, `answeredOn`; `askedDay` and
  `answeredDay` in `app/common/sri.ts` say which day counts). A topic
  made from a Zulip message is asked on the day the message was posted.
- A topic can be made **from a Zulip message**: "→ Central Command topic" in the
  message's ⋯ menu (overlay feature F8, desktop app only) hands the message
  to SRI, which comes up with the dialog "Topic from a Zulip message"
  holding the topic to look over:
  title and statement in the message's own words, who posted it, and a link
  back to it. "What it becomes" chooses between a topic, which then has
  the message's thread as its own, and only a relevant thread of the
  project chosen, which the dialog asks for as "In which project": that
  is a `project-link` with the title as what the
  link is called, and no `ask`. Nothing is added until "Add topic". Where Muse answers, the
  overlay also asks it to phrase the message as a question; its wording
  arrives a minute or two later and replaces only the fields that were not
  changed meanwhile, and "asked by" then says "phrased by Muse". The message
  comes through the main process, which takes it only from a Zulip page of
  the overlay's organization (`sri-question-from-post`).
- **Answers** are posted from a topic's page, with who gave them, a
  verdict in the words of Iliad's question list, key points (a line
  "Covered: ..." becomes a block named Covered) and optionally a file that
  holds the full answer, attached in the answer's dialog and read from the
  topic's page. That file is the answer's own and no artifact: it is
  not listed in Artifacts, is not chosen from them, and goes when it is
  taken off its answer or the answer is deleted (`ofAnswer` in
  `app/common/sri.ts`; the end of `SriStore.act`). Libraries from when an
  answer named an artifact are put right by `SriStore.adoptAnswerFiles`. Among the answered topics the list counts
  the verdicts, and a count narrows the list to that verdict. A new library
  starts with three sample pairs from the list (`app/main/sri-samples.ts`).
  They are marked as examples (`sample`), say "Example" where they are
  listed, name no day, since nobody knows when they were asked or answered,
  and are not among what the overview lists as touched last. Libraries
  that got them stamped with the day they were added have them marked
  when next read (`SriStore.seedSamples`).
- An answer a model wrote (from Anthropic or the swarm) stands on a peach
  ground with a peach edge, and "unverified model output" and the answerer's
  name in the list are set in the same tone; an answer written here keeps
  the plain card. The tone has dark-scheme values. The command panel look
  uses peach for other things, so there a model's answer has a dashed line
  around it instead. Topics carry no such mark yet: "asked by" is free
  text.
- **Meetings** are the app's own: it fetches Google Meet transcripts,
  has a model prepare them, and takes them through review, all in the main
  process (`app/main/sri-meetings*.ts`). There is no separate tool, service
  or background job. Meetings are kept under `~/.local/share/sri/meetings`,
  one folder a meeting, readable by this user only (the file layout is
  listed at the top of `sri-meetings.ts`).
  - **Signing in to Google** is one button, "Sign in with Google": on the
    Meetings page until someone is signed in, and on a planned meeting's
    page in place of the button that puts the meeting in the calendar, so
    that nobody is sent elsewhere first (`googleSignIn` in `sri-views.ts`;
    the step `sign-in` of `sri-meetings-open`). The one sign-in serves the
    calendar and the transcripts. Where this copy of the app has no file
    that describes it to Google, the same click first asks for that file,
    once. While Google's page is waited for (five minutes at most), the
    button's place offers to open the page again, to copy its link for
    another browser or profile, and to give the waiting up
    (`sri-google-sign-in`; `signInPage` and `cancelSignIn` in
    `sri-meetings-google.ts`). The account that signs in is linked to the person among the
    library's people, and its address is kept with the sign-in and shown
    ("Signed in to Google as ..."). The overview says when nobody is signed
    in. **Codex** is no part of signing in: while it is missing or signed
    out, a note on the Meetings page says what it is for (notes from
    transcripts) and that the calendar does not need it. See
    [Setting up meetings](#setting-up-meetings).
  - **Google.** The sign-in is in `~/.config/sri/meet-token.json`. Signing
    in uses the person's own client description,
    `~/.config/sri/google-client.json`, or else the one a release was built
    with (`google-client.json` among the app's resources). While the app is
    open it looks for finished transcripts every two minutes. The first look
    ever only notes what is there (`seen.json`); only later transcripts are
    fetched, so meetings from before Google was connected are not sent to a
    model unasked. Without Google the meetings already here are still
    listed.
  - **Preparation** runs the signed-in `codex` command with a read-only
    sandbox, every tool and MCP server switched off, and the transcript on
    standard input only. Codex is looked for on the PATH and where its
    installers put it (Homebrew, `~/.local/bin`, npm under nvm, Volta, pnpm,
    Bun), since an app opened from the Dock does not get the shell's PATH,
    and it runs with its own folder first on the PATH, so that a Codex
    installed with npm finds its Node. The model first proposes whether it
    was a **research meeting**. A research meeting gets a censored version:
    passages to remove (each checked to be in the transcript word for word,
    with one repair attempt), the transcript without them, and notes written
    from that censored transcript only. Any other meeting gets notes from
    the whole transcript, which stay private. A failure is said on the
    meeting's page, tried again after a while, three times at most, and can
    be retried by hand. A notification says when a new meeting is ready,
    naming who and when, never the title.
  - **Research or not** is the person's choice, made in the list or on the
    meeting's page; until then the model's proposal is shown as "suggested".
    Choosing the same again takes the choice back. A meeting that lacks what
    its kind needs is prepared for it.
  - **Notes** are formatted text that is itself typed into: there is no edit
    mode and no Save. What stands on the page is read back as Markdown and
    saved a moment after typing stops and on leaving the notes; a click in
    and out sends nothing. Each line remembers the marks it began with
    ("## ", "> "), and bold words are the only thing inside a line that is
    not plain text. A Markdown table is shown as a table whose cells are
    typed into; Enter starts a row below, Tab moves between cells, a row
    left empty is not kept, and only a changed row is written anew.
    A line is a piece of the page of its own, so Enter and Backspace are
    seen to by the page (`notesKey`): Enter cuts the line at the caret, and
    after a point comes a point; Enter in a point without words ends the
    list; Backspace at the start of a line joins it to the line before,
    and in a point without words takes the point away.
  - **Long notes are folded.** Every heading has a mark that folds the
    lines under it, up to the next heading. Open questions and Discussion
    start folded, each saying how many lines it holds, and so do the lines
    under the title when they only say what the page says already (date,
    participants, source). What the person folds or unfolds is remembered
    while the app is open. Folding only puts lines out of sight
    (`foldSections` in `sri-views.ts`): they stay on the page, so typing
    saves all of the notes, and looking for words unfolds everything. Lines
    are kept to a width that is easy to read, with air between one point
    and the next.
  - **Shorten** has the model write a meeting's notes again so that they
    can be read in a minute (`Meetings.shorten`, `shortShape`). The model
    is given the parts of the notes only, never the transcript; what
    stands above the first part and the line that says who wrote the notes
    stay as they are. It is an edit like any other, so an approval no
    longer covers the notes. Notes that come back no shorter, or without
    parts, change nothing.
  - **Write again** has the model write a meeting's notes again from what
    they were written from (`Meetings.rewrite`, `notesAgain`): the
    transcript, or for a research meeting the transcript as it is censored
    now. What stands above the first part and the closing line stay as
    they are; it is an edit like any other.
  - After either, the notes from before the model first changed them are
    kept beside them (`summary.longer.md`) and **Put the earlier notes
    back** restores them. The page then reads the notes again, which has
    the brief written anew for them, unless a person changed it.
  - **What the model is asked for** (`shape` in `sri-meetings-prepare.ts`):
    the notes are the record of the meeting, for someone who was there, in
    plain, complete sentences with the context needed to follow them. A
    part "In short" of three to five sentences first, then Decisions,
    Action items, Open questions and Discussion: every decision, action
    item and open question, and one point for each topic that took real
    time, beginning with a few words in bold that name it. The number of
    points follows the meeting, so a two-hour meeting has many more than a
    short one. A transcript longer than 90,000
    characters is written part by part, and the notes of the parts are then
    put together by the model (`merge`), every point of them kept.
  - **Transcript** is the other side of a meeting's page: as shared, with a
    mark where a passage was taken out, or as said. For a research meeting
    each marked passage can be kept after all or removed again, and words
    selected in the shared transcript can be censored, wherever they occur.
  - **Download** is on every side of a meeting's page and saves that side
    as it stands to a Markdown file the person picks, Downloads offered
    (`sri-meeting-download`, `Meetings.download`): the brief as a document
    of its own (`briefMarkdown`), the notes with what was just typed, or the
    transcript as it is shown, as shared or as said.
  - **Search meetings**, the box beside To do and All, lists the meetings
    that hold every typed word, whatever its case, in the title, among who
    was there, in the brief, the notes or the transcript as said
    (`sri-meeting-search`, `Meetings.search`; nothing is written, and on
    some fifty meetings a search takes about 60 ms). Each meeting found says how often
    the words occur on each side and shows a line they are in (`lineAt`).
    Opened, it shows the side they are on (the notes before the transcript
    before the brief, the words together before the words apart) with the
    find bar looking for them. Enter opens the first, Escape empties the
    box, and choosing To do or All ends the search.
  - **Approval** is of exactly one version (notes, censored transcript and
    what is censored), under a name. Any later change is a version nobody
    has approved. Only an approved version of a research meeting can be
    saved: to the person's own Google Drive, as a document checked to be
    theirs alone, with a receipt kept from before the upload; or to My
    artifacts as a Markdown document. Once saved, what it censors can no
    longer be changed.
  - **A meeting opens on its brief**, which the model writes from the notes
    alone, never from the transcript (`briefOf` in
    `sri-meetings-prepare.ts`, `SriBrief` in `app/common/sri.ts`): what the
    meeting came to in two or three sentences, then decisions, action items
    and open questions in a short plain sentence each, and each discussion
    point as what it is about and one sentence on what was said. It is
    written in natural language, small words kept, not in shorthand. The
    brief has one item for every point of the notes: it is short because
    each is said in few words, not because points are dropped. On the page every part is a heading over a
    rule and every point a line ruled off from the next, so that none runs
    into another; points that stand alone on their line are numbered. A
    click on a point shows the point of the notes it was taken from. A
    change to what the model is asked for is given a new number (`briefWay`)
    and the briefs that are already there are then written anew. The brief is kept beside the notes
    (`brief.json`, with the hash of the notes it is of) and is no version
    of them: writing it changes neither the notes nor an approval, and it
    is never saved anywhere else. It is written in the background, one
    meeting after another, for every meeting still to be dealt with and
    for any meeting that is opened; a brief of notes that have since
    changed says so and is written anew when the meeting is next opened,
    or by itself once the notes have been left alone for ten minutes.
    The written brief is typed into where it stands: every piece of it is
    a box of its own, Enter starts a point under the caret's, a point
    emptied of its words is gone, and what stands on the page is read back
    (`readBrief`) and kept when a piece is left (`Meetings.saveBrief`).
    Nothing has to be known about keys: "Add" at the end of a part's
    heading adds a point, the mark at the end of a point takes it away,
    and a part that has no point yet is named under the brief, where a
    click starts its first one. New points are made of the point without
    words that comes with every part (a `template`).
    A brief a person changed is theirs: it is not written anew by itself,
    whatever happens to the notes, only when they ask, and the notes are
    not touched by it. The mark at the end of a point shows the point of
    the notes under it.
    Until a brief is there, the page shows the notes themselves cut down
    (`briefParts` in `sri-views.ts`): one line a point, cut off at the end
    of the line and shown whole when clicked, open questions and the
    discussion a heading and a count until opened. Nothing is typed into
    the brief. **Notes** is the notes in full, to read and to type into,
    and **Transcript** what was said.
  - **A meeting's page** is its notes and little else, so that it can be
    taken in at a glance: one line above them says which kind of meeting it
    is (what either kind means is said when its choice is pointed at), one
    line below them says how many passages are censored and opens into the
    list, and one row at the foot holds what there is to do: approve, then
    save, and Done or Skip. The lines in which the notes say that they are a
    draft or that a model wrote them are set small; they stay part of the
    notes.
  - The count beside "Meetings" is the meetings not yet saved, done or
    skipped.
- **Finding words** on the page that is open: ⌘F or Ctrl+F shows a small
  bar in the top bar (`sri-find.ts`); Enter and Shift+Enter, or ⌘G and
  ⇧⌘G, go from match to match, Esc closes it. Matches are marked with
  highlights laid over the page (the CSS Custom Highlight API), never by
  changing the page, so notes being typed into are read back unchanged. A
  match may run across bold words but not across lines, and case and the
  amount of blank space do not matter. An artifact is read in a page of its
  own, which the main process asks to do the finding (the window's code
  runs apart from the page and cannot reach into it); keys pressed while
  that page has the focus are handed back to the bar. The page that shows a
  PDF cannot find words, and the bar says so.
- **Projects** group topics, planned meetings, to-dos, notes, artifacts
  and links. Notes are saved as they are typed. The Projects page lists
  them by the channel folder Zulip has each one's channel in
  (`projectsPanel`): a section for each folder by name, then "Other" for
  a channel in no folder, then "No Zulip channel". Which folder a channel
  is in comes with the colours: `zulipColors` in `sri-zulip.ts` reads
  each subscription's `folder_id` and the organization's folders
  (`/json/channel_folders`), and `loadColors` keeps them for the page
  (`channelFolders`, `folderNames`), once a minute and nowhere on disk.
  The same answer says which channels are private: `closed` in what
  `zulipColors` returns is the ids of the subscriptions with
  `invite_only`, kept as `closedChannels` (undefined until Zulip has
  said, and left as it was when an answer has no `closed`). The memo
  reminder goes by it (below). The same answer says what each of the
  person's channels is called and where the organization is: `names`,
  pairs of a channel's id and its name, and `origin`, kept as
  `channelNames` and `zulipOrigin`, nowhere on disk. `zulipChannels()` in
  `sri.ts` puts them together for the page (`zulipChannels` in the
  view): each channel with its id, name, folder ("" for none), whether
  it is private (`closed`) and the link to it (`zulipChannelLink`). That
  is what a channel or a conversation is chosen from ("Choosing a
  channel or a conversation", below). A project that is not on the
  service yet
  is marked "Not saved yet" in the list.
  With no Zulip tab signed in, or on a Zulip without folders, every
  project with a channel stands under "Other".
- **People.** The library knows people (`people` in the library,
  `SriPerson`): the organization's Zulip accounts, and names added by
  hand. Whenever SRI is looked at, though not more than every ten minutes,
  it asks the Zulip page of the overlay's organization who there is and who
  is signed in (`syncPeople` in `sri.ts`; the question itself is
  `zulipPeople` in `sri-zulip.ts`, run inside the Zulip page by
  `ServerManagerView.inZulip`, so with the session of whoever is signed in
  there and without any key of the app's own). Bots and accounts no longer
  active are left out. An account is known by its Zulip number; its name
  follows Zulip's. Each person may have a **Google account linked**, which
  is where invitations to meetings go: an account whose Zulip address is
  in the organization's Google domain (`sriGoogleDomain`) starts with that
  address, and the link is changed where the person stands in a project.
- **A project and its Zulip channel.** A project that names no channel
  offers "Create one for it" under its title, and the New project dialog
  has "Make a new private channel, named after the project" in its list
  of channels for the same: Zulip is asked, with the person's own session, to
  make a private channel named after the project with the project's people
  who have a Zulip account in it (`createChannel` in `sri.ts`,
  `zulipCreateChannel`); a channel of that name that is there already is
  linked to instead. Before it is made, a dialog asks which of the
  organization's channel folders it goes into (`chooseFolder`), with
  "Other (no folder)" chosen at first; `zulipCreateChannel` takes the
  folder's number or null, and no longer looks for or makes a folder
  called "Projects". Given up, no channel is made. The other way round,
  "→ Central Command project" in a channel's
  own menu on the Zulip side (overlay feature F9) hands the channel to
  SRI, which shows the new-project dialog filled in from it
  (`draftProject`), with the channel chosen in its list and a topic for
  each of the channel's conversations (below); the people in the channel
  who are known here are put
  in the project when it is made. A topic made from a message in a
  project's channel is filed under that project.
- **The New project dialog** is `projectDialog`, which is the Edit
  project dialog too and, given `from`, the dialog of a project made of
  a channel. Nothing in it is a pasted link any more.
  - **Its Zulip channel** is a `channelSelect` named `channel` in all
    three, and what the dialog reads is the select's value:
    a link, nothing, or `make`. `make` is offered only for a new project
    that is not made of a channel. The checkbox `makeChannel` and the box
    for a link are gone.
  - **Edit project** has the project's **meetings thread** under it:
    `threadPick(view, "meetings", project.meetings)`, so the select named
    `meetings` holds the link to one conversation of a channel
    (`meetings`, `project-meetings`), or nothing for the app to make one
    named Meetings with the first meeting.
  - **The people of a new project are pills.** The box
    `[data-person-input]` has the datalist `#sri-new-project-people`,
    which `offer` rewrites to the people not yet chosen; beside it is
    `[data-person-add]`, "+". `addPerson` takes what is typed, if
    `personNamed` knows it, and puts a pill into `[data-people]`: a
    `.sri-pill` whose `data-name` is the person's name, with
    `[data-pill-x]`, "×", which takes it out again. Nobody is added
    twice, and not the person who makes the project. A name chosen from
    those offered is added at once (the box's `input`, when its value is
    one of the names); Enter and "+" add what is typed and do not send
    the dialog. At Create `addPerson` runs first, so a name typed and
    not yet added counts; what is then still in the box is nobody's, and
    the dialog refuses ("Not a name the app knows: …"). There is no
    field `people`: the names are read from the pills.
  - **Its topics are rows.** `[data-topic-input]` and `[data-topic-add]`
    add a row (`topicRow`) to `[data-topics]`: a `[data-topic]` with its
    words in `[data-topic-text]`, which can be changed, `[data-topic-x]`
    to take it out, and under them either the checkbox
    `[data-topic-create]`, "create a Zulip thread", ticked, with the
    button `[data-topic-link]`, "link a Zulip thread", which shows and
    hides `[data-topic-pick]`, a `threadPick` named `topic-thread-<n>`;
    or, for a row that was made with a thread (its `data-thread` is the
    link), the line "its thread: …". A conversation chosen in a row's
    finder unticks the row's checkbox and disables it; chosen none
    again, it is ticked and free. At Create `addTopic` runs first, and
    each row that has words is read as its words (240 characters at
    most), its thread (the finder's value, else `data-thread`) and
    whether one is to be made (no thread, and the box ticked).
  - **What Create does, in this order:** `create-project`; `add-member`
    for the channel's people, where it is made of a channel, and for
    each pill; then an `ask` for each topic, with `threads` the one link
    or empty, sent with `apply(action, effects)` where `effects` is true
    only if a thread is to be made and the project has its channel
    already. So a linked topic and an unticked one bring nothing with
    them, and neither does any topic of a project without a channel.
    Where the channel is `make`, the ids of the topics that are to have
    a thread are kept (`waiting`). Once the dialog has closed and the
    project's page is drawn (a `setTimeout`), one after the other:
    `createChannel`, which asks for the folder; `topicThread` for each
    topic that waits, which does nothing where no channel came of it;
    and `sprintDialog`, if the box `planSprint` was ticked.
  - **Made of a channel**, the dialog opens with `from.channel` chosen
    in the select (as an option of its own where it is none of the
    person's channels) and asks Zulip for the channel's conversations
    (`zulipTopics`, run in the Zulip page). Each becomes a row with
    `zulipTopicLink` of it as its `data-thread`, the 60 last written in
    at most and none for a conversation named "Meetings", which is where
    the project's meetings are posted. `[data-topics-note]` says how
    many there are and that × takes out what is no topic of the project,
    that the channel has none yet, or that Zulip could not be asked. An
    answer that comes after the dialog has gone is dropped.
- **Choosing a channel or a conversation** by name
  (`channelSelect`, `threadPick` and `channelName` in `sri-views.ts`;
  `pickChannel` and `refreshPickers` in `sri.ts`; `zulipTopics` in
  `sri-zulip.ts`). All of them go by `zulipChannels` in the view (above).
  - `channelSelect(view, name, chosen, make)` gives a
    `<select data-channel-select>` named `name`: "No Zulip channel"
    (the empty value); with `make`, "Make a new private channel, named
    after the project" (`make`); the link `chosen` as an option of its
    own where it is none of the person's channels; then the groups
    "Private channels" and "Public channels", each channel by name with
    its link as the value.
  - `threadPick(view, name, chosen)` gives a `<span data-thread-pick>`
    with two selects. The first, `[data-pick-channel]`, has the channels
    in groups by the folder Zulip has each in, "Other" last; an option's
    value is the channel's id and its `data-link` the link. The second,
    `[data-pick-topic]`, is the one named `name`, and its value is the
    link to the conversation chosen.
  - `pickChannel` fills the second when the first changes (a `change`
    listener on the workspace's root, which catches dialogs too): it
    runs `zulipTopics` for the channel in the Zulip page and offers each
    conversation by name with `zulipTopicLink` of it as the value, or
    says "No conversation in it yet", or that Zulip could not be asked.
    An answer for a channel that is no longer the one chosen is dropped. A conversation that was chosen when the finder was drawn (a project's meetings thread) is kept on the second select (`data-kept`) and stays chosen, as "Keep …", while another is looked for or Zulip does not answer; "None" gives it up. Each time what is offered changes the second select sends `change`, so that whoever follows the choice (a topic's row in the New project dialog) sees that nothing is chosen any more.
  - **`data-pick-into`.** A `threadPick` inside an element with
    `data-pick-into="<name>"` feeds the textarea of that name in the
    same form: the same listener adds the link chosen to it as a line,
    once, and empties the choice. The topic dialog's threads are the one
    use so far.
  - `refreshPickers` is for a dialog opened before Zulip has said what
    the channels are, a moment after the app started: `showDialog` calls
    `loadColors` when no channel is known and the dialog has one of the
    two selects, and `loadColors` calls `refreshPickers` whenever the
    names have changed. It writes the options of every
    `[data-channel-select]` of the open dialog anew, keeping what was
    chosen and whether `make` was offered, and those of every
    `[data-pick-channel]` in which nothing is chosen yet.
  - `channelName(view, link)` is a channel by its name in the colour
    Zulip gives it for this person (`.sri-channel-name`): what a
    project's channel is called wherever the page says it, in place of
    the words "Discussed in".
    In a dialog it is called with `words` set and names the channel
    without a link to it: a link there is a button, and a button in a
    dialog's form sends the form.
  - `zulipTopics(channelId)` asks Zulip for the channel's conversations
    (`/json/users/me/<id>/topics`) and returns `{topics}`, their names
    with the one last written in first, 300 at most, or null where Zulip
    refuses.
- **A project's page** (`projectPanel`) has its sections in this order:
  People (`membersSection`), Topics, To-dos, Timeline, Meetings,
  Artifacts, then Notes and "Relevant threads and pages". Under the
  title stand the description and what has to be seen: "No Zulip
  channel yet. Create one for it" and the observer's line.
  - **"!" and "?"** are two round buttons before Edit (`.sri-round`, and
    `.sri-round-on` while one is on). "!" (`data-act="project-info"`)
    turns `projectInfo` over, and the page then has `.sri-project-info`:
    the channel (`channelName`), with the meetings thread where the
    project names one, and `shareLine`, which says whether the project
    is on the service and has the buttons that go with that. "?"
    (`data-act="page-help"`) turns `helpOpen` over, and `render` sets the
    attribute `data-help` on `.sri-main` by it. **A line that only says
    what a part of a page is for gets the class `sri-help`**:
    `.sri-main:not([data-help]) .sri-help` hides it. The note under
    People and the first line of "Relevant threads and pages" have it.
    Only a project's page has the button so far. Both are the
    workspace's own (`projectInfo`, `helpOpen`; the view carries them),
    off when the app starts, and stay as they are from one project's
    page to the next.
  - **The timeline** (`projectTimeline`) is the project's meetings that
    have a day, in order, as dots on a line (`.sri-track`, each a
    `.sri-track-dot` with `data-act="timeline-pick"`), placed by their
    day between the first and the last, today included and marked
    (`.sri-track-today`). Its classes are `sri-track-*` because
    `sri-timeline` is the sprint line's (`sprintLine`). One meeting is
    chosen: `timelinePlan` if it is one of them, else the first that is
    today or later, else the last. Under the line are its name, which
    leads to its page, when it is, its type, and the to-dos due by it:
    those whose day is on its day or after the day of the meeting before
    it, and those that came out of it (`planId`), the person's own first
    ("Your to-dos by then", then "The others'", or "To-dos by then"
    where none is the person's). Beside the line is a month
    (`.sri-calendar`, Monday first): `calendarMonth`, "YYYY-MM", or else
    the month of the meeting chosen; a day with a meeting is a button in
    the project's colour that chooses it, today is outlined, and "‹" and
    "›" (`data-act="calendar-month"`, the month in `data-id`) turn the
    page. Choosing a meeting lets go of `calendarMonth`, so the month
    follows it. With no meeting that has a day, the section says so.
- **A project has people** (its page, under People): each its manager,
  its scientific lead, a member or an observer (`sriMemberSeats`). In the
  data a member has a `role`, `owner` or `member`, which is the service's
  word and decides who may put people in and take them out, and beside
  it `as`: `lead`, `observer` or nothing (`memberSeat` gives the one word
  the page shows). `setSeat` in `sri.ts` takes the page's choice apart
  again: the role goes to the service for a shared project
  (`shareMember`) or to `member-role`, and what else someone is to the
  action `member-as`, which keeps one lead a project and leaves a manager
  nothing beside. **A project has one manager, always.** `member-role`
  with `owner` makes every other owner a member and clears the new
  manager's `as`; changing the only owner to `member` throws
  `sriOneManager` (`app/common/sri.ts`), the sentence the page shows too
  (one of several owners, which a project from before may have, can be
  made a member). `setSeat` refuses the same before anything is asked:
  choosing anything but Manager for the only manager draws the page
  afresh, shows `sriOneManager` and asks nothing of the service. Choosing Manager for someone else in
  a project on the service is two kinds of request, in this order: `PUT
/projects/<id>/members/<Zulip id> {role: "owner"}` for the new one,
  then `{role: "member"}` for each manager before, because the service
  lets go of a project's manager only once it has another. The lead
  carries no rights. **An observer reads a project and changes nothing
  in it**, and that is checked in one place, `SriStore.act`: before the
  action it keeps, for every project the person at this computer
  (`library.me`) is in with `as: "observer"`, the project's shared
  documents as one text (`observedProjects`, `projectHolds`: `sharedDocs`
  without the `person/...` documents, since one's own Google account is
  one's own to link); after the action it compares, and if any of them
  differs it throws "You are an observer of <title>: an observer reads a
  project and changes nothing in it." and writes nothing. So no action
  has to know about observers, and a new action that changes what a
  project shares is covered without being named. A few actions are let
  through whatever they change: `drop-member` of oneself and
  `delete-project`, which are the person's own to do, and what the app
  notes by itself and would otherwise try again every quarter minute:
  `sync-people` (what people are called in Zulip), `plan-reminded` and
  `follow-announced`. Posting a meeting is refused on the page before
  anything goes to Zulip (`postPlan`). `importFiles` into an observed project throws the
  same, before a file is copied. Changes that do not come through `act`
  are not checked: what arrives from the service (`SriStore.change`),
  and `setPlanEvent` and `notePaper`. Any other action the app sends by
  itself goes through `act` like the person's own, so one that changes
  what an observed project shares is refused as well: one that the app
  repeats until it is noted has to be on the list above. **The service does not
  enforce any of this**: it takes an observer's change like a member's,
  so an older app, `sri-cli` and anything else that writes the documents
  can still change a project for an observer. The project's page tells
  an observer what they are (`.sri-observer-line`). An observer is also
  left out of the meetings `plan-sprint` makes and of the memo reminder
  (`remindMemos`). Whoever makes a project is
  its manager; someone is added by name,
  the accounts not yet in it being offered. A project may name its **Zulip
  channel**, which its page names, once "!" is pressed, by what it is
  called and in its colour, and which opens on the Zulip side.
  All of this is kept on this computer like the rest of the library:
  nobody is told that they were added, and nobody else sees the project,
  until it is on the overlay service (below), which it is from when it is
  made. A to-do (`tasks`) says whose it is (`ownerId`) and the planned
  meeting it came out of (`planId`), and is changed one at a time
  (`add-task`, `set-task`, `delete-task`), so that two people's changes
  to different to-dos do not meet. The form that adds one (`stepForm`,
  on a project's page and on a meeting's) will not be sent without whose
  it is, and fills in the day with the project's next meeting
  (`nextMeetingDay`), or on a meeting's page with the meeting after it.
  The words before the day follow it: they are in
  `.sri-step-by-words`, whose `data-next` is the day that was filled in,
  and the page's `input` listener makes them "by the next meeting,"
  while the box holds that day and "by" once it holds another (with no
  next meeting they are "by" and stay so). The
  action itself still takes a to-do that is nobody's, as the tool and
  older libraries have them.
  For a project with a channel, the manager's app keeps the project's
  people and the channel's the same (`syncChannelPeople`, once a minute,
  whichever side of the window is shown):
  `channelPeople` of the project, this computer's own, holds who was in
  both when they were last compared, which is what tells an addition on
  one side from a removal on the other.
- **Relevant threads and pages** (`links` of a project; `project-link`,
  `project-unlink`): links that bear on a project, each https and with
  what it is called, added on the project's page as a link followed by
  its name (the form `add-link`), by finding a Zulip conversation (a
  second form `add-link` under the first, whose `threadPick` is named
  `text` like the first one's box, so that one handler serves both; a
  link so found has no name of its own), or from a Zulip message (F8).
  The same
  address is kept once. A link to a Zulip conversation or channel is
  shown and opened like any other in SRI, on the Zulip side; any other
  is handed to the main process (`sri-open-link`), which checks again
  that it is https and opens it in the person's browser
  (`shell.openExternal`).
- **Planned meetings** (`plans` in the library, `SriPlan`) are a second
  kind of meeting beside those with a transcript: one that is still to be
  held. A planned meeting lives in one project and is about topics of
  that project only; a topic filed elsewhere or deleted is off it, and
  a project that is deleted takes its meetings with it (`tidyPlans`).
  - It is planned with **Plan a meeting** on a topic's page (the
    topic is then on its list, and names it), with **Plan a (recurring)
    meeting** on a project's page, or with the link of that name on the
    Meetings page and the overview, which opens the dialog New meeting.
    The Meetings page lists what is planned
    across the projects above the meetings held. A topic's page says
    when the next meeting about it is and when the last was held
    (`questionPlans`); a topic in no project says that it needs one.
  - On its own page a meeting has a box **Objectives and deliverables**
    above the agenda (`objectives`, saved through `save-plan` by
    `changePlanRecord`) and may say where it is held (`place`, in Edit).
    Each topic on the agenda has one box of the same name, which is the
    item's `goal`, and once the meeting is held one for what was agreed.
    The item's `ownerId`, `success`, `toTry` and `tried` have no box any
    more: the data keeps them, they are shared, and `planMarkdown` still
    posts what an older meeting holds of them. The meeting's own
    `objectives` and `place` are in `planMarkdown` too, and so in what
    is posted and in the calendar event's description. The boxes are typed into where they
    stand and kept when left, without the page being drawn afresh
    (`changePlanItem`). More topics of the project are added from a
    list of those not yet on it.
  - **Who is in it** (`planPeople`): whoever planned it, from the start
    (they can take themselves out like anyone else; in the calendar, the
    person whose calendar the event is in is marked as coming); whoever
    an item names as its owner, which the page no longer sets; and anyone added by name. Each may have a role, typed freely,
    with Moderator, Lead and Audit offered (`sriPlanRoles`). Whoever is in
    the Zulip channel of the meeting's project and not yet in the meeting
    is suggested above the box, one at a time or all at once: Zulip is
    asked who is in the channel when the meeting's page opens
    (`loadChannelMembers`, `zulipChannelMembers`). An address typed into
    the box instead of a name is a **guest**: someone without a Zulip
    account, invited to this meeting alone and not kept among the
    library's people (`plan.guests`, `plan-guest`).
  - **Its time is said in a time zone** (`plan.zone`): this computer's
    unless another is chosen in Edit, where the zones the project's
    meetings use and a few others are offered and any other can be typed.
    Its page says the time in that zone and, where that is not this
    computer's, in this computer's too. `planTimes` gives the moment
    (`zonedMoment`), which is what the calendar gets. A meeting from before
    zones were kept has none, and its time is taken as this computer's.
  - **The dialog New meeting** asks for the project, or makes
    one: with "A new project…" chosen, and always where there is no
    project yet, it asks for the new project's name.
  - Its name, day, time, length and place are changed with Edit, which on
    a meeting without a day reads "Set the time, or make it repeat".
    **Mark as held**
    gives each topic a box for what was agreed and what happens next.
  - Its page shows the people as names across the top (**Add members**
    opens the full list with roles) and keeps the middle for the agenda and
    the **to-dos**: to-dos of the project with this meeting as their
    `planId`. **To read beforehand** (`reading`) names artifacts.
    `plan-reading` makes the artifact one of the meeting's project
    (filed under it if it was filed nowhere, otherwise added to its
    `shares`), so that the meeting's people have it. `paperId` is this
    library's own; the shared document carries the entry's name, its
    `url` once the file is in Zulip, and `paper`, the artifact's id,
    where the artifact is shared in the meeting's project, since that id
    is then the same on every computer. `applyDocs` takes `paperId` from
    the entry this library already has, failing that from `paper` where
    the library has that artifact.
  - A meeting has a **type** (`type`: plain, kickoff, checkpoint,
    roundoff). `planTemplate` gives the **parts** its agenda starts with
    (`parts`: name, minutes, notes, and a `kind` that says what the part
    shows besides: `commitments` the to-dos of the meeting before it in
    its series (the part reads "To-do check"), `next` this meeting's own
    to-dos, `decision` the
    round-off's choice kept in `decision`, `blockers`, `text`). Giving a
    meeting another type drops the parts nothing was noted under and puts
    the new type's in front (`retype`).
  - A **series** is made of meetings that are each a plan of their own,
    held together by `series.id`. `plan-repeat` makes a meeting the first
    of one, and the meetings after it are the same meeting again: they
    take its name, its type, its place and its objectives. (It used to make the first a kick-off,
    the last a round-off and those between checkpoints; that is the
    sprint planner's work now.) `series.slot` is the day
    the series' rule gives a meeting: it moves when the series is moved
    ("this and following", "all": `seriesScope`) and stays when the one
    meeting is moved, which is how the meeting's occurrence in the one
    repeating calendar event is found. In Google a series is one event
    with a rule (`sendSeriesEvent`): its time, length and people are what
    most of its meetings have, each meeting's occurrence is then changed
    to what that meeting is (`Google.instances`), told to those invited
    only where its time, length or people differ; `event.master` on each
    meeting names the repeating event. One occurrence is brought up to
    date or cancelled by the same code as an event of its own.
  - **The sprint planner** ("Plan sprint meetings" on a project's page,
    and after a project is made) is two dialogs in `sri.ts`.
    `sprintDialog` asks how many weeks (2 to 26), the length, the first
    day and time, what the meetings are called and the sprint's
    objectives and deliverables. It no longer has the boxes `topics`,
    `channel` and `link`: topics and the channel are the New project
    dialog's, and Edit's. In their place one line names the project's
    channel (`channelName`) and says that the meetings are posted in its
    meetings thread, or says that the project has no channel yet.
    `sprintProposal` lays out a kick-off,
    a checkpoint for each week between and a round-off a week apart, each
    with its day and time, and its name, type, length and objectives
    behind "More of this meeting", with one time zone and place for all.
    Meetings are taken out and added while this second dialog is open.
    Each row (`.sri-sprint-meeting`) has a key of its own in `data-at`,
    which names its boxes (`date-<key>`, `time-<key>`, `title-<key>`,
    `type-<key>`, `minutes-<key>`, `objectives-<key>`) and is never used
    again, so a key says nothing of a row's place. `[data-drop]` removes
    a row and is hidden on the last one left; `[data-add]` adds a
    checkpoint a week after the last row's day, or, where the last row
    is a round-off, in its place with the round-off moved a week on,
    with the last row's time and the name, length and objectives of the
    first dialog. `renumber` writes each row's label from its place and
    its type select and the button's "Plan N meetings". What is made is
    the rows as they stand, read from the page in its order, at least
    one.
    Nothing is made before its button: then one action `plan-sprint`
    makes the
    meetings as one series (`series.weeks` is the distance between its
    first two days, in weeks), each with the parts of its type, the
    person as its owner and the project's people in it but for
    observers. What `sprintProposal` still does for `topics`, `channel`
    and `link` of the first step finds them empty.
    Under the rows the second dialog has two radios named `after`
    ("Once they are planned"): `google`, "Accept and send Google
    Calendar invitations", and `keep`, "Accept and keep only in Central
    Command", which is chosen at first. With `google`, once the dialog
    has shut, the page asks for the calendar event of the first of the
    meetings just made: `planEvent(id, "send-series")`, or `"send"`
    where one meeting was made, which is the request of the button on a
    meeting's page (`sri-plan-event`) and says the same when it is done
    or refused. With `keep` nothing is asked of Google.
  - A to-do (`tasks`) has `due`, `status` and `history`; `done` is kept
    beside `status` and the two are made to agree when a library is read,
    for libraries and tools that write only `done`. `set-task` records a
    change of status with who made it and on which meeting's page, and for
    "renegotiated" the words and day from before.
  - In a calendar the meeting is named by `planName` (project, topic,
    how many more, who leads: whoever is in it as Lead, failing that as
    Moderator), and its description begins with `planAgenda`.
  - **The meetings thread.** A project has one conversation in its
    channel where its meetings are posted (`meetings` on the project, a
    link). `meetingsThread` in `sri.ts` gives its Zulip topic: the one the
    project names, or, where it names none, one it opens there and then,
    called "Meetings", with one line saying what the thread is for, and
    notes on the project (`project-meetings`). `apply` calls it after
    `plan-meeting`, `plan-link` and `plan-sprint`, so the first meeting
    made in a project opens the thread without anyone asking; posting a
    meeting and accepting a summary call it too. `threadsMaking` keeps two
    of these from opening it twice. With no channel, or no Zulip tab
    signed in, it gives nothing and is asked again the next time.
  - **Post in the project's meetings thread** posts the meeting's name
    and the meeting
    as it stands (`planMarkdown`) into the channel the project names,
    under the name of whoever is signed in
    to Zulip (`postPlan`; `zulipPost` in `sri-zulip.ts`): into the thread
    the meeting was posted in before, if any, else into the meetings
    thread, and only if that could not be opened into a topic made of the
    meeting's day and name (`planTopic`). What is to be read is put in
    Zulip first (`sendReading`, `zulipUpload`), so that the thread links
    to it. The link to the message's thread is
    kept on the meeting; posting again goes to the same thread. With no Zulip tab open on
    that organization nothing is posted, and the page says so.
  - **Google Calendar** (the section of that name on a planned meeting's
    page; `app/main/sri-plan-events.ts`, and `saveEvent` and `cancelEvent`
    in `sri-meetings-google.ts`). **Put in Google Calendar and invite**
    makes an event with a Meet link in the calendar of whoever is signed in
    to Google: the meeting's name and time, what it is about as the
    description, and as those invited everyone in the meeting who has a
    Google account linked (`planInvited`). The page says beforehand who is
    invited and who is not for want of a linked account. Google sends the
    invitations. The person's own account is linked by their being signed
    in to it. A meeting needs a day and a time first.
    Nothing reaches the calendar by itself after that: **Update the
    invitation** brings the same event up to date (name, time, description,
    who is invited; those still invited keep what they answered) and Google
    tells everyone, so a change of a word does not send mail each time.
    The page says when who is invited has changed since it was sent.
    **Delete the calendar event** (for one meeting of a series "Delete
    this meeting's calendar event", for the series "Delete the whole
    repeating calendar event"; the acts are still `plan-event-cancel` and
    `plan-event-cancel-series`) takes it out of everyone's calendar; the
    meeting stays planned. The second click, which confirms, says that
    those invited are emailed.
    **Deleting a meeting** always asks first (`deletePlanDialog`, opened
    by "Delete…"): which meetings of a series go (`scope`), and, where
    any meeting of the whole series has an event that is the person's own
    (`event !== null && !event.foreign`), whether the event goes too
    (the radios `calendar` in `.sri-delete-calendar`: `keep`, which is
    chosen at first, or `delete`). `deletePlan` then, for `delete`,
    cancels the events as before (the whole repeating event where every
    meeting of it goes, otherwise each meeting's own) and stops if Google
    cannot be asked; for `keep` it does not ask Google at all. Either way
    it sends `delete-plan` with `events: "keep"`. That field of the
    action is `"cancelled"` unless said, and then the store refuses a
    meeting that still has an event, as it always did ("Cancel the
    meeting's calendar event first."); with `"keep"` the meeting goes and
    the event is left in Google as it is. A project still cannot be
    deleted while one of its meetings has an event: the store refuses
    `delete-project`, and `deleteProject` in `sri.ts` says so before it
    asks the service to take the person out, since otherwise they would
    be out of the project there and still have it here. **Deleting a
    project that is on the service** is its manager's alone and is for
    everyone: `deleteProject` asks `PUT /projects/<id>/members/<Zulip
id> {role: null}` for every other person and then for the manager
    (the service keeps nothing of a project nobody is in), then the
    share step `gone`; anyone else's "Leave" is the one request for
    themselves and the same step. The project is in `leaving`
    meanwhile, which keeps the bringing up to date from taking it away
    half-way and `syncChannelOf` from taking its people out of its
    Zulip channel. A request that is refused stops it there and is
    said; what was done so far stands. What is
    changed in Google Calendar itself is not read back.
    A sign-in from before the app asked for the calendar cannot do any of
    this and says so. `Google.calendarGranted()` reads from the stored
    sign-in, without asking Google, whether the calendar is among what
    was granted (true where nobody is signed in); `Meetings.read` hands
    it to the page as `calendar`, and the Meetings page then shows
    "Allow the calendar too" (`.sri-calendar-missing`), which starts the
    ordinary sign-in again: Google asks for everything at once, and the
    person does not sign out first. What is kept of a sign-in as
    `scopes` is what Google granted (`scope` in its answer to the
    sign-in, the permissions separated by spaces), since Google's page
    lets each be unticked; where the answer does not say, it is what was
    asked for.
  - **What a refusal from Google says** (`call` in
    `sri-meetings-google.ts`, through which the requests to Meet, Drive
    and the Calendar go; the sign-in itself does not). From the answer to a refused request `call` reads Google's
    one word for the reason: `error.errors[0].reason`, else the first
    `reason` among `error.details`, else `error.status`; and only if it
    is a word of letters, digits, ".", "_" and "-", sixty at most.
    Nothing else of the answer is read, so nothing of what was sent
    comes back in an error. The refusal reads "Google refused the
    request for <what> (<status>, <reason>)", with a plain reading after
    a colon for `accessNotConfigured`, `forbiddenForNonOrganizer`,
    `rateLimitExceeded`, `userRateLimitExceeded` and `quotaExceeded`,
    and "(<status>)" alone where Google gave no reason. A 403 with
    `insufficientPermissions` or `ACCESS_TOKEN_SCOPE_INSUFFICIENT` means
    that the sign-in does not hold a permission after all, and is said
    in its own words: that a box was left unticked on Google's page, and
    what to press. Where the request was one to the calendar (its address begins
    with the calendar's), `withoutScope` first takes the calendar's
    permission out of the `scopes` kept, so that `calendarGranted()` is
    false from then on and the Meetings page offers "Allow the calendar
    too"; for any other request the sentence says to sign in with
    Google again, and what is kept stays as it is.
- **The follow-up of a meeting.** On the page of a planned meeting that
  was held, "After the meeting" has Muse draft what follows from it, as
  cards (`follow` on the plan, `SriFollowCard`): what was agreed on a
  topic of the agenda, a to-do with whose it is, an answer to a
  topic, a meeting to follow, a summary for the thread. Nothing changes
  until a person says yes to a card (`follow-accept` in the store, which
  does what the card says as a person would by hand); a card can be
  changed first (`follow-card`), said no to and put back. The cards are
  part of the plan, so in a project on the service everyone in it sees
  and decides them. People are named in a card, not pointed at, so a card
  reads the same on every computer. A summary is posted in Zulip inside
  the labelled spoiler block that a model's words get there
  (`followPost`, the same block as the overlay's `museBlock`): into the
  thread the meeting was posted in, or for a meeting that was never
  posted into the project's meetings thread, under a line with the
  meeting's name (`doCard`). Without a channel it is kept on the meeting
  alone.
  - **What Muse reads** is chosen by the person and is only notes a
    person has reviewed: the approved shared notes of a research meeting
    kept on this computer (`sri-meeting-notes`, used only if `shared` and
    `approved`), or notes typed into the page. Never a transcript.
  - **What the app needs of Muse's service** is all in
    `app/common/sri-follow.ts`, and is one more address of Muse's compose
    API (`museComposeUrl`), reached like Ask Muse: through the Zulip page,
    with the overlay's sign-in as the bearer token (`zulipMuse`).
    - `POST /follow-up` with the body `followRequestSchema`: `version` 1;
      `today`; `meeting` (`title`, `project`, `date`, `time`, `zone`,
      `lead`, `people` as `{name, role}`, `agenda` as `{id, question,
goal, success, owner, agreed}`); `notes`, up to 60 000 characters;
      `people`, the names that may own a to-do or be in a meeting;
      `questions`, the project's questions as `{id, text}`;
      `commitments`, the project's to-dos that are not done as `{id,
text, owner, due, status, fromLast}`; `nextMeeting`, the day of the
      next meeting of the series or null. No other field is sent. The body can reach about 250 KiB, more than the
      64 KiB the compose API takes for a question. Ids are the library's
      own: Muse hands them back unchanged and reads nothing from Zulip or
      anywhere else for this, since everything it may use is in the body.
    - The answer is `202 {"id", "status": "queued"}` and then
      `GET /requests/<id>` as for `/ask`, with `status` queued, running,
      done, failed or expired; or `200` with the result at once. Done, it
      carries `cards`: a list of proposals, each one of
      `followProposalSchema`:
      `{"kind": "outcome", "question": <agenda id>, "text", "source"}`,
      `{"kind": "todo", "text", "owner": <one of people, or "">, "due":
"YYYY-MM-DD" | null, "source"}`, `{"kind": "status", "step": <a
commitment's id>, "status": "done" | "risk" | "renegotiated" |
"open", "text", "due", "source"}`, `{"kind": "decision", "text",
"source"}`, `{"kind": "charter", "object", "hypothesis", "success",
"deliverables", "criteria", "decisionDay", "source"}`,
      `{"kind": "answer", "question": <a question's id>, "text", "source"}`,
      `{"kind": "meeting", "title", "date": "YYYY-MM-DD" | null, "time":
"HH:MM" | null, "questions": [ids], "people": [{"name", "role"}],
"source"}`, `{"kind": "post", "text", "source"}`. `source` is the
      words of the notes a card rests on, quoted, up to 1000 characters;
      a day and time are in the meeting's `zone`. A proposal the app
      cannot read, or that names a question it was not told of, is left
      out; the rest stand (`followCards`).
    - A refusal carries `{"error": "..."}` like the compose API's others
      and is shown to the person; 404 and 405 read as "does not draft
      follow-ups yet".
    - Who may call it: whoever may call `/ask`, by the same token. A test
      build signs in to the test copy of the overlay service, so Muse has
      to accept that copy's tokens as well, or a test build is refused.
  - **Cards from a transcript.** Muse's service does not draft yet, and
    the meeting's owner may run an agent instead (`sri-cli/`,
    `after-a-meeting.md`): it reads the Meet transcript in the owner's
    Drive and writes the cards with `sri meeting propose`, which reads
    them as `followProposalSchema` and makes them cards with
    `followCards`, as the app does with Muse's answer. The kinds `status` (a to-do's `stepId` and where
    it would stand), `decision` and `charter` came with that; a card a
    tool wrote that does not parse is left out when the document is taken
    in (`applyDocs`), the rest stand. The owner's app says in the
    meeting's thread that a draft is there (`announceDrafts`,
    `follow.announced`).
  - A meeting has an **owner** (`ownerId`), a **record** (`summary`,
    `decisions`), for a checkpoint a **memo** (`memo`; `memoDue` is a day
    before it starts; `remindMemos` in the owner's app sends the direct
    messages once, `reminded`), and for a kick-off the sprint's
    **charter** (`charter`; `sprintCharter` finds it for any meeting of
    the series). **The reminder waits in Zulip.** So that it is sent
    while no app is open, `scheduleReminders` (once a minute before
    `remindMemos`, and two seconds after any action on a meeting) puts
    it in Zulip ahead of time as scheduled direct messages from the
    owner's account (`zulipSchedule`, `POST /json/scheduled_messages`),
    one for each person, for the moment the memo is due, and notes them
    on the meeting (`plan-scheduled`, `scheduled: {by, at, ids}`).
    `scheduleReminder` keeps what waits the same as what the meeting
    calls for: left alone while the time and the people are the same,
    taken back (`zulipUnschedule`) and scheduled anew when they are not,
    taken back when the memo is written or the meeting held, deleted or
    someone else's. Once the time is past it asks Zulip what still
    waits (`zulipScheduled`): gone from there means sent, and the
    meeting is noted as reminded; marked failed, they are taken back and
    `remindMemo` sends from here. `remindMemo` does nothing while
    `scheduled` is not null, and sends directly only what was never
    scheduled (a memo due within 90 seconds or overdue). To whom the
    reminder goes and its two wordings are `memoReminder` in
    `app/common/sri-due.ts`, and when it is due from the app is
    `effectPost` there (never while `scheduled` is set); whether the
    channel is private is the window's to ask (`memoReminder` of the
    page). The tool for agents and the overlay's bot never send it,
    schedule it or note it as owed; see "The memo's reminder is the
    app's alone" under the tool below. Only the
    account that scheduled a message can take it back, so `by` says
    whose they are, and the numbers are also kept in `localStorage`
    (`sri-scheduled:<Zulip id>`): a message whose meeting has left the
    library is found there and taken back (`unscheduleStrays`). Only what a computer scheduled itself, which it writes down there at once, is ever taken back by it: the note on the meeting is shared with the project and is not trusted to name which of the person's scheduled messages are reminders, and what another computer of theirs scheduled is that computer's to take back. What
    this cannot do: take a reminder back while the owner's app does not
    run, which is why the scheduled text says that nothing is needed if
    the memo has been written since. The reminder is scheduled, or sent,
    only
    in a project whose Zulip channel is private: `remindMemo` returns
    before sending when the project has no channel, when its channel is
    not in `closedChannels`, or when Zulip has not said yet (`remindable`
    in `sri-views.ts` is what the memo's section says of it; it takes a
    channel to be private until Zulip has said, so the page can promise
    a reminder for a moment that is then not sent). **A memo and a
    charter are saved a box at a time.** `changePlanRecord(what, value,
box)` gets the box that changed (its `data-field`) and builds the
    action from the typed value for that box and, for every other box,
    from what the library holds now, not from what the page's other
    boxes show: a page that has not been drawn afresh since someone
    else's text arrived would otherwise put its old text back over
    theirs. For `plan-charter-day` the words all come from the library
    and the day from the page; for `plan-charter` the day comes from the
    library. With no memo or charter yet, every box comes from the page.
    Clicking into a box with `data-change` `plan-memo`, `plan-charter`
    or `part-notes` starts a bringing up to date (`focusin` in `listen`)
    when some project is on the service. `plan-link` makes meetings of events that are in Google
    Calendar already (`Google.upcoming`), from the Meetings page, a
    project's page or the New meeting dialog (`linkEvents`; there
    "Connect…" lists the events and chooses none, the select standing at
    "Not connected to an event" until the person picks one), and
    `plan-attach` links a meeting that is there to one occurrence; one that is someone else's is
    `event.foreign` and is never changed from here.
  - `tools/muse-follow-up-stand-in.mjs` answers as Muse's service is
    meant to, with cards made up from the request and no model, for trying
    the app's side: start it and the app with
    `ZULIP_OVERLAY_MUSE=http://127.0.0.1:8393`.
- **Shared projects.** Every project is kept on the overlay service for
  the people in it, from when it is made: a project that is neither
  `shared` nor `left` is put there at the next bringing up to date
  (`putOnServer`). Nothing is a project on one computer alone but one
  that is not there yet: a project the service no longer lists for the
  person leaves the library (below, "A project that is gone"). `left` is
  what an earlier version set instead, keeping the project here; a
  library that still has such a project shows it, says so, and puts it
  back only when asked ("Save it there again"). It needs a service that keeps
  projects (its `/health` says `"projects": true`); against one that does
  not, projects stay on the computer and their pages say so.
  - **What is shared** (`sharedDocs` in `app/common/sri-share.ts`): the
    project (name, description, notes, to-dos, channel, meetings thread,
    links, and as `seats` who is its scientific lead and who an
    observer), each of its
    topics, their answers, each planned meeting, each artifact that is
    in it, and for each person in
    it their name and linked Google account. Each is a document with a
    kind and an id; the service does not look inside one, so what a kind
    holds can change here without the service changing. An artifact's
    document is `paper/<id>` with exactly `title`, `fileName`, `size`,
    `tags`, `kind`, `description`, `by`, `sha256` and `createdAt`; its
    file is kept with the project on the service under the same id
    ("Artifacts' files", below). An answer's file is not shared.
    `shareKinds` lists the kinds this version writes, in a project and
    in the library's own place. `SriShare.changes` goes by it: a
    document on the service of a kind that is not in it is a later
    version's and is left alone, where every version before this one
    deleted there whatever it did not write itself. So a new kind has to
    be added to `shareKinds`, or it is never taken off the service
    again; and an app from before `paper` deletes the artifacts'
    documents of a project it is at work in, which takes the artifacts
    out of the project for everyone. A person is named by Zulip number and name, since a library's
    own ids differ from computer to computer; each library finds or makes
    its own person for it (`personOf`).
  - **Bringing up to date** (`syncShared` in `sri.ts`, `SriShare` in
    `app/main/sri-share.ts`). The window asks the service what changed
    since the `rev` last seen and hands the answer to the main process,
    which brings each document together with what the library holds,
    measured against what the service had before (`share.json` beside the
    library keeps that): `merge3` takes whatever only one side changed,
    field by field, list items by their identity, plain lists as sets, and
    a text of several lines line by line (`mergeText`: where both changed
    the same lines, both are kept, the service's first); where both
    changed the same single-line value, the service's stands. What then
    differs here is sent, each document from the version it was changed
    from; one the service refuses because someone was first comes back, is
    brought together the same way and is sent again. This runs when SRI is
    opened, a moment after any change, every quarter of a minute while the
    app runs, whichever side of it is shown, when a box of a memo, a
    charter or a part's notes is clicked into, and from "Bring up to
    date". The page is not drawn
    afresh under a box that is being typed into (`redrawWhenIdle`). The
    notes box holds the notes as they were when it was opened plus what
    was typed, so what someone else changed in the notes meanwhile is put
    into the box as soon as it arrives and before the box is saved
    (`reconcileNotes`, against `notesSeen`, the library's notes the box
    was last in line with); otherwise saving the box would take their
    change out again.
  - **The service is asked through the Zulip page** (`zulipService` in
    `sri-zulip.ts`): with the token the overlay's script holds there and
    through the relay it uses. So nothing is brought up to date without a
    signed-in tab of the organization; the project's page then says why,
    and what was changed meanwhile is sent later.
  - **Who is in it** is the service's to say (`shareMember`): a manager,
    an owner to the service, puts
    people in, makes them managers or members and takes them out; anyone takes
    themselves out. Who is scientific lead or an observer is not the
    service's: it is in the project's document (`seats`), which anyone in
    the project writes, and `applyDocs` sets each member's `as` from it,
    with one lead (the first the document names) and nothing for an
    owner. A document from an app that knows none of this says nothing
    of `seats`, `meetings` and `links`, or of a meeting's `objectives`
    and `place`, and `applyDocs` then leaves them as they are here. Only people with a Zulip account can be in a shared
    project. Deleting a shared project here takes the person out of it and
    leaves it to the others; someone taken out no longer has it here
    either (next).
  - **A project that is gone.** When the service's list of the person's
    projects (`GET /projects`, in `shareRound` of
    `app/common/sri-round.ts`, the round `syncOnce` runs and the tool for
    agents runs too) lacks a project that
    `share.json` knows, the round takes the step `gone` (for the window
    `sri-share` `{step: "gone", id}`; for the library's own place,
    `agents.space`, still `end`, which only lets go), unless the person
    is deleting that project here just now (`leaving`, which the window
    hands to the round). It gives back the projects that left (`gone`),
    and `syncOnce` says the notice for each. `putOnService`, in the same
    file, is what puts a project there: where the service answers that
    it is there already (409) it first asks whether it is the person's
    there, and says why not instead of calling it shared, which would
    have it taken from the computer at the next round. `SriShare.gone` forgets what was
    seen of it, writes what the project held to
    `<library folder>/removed/<time>-<project id>.json` (its shared
    documents as `sharedDocs` gives them, mode 600; the newest twenty
    files are kept), and then takes the project out of the library with
    `forgetProject` (`app/common/sri-share.ts`): the project, its
    meetings, its topics and their answers with the answers' files.
    Each artifact is taken out of it with `unshare`: one of the person's
    own stays, filed under the next project it is shared in or under
    none; one that came from the project (`origin: "shared"`) and is in
    no other project goes, and `SriStore.change` deletes its file
    (`dropFiles`). Nothing is sent: the person's app no longer writes to
    a project they are not in, so what they had shared there stays in
    the project for the others. The copy in `removed` is a precaution
    against a service that answers with a list that is wrong or empty;
    nothing in the app reads it or puts a project back from it. The page
    says "<title> is no longer yours on Iliad's server (you were taken
    out of it, or it was deleted), so it is gone from here too.", and
    leaves the project's page if it was open.
  - **Artifacts' files** (`app/main/sri-files.ts`). An artifact (a
    paper, in the code) has four fields for this: `shares`, further
    projects it is shared in besides the one it is filed under
    (`projectId`); `sha256` of its file, "" until worked out (set when a
    file is imported or a document added); `here`, whether its file is
    on this computer (true unless said); `origin`, `own` or `shared`.
    `paperProjects(paper)` (`app/common/sri.ts`) is the projects it is
    in: what is shared, a project's page and a meeting's list of what
    can be read ask that, where they used to compare `projectId`.
    The action `paper-share {id, projectId, on}` shares it in one more
    project (it is filed under that project if it was in none) or takes
    it out of one, with `unshare`: out of the project it is filed under,
    it is filed under the next it is shared in, or none; it comes off
    the reading of that project's meetings, except an entry whose file
    is in Zulip, which keeps its name and `url`; and one with `origin:
"shared"` that is left in no project is removed, file and all.
    `delete-project` takes a project's artifacts out of it the same way.
    `applyDocs` makes an artifact of a `paper` document it does not know
    (`here: false`, `origin: "shared"`, filed under that project) and
    updates one it knows, which keeps its own `here`, `origin`,
    `openedAt` and `projectId` and gets the project added to `shares` if
    it is filed elsewhere; a document that is gone takes the artifact
    out of that project. A document whose `fileName` does not begin
    with the artifact's id is left out.
    The two functions of `sri-files.ts` take the store and an `ask`:
    `ask(method, pathname, body?)` resolves to `{status, json?, bytes?}`
    and is all they know of the service, so the tests hand them a
    stand-in; `filesAsk(base, token)` makes the real one over `fetch`.
    `sendProjectFiles(store, ask, most)` goes through the projects that
    are on the service and, for each artifact of a project whose file is
    here: does nothing if the service's list (`GET
/projects/<id>/files`) has that id with the same `sha256`, or the
    same size where the list gives no hash; counts it as `tooLarge` if
    it is larger than `most`; otherwise asks `POST
/projects/<id>/files/<file id>/copy {sha256}` and, unless that
    answers 200, sends the bytes with `PUT /projects/<id>/files/<file
id>`. A round sends at most four files or 60 MB and counts the rest
    as `left`. A hash that is not known yet is worked out and noted
    (`notePaper`). A file on the service that belongs to no artifact of
    the project is deleted once it is older than an hour (`updated`):
    not sooner, because someone may have sent a file before this
    computer heard of its artifact. The window asks for this at every
    bringing up to date where a project is on the service; `settled`
    (kept in the main process) remembers for each project what was here
    when everything of it was found there, so the service's list is
    asked for only when that changed, and otherwise every ten minutes.
    Filing an artifact elsewhere (`save-paper`, and an agent's change in
    `applySpaceDocs`) keeps to one rule: it is in the project it is
    filed under once, filed under another it is shared in where it is
    filed under none, and one that came from a project and is in none
    any more leaves the library. `fetchPaperFile(store, ask, id)`
    fetches an artifact's file from whichever of its projects has it,
    writes it as `papers/<fileName>` and notes `here: true` with its
    size and hash; on 404 it says that the file is not on the server
    yet.
    The IPC calls are `sri-project-files (token, limit)` and
    `sri-paper-fetch (token, id)`; like `sri-files-mirror` they take the
    sign-in the window reads from the Zulip page (`zulipToken`), because
    files go from the main process and not through that page. The window
    calls the first in `sendFiles`, at each bringing up to date, when
    the service keeps files (`fileLimit`, from `files` in its `/health`)
    and some artifact is in a project; `haveFile(id)` calls the second
    before an artifact whose `here` is false is read (`read-paper`) or
    opened outside (`open-outside`), and says why not if it cannot.
    Because `sendFiles` skips the round when the library has no artifact
    in any project, a stray file on the service is taken away only by an
    app that still has one.
    **The copy route.** `POST .../copy` asks the service to give the
    project a file it already has for another project the person is in,
    by its hash, so that the same bytes are not uploaded once for each
    project. It is asked first every time; a service without the route
    answers 404 or 405 and the app falls back to `PUT`, so the app works
    against both. The route is in the service's own pull request and is
    not on the real service until that is merged and deployed: until
    then every file goes by `PUT`.
  - To try it without the deployed service, run a copy of the service
    with `OVERLAY_DEV_AUTH=1` and start two copies of the app with
    `ZULIP_OVERLAY_SERVICE` set to it, each with its own
    `--user-data-dir` and signed in to Zulip as a different account.
- **An agent in a person's Central Command** (`sri-cli/`, feature S13).
  `sri.mjs` is a command-line tool for an agent that works for a person
  without being at their computer and without their app being open;
  `sri-cli/README.md` is what the person gives the agent, and
  `node sri-cli/sri.mjs help` is its manual.
  - **It is the app's own code, not a second writer.** The file is built
    (`node --run build-sri-cli`, `tools/build-sri-cli.mjs`: vite bundles
    `sri-cli/src/main.ts` with everything it imports and zod into one
    file for Node 20) and committed, so that an agent fetches one file.
    It keeps a library in `SRI_HOME` with `SriStore`, brings it up to
    date with `shareRound` (`app/common/sri-round.ts`, which the window
    runs too, each with its own way to ask the service and to step:
    `SriShare.step`), and makes every change with `store.act`. So the
    forms, the limits, the merging and what an action does are the
    app's, and `pnpm exec tsc` checks `sri-cli/src` against them.
  - **The list of actions is read out of the code.** `catalogue.ts`
    turns `sriActionSchema` into JSON Schema (`z.toJSONSchema`, for the
    input), from which come `sri actions`, the reading of
    `--field value` at the command line, and which fields take an id (those are
    said by name or by the start of an id; `pick` in `show.ts`). Each
    action and each field whose meaning is not plain carries a
    `.describe("...")` in `app/common/sri.ts`: **write one for every new
    action.** `show.ts` prints any thing of the library field by field,
    with each id followed by what it is the id of, so a field the app
    gains shows without a change to the tool.
  - **The gate** is `tests/sri-cli-actions.test.mjs`: every action has
    a description; every action is either run through the tool against
    the stand-in for the service, with no app there, and changes what
    the service keeps (a list of steps in the test), or is named in
    `appDoes` (only the person's app can carry it out: the tool leaves a
    request) or `notForAgents` (with why) in `src/main.ts`; and the
    committed `sri.mjs` is what the sources give. A new action fails it
    until it has a description and a step, and any change to code the
    tool runs fails it until the tool is built again.
  - **The agent's side of `SriShare`** (`new SriShare(store, "agent")`).
    A project the person is in is brought together exactly as in the
    app. Of the library's own place the agent's library takes in what
    the app wrote (`applySpaceDocs` with `agent`: an artifact is known by
    what is said about it alone) and sends only the kinds that go both
    ways (`spaceBothWays`), never an artifact made or removed; meetings
    that were held and requests are read from what was last seen
    (`seen`). It keeps nothing of a project or place the person is no
    longer in (`forget`), and does not say whose Google account is whose
    unless that is said already. What it sends keeps whatever the
    document had that its forms do not know (`withUnknown`), so a tool
    built from an older state of the code than the app that wrote a
    document loses nothing of it. A project's `paper` documents (what is
    said of the artifacts shared in it) are read and written like the
    rest: `paper-share` and `save-paper` through the tool write or take
    away one, and the file itself is sent by an app that has it
    (`sendProjectFiles`); `sri file` lists the artifacts of the person's
    projects and fetches a file from a project that has it.
  - **What the store refuses, the tool refuses**, since it runs it: the
    agent of an observer changes nothing in the project they observe
    (the check in `SriStore.act`; the tool's own library has the person
    as `me`), and the tool adds whom that is said of. A project has one
    manager: for a project on the service the tool refuses to make the
    only manager a member (`sriOneManager`) and appoints with
    `managerOnService` (`sri-round.ts`: the new manager first, whoever
    was before last, as `setSeat` does in the window).
  - **A project the service no longer lists** leaves the tool's library
    as it leaves the window's: `shareRound` steps `gone` for it (and
    only `end` for the library's own place), and gives back what left
    (`gone`), which the window says in a notice and the tool as a
    `sri: note:` line on standard error, so that an answer as JSON stays
    whole. On the agent's side `SriShare.gone` takes the project out
    with `forgetProject` and writes no copy to `removed`: that library
    is only what the service has, and the person's computer keeps
    theirs.
  - **Deleting a meeting that is in Google Calendar.** The app asks the
    person in a dialog; the tool has the agent say it. Without `events`
    the store refuses and the tool adds what the choice is: `--events
keep` (the event stays in the calendar, untouched), or the event
    cancelled first by the app (`sri app calendar`, only for an event
    the app made). No action deletes an event.
  - **Reading sends nothing.** The app's code, reading a document an
    older app wrote, writes it back in today's form; the tool holds
    that back (`sync(send)` in `main.ts` lets through only the documents
    a change of the agent's made different, `touched`). A change that
    could not be sent stays owed (`owed.json`) and goes with the next
    command.
  - **What is the service's to do**, as in the window: a project made
    here is put there (`putOnService`), and who is in a project is asked
    of the service (`memberOnService`), not written into the library.
  - **What only the app can do.** An action that changes nothing the
    service keeps is of the person's computer: the tool undoes it in its
    own library and leaves a request for the app (`askApp`; `act`, or
    for deleting a project the request of that name, since the app first
    takes the person out of it on the service). The calendar, a post in
    Zulip, files and held meetings are requests too (`sri app`).
  - **What the app does outside the library** (`app/common/sri-due.ts`).
    A change can bring a post with it (`effectsOf`: a project's first
    meeting, its meetings thread; a topic opened in a project, its own
    thread), and the clock makes two things due for the meetings a person
    owns (the memo reminder, the note that proposals are ready). When
    each is due (`effectOpen`, `effectPost`), its words and where they go,
    and the action that notes it done (`effectDone`) are in that file and
    nowhere else. The window calls it from `apply` (unless `apply` was
    told that the change brings nothing, its second argument), `makeMeetingsThread`,
    `topicThread`, `remindMemo` and `announceDrafts` and posts as the
    person from their Zulip session. The tool calls it after every change
    (`settle` in `sri-cli/src/main.ts`) and from `sri due`, and asks the
    service's bot to post (`POST /projects/{id}/posts`, which marks the
    post as for the person and through the agent; the service's
    `SPEC.md`).
  - **The memo's reminder is the app's alone**, of whoever the meeting
    is, and the one effect the tool never does. It goes only to the
    people of a project whose Zulip channel is private, which only the
    window can ask Zulip (`closedChannels`), and it waits in Zulip as
    scheduled messages from the owner's own account, which only that
    account can take back (`scheduleReminders`, `plan.scheduled`; see
    "The reminder waits in Zulip" above, under planned meetings).
    `sri-due.ts` describes it for the window: `memoReminder`
    gives whom it goes to and its two wordings (sent now, or written
    ahead), and `effectPost` says when it is due from the app, which is
    never while `plan.scheduled` is set. For the tool it is shut out in
    four places, and all four are needed: `dueNow` does not list it;
    `settle` posts only what goes to a channel; `owe` takes `sriOwable`,
    which leaves it out (the record's own `what` still reads any effect,
    so that a library with such a record from an earlier tool parses,
    and `tidyOwed` and `owedFor` take it off and pass it over);
    `plan-reminded` and `plan-scheduled` are in `notForAgents`.
    `memoReminders` lists the person's checkpoints whose memo is due and
    not written, which `sri due` prints apart with whether reminders
    wait. **Do not have the bot send it**: the bot cannot know that the
    channel is private, would send from the wrong account, and could
    not take back what waits.
  - **Owed.** What could not be done where the change was made is noted
    on the project (`owed` in `sriProjectSchema`: what, about what, for
    whom by Zulip number, since when, why, through which agent) with the
    action `owe`. It travels in the project's document. The store takes a
    record off by itself once the thing is done or no longer wanted
    (`tidyOwed`, after every action and in `setPlanEvent`), and
    `owed-drop` takes one off unasked for. In a project the person only
    observes `tidyOwed` leaves the list as it is, and `owedFor` gives
    nothing of it: the list is part of what the project holds, so a
    record taken off there would count as the observer's change and the
    store would refuse whatever action was being made, in any project. The window does what is owed
    for its person after each round (`doOwed`, once for each record while
    the app runs); `sri due` does the same from the tool. **Add a new
    side effect there**: a value in `sriEffects` (and in `sriOwable`
    where it can be left owed), its cases in
    `sri-due.ts`, and the window's and the tool's doing of it follow.
  - **The calendar** has no bot: `sri meeting event` hands the agent the
    event the app would make (`planEventOf`, which
    `app/main/sri-plan-events.ts` uses too) and notes it as owed; an agent
    with the person's calendar makes it and links it with `plan-attach`,
    and otherwise the window makes it (`doEffect`, where
    `agents.act` is on).
  - **Who did it.** Where an action takes `by`, the tool writes
    `throughAgent(name, agent)` and refuses a `by` of the agent's own, so
    a to-do's history, a decision, an approval and a yes to a proposal
    made by an agent say so. Votes are the service's (`sri vote`,
    `scores`, `top`, `votes`), not actions of the store. The overlay marks
    a vote of the person's own that an agent cast (`my_vote_via` in
    `renderVotes`, `app/overlay/overlay.js`), and the Agents page lists
    them from `GET /votes/agents` with a way to withdraw each
    (`withdrawVote`), beside what each agent was let in for (`reach` in
    `GET /auth/agents`).
  - **The bot writes to nobody one by one for the tool.** The service
    can write a direct message for an agent, but the only thing the app
    sends that way is the memo's reminder, which is not the tool's (see
    above): `settle` posts in channels alone.
  - **A yes is the person's.** `sriApprovals` in `app/common/sri.ts`
    names the actions that are a person's own yes (`follow-accept`,
    `plan-charter-approve`). `agents.approve`, the third switch of the
    Agents page, says whether an agent may make them; it travels in the
    library's place (`spaceDocs`), so it waits for `see`. The tool
    refuses them without it (`perform`), and so does the window when an
    agent asks it to act (`carryOut`). The service cannot: it does not
    read the documents. The tool also refuses a `plan-follow` whose cards
    are not plainly proposed. The approval and the publishing of a
    research meeting's shared notes, which an agent asks of the app
    ("held"), are behind the same switch (`heldApprovals` in
    `app/common/sri-share.ts`). **An action that is a yes of the person's
    goes in that list.**
  - **The calendar's deletions** are the window's (`planEvent`, which
    deletes the event in Google Calendar and tells those invited). The
    tool has no way to them with the app closed, and asks the app to
    cancel only an event the app made (`event.organiser === ""`); an
    event an agent links with `plan-attach` or `plan-link` always gets
    an organiser written, so that it is never taken for one.
  - **Signing in** is the service's code-by-direct-message, with the
    person sending the code, which for an agent is a sentence of consent
    (the service's `SPEC.md`, "Agents"). The token is kept in
    `~/.config/sri-cli/session.json` (`SRI_HOME`), mode 600, and the
    library beside it is one person's at one service: signed in as
    another, it starts empty. The tool talks HTTPS through `HTTPS_PROXY`
    where one is set, and plain HTTP to a `unix:/path/to/socket`
    address, which a session on the service's own machine uses.
  - **What the others changed** (`sri changes`) is the difference
    between the library as it was when the agent last asked
    (`noted.json`) and now, said thing by thing (`differences`); the
    agent's own changes are taken into that as it makes them (`merge3`).
    **What it removed** is kept in `log.json` until `sri restore` puts
    it back.
  - **Everything else, and the app acting** (feature S14). Where the
    person ticks "Everything in my Central Command, not only my
    projects" on the Agents page
    (`library.agents.see`), the window makes the library a place of its
    own on the service (`keepForAgents`: a project whose id is
    `agents.space`, with only the person in it) and begins to keep every
    project only they are in there too. `SriShare` treats the place as a
    project whose documents are `spaceDocs(library, held, seenAt)`:
    a `space` document that marks it (and says whether the app acts, and
    when it was last there, to the quarter hour); `event`, `sprint`,
    `question`, `answer` and `paper`, which go both ways
    (`applySpaceDocs`); `held`, `transcript` and `transcript-shared`,
    which go one way, since the app writes its own over whatever an
    agent wrote; and `request`, which is an agent's. A request
    (`agentRequestSchema`) is never changed by the bringing up to date
    itself: `SriShare.requests()` gives those not answered, the window
    carries each out (`carryOut`, with `planEvent`, `postPlan`,
    `deleteProject`, the meetings' calls up to `sri-meeting-approve` and `sri-meeting-publish`, or `send`, so that an agent meets what a person meets; an approval's reviewer is the person's name with "through their agent" and the agent's) and hands the answer to `SriShare.answer`,
    which keeps it in `share.json` until the service has it. An answered
    request is taken off the service after two weeks. A request is done
    at least once: if the app stops between doing and answering, it does
    it again. It says in words what is asked (`about`) and which agent
    asks (`by`), since after the app's answer the service names the
    person as who wrote the document last. With "Let them act through this app" unticked every request
    is refused in words. Unticking the first box leaves the place and the
    projects kept for agents alone (`setAgents`), which deletes them on
    the service.
  - **Files.** The service keeps files with a project (`/health` says how
    large one may be; `fileLimit` in the window). In every bringing up to
    date the window hands the main process the sign-in it reads from the
    Zulip page (`zulipToken`), and `sri-files-mirror` puts the library's
    files with the library's place, each under its artifact's id, four at
    a time, and takes away those whose artifact is gone. Only a file that
    is on this computer is sent (`here`): an artifact someone else shared
    and that was not opened here yet has its file with its project. The
    `paper` documents of the library's place carry every field of a
    paper, the four new ones included. This is apart from the files of
    shared artifacts ("Artifacts' files", above), which go to each
    project whatever the Agents page says; with the box ticked a file is
    kept in both places. They go from the
    main process and not through the Zulip page because of their size. A
    `paper` document says which answer a file is the file of (`answerId`).
    An agent adds a file by putting it there under an id that begins
    `upload-` and asking for `add-artifact`; `sri-file-add` fetches it,
    copies it into the library with `importFiles` (so the kinds of file
    are the app's own) and removes the upload; one never asked for is
    removed after a day.
  - To try it: `OVERLAY_DEV_AUTH=1 ... uv run python overlay_service.py`
    in the service's repository, a token from `POST /dev/login` with
    `{"user_id": N, "agent": "name"}`, and
    `SRI_SERVICE=http://127.0.0.1:<port> SRI_TOKEN=<token> node sri-cli/sri.mjs projects`.
- **One-line boxes keep what is typed into them** (a to-do, a topic,
  a name): the page is drawn afresh for many reasons, such as a click into
  the notes, notes being saved, or coming back from the Zulip side, and
  none of them empties a box. Each box has a name (`data-draft`); what
  stands in it is remembered before the page is drawn and put back after,
  with the caret where it was (`keepDrafts`, `putDrafts` in `sri.ts`), and
  is let go once it has been added.
- **Half characters.** `SriStore.write` takes lone surrogates out of
  every text of the library before it is written (`sound`): half of a
  character that is written as two, such as an emoji cut through where a
  name was shortened to 240 characters. The service cannot take such a
  half and would refuse the whole project, for everyone in it. The guard
  looks at the JSON about to be written, where a half shows as an escape
  (`\ud800` to `\udfff`), and only then walks the library; a text that
  holds such an escape written out as six plain characters makes it walk
  for nothing and is not changed.
- **Artifacts** holds papers, notes, data and figures (PDF, Markdown,
  text, TeX, notebooks, CSV, JSON, PNG, JPEG), uploaded or dropped on the
  page. SRI keeps its own copy, so the original can be moved or deleted.
  Inside the code and the library file they are still called papers.
  The panel is a table of files laid out by project (`papersPanel`): a
  section for each project that has any, then "In no project"; inside a
  project the files stand under each planned meeting they are to be read
  before (`reading`), then under "Of no meeting". Each row says whether
  the file is **Self-made** or **Context** (someone else's work kept for
  reference), or asks which, and who added it (`by` of a paper: the name
  of the person at this computer when `importFiles` or `addDocument` made
  it; empty for older ones). Notes the app wrote itself, such as a
  meeting's, are self-made from the start. **An artifact in a project is
  shared with the people of that project**, what is said of it and its
  file ("Artifacts' files" under Shared projects says how); one in no
  project is on this computer alone. A row carries tags for it
  (`paperShareTags`): "also in" and the further projects, "on the
  server" (`.sri-tag-remote`) while its file has not been fetched, and
  "too large to share" (`.sri-tag-large`) for a file of this computer
  that is larger than the service takes. A project's page lists and
  counts the artifacts shared in it (`paperProjects`), not only those
  filed under it; the Artifacts page still lists each under the project
  it is filed under. Posting a meeting uploads what is to be read to
  Zulip as before.
  Each artifact has a page of its own, which says what it is before the
  file is opened: its name, a description in the person's words (typed into
  where it is read, saved when the box is left), and under Details whether
  it is self-made or context, its project, under "Also shared in" each
  further project as a tag with a × (`paper-unshare`, whose `data-id` is
  the project) and a select that shares it in another
  (`data-change="paper-share"`), and its tags. Artifacts and
  answers know nothing of each other.
  Nothing about an artifact is changed anywhere else; Remove is there
  too. A change to the name,
  the project or the tags does not draw the page afresh (`changeArtifact` in
  `sri.ts`), so the box clicked into next keeps the caret.
  **Open** on that page shows a PDF, an image or plain text on a page of
  its own, in a web view that shares nothing with the Zulip side; other
  kinds have only **Open in its default app**. Either first fetches the
  file where it is not on this computer (`haveFile`). Back leads from the file to
  the artifact's page, and from there to where it was opened from.
- A link to a Zulip conversation, anywhere in a project's notes or
  description or in a question or answer, is shown by its channel and topic
  and opens that conversation on the Zulip side. Notes are text with live
  links until clicked, then a box to type in.
- **Events** have no page of their own in the column: the Meetings page
  lists what is coming up, planned meetings and events (a retreat, a
  deadline) together, nearest first, then
  the sprint as a line with the events marked on it, and at its foot what is past. An
  event has a page of its own: when and where it is, and details typed into
  where they are read (the plan, who is coming, links to Zulip threads),
  saved when the box is left. Its name, days and place are changed with
  Edit. Older libraries kept one event inside the schedule;
  `SriStore.seedSchedule` moves it into the list.
- The bar also counts down to the nearest event ("Group retreat in 10
  days") and to the end of the sprint ("23 days left until the end of the
  sprint", with the weeks beside the days from a week on). There is a
  sprint a month: where none was set, or the one set is over, the bar
  counts down to the end of the calendar month (`currentSprint`); no event
  is made up. Events are added with New event, and
  the sprint is set on the Meetings page. A click on the event's notice shows the
  event's page; a click on the sprint changes its name and dates. The ×
  hides that event's notice, which makes way for the next event's, until
  the event is next changed.
- The command **Command panel style** of the command line switches
  to a starship-console look and back. It changes colours, shapes and type only (the
  last section of `sri.css`) and is remembered on this computer.

To do:

- Back and forward through the places visited, as in a browser: buttons, the
  usual keys, and a history that also covers going to the Zulip side and
  coming back. For now there is only **Back**, on a question's page and in
  the reader, which returns to where that page was opened from.
- An answer names one artifact; the pages of Iliad's list give a paper as
  both PDF and LaTeX.

Paper copies and `library.json` live in the `sri` directory under Electron's
user-data directory, in `accounts/<Zulip user id>` for each account, with
`share.json` and `removed` beside them. Keep
this directory when backing up or migrating the library. Projects, and the
artifacts that are in them, are also on the overlay service; what is in no
project is on this computer alone.

Run the SRI storage and page tests with `node --run test-sri`. They use
temporary libraries and a stand-in page, independently of your signed-in
desktop app.

## Setting up meetings

Someone new opens SRI, then **Meetings**, and presses **Sign in with
Google**. The overview points there too, and a planned meeting's page has
the same button. What it takes:

1. **The Google client description**, a file named `google-client.json`
   that tells Google which app is signing in. A release built with one (see
   below) needs nothing from the person. Otherwise the button asks for the
   file the first time: a colleague who has meetings set up has it (in
   `~/.config/sri` on their computer); the app keeps a copy in
   `~/.config/sri/google-client.json`, readable by you only.
2. **Your Google account.** Google's sign-in opens in the browser. The app
   asks to read Meet's conference records and transcripts
   (`meetings.space.readonly`), the names of the transcript files
   (`drive.metadata.readonly`), to make files in your Drive only when you
   save notes there (`drive.file`), and to see and change the events in
   your calendars (`calendar.events`), which is how planned meetings are
   put in the calendar, changed and cancelled, and people invited to them.
   Someone who signed in before the calendar was asked for is told so on
   the Meetings page and presses **Allow the calendar too**: Google asks
   once more, and they stay signed in. Google's page lets each of these
   be unticked. The app keeps what was granted, and someone who left
   the calendar unticked gets the same button, at the latest once
   Google has refused a request for the calendar; they tick every box
   the second time. The sign-in suggests accounts of the organization's domain
   (`domain` in `sri-meetings-google.ts`).

For notes from transcripts, and for nothing else:

- **Codex**, which writes the notes: install it (for example
  `npm install -g @openai/codex`, or see
  [its page](https://github.com/openai/codex)), then run `codex login` in a
  terminal. The model it is asked for is `modelName` in
  `sri-meetings-prepare.ts`; the Codex account must have access to it.

Meet makes a transcript only when someone in the meeting turns transcripts
on. Meetings that ended before Google was connected are not fetched.

**Making a client description** (once, for the whole organization):

1. In the [Google Cloud console](https://console.cloud.google.com/), make or
   choose a project in the organization's Google Workspace.
2. Under APIs & Services, enable the **Google Meet REST API**, the
   **Google Drive API** and the **Google Calendar API**. Add the scope
   `calendar.events` to the consent screen beside the others.
3. Set up the OAuth consent screen with the audience **Internal**, so that
   only the organization's accounts can sign in and no review by Google is
   needed.
4. Under Credentials, create an **OAuth client ID** of the type **Desktop
   app** and download its JSON. That file is the client description.

**Building it into releases.** Google does not treat the secret of a
desktop-app client as confidential (it is in every copy of an app that uses
it), and with an Internal audience only the organization's accounts can sign
in with it. Still, it is kept out of this public repository. Put the file's
JSON in the repository secret `SRI_GOOGLE_CLIENT`, and the overlay build
(`.github/workflows/overlay-build.yml`) writes it to
`build/google-client.json`, which `extraResources` in `package.json` puts
among the app's resources. For a build of your own, put the file at
`build/google-client.json` (git ignores it). Without it, the build only
warns that the file does not exist, and people choose the file in the app.

## How to contribute?

Feel free to fork this repository, test it locally and then report any bugs
you find in the [issue tracker](https://github.com/zulip/zulip-desktop/issues).

You can read more about making contributions in our [Contributing Guide](./CONTRIBUTING.md).

## Making a release

To package the app into an installer:

```sh
node --run dist
```

This command will produce distributable packages or installers for the
operating system you're running on:

- on Windows, a .7z nsis file and a .exe WebSetup file
- on macOS, a `.dmg` file
- on Linux, a plain `.zip` file as well as a `.deb` file, `.snap` file and an
  `AppImage` file.

To generate all three types of files, you will need all three operating
systems.

The output distributable packages appear in the `dist/` directory.
