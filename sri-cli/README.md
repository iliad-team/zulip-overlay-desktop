# sri: a person's Central Command, for an agent

`sri.mjs` is a command-line tool with which an agent (a Claude with a shell,
such as a Claude Code session) works in a person's SRI side of the Iliad app
(Central Command) for them, from anywhere: projects with their notes and
to-dos, topics and answers, planned meetings with their agenda and record,
sprints, events. **The person's app does not have to be open**, and nothing
has to run on their computer. Everyone in a project sees a change in their
app within a quarter of a minute.

**It cannot fall behind the app.** The tool is built out of the app's own
code: it keeps a library with the app's store, brings it up to date with
the service with the app's own round, and makes every change by running one
of the app's actions, the same list the app's buttons use. `sri actions`
prints that list with each action's fields and what it is for, read out of
the code. A test fails when the app gains an action that has no description
or that the tool is not shown to reach.

It is one file (`sri.mjs`, built from `src/` and the app's code) and needs
Node 20 or later and nothing else.

## For the person

Give your agent this:

> Get `sri.mjs` from
> `https://raw.githubusercontent.com/iliad-team/zulip-overlay-desktop/overlay/sri-cli/sri.mjs`,
> run `node sri.mjs help`, and sign in for me.

It will come back with one sentence and ask you to send it to the bot
**Overlay** in Zulip as a direct message. The sentence says what you let an
agent of that name do: read and change your SRI projects as you, cast your
votes, and have the overlay's bot post in Zulip for you, marked as through
that agent. Sending it is your consent and the proof of who you are, so the
agent cannot do it for you. Send it only
when you asked an agent of yours to sign in. The sign-in lasts 90 days.

- By itself the agent reaches **your projects**: every project you are in
  is kept on Iliad's server from when it is made, with the artifacts that
  are shared in it. In a project you only observe, your agent reads and
  changes nothing, as you do. A project you are taken out of, or that is
  deleted on the server, leaves the agent's copy as it leaves your app.
- For what is in no project, open **Agents** in SRI and tick **Everything
  in my Central Command, not only my projects**. Your app then keeps the
  rest there for you and your agents alone: topics outside projects, events
  and the sprint, your artifacts with their files, and the meetings kept on
  your computer with their notes and what was said. Unticked, it is taken
  off again.
- **Some things still need your app to be open**, because they are done on
  your computer or under your own sign-in to Google or Zulip: putting a
  meeting in Google Calendar, posting in Zulip as you, deleting a project,
  adding or removing an artifact's file, and what concerns a meeting that
  was recorded on your computer. Tick **Let them act through this app** and
  the agent leaves a request that your app carries out when it is open, and
  lists on that page.
- **What the app posts by itself** after a change (the project's Meetings
  thread when its first meeting is planned, a topic's own thread, the note
  that proposals are ready) is posted by the overlay's bot when your agent
  makes the change with your app closed, with a first line saying it is for
  you and through which agent. Where the bot cannot post (it has to be
  added to a private channel), the post is kept on the project as owed, and
  your app makes it as you when it is next open. Nothing is skipped without
  a record. You are told of every post made for you: it mentions you.
  "Let them act through this app" is about your app, not about the bot: an
  agent let in under the sentence above has the bot post whatever is
  ticked there.
- **The reminder of a checkpoint's memo is your app's alone.** Your app
  puts it in Zulip ahead of time, as direct messages from your own account
  that Zulip sends a day before the meeting whether or not any app is open,
  and only to the people of a project whose Zulip channel is private. No
  agent and no bot sends it, schedules it or keeps it as owed: the tool
  tells your agent how it stands (`sri due`), and that is all.
- **A meeting's calendar event** is made in your own Google Calendar: by
  your agent, if it can reach your calendar, from the exact event the tool
  hands it; otherwise by your app when it is next open, but only where you let it act
  for agents: with that unticked nobody makes it, and it stays on the
  project as owed until you tick it or make the event yourself.
- **Your votes.** The agent can cast, change and withdraw your vote on a
  topic or a message, at most 50 times a day. It is your one vote, and the
  service records that it was cast through the agent; the app marks such a
  vote where it shows yours and lists them on the Agents page, where you
  can withdraw each. Your inline reactions it cannot give.
- The agent acts as you, and what it does says so: the service records
  which agent made a change, and where the app notes who did something (a
  to-do's history, who said yes to a proposal, who approved a charter) it
  reads "your name, through their agent ...".
- **Saying yes is yours** unless you say otherwise: an agent proposes what
  follows from a meeting, and saying yes to a proposal, approving a
  sprint's charter, or approving and publishing a research meeting's shared
  notes is refused to it until you tick **Let them say yes for me** on the
  Agents page. That is the rule of the tool and of the app, not
  of the server, which keeps the documents and does not read them: an agent
  that did not use this tool could write a yes there, and it would be marked
  with that agent's name.
- **Nothing an agent does deletes an event from your calendar** unless the
  app itself made the event and you let the app act for agents. Where you
  are asked in the app whether a meeting's event goes too when the meeting
  is deleted, the agent has to say it: it can delete the meeting and leave
  the event in Google Calendar untouched (`--events keep`), or ask your app
  to cancel the event first.
- What stays yours whatever you tick: those switches, signing in to
  Google and Zulip, and your inline reactions.
- You can work in the app while it works: what you both change is brought
  together as it is between two people's apps. It can tell what you changed
  meanwhile (`sri changes`), what it changed itself (`sri log`), and put
  back what it removed (`sri restore`).
- After a meeting of yours, an agent on a schedule can read the meeting's
  transcript and draft what follows from it. It only proposes: each proposal
  is a card on the meeting's page, and nothing happens until someone says
  yes to it there. [after-a-meeting.md](after-a-meeting.md) is the text to
  give that agent.
- On the machine it runs on, the tool keeps its sign-in and a copy of what
  it may see of your SRI, in `~/.config/sri-cli`. Signing it out removes the
  copy.
- The **Agents** page lists the agents signed in as you and signs one out;
  `sri agents` and `sri agents revoke ID` do the same from the tool.

## For the agent

    node sri.mjs help

is the manual. In short:

    node sri.mjs login --name "Claude Code on <machine>"
    # give the person the sentence it prints; when they have sent it:
    node sri.mjs login --finish
    node sri.mjs whoami              # whom you work for, what you may see
    node sri.mjs projects
    node sri.mjs show PROJECT        # and: show MEETING, show TOPIC, ...
    node sri.mjs actions             # every change there is, one line each
    node sri.mjs actions plan-meeting   # one of them, with its fields
    node sri.mjs act plan-meeting --projectId PROJECT --questionId null \
        --title "Width review"       # makes that change
    node sri.mjs notes append PROJECT "A line for the notes."
    node sri.mjs changes             # what the others did since you last asked
    node sri.mjs coming              # meetings, events and to-dos ahead
    node sri.mjs meeting waiting     # the person's meetings that took place
                                     # and wait for what follows from them
    node sri.mjs due                 # posts and calendar events that are
                                     # due or owed (it does what it can), and
                                     # how the reminders of memos stand
    node sri.mjs help follow-up      # proposals after a meeting
    node sri.mjs help votes          # casting the person's vote
    node sri.mjs help app            # what only the person's app can do

A thing is said by its id, the first characters of its id, its name, or a
part of its name that only it has. `--json` after any command gives its
answer as JSON; `sri actions --json` gives every action with the JSON Schema
of its fields.

Fetch the tool afresh at the start of a piece of work: the file at that
address is always the one built from the app as it now is. A copy that is
older than the person's app still writes nothing wrongly (it sends back
whatever it does not know of a document as it found it), but it does not
have what the app has gained since.

The sign-in is kept in `~/.config/sri-cli` (`SRI_HOME` names another place).
`HTTPS_PROXY` is honoured. `sri login` signs in to the overlay service at
`https://mcp.iliad.ac/overlay`, which keeps projects and lets agents in.
`sri login --service https://mcp.iliad.ac/overlay-test` signs in to the test
copy instead, where builds that are not released yet are tried. The address
is remembered with the sign-in.

## For whoever changes it

`sri.mjs` is built: `node --run build-sri-cli` bundles `sri-cli/src/` with
the app's own code (`app/common/sri*.ts`, `app/main/sri-store.ts`,
`app/main/sri-share.ts`) and zod into the one file. Commit it with the
change. `tests/sri-cli-actions.test.mjs` builds it again and fails where the
committed file is not what the sources give, so a change to the app's code
that the tool runs cannot be merged without the tool being built from it.

