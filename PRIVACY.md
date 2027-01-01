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
  vote to stop double voting, so its administrator is technically able to look. If an agent you
  let in casts your vote for you (below), it is still your one vote, and the service also
  records through which agent it was cast, which it shows to you and to nobody else.
- **Your inline reactions.** Your Zulip user id, the message id, the position of the passage in the
  message, a hash of the passage, and the emoji. Other users of the overlay see your name on an
  inline reaction, as with ordinary Zulip reactions.
- **Which messages are on your screen.** To show scores, the overlay asks the service about the
  ids of the public-channel topics and messages you are looking at. These requests are not stored.

No message text is sent to or stored by the overlay service. Nothing is sent to it about private
channels or direct messages, except private channels the organization has specifically enabled
for testing.

This section is about the overlay on Zulip's page. The desktop app's SRI side keeps your projects
on the same service, with the artifacts that are in them and their files: see "What the desktop
app's SRI side reads and sends" below.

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

The SRI side of the desktop app (named "Central Command" in the app) keeps its library on your
computer. Your projects, and the artifacts you put in them, are also kept on Iliad's server for
the people in them. These things reach beyond your computer:

- **The organization's people, read from Zulip.** With the organization's tab signed in, the
  app reads the list of its accounts (name, Zulip user id, and the address as far as Zulip shows
  it to you) with your own Zulip session, so that you can pick people by name. It stays in the
  library on your computer and is sent nowhere.
- **The names of your channels and of a channel's conversations, read from Zulip.** So that you
  choose a channel or a conversation by its name and paste no link, the app reads from Zulip,
  with your own Zulip session, what your channels are called, with their colours, the channel
  folder each is in and whether each is private: once a minute while it is running, and when
  a dialog that offers them opens before they are known. When you choose a channel where a
  conversation is to be found, or make a project of a channel, it reads what that channel's
  conversations are called (the 300 last written in at most). None of this is kept beyond the
  running app, and none of it is sent anywhere. A conversation you choose becomes a link, kept
  with the project or the topic you chose it for, as any link you put there is.
- **A planned meeting, when you press a button.** "Post in the project's meetings thread" posts
  the meeting as a message from you in the project's Zulip channel, in the one conversation
  there that the project's meetings are posted in, and first uploads to Zulip, as you, the
  files you put on the meeting to be read beforehand (up to 20 MB each), so that the message
  links to them. "Put in Google Calendar and invite" sends
  the meeting's name, time and description and the Google addresses of the people you invite
  to Google, with your own Google sign-in; Google then mails those people, as it does for any
  event. Neither happens before you press its button. The sprint planner's "Accept and send
  Google Calendar invitations" is that same request to Google, for the meetings it has just
  planned; it is made only if you choose it there, and "Accept and keep only in Central
  Command" is what is chosen at first. When Google refuses a request, the app tells you so with
  the one word Google gives as its reason, and shows, keeps and sends nothing else of what
  Google answered. The meeting itself is part of its
  project, and is kept with it on the overlay service: see below. A file you put on a
  meeting to be read becomes an artifact of the meeting's project at that moment, which
  shares it with the people of that project (see "The artifacts in a project" below) whether
  or not the meeting is ever posted. Deleting a meeting that is in Google Calendar asks first what
  becomes of its event there: unless you choose otherwise the event is left as it is and
  nobody is told; if you choose to delete it too, Google emails those invited that it is
  cancelled.
