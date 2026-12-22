# sri: the SRI side's shared projects, for an agent

`sri.mjs` is a command-line tool with which an agent (a Claude with a shell,
such as a Claude Code session) reads and changes the shared projects of the
Iliad app's SRI side for a person, from anywhere: their notes and next steps,
questions, answers and planned meetings. The person's app, and the app of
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

- Only **shared** projects reach the agent. A project that is only on your
  computer becomes shared with **Share with the people in it** under its name
  in the app (it can be shared with nobody but yourself).
- The agent acts as you: in the app its changes look like yours. The service
  records which agent made a change, and `sri changes PROJECT` shows it.
- The agent can do in your projects what you can, with three exceptions: it
  cannot delete a project, it cannot put a meeting in Google Calendar or
  change its event there (the app does that, from your computer), and it has
  no way to anything else of yours on the service (votes, reactions).
- `sri agents` lists the agents signed in as you; `sri agents revoke ID` ends
  one's sign-in at once. Any agent of yours can run them for you.

## For the agent

    node sri.mjs help

is the manual: what there is, how to sign in, every command. In short:

    node sri.mjs login --name "Claude Code on <machine>"
    # give the person the sentence it prints; when they have sent it:
    node sri.mjs login --finish
    node sri.mjs projects
    node sri.mjs show PROJECT

The sign-in is kept in `~/.config/sri-cli` (`SRI_HOME` names another place).
`HTTPS_PROXY` is honoured. `SRI_SERVICE` names another overlay service than
the one signed in to; while shared projects are only on the test copy of the
service, sign in with `--service https://mcp.iliad.ac/overlay-test`.

## For whoever changes it

What the tool writes are the documents of `app/common/sri-share.ts`, in the
forms of `app/common/sri.ts`. `tests/sri-cli.test.mjs` runs it against a
stand-in for the service and reads the result back with the app's own code;
when a form changes in the app, change it here and that test says whether
the two still agree. The service's side (the agent's sign-in, the mark on
what it writes) is in the service's repository, `SPEC.md`, "Agents".