The same test is what keeps the tool level with the app:

- **Every action has a description.** `sriActionSchema` in
  `app/common/sri.ts` is the list; each action says what it does with
  `.describe("...")`, and so does each field whose meaning is not plain.
  That text is what `sri actions` prints. An action without one fails the
  test.
- **Every action is run through the tool**, against the stand-in for the
  service, with the app closed, and has to change what the service keeps.
  The steps are a list in the test; a new action needs a step there. One
  that only the person's app can carry out is named in `appDoes` in
  `src/main.ts` (the tool leaves a request for the app), one that is not an
  agent's to run in `notForAgents`, with why.

Nothing about an action, a field, a limit or a form is written down in
`src/`: `catalogue.ts` reads the actions out of the schema, `show.ts` prints
whatever a thing has, and `main.ts` is the commands. What the app does
outside the library after a change (when a post or a reminder is due, its
words, what is written down once it is done) is `app/common/sri-due.ts`,
which the window runs too; the tool asks the service's bot to post where
the window posts as the person. The one thing in that file that the tool
never does is the reminder of a memo: it goes only where the project's
Zulip channel is private, which only the app can ask Zulip, and it waits in
Zulip as scheduled messages from the account of whoever the meeting is
(`plan.scheduled`). So it cannot be owed (`sriOwable`), the two notes of it
(`plan-reminded`, `plan-scheduled`) are in `notForAgents`, and `sri due`
only says how each stands. The round with the
service is `shareRound` in `app/common/sri-round.ts`, which the app's window
runs too: there a project the service no longer lists for the person leaves
the library (the step `gone`), for the tool as for the window, and the tool
says so on standard error. The tool is on the agent's side of `SriShare`
(what it may write of the library's own place, that it keeps what it does
not know of a document, and that no copy of a project that left is written
beside its library). What holds in the app's store holds for the tool, which
runs it: an observer's agent changes nothing in the project, and a project
has one manager (`managerOnService` in `sri-round.ts` is how one is
appointed on the service). The service's side (the agent's sign-in, the
mark on what it writes) is in the service's repository, `SPEC.md`, "Agents".
