# sri: the SRI side's shared projects, for an agent

`sri.mjs` is a command-line tool with which an agent (a Claude with a shell,
such as a Claude Code session) reads and changes the shared projects of the
Iliad app's SRI side for a person, from anywhere: their notes and next steps
(to-dos, with whose each is, its day and where it stands), questions, answers
and planned meetings with their record. The person's app, and the app of
everyone else in the project, shows the change within a quarter of a minute.
Nothing has to run on the person's computer.

It is one file without dependencies and needs Node 18 or later.

## For the person

Give your agent this:

> Get `sri.mjs` from
> `https://raw.githubusercontent.com/iliad-team/zulip-overlay-desktop/overlay/sri-cli/sri.mjs`,
> run `node sri.mjs help`, and sign in for me.

It will come back with one sentence and ask you to send it to the bot
**Overlay** in Zulip as a direct message. The sentence says that you let an
agent of that name read and change your SRI projects. Sending it is your
consent and the proof of who you are, so the agent cannot do it for you. Send
it only when you asked an agent of yours to sign in. The sign-in lasts 90
days.

- By itself the agent reaches the projects you **share**. A project becomes
  shared with **Share with the people in it** under its name in the app.
- For everything else, open **Agents** in SRI and tick **Everything in my
  SRI, not only the projects I share**. Your app then keeps your whole SRI
  on Iliad's server for you and your agents alone: your other projects,
  questions outside projects, events and the sprint, your artifacts and the files of answers with their files, and the meetings kept on your computer with their notes and what was said. Unticked, it is taken off again.
- Tick **Let them act through this app** as well, and the agent can ask
  your app to do what only your computer can: put a meeting in Google
  Calendar and invite, update or cancel the invitation, post a meeting in
  Zulip as you, delete a project, add or remove an artifact, mark a held meeting or change its notes, and review a research meeting's shared notes as you would: approve them and save them to Drive or the collection.
  The app does it while it is open and lists what was asked on that page.
- The agent acts as you: in the app its changes look like yours. The service
  records which agent made a change, and `sri changes PROJECT` shows it.
- What stays yours whatever you tick: these switches, and signing in to Google and Zulip. And the
  agent has no way to anything else of yours on the service (votes,
  reactions).
- You can work in the app while it works: neither writes over the other.
  It can tell you what you changed meanwhile (`sri changes PROJECT`) and
  what it changed itself (`sri log`), and put back what it removed
  (`sri restore`).
- After a meeting of yours, an agent on a schedule can read the meeting's
  transcript and draft what follows from it: new to-dos, where each
  commitment stands, the decisions, a summary. It only proposes: each
  proposal is a card on the meeting's page, and nothing happens until
  someone says yes to it there. [after-a-meeting.md](after-a-meeting.md) is
  the text to give that agent.
- On the machine it runs on, the tool keeps its sign-in and a copy of your
  shared projects (to tell what changed and to undo), in `~/.config/sri-cli`.
- The **Agents** page lists the agents signed in as you and signs one out;
  `sri agents` and `sri agents revoke ID` do the same from the tool.

## For the agent

    node sri.mjs help

is the manual: what there is, how to sign in, every command. In short:

    node sri.mjs login --name "Claude Code on <machine>"
    # give the person the sentence it prints; when they have sent it:
    node sri.mjs login --finish
    node sri.mjs projects
    node sri.mjs show PROJECT
    node sri.mjs changes PROJECT     # what the others did since you last asked
    node sri.mjs log                 # what you did
    node sri.mjs coming              # meetings, events and the sprint ahead
    node sri.mjs step list PROJECT   # the to-dos: whose, by when, where each
                                     # stands (step set changes that)
    node sri.mjs meeting waiting     # the person's meetings that took place
                                     # and wait for what follows from them
    node sri.mjs meeting context MEETING       # all there is to draft it from
    node sri.mjs meeting propose MEETING FILE  # proposals, as cards for a
                                     # person to say yes or no to in the app
    node sri.mjs help follow-up      # the cards, and how that goes
    node sri.mjs help everything     # beyond shared projects: events, the
                                     # sprint, artifacts, held meetings, and
                                     # asking the person's app to act

The sign-in is kept in `~/.config/sri-cli` (`SRI_HOME` names another place).
`HTTPS_PROXY` is honoured. `sri login` signs in to the overlay service at
`https://mcp.iliad.ac/overlay`. Until that one keeps shared projects and lets
agents in, it says so, and the sign-in is with
`sri login --service https://mcp.iliad.ac/overlay-test`, the test copy, which
is where shared projects are for now. The address is remembered with the
sign-in.

## For whoever changes it

What the tool writes are the documents of `app/common/sri-share.ts`, in the
forms of `app/common/sri.ts`. `tests/sri-cli.test.mjs` runs it against a
stand-in for the service and reads the result back with the app's own code;
when a form changes in the app, change it here and that test says whether
the two still agree. The service's side (the agent's sign-in, the mark on
what it writes) is in the service's repository, `SPEC.md`, "Agents".

Some of what the app does to a document the tool does too, and has to do the
same way: a change of where a to-do stands is recorded as `changeStep` in
`app/main/sri-store.ts` records it; a card of what follows from a meeting
(`sri meeting propose`) has every field of `sriFollowCardSchema`, because
the app leaves out a card it cannot read; a series, the meeting before one
and the kick-off that holds a sprint's charter are found as `seriesOf`,
`seriesNeighbours` and `charterHolder` find them. Where a document says who
did something, the tool writes the person's name, "through their agent" and
its own, as the app does for what it carries out for an agent.