- **Two messages the app posts in Zulip by itself, from your account.** Both go into the Zulip
  channel of a project, and only for a project that has one, while the organization's tab is
  signed in. You press nothing for them beyond adding the topic or making the meeting.
  Whoever can read the channel reads them, as they read anything you post there.
  - _A thread for a topic._ When you add a topic in a project and the topic names no Zulip
    thread, the app opens a conversation for it in the project's channel, named after the
    topic, with one message: the topic's words and, under them, the detail you gave it, or
    where you gave none a line saying that it is a topic of that project, opened in Central
    Command by you. That includes each topic you list when you make a project, unless you
    untick "create a Zulip thread" for it or link it to a conversation that is there already.
    A topic in no project, one made from a Zulip message, and each topic of a project made of
    a channel, which has its conversation already, has no thread opened.
  - _A thread for a project's meetings._ When the first meeting is made in a project (planned,
    made from a calendar event, or laid out by the sprint planner), or a meeting is posted
    or a summary of one accepted, and the project names no conversation for its meetings,
    the app opens one called "Meetings" in the project's channel, with one line saying that
    the project's meetings are posted there. A project for which you name that conversation
    yourself (Edit on the project's page) has none opened.
- **The follow-up of a meeting, when you press its button.** "Draft the follow-up" on a held
  meeting's page sends to Muse's service the notes you chose there (the approved shared notes
  of a research meeting, or notes you typed in; never a transcript), the meeting's name, day,
  people and agenda, the names of the project's people, its topics and its open to-dos.
  Muse answers with proposals; none is carried out until you say yes to it. A summary you
  say yes to is kept on the meeting and, where the project has a Zulip channel, posted
  there as a message from you, marked as a model's words: in the thread the meeting was
  posted in, or else in the project's meetings thread, where it stands under the meeting's
  name. Nothing else on this side uses Muse.
- **A meeting's transcript, read by its owner's agent.** Where the person whose meeting it is
  runs an agent with the tool in `sri-cli/` (see `sri-cli/after-a-meeting.md`), that agent
  reads the meeting's Google Meet transcript in their Google Drive, with their own access and
  outside this app, and writes proposals onto the meeting: to-dos, where earlier ones stand,
  decisions, a summary. The transcript itself is not put on the overlay service; the
  proposals are, and everyone in the project sees them before anyone has reviewed them. The
  agent is told to leave out personal details and what does not bear on the project, and to
  quote nothing. What was said in a meeting is other people's words too: they should know
  that it is transcribed and read this way.
- **What your app sends for a meeting that is yours.** A direct message in Zulip, from your
  account, to each other person of the project, but for its observers, when its checkpoint
  has no weekly memo a day before it. Your app puts these messages in Zulip ahead of time,
  as scheduled messages of yours (you see them under your scheduled messages in Zulip), the
  next time it runs after the meeting has its day and time, whichever of its two sides is
  shown, with the organization's tab signed in; Zulip then sends them when the memo is due,
  also while your app is closed. Your app takes them back when it next runs after the memo
  was written or the meeting was held, moved, deleted or given to someone else; if it does
  not run between then and the moment the memo is due, they are sent all the same. Zulip's
  numbers for them are kept on the meeting (with its project, on Iliad's server) and beside
  the app's settings on your computer. And, only while the app is running: a line in the
  meeting's thread when proposals for what follows from it are there to be decided. The reminder is sent only in a project whose Zulip channel is private: in a
  project with no channel, or with a channel that is not private, nobody is reminded. Both
  say that the app sent them. You do not press anything for these.
- **Meetings with a transcript.** Once you connect your Google account and Codex, the app
  fetches the transcripts of your Google Meet meetings from Google and gives each to the Codex
  program on your computer, signed in as you, which sends it to a model at OpenAI to write
  notes. Notes go to your Google Drive only when you save them there.

- **Every project, from when you make it.** A project is kept on the overlay service for the
  people in it without your pressing anything: when you make it, and for a project made
  earlier the next time the app is open with the organization's tab signed in. The service
  keeps: who is in it (by Zulip user id), as its manager (whom the service calls owner) or a
  member, and who is its scientific lead and who an observer; its name, description, notes
  and to-dos with whose each is; the links to its Zulip channel, to its meetings thread and
  to the relevant threads and pages you list for it, with what you call each; its topics and
  their answers; its planned meetings, with what each is to bring and where it is held;
  and the name and linked Google account of each person in it.
  A project that only you are in is kept for you alone. The service gives a
  project only to the people in it; like votes, it is in the service's database, which the
  server's administrators can read. Taking yourself out of a project removes you from it but
  not what you wrote in it, nor the artifacts you shared in it, which stay with the project
  for the others: take them out of it first if you want them gone. When the last person
  leaves, the service deletes the project.
  Where the service does not keep projects yet, they stay on your computer.
- **The artifacts in a project, with their files.** An artifact that is in a project is
  shared with the people of that project. What is said of it is part of the project's
  documents: its title, description, tags and kind, who added it, its file name and size, a
  SHA-256 of its bytes and when it was added. Its file is sent to Iliad's server (the
  overlay service) and kept there with the project, where everyone in the project can open
  it and the server's administrators can read it. The files are kept beside the service's
  database and are not in its backups. This happens by itself, with nothing pressed, for
  every artifact that is in a project, the next time the app brings the project up to date
  with the organization's tab signed in; that includes artifacts you filed under a project
  before the app shared files. An artifact in no project stays on your computer. Putting an
  artifact on a meeting to be read makes it an artifact of that meeting's project and so
  shares it. A file larger than the server takes (50 MB now) is not sent; the others still
  see what is said of it. An artifact shared in several projects is kept with each of them;
  its bytes are sent once where the server can copy a file it already has, and otherwise
  once for each project. Someone else's artifact is fetched to your computer when you first
  open it.
  Taking an artifact out of a project, or deleting it, takes what is said of it out of the
  project for everyone, and the others' apps delete their copy of the file the next time
  they bring the project up to date. The file on the server is deleted after that by the
  app of someone in the project, the next time it brings the project up to date and not
  before the file has been on the server for an hour: so within about an hour while such an
  app is running. A copy that someone already
  opened or saved with another program is not reached at all. Anyone in the project who is
  not an observer can change what is said of an artifact, or take it out of the project.
  The file of an answer is not shared this way: it stays on your computer, unless you tick
  the first box on the Agents page (below), which keeps it on the service for you and your
  agents and for nobody else.
- **A project you are no longer in leaves your computer.** When the server no longer lists
  a project as yours (you took yourself out, its manager took you out, you were taken out
  of its Zulip channel, or the project was deleted there), the app takes it out of your
  library too, with its meetings, its topics and their answers and the artifacts that came
  from it. Artifacts you added yourself stay on your computer, in no project. Before it
  goes, a copy of what the project held (its documents, not its files) is written to a
  folder `removed` beside the library on your computer, where the newest twenty are kept.
  The app never sends that folder anywhere and never reads it again; it is there so that a
  mistake on the server does not take your only copy.
- **An observer's changes are refused by the app, not by the server.** Someone who is an
  observer of a project reads it and changes nothing in it: their own app refuses the
  change and says why. The server does not check this. It takes a change from an observer
  as from any other person in the project, so an earlier version of the app, or an agent's
  tool, can still change a project for an observer.
- **Who is in a project's Zulip channel.** For a project that names a Zulip channel and that
  you manage, the app keeps the people of the project and of the channel the same, with your own
  Zulip session: it reads who is in the channel once a minute while the app is running,
  whichever of its two sides is shown, puts
  into the channel whoever you put in the project and into the project whoever was put in the
  channel, and takes out of one whoever was taken out of the other. Zulip tells people of
  that as it does of any change to a channel. Someone taken out of the channel is so taken
  out of the project, and the project then leaves their computer, as said above. A channel is made for a project only when you
  ask for one; the app then asks which of the organization's channel folders it goes into,
  and puts it in none unless you choose one. To lay out the list of projects, and to know
  whether a memo's reminder may be sent, the app also
  reads from Zulip, once a minute while it is running, which channel folder each of your
  channels is in, what the folders are called and which of your channels are private, with
  what the channels are called (above); that is not kept and is sent nowhere.
- **Links you put on a project.** A project's "Relevant threads and pages" are links: to Zulip
  conversations, and to pages elsewhere such as a wiki. They are part of the project and are
  kept with it on the service, as said above. A link to Zulip opens in the app's Zulip side;
  any other opens in your own browser when you click it, and only then: the app itself
  fetches nothing from that page.
- **An agent you let in.** You can let an AI agent of yours (for example a Claude Code session)
  read and change your projects with the tool in `sri-cli/`. It asks you to send one
  sentence to the overlay's bot in Zulip; nothing happens unless you send it. The service then
  keeps, for that agent: the name it gave itself, when it signed in and when it last asked
  anything, and for each thing it changes, that this agent changed it. The agent reads what
  you can read in your projects, which are all on the service and now hold what is said of
  the artifacts shared in them, and the names of the
  organization's members; what it
  does with that is up to the agent and whoever runs it. The tool keeps a copy of your
  projects on the machine the agent runs on, to tell what others changed and to undo what it
  removed. The sentence you send says what else it lets the agent do, and an agent you let in
  under an earlier sentence that did not say these cannot do them: it casts, changes and
  withdraws your vote on a topic or a message, and so sees how you voted; and where a change
  it makes to a project comes with a post in Zulip that the app would have made as you (the
  thread a project's meetings are posted in, a topic's thread, the note that proposals are
  ready), the overlay's bot posts it instead, with a first
  line that says it is for you and through which agent. For each such post the service keeps
  that it was made, for whom, through which agent and where, not its text.
  You are told of each: the post mentions you. The reminder of a checkpoint's memo is not
  among them: it is sent from your own Zulip account, by your app or by Zulip for it, as said
  above, and no agent and no bot sends it, puts it in Zulip ahead of time or keeps a note
  that it is still to be sent. The tool tells your agent whether such reminders wait in
  Zulip, which the meeting says to everyone in its project. In a project you only observe
  your agent changes nothing, as you do; and a project you were taken out of leaves the
  agent's copy as it leaves your computer.
  An agent's votes for you are limited to 50 a day, shown to you with a dotted outline where
  the app shows your own vote, and listed on the Agents page, where you can withdraw each. Your inline
  reactions it cannot give. Its sign-in ends after 90 days or when you revoke it.
- **What is in no project, if you say so.** The Agents page has a box "Everything in my
  Central Command, not only my projects", unticked until you tick it. Ticked, what is in no
  project is kept on the service too, for you and your agents and for nobody else: topics,
  events, your artifacts (each with the name of who added it) and the files of answers with the files themselves (up to 50 MB each), and the meetings kept on your computer with their notes and transcripts, which hold what other people said. The server's
  administrators can read it. Unticking the box takes that off the server; your projects stay there, with the artifacts that are in them. The files are kept beside the service's database and are not in its backups. A second box, "Let them act through this app", lets an agent have your app send a calendar invitation, post in Zulip as you, and approve a research meeting's shared notes and save them to your Google Drive or the SRI collection, as you could; an approval is recorded as yours through that agent, and the page lists what was asked. A topic or a first meeting that an agent has your app add in a project opens the two threads described above, as one you add yourself does. A third box, "Let them say yes for me", lets an agent say yes to a proposal of what follows from a meeting, approve a sprint's charter, and approve a research meeting's shared notes or save them to Drive or the collection; unticked, those are refused to it. Either way what an agent did there is recorded as yours through that agent.

Apart from projects, with the artifacts in them and their files, and what is in no project
where you ticked that box, none of this goes to Iliad's servers. `features.md` in this repository says for each feature what it keeps and
sends (entries S2 to S5, S9 to S11 and S13 to S17).

## What is not done with it

The data is used only to provide votes, inline reactions, Muse's answers and, on the SRI side,
projects and the artifacts in them to the people of each project. Beyond what is said above of
who sees what, it is not sold, not shared with
anyone outside the people who run the service for Iliad, not used for advertising, and not used to
build profiles of anyone.

## Where it is kept, and for how long

On a server Iliad rents in Germany (Hetzner), in a database readable only by the service's own
account and the server's administrators. A copy is made daily on the same server. Votes and inline
reactions are kept until you withdraw them or ask for them to be deleted. The files of artifacts
shared in projects are kept on the same server, in a directory beside the database that the same
people can read; they are not part of the daily copy. A project is kept until the last person
leaves it, and a shared artifact's file until the artifact is taken out of its project or deleted
and an app has cleared the file away, as said above.

## Your choices

- Withdraw a vote or inline reaction in the app by clicking it again.
- Turn votes and inline reactions off in the overlay's settings (the ◧ button); the overlay then
  does not use the service for them.
- Turn "Ask Muse" off in the same settings, or simply do not press it: nothing is sent to Muse
  otherwise.
- Keep an artifact in no project if it is not to leave your computer. To stop sharing one, take
  it out of its projects on its own page, or delete it, before you leave a project it is in.
- Ask for everything stored under your Zulip user id to be deleted, or for a copy of it, by
  writing to Garrett Baker on the Alignment Theory Zulip organization, or by opening an issue at
  https://github.com/iliad-team/zulip-overlay-desktop/issues.

## Changes

Changes to this policy are made in this file; its history is public in this repository.
