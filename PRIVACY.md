# Iliad Overlay privacy policy

As of 1 December 2026 (draft: the Ask Muse sections describe a feature that is not released
yet). This covers the Iliad Overlay desktop app and browser extension, the overlay service they
talk to at `https://mcp.iliad.ac/overlay`, and what they send to Muse, Iliad's assistant, at
`https://mcp.iliad.ac/muse/compose`. Iliad Overlay is unofficial; it is
not made or endorsed by Zulip. Zulip's own handling of your data is described in Zulip's policies.

## What the app and extension do on your machine

They change how the Alignment Theory Zulip organization's web page
(`alignment-theory.zulipchat.com`) is drawn. They run on no other site. Your Zulip password and API
key are never read, stored or sent anywhere by the overlay. Settings (which features are on, your
six reaction emoji, the time-gap threshold, folded topics, the sort order) stay in your browser's
storage for that site.

## What is sent to the overlay service

Only what votes and inline reactions need:

- **Who you are.** To sign in, the overlay sends one direct message from your Zulip account to the
  bot "Overlay", containing a one-time code, and deletes it afterwards. That tells the service
  your Zulip user id. The service gives back a token, kept in your browser's storage for the Zulip
  site and sent with later requests. The token lasts 90 days.
- **Your votes.** For each vote: your Zulip user id, the id of the topic or message, and whether it
  is up or down. Other users see only the total score. The service has to record who cast each
  vote to stop double voting, so its administrator is technically able to look.
- **Your inline reactions.** Your Zulip user id, the message id, the position of the passage in the
  message, a hash of the passage, and the emoji. Other users of the overlay see your name on an
  inline reaction, as with ordinary Zulip reactions.
- **Which messages are on your screen.** To show scores, the overlay asks the service about the
  ids of the public-channel topics and messages you are looking at. These requests are not stored.

No message text is sent to or stored by the overlay service. Nothing is sent to it about private
channels or direct messages, except private channels the organization has specifically enabled
for testing.

## What is sent to Muse, and only when you ask it

Nothing goes to Muse until you press "Ask" in the Ask Muse panel (opened with the Ask Muse
button among the compose box's buttons), or ask Muse to edit one of its replies. Then:

- **Who you are**: the same overlay token, which tells Muse your Zulip user id.
- **For a question**: the question you typed; the text in your compose box at that moment (your
  draft); the channel id and topic you are writing in; and, if you tick the box, the id of the
  message you have selected. Muse then reads that topic's recent messages and the selected
  message itself, with your access, as it does when you mention it in a topic. This works in
  channel topics only, public or private; never in direct messages.
- **For an edit of a Muse reply**: the id of the message and the instruction you typed.

The answer is shown only to you. The overlay never posts it: "Insert into draft" puts it in your
compose box, and sending is yours to do.

Muse is run by Iliad on the same server. To answer, it sends your question, your draft and the
messages it reads to the AI model provider it uses (OpenAI or Anthropic, as for any question put
to Muse on Zulip). Muse keeps the question, the draft and the answer for 24 hours so the answer
can be fetched, and keeps its working transcript of each request, which contains them, with the
transcripts of its other requests; those are readable by the server's administrators.

The service's web server keeps ordinary request logs (time, address path, your IP address as seen
by the server) for troubleshooting.

## What the desktop app's SRI side reads and sends

The SRI side of the desktop app keeps its library on your computer and does not use Muse. Four
things reach beyond your computer:

- **The organization's people, read from Zulip.** With the organization's tab signed in, the
  app reads the list of its accounts (name, Zulip user id, and the address as far as Zulip shows
  it to you) with your own Zulip session, so that you can pick people by name. It stays in the
  library on your computer and is sent nowhere.
- **A planned meeting, when you press a button.** "Post as a thread" posts the meeting as a
  message from you in the project's Zulip channel. "Put in Google Calendar and invite" sends
  the meeting's name, time and description and the Google addresses of the people you invite
  to Google, with your own Google sign-in; Google then mails those people, as it does for any
  event. Nothing of a planned meeting leaves your computer before you press one of the two.
- **Meetings with a transcript.** Once you connect your Google account and Codex, the app
  fetches the transcripts of your Google Meet meetings from Google and gives each to the Codex
  program on your computer, signed in as you, which sends it to a model at OpenAI to write
  notes. Notes go to your Google Drive only when you save them there.

- **A project you share, or are put in.** A project stays on your computer until you press
  "Share it with the people in it". From then on the overlay service keeps it for the people in
  it: who is in it (by Zulip user id) and as owner or member, its name, description, notes and
  next steps, its questions and their answers, its planned meetings, and the name and linked
  Google account of each person in it. Files you added are not sent. The service gives a shared
  project only to the people in it; like votes, it is in the service's database, which the
  server's administrators can read. Taking yourself out of a project removes you from it but
  not what you wrote in it; when the last person leaves, the service deletes the project.
- **An agent you let in.** You can let an AI agent of yours (for example a Claude Code session)
  read and change your shared projects with the tool in `sri-cli/`. It asks you to send one
  sentence to the overlay's bot in Zulip; nothing happens unless you send it. The service then
  keeps, for that agent: the name it gave itself, when it signed in and when it last asked
  anything, and for each thing it changes, that this agent changed it. The agent reads what
  you can read in your shared projects, and the names of the organization's members; what it
  does with that is up to the agent and whoever runs it. The tool keeps a copy of your shared
  projects on the machine the agent runs on, to tell what others changed and to undo what it
  removed. It can do nothing else of yours on
  the service. Its sign-in ends after 90 days or when you revoke it.
- **Your whole SRI, if you say so.** The Agents page of SRI has a box "Everything in my SRI,
  not only the projects I share", unticked until you tick it. Ticked, your whole SRI is kept
  on the service for you and your agents and for nobody else: your other projects, questions,
  events, your artifacts and the files of answers with the files themselves (up to 50 MB each), and the meetings kept on your computer with their notes and transcripts, which hold what other people said. The server's
  administrators can read it. Unticking the box takes it off the server. The files are kept beside the service's database and are not in its backups. A second box, "Let them act through this app", lets an agent have your app send a calendar invitation, post in Zulip as you, and approve a research meeting's shared notes and save them to your Google Drive or the SRI collection, as you could; an approval is recorded as yours through that agent, and the page lists what was asked.

Apart from shared projects, and your whole SRI where you ticked that box, none of this goes
to Iliad's servers. `features.md` in this repository says for each feature what it keeps and
sends (entries S3, S9 to S11, S13 and S14).

## What is not done with it

The data is used only to provide votes, inline reactions and Muse's answers. It is not sold, not shared with
anyone outside the people who run the service for Iliad, not used for advertising, and not used to
build profiles of anyone.

## Where it is kept, and for how long

On a server Iliad rents in Germany (Hetzner), in a database readable only by the service's own
account and the server's administrators. A copy is made daily on the same server. Votes and inline
reactions are kept until you withdraw them or ask for them to be deleted.

## Your choices

- Withdraw a vote or inline reaction in the app by clicking it again.
- Turn votes and inline reactions off in the overlay's settings (the ◧ button); the overlay then
  does not use the service for them.
- Turn "Ask Muse" off in the same settings, or simply do not press it: nothing is sent to Muse
  otherwise.
- Ask for everything stored under your Zulip user id to be deleted, or for a copy of it, by
  writing to Garrett Baker on the Alignment Theory Zulip organization, or by opening an issue at
  https://github.com/iliad-team/zulip-overlay-desktop/issues.

## Changes

Changes to this policy are made in this file; its history is public in this repository.
