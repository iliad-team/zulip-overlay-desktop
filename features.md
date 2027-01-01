# Feature register

Everything this app and its browser extension do beyond the stock Zulip
desktop app, one entry a feature. It is here so that nobody has to read the
code to learn what the app does, what it keeps and sends, how a feature is
switched off, and which features lean on each other.

It describes the code of the branch it is in. Whether a feature has reached
installed copies is its **Since**.

## How it is kept true

A pull request that changes code of the app or the extension is not merged
until it has taken the documentation step: it changes this file so that it
is true of the app as the pull request leaves it, or it says in one line why
this file is still true. The check "Feature register" on every pull request
to `overlay` fails until one of the two is done. `development.md`, "Feature
register", says how.

## The form of an entry

A heading `### <id> · <name>` and under it these eight items, all of them,
in this order. If there is nothing to say, say so in words.

- **Does:** what a person sees and can do, in the words of someone who uses
  the app.
- **Where:** the desktop app, the extension or both, and in which part.
- **Switch:** how a person turns it off, and what is then still done. An
  overlay feature names its switch as it is spelled in the code.
- **Data:** what it reads, what it keeps and where, what it sends and to
  whom.
- **Meets:** the parts of Zulip's page it stands on and the other features
  it shares ground with or needs, by id, and what becomes of it when they
  are off or missing. This is the item to think longest about.
- **Code:** where it is.
- **Checked by:** the tests that cover it and whether the pull-request
  checks run them, or that nothing does.
- **Since:** the first release that carried it, or "Not released".

Ids are a letter and a number and are never used again for something else:
**F** the overlay on Zulip's page, **A** the desktop app around it, **S** the
SRI workspace, **X** the browser extension.

## Where features meet

Features surprise each other where they share something. Before adding or
changing one, find the places it uses here, read the entries of the others
that use them, and add it to the line.

| Shared                                              | Used by                                            | What to know                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A message's top right corner                        | F1, F2, the ⋯ button                               | Appended to Zulip's own column of hover buttons; always shown, in gray.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A message's ⋯ menu                                  | F3, F4, F7, F8                                     | Opens on a click only. The button goes away when every feature in the menu is off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Zulip's menu of a channel (⋮ in the left sidebar)   | F9                                                 | Zulip's own menu, drawn afresh each time it opens. The overlay adds one line to it and nothing else there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| The line under a message's text                     | F2, F3, F7                                         | Reply count, thread cards, the row for asking Muse to edit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| The text of a message                               | F2, F3, F5, F6, F8                                 | F5 wraps passages in marks; F2 and F3 restyle the first line; F6 tints spoiler blocks. Whatever reads a message's text from the page must skip what the overlay added (`data-zo`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| The first line of a message, a mention and a link   | F2, F3, F8                                         | F2 writes it with ↩, F3 with "thread from this message". The link's text is all that tells them apart. Zulip's own quote-and-reply has the same shape and is drawn as a reply.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Topic names with " / " in them                      | F3                                                 | Any topic "A / B" is folded under a topic "A", whoever named it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| The topic header bar                                | F1                                                 | The topic's vote stands after the topic's name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The left sidebar's topic list                       | F1, F3                                             | One function draws the sort order and the tree. It changes the order with CSS, never by moving Zulip's elements.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Zulip's compose box                                 | F2, F3, F7                                         | F2 writes at the start of the draft, F7 at its end, F3 opens a new conversation and sets its topic. Zulip closes the box on a click outside it, so anything clicked must be inside it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Spoiler blocks that begin with ⚫, 🔴, 🟡 or 🟢     | F6, F7                                             | F7 writes them, F6 tints them, also those typed by hand.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| The sign-in to the overlay service                  | F0, F1, F5, F7, F8, S4, S11                        | F0 signs in. Muse accepts the same token, so without the overlay service there is no Ask Muse either. S11 uses the token the overlay holds in the Zulip page, so shared projects are brought up to date only while that page is open and signed in. S4 sends and fetches the files of shared artifacts with the same token, from the app's main process.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| One request for each screenful of messages          | F1, F5 from the service; F2, F3, F6, F7 from Zulip | Scores and inline reactions come from the service; who wrote a message, where and when comes from Zulip. It is sent whichever switches are off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The browser's storage for the Zulip site            | F0, F1, F3                                         | `zo-settings`, `zo-token-<user id>`, `zo-sort`, `zo-folded`. Kept on this computer only, apart for each browser and for the app.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| The bar across the top of the app's window          | A1, S6                                             | The Zulip / SRI switch, an event's countdown, the sprint. A test build has no label there (A4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| The passage between the Zulip side and the SRI side | F8, F9, S2, S5, S9, S10, A1                        | F8 hands a message to SRI, F9 a channel. A link to a Zulip conversation in SRI loads that conversation in the organization's tab, leaving whatever was open there; a project's link to a page that is not Zulip's opens in the person's browser instead (S5). S2, S5, S9 and S10 go the other way without showing it: SRI runs a short script in the organization's Zulip page (next line).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| The Zulip page's own session, used from SRI         | F9, S2, S5, S9 to S12, S15 to S17                  | SRI's scripts (`sri-zulip.ts`) are run in the Zulip page of the overlay's organization by the window, with the session of whoever is signed in there; the app holds no Zulip key. They read who is in the organization and in a channel, what each of the person's channels is called and which channel folder it is in, and the names of the conversations of a channel that is chosen (S5), post a meeting, open a topic's thread and a project's meetings thread, send a direct message, make a project's channel, and ask the overlay service and Muse. They are not part of the overlay's script and do not look at its switches. With no such tab open, or nobody signed in, they do nothing and SRI says so where it matters. What the app does by the clock (asking who is signed in, the channels' names, colours, folders and people, the memo reminder, bringing shared projects up to date) it does whichever side of the window is shown. |
| The Google sign-in under `~/.config/sri`            | S3, S10                                            | One sign-in for both. It asks for Meet and Drive (S3) and for the calendar's events (S10). A sign-in made before the calendar was asked for still serves S3; the Meetings page then says so and offers "Allow the calendar too", which asks Google once more without signing the person out. So it does for a sign-in in which the calendar's box was left unticked on Google's page: what is kept of a sign-in is what Google granted, and a request for the calendar that Google refuses for want of the permission takes the calendar out of what is kept.                                                                                                                                                                                                                                                                                                                                                                                          |
| The SRI library on this computer                    | S1 to S6, S9 to S12                                | One file, `library.json`, and the copies of the files, in a folder for each Zulip account under the app's own data folder (S12); the file of an artifact someone else shared is copied there when it is first opened (S4). Meetings are kept apart (S3). Beside it `share.json`, what was last seen of each shared project on the service, and the folder `removed`, a copy of what each of the last twenty projects held that left this computer (S11).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| The files the overlay service keeps with a project  | S4, S14                                            | S4 keeps the file of each artifact that is in a project with that project, for its people. S14, where its first box is ticked, keeps every file of the library with the library's own place, for the person and their agents, so the same file can be kept there in both. Both go from the app's main process, a few at each bringing up to date, by the same addresses of the service, and both need a service whose `/health` says how large a file it takes (`files`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## The overlay on Zulip's page

One script and one stylesheet (`app/overlay/`), the same in the desktop app
and in the extension. It redraws Zulip's page and never changes Zulip's own
code. Everything it adds to the page carries the attribute `data-zo`.

### F0 · Overlay base

- **Does:** Starts the overlay on the organization's Zulip page once a
  person is signed in to Zulip. Adds the ◧ button to Zulip's top bar, which
  opens the overlay's settings: a switch for each feature, the time-gap
  threshold and the six one-click emoji. Signs in to the overlay service.
  Says in a notice at the bottom left when the service cannot be reached
  (it is then asked again every ten seconds), when it refuses the sign-in,
  and, in the desktop app, when the service names a newer version. A
  sign-in that fails for a reason that may pass by itself (the bot has not
  received the code after eight tries, Zulip did not take the message, or
  the service answered with a failure of its own, 500 and above) is tried
  again a minute later with a new code, up to five times; after that the
  notice says to reload the Zulip page or restart the app. A refusal in
  words (not on the list of users, not an active human account) is said
  once and not tried again. If
  Zulip's page no longer has the parts a feature needs, that feature turns
  itself off and a notice says so; if a message no longer has its box or its
  text, the whole overlay does.
- **Where:** Desktop app and extension, on `alignment-theory.zulipchat.com`
  only. Any other organization added to the app is stock Zulip. Messages in
  direct messages get none of the controls of F1 to F5 and F8.
- **Switch:** None of its own. The sign-in to the service happens at every
  start whichever features are switched off. The desktop app takes other
  organizations from the environment variable `ZULIP_OVERLAY_HOSTS`.
- **Data:** Reads who is signed in (`/json/users/me`). To sign in to the
  service it posts one direct message from the person's account to the bot
  "Overlay" with a one-time code, and deletes it when the service has
  answered (it stays if the organization does not let people delete their
  messages). The service's token is kept in the browser's storage for the
  Zulip site (`zo-token-<user id>`), the settings beside it
  (`zo-settings`). No Zulip password or API key is read. `PRIVACY.md` is
  the public account of all this.
- **Meets:** Zulip's top bar (the button stands left of the help menu) and
  Zulip's request token, with which the sign-in message is posted. F1 and
  F5 need its sign-in; so do F7 and F8, because Muse takes the same token.
  A switch hides what its feature draws and stops what a person could do
  with it; it does not stop the overlay from fetching that feature's data
  (see F1, F5).
- **Code:** `app/overlay/overlay.js` (settings, notices, `signIn`,
  `exchange`, `breakFeature`, `start`); `app/common/overlay-config.ts`
  (which organizations, which service); `app/renderer/js/components/webview.ts`
  (puts the script into the page); `app/main/index.ts`, `overlay-request`,
  and `app/renderer/js/preload.ts` (the way to the service, which only a
  page of the organization may use).
- **Checked by:** `extension/test-sign-in.mjs` (the first sign-in and
  what follows when it fails, against stand-ins for Zulip and the service).
  That Zulip delivers the message to the bot has only been tried by hand.
- **Since:** 0.3.0.

### F1 · Votes

- **Does:** An up arrow, a score and a down arrow after each topic's name in
  its header ("Vote on topic"), and in gray at each message's top right. A
  second click takes a vote back. The best-voted message of a topic on the
  page is drawn as boldly as the topic's own vote. Above each channel's
  topic list in the left sidebar, "Sort by": Recent (Zulip's order), Hot,
  Most upvoted, Least upvoted; it sorts the topics the list shows.
- **Where:** Desktop app and extension. Public channels only, and private
  channels the service names; nowhere else are the controls drawn.
- **Switch:** `votes`, "Votes and vote sorting". Off hides the arrows, the
  scores and the sort control. The overlay still asks the service for the
  scores of what is on screen.
- **Data:** Sends to the overlay service: for a vote, the id of the message
  (a topic is known by its first message), up, down or none, the channel's
  id, the author's id and whether the author is a bot; for scores, the ids
  of the public-channel topics and messages on screen. The service knows
  who voted; other people see the score only. Reads from Zulip: whether a
  channel is public, each topic's first message, the channel's topics and
  the time of each one's latest message (for Hot). Keeps the chosen order in
  the browser's storage (`zo-sort`).
- **Meets:** The topic header bar, the top right of a message, and the
  sidebar's topic list, which it shares with F3: the tree is sorted branch
  by branch. Needs F0's sign-in; without the service its controls are
  hidden. Its request for scores goes out together with F5's for inline
  reactions. A topic that is renamed, moved or resolved keeps its votes,
  because they belong to its first message. Turns itself off if the topic
  header changes. S13: an agent the person let in may cast, change and
  withdraw the person's vote with `sri vote`; it is the same one vote, and
  the service records through which agent it was cast. Such a vote of the
  person's own is drawn with a dotted outline and says through which
  agent it was cast when pointed at; S14's Agents page lists them with a
  way to withdraw each.
- **Code:** `app/overlay/overlay.js`: `buildVotes`, `castVote`, `markTop`,
  `attachHeader`, `sortControl`, `sortValue`, `loadSortData`, `flush`.
- **Checked by:** `extension/test-votes.mjs`, what is drawn on a message.
  Run by hand, not by the pull-request checks. Sorting is not tested.
- **Since:** 0.3.0.

### F2 · Replies

- **Does:** A gray Reply arrow at each message's top right opens Zulip's
  compose box in the same topic and puts a line at the start of the draft: a
  silent mention of the author and a link to the message. The person writes
  and sends. In a message that begins with such a line, the line is drawn as
  a small reference above the text ("↩ Author: the first words"); a click on
  it goes to the message replied to. Under a message stands how many replies
  to it are on the page. A quote that follows the line is folded until
  clicked.
- **Where:** Desktop app and extension. Channel messages only.
- **Switch:** `replies`, "Replies". Off hides the button, the reference and
  the count, and shows the line and the quote as Zulip draws them.
- **Data:** Nothing leaves Zulip. A reply is an ordinary message; people
  without the overlay see its first line as a mention and a link. Reads from
  Zulip the message replied to when it is not on the page.
- **Meets:** Zulip's compose box, with F3 and F7. The first line of a
  message, with F3: the two differ only in the link's text. F8 leaves that
  line out of the question it makes. A message made with Zulip's own
  quote-and-reply has the same first line and is drawn as a reply. The reply
  count is of replies in the same topic that are on the page, not of all
  there are. Turns itself off if the compose box is not found.
- **Code:** `app/overlay/overlay.js`: `startReply`, `replyHeader`,
  `markReply`, `renderReplyCounts`.
- **Checked by:** `extension/test-votes.mjs` (the button and the toolbar).
  Run by hand, not by the pull-request checks.
- **Since:** 0.3.0.

### F3 · Threads and nested topics

- **Does:** "Thread" in a message's ⋯ menu asks for a name and opens Zulip's
  compose box on a new topic "Parent / Name", its first line a mention of
  the message's author and a link back to the message. The person writes and
  sends. The message then shows its threads under its text, each with its
  first words and "Open thread →". In the left sidebar a topic "A / B" is
  folded under the topic "A" as a tree of any depth, each branch with a mark
  to fold it; a folded branch shows the unread count of what it hides.
- **Where:** Desktop app and extension. Channel messages only.
- **Switch:** `threads`, "Threads and nested topics". Off hides the button
  and the thread cards and draws the sidebar's list as Zulip does.
- **Data:** Nothing leaves Zulip. A thread is an ordinary topic whose name
  and first message carry the link. Reads from Zulip the channel's topics
  and the first message of each sub-topic. Keeps which branches are folded
  in the browser's storage (`zo-folded`).
- **Meets:** The sidebar's topic list, with F1. Zulip's compose box and its
  new-conversation button, with F2 and F7; starting a thread from another
  view first goes to the message's channel. The first line of a message,
  with F2. The ⋯ menu, with F4, F7 and F8. Every topic named "A / B" is
  folded under "A", whether or not it was started as a thread. A thread's
  whole name must fit Zulip's 60 characters. Turns itself off if the compose
  box or the sidebar's list changes.
- **Code:** `app/overlay/overlay.js`: `askThreadName`, `startThread`,
  `findThreads`, `renderThreads`, `registerThread`, `nestTopics`.
- **Checked by:** Nothing automated.
- **Since:** 0.3.0.

### F4 · One-click reactions

- **Does:** Six emoji in each message's ⋯ menu. A click adds that reaction
  to the message as the person, a second click takes it away. Which six is
  chosen in the overlay's settings, from eighteen.
- **Where:** Desktop app and extension. Channel messages only.
- **Switch:** `reactions`, "One-click reactions". Off takes the six out of
  the menu.
- **Data:** Nothing leaves Zulip. They are ordinary Zulip reactions, added
  and removed with the page's own session. The six are kept with the
  settings (`zo-settings`).
- **Meets:** The ⋯ menu, with F3, F7 and F8, which opens on a click and
  never on hover. The same six emoji are what F5 offers for a passage, so
  changing them changes both. Zulip's own event redraws the reaction.
  Turns itself off if Zulip's request token is not found.
- **Code:** `app/overlay/overlay.js`: `toggleReaction`, `emojiButtons`,
  `markReacted`, `fillQuick`.
- **Checked by:** Nothing automated.
- **Since:** 0.3.0.

### F5 · Inline reactions

- **Does:** Selecting words in a message shows a small bar of the six emoji
  above the selection. A click marks the passage with that emoji for
  everyone who has the overlay; pointing at it shows who reacted, and a
  click on a reaction of one's own takes it back.
- **Where:** Desktop app and extension. Public channels only, and private
  channels the service names.
- **Switch:** `inline`, "Inline reactions". Off hides the marks and the bar.
  The overlay still asks the service for the inline reactions of what is on
  screen.
- **Data:** Sends to the overlay service: the message's id, where the
  passage starts and ends in the message's text, a short digest of the
  passage and the emoji; and, to show them, the ids of the public-channel
  messages on screen. The passage's words are never sent. Other people with
  the overlay see who reacted. Reads people's names from Zulip.
- **Meets:** The text of a message: it wraps the passage in a mark, so
  anything else that reads a message's text from the page must skip what
  carries `data-zo`. A reaction whose passage was edited away is not shown.
  Takes its emoji from F4's six. Needs F0's sign-in and comes with F1's
  request for scores.
- **Code:** `app/overlay/overlay.js`: `selectedPassage`, `showSelectionBar`,
  `putInline`, `renderInline`, `textNodes`, `digest`.
- **Checked by:** Nothing automated.
- **Since:** 0.3.0.

### F6 · Time gaps and tinted AI blocks

- **Does:** Between two messages of a topic that are more than 30 minutes
  apart stands a divider that says how much later the second came; the
  number of minutes is a setting. A spoiler block whose heading begins with
  ⚫, 🔴, 🟡 or 🟢, Iliad's marks for AI-written text, is tinted in that
  colour.
- **Where:** Desktop app and extension. Dividers in channel topics only;
  tinted blocks wherever Zulip draws a spoiler block, direct messages too.
- **Switch:** Two: `gaps`, "Time-gap dividers", and `ai`, "Tinted AI
  blocks".
- **Data:** Nothing is sent or kept beyond the threshold in the settings.
  The dividers use the messages' times, read from Zulip.
- **Meets:** The times come with the request F1, F2, F3 and F7 also live
  on. No divider is drawn where Zulip draws its own for a new day. F7
  writes the spoiler blocks this tints; one typed by hand is tinted too.
- **Code:** `app/overlay/overlay.js`: `markGaps`, `describeGap`, `tint`.
- **Checked by:** Nothing automated.
- **Since:** 0.3.0.

### F7 · Ask Muse

- **Does:** A robot button among the compose box's buttons opens a panel
  inside the compose box. A question typed there is answered by Muse,
  Iliad's assistant, to the asker alone. "Insert into draft" adds the answer
  to the end of the draft as a spoiler block headed "Muse, via" and the
  asker's name, after the mark the asker chose for it: 🔴 unread, 🟡 read
  but not verified, or 🟢 endorsed. Sending is the person's own act. On Muse's replies, "Ask Muse to edit" in the ⋯ menu
  takes an instruction, and Muse changes that reply or says why not. It
  edits only its replies to the person asking.
- **Where:** Desktop app and extension, in channel topics, public or
  private; never in direct messages. The button is dimmed until the draft
  has a topic. Shown only where Muse's service accepts the person's sign-in.
- **Switch:** `muse`, "Ask Muse while drafting, and edits of Muse's
  replies". Nothing goes to Muse until "Ask" is pressed or an edit is asked
  for. At start the overlay asks Muse's service once whether it knows the
  person, whatever the switch says.
- **Data:** Sends to Muse's service (`mcp.iliad.ac/muse/compose`): the
  overlay service's token, the question, the draft as it stands, the
  channel's id and the topic, and the id of the selected message if the box
  is ticked. Muse then reads that topic itself with the asker's access, and
  passes the question, the draft and what it read to the model provider it
  uses. For an edit: the message's id and the instruction. The overlay never
  posts a message. `PRIVACY.md` says how long Muse keeps what.
- **Meets:** Needs F0's sign-in, because Muse takes the overlay service's
  token: with the service down or refusing, there is no Ask Muse. Zulip's
  compose box, with F2 and F3: Zulip closes the box on any click outside
  it, so the button and the panel are inside it. F6 tints the block it
  inserts. F8 has it phrase questions, and stops doing so when this switch
  is off. Which messages are Muse's is known from the request F1 shares.
- **Code:** `app/overlay/overlay.js` from "F7: Muse" (`startMuse`,
  `placeMuse`, `musePanel`, `museBlock`, `askMuseEdit`);
  `app/main/index.ts`, `overlay-request` with `to: "muse"`;
  `extension/background.js`.
- **Checked by:** `extension/test-muse.mjs`, against a stand-in page and a
  stand-in Muse. Run by hand, not by the pull-request checks.
- **Since:** 0.3.5; in its present place in the compose box since 0.3.6.

### F8 · Central Command topic from a message

- **Does:** "→ Central Command topic" in a message's ⋯ menu switches to the SRI
  side and shows the dialog "Topic from a Zulip message", with a topic to
  look over: title and statement in the message's own words, who posted
  it, and a link back. "What it becomes" says which of two: a topic (S2)
  with the message's thread as its own, or only a relevant thread of the
  project chosen (S5), listed there under the title given, with no topic
  made. The dialog asks "In which project". Nothing is added until "Add
  topic". Where Muse answers, it is
  asked to phrase the message as a question; its wording arrives a minute
  or two later and replaces only the fields the person has not changed.
- **Where:** Desktop app only. Channel messages only.
- **Switch:** `sri`, "Central Command: a topic or project from Zulip". With
  `muse` off the message is still handed over, and Muse is not asked.
- **Data:** Reads the message from Zulip and hands its text, its author's
  name and its link to the app's SRI side on the same computer. If Muse is
  asked: the channel's id, the topic, the message's id and a fixed request
  go to Muse's service, as in F7.
- **Meets:** F7 for the wording, with F7's switch and F7's need of F0's
  sign-in. S2, whose dialog it fills: a topic made here has the message's
  thread, so no thread is opened for it. S5, on whose list of relevant
  threads a thread that is only linked goes; that needs a project to be
  chosen in the dialog. A1, because it brings the SRI side to the front.
  The ⋯ menu, with F3, F4 and F7. It leaves out the first line that F2 and
  F3 put in a message. The app takes a message only from a Zulip page of
  the overlay's organization.
- **Code:** `app/overlay/overlay.js` from "F8: SRI question"
  (`startSriQuestion`, `sriWording`); `app/renderer/js/preload.ts`
  (`sriQuestion`); `app/main/sri.ts`, `sri-question-from-post`;
  `app/renderer/js/pages/sri.ts` (the dialog; `project-link` for a thread
  that is only linked).
- **Checked by:** `extension/test-sri.mjs`, against a stand-in page, app and
  Muse, run by hand, the button's words among what it checks; the dialog,
  with the choice of what the message becomes, in `tests/sri-ui.test.mjs`,
  run by the pull-request checks.
- **Since:** 0.3.5.

### F9 · Central Command project from a channel

- **Does:** Zulip's own menu of a channel (the ⋮ beside the channel in the
  left sidebar) has one more line, "→ Central Command project". It
  switches to the SRI side and shows a dialog with a project to look over:
  the channel's name and description, the channel itself chosen in the
  list of channels, and a topic for each of the channel's conversations,
  the one last written in first, up to sixty of them, each with that
  conversation as its thread. One named "Meetings" is left out, since
  that is where the project's meetings are posted. A topic that is no
  topic of the project is taken out with its ×, and its words can be
  changed; a line under them says how many there are, that the channel
  has none yet, or that Zulip could not be asked, in which case topics
  are added by hand. Nothing
  is made until "Create"; the project is then linked to the channel and
  the people in the channel who are known to SRI are put in it. The
  dialog says how many people that is, and that each of them is given the
  project and gets the direct messages it sends by itself; with more than
  40 of them it makes nothing until a box saying that all of them are
  meant is ticked. Like the
  dialog of any new project (S5), it also takes more people by name and
  more topics, and
  has a box, ticked at first, that goes on to plan the project's sprint
  meetings (S10). A channel that a project is linked to already leads to
  that project instead.
- **Where:** Desktop app only. The left sidebar's channel menu.
- **Switch:** `sri`, the switch of F8.
- **Data:** Reads from Zulip the channel's name and description and who is
  in it, and hands them with a link to the channel to the app's SRI side on
  the same computer. When the dialog opens, SRI asks Zulip, with the
  person's own session, what the channel's conversations are called (the
  300 last written in at most); the names are in the dialog only, and
  what is kept, once "Create" is pressed, is each topic with its words
  and the link to its conversation, with the project (S11). Nothing else
  is sent anywhere.
- **Meets:** Zulip's menu of a channel, which Zulip draws afresh each time
  it opens: the line is added to it then, marked as the overlay's own
  (`data-zo`), and closes the menu as Zulip's own lines do. If Zulip
  changes how that menu is built, the line is simply not there. S5, whose
  dialog it fills, and S9, whose people it names by Zulip number. S2,
  whose topics it makes: each has its conversation as its thread, so no
  thread is opened for it. The channel's conversations are asked for in
  the Zulip page of the organization, by a script of SRI's own; signed
  out there, the dialog has no topics and says so. S10,
  whose sprint planner comes up after "Create" unless its box is unticked.
  A1, because it brings the SRI side to the front. The app takes a channel
  only from a Zulip page of the overlay's organization.
- **Code:** `app/overlay/overlay.js` from "F9: SRI project"
  (`addSriProjectItem`, `startSriProject`); `app/renderer/js/preload.ts`
  (`sriProject`); `app/main/sri.ts`, `sri-project-from-channel`;
  `app/renderer/js/pages/sri.ts` (`draftProject`, `projectDialog`);
  `app/renderer/js/pages/sri-zulip.ts` (`zulipTopics`).
- **Checked by:** `extension/test-sri.mjs`, against a stand-in page and
  app, run by hand; the dialog, with the channel chosen and a topic for
  each of its conversations, in `tests/sri-ui.test.mjs`, run by the
  pull-request checks, with a stand-in Zulip. Tried by hand in the app
  against the real organization. A project made of a channel was tried
  against Zulip itself in a test channel, with the dialog given up so
  that nothing was made.
- **Since:** 0.4.0.

## The desktop app around it

### A1 · Zulip and SRI in one window

- **Does:** A bar across the top of the window switches between **Zulip**,
  the app as it was, and **Central Command**, the research workspace (S1 to
  S17), which this register and the code call SRI, as it was named before.
  The same bar counts down to the nearest event and shows the sprint (S6).
- **Where:** Desktop app.
- **Switch:** None. The bar is always there.
- **Data:** Nothing of its own.
- **Meets:** SRI is drawn over the Zulip side, which stays loaded
  underneath and takes no keys or clicks meanwhile. S6 fills the bar's
  right side. F8 and F9 bring the SRI side to the front; a link to a Zulip
  conversation in SRI brings the Zulip side to the front and loads the
  conversation in the organization's tab.
- **Code:** `app/renderer/js/pages/sri.ts`, `mountSri`;
  `app/renderer/js/main.ts`, `openThread`; `app/renderer/css/sri.css`.
- **Checked by:** `tests/sri-ui.test.mjs`, run by the pull-request checks.
- **Since:** 0.3.5.

### A2 · Self-update

- **Does:** At start, and from the menu, the app looks for a newer release
  of this fork on GitHub and installs it: on Windows and for a Linux
  AppImage with the stock updater, on macOS with an updater of its own that
  downloads the new version, checks it and asks before swapping it in. Any
  other Linux copy cannot update itself and says where the downloads are.
- **Where:** Desktop app. The extension is updated by the browser (X1).
- **Switch:** Zulip's own setting for automatic updates, under the app's
  General settings.
- **Data:** Fetches the release's files from
  `github.com/iliad-team/zulip-overlay-desktop`. Sends nothing about the
  person. Never asks Zulip's own update servers.
- **Meets:** Whoever can publish a release there updates every installed
  copy; that is all the trust there is. A macOS copy run from the disk
  image, or from a folder the person cannot write to, does not update;
  there F0's notice of a newer version is what is left.
- **Code:** `app/main/autoupdater.ts`, `app/main/mac-updater.ts`,
  `app/common/overlay-config.ts`, `publish` in `package.json`;
  `tools/overlay-mac-manifest.mjs`.
- **Checked by:** The workflow "Overlay macOS update test", started by hand
  before a release that changes the macOS updater. Windows and Linux:
  nothing automated.
- **Since:** 0.3.1 on Windows and for the Linux AppImage; 0.3.2 on macOS.

### A3 · What the fork takes out of Zulip's app

- **Does:** The app is named Iliad Overlay and has its own icon. Zulip's
  crash reporting is not started, so no report of a crash goes to Zulip. To
  Zulip's servers the app names itself as the Zulip desktop release it is
  built on (5.14.2), because a server turns away desktop apps it takes to
  be too old.
- **Where:** Desktop app.
- **Switch:** None.
- **Data:** Sends less than the stock app: no crash reports. The address
  they went to is in `app/main/sentry.ts`, which nothing calls any more. The
  window's code still loads the reporting library, without an address to
  send to.
- **Meets:** The version given to Zulip's servers has to be raised by hand
  when a newer Zulip release is merged in (`upstreamVersion`), or servers
  may one day refuse the app. Everything else of the stock app (several
  organizations, notifications, the tray, spell check) is unchanged.
- **Code:** `app/main/index.ts`, `app/common/overlay-config.ts`,
  `package.json`.
- **Checked by:** Nothing automated. That no report leaves the app follows
  from the code and has not been measured on a running copy.
- **Since:** 0.3.0.

### A4 · Test builds

- **Does:** A copy of the app made to try a branch with real people before
  it is released. It is installed under its own name, "Iliad Overlay
  Test", beside a released copy and with its own settings, sign-in and SRI
  library; it talks to the test copy of the overlay service; and it never
  updates itself to a release. Nothing in the bar across the top of the
  window says that it is a test build. The one line under SRI's column of
  panels, which says where projects are kept, reads there "Projects are
  kept on the test copy of Iliad's server", where a release reads
  "Projects are kept on Iliad's server". A test build made to follow the test builds updates itself to
  newer test builds, as a release does to newer releases; any other does
  not update at all.
- **Where:** Desktop app only, and only in a build that the workflow
  "Overlay build" made when started by hand with "test" ticked. Its
  installers are that run's artifacts, not a release.
- **Switch:** None in the app. A build either is a test build or is not.
- **Data:** Everything the overlay and the SRI side send to the overlay
  service (F0, F1, F5, S11) goes to the test copy,
  `https://mcp.iliad.ac/overlay-test`, which has its own database, is not
  backed up and may be emptied. A test build signs in to it as to the real
  service, by a code sent to the bot. Nothing of a test build goes to the
  real service.
- **Meets:** A2: its updaters, which in a test build that follows the
  test builds look at the pre-release "Test builds" instead of the latest
  release, and in any other test build do nothing ("Check for updates"
  says so). The two places never meet: a release looks at the latest
  release, which is never a pre-release, and a test build's address is
  written into it when it is built. Whichever branch published a test
  build last is what every following test build becomes. The mark is a
  file among the app's resources that a release's build cannot have. F0 and everything that
  uses its sign-in, which here is to the test copy. F7: Muse's service
  does not know the test copy's sign-ins, so Ask Muse does not work in a
  test build, and "Draft the follow-up" (S16) says so there. S11, whose
  line under the column of panels is the one that names the test copy;
  it shows on the SRI side only, so on the Zulip side a test build looks
  like a release. A copy of the app pointed at another service
  (`ZULIP_OVERLAY_SERVICE`) names that service's host in the same line. S3:
  the Google sign-in under `~/.config/sri` and the meetings under
  `~/.local/share/sri` are shared with a released copy on the same
  computer, since they are not under the app's own name.
- **Code:** `app/common/overlay-config.ts` (`overlayTestBuild`,
  `overlayServiceUrl`, `overlayTestServiceUrl`); `app/main/autoupdater.ts`;
  `app/renderer/js/pages/sri.ts` (`keptWhere`);
  `tools/overlay-test-build.mjs`; `.github/workflows/overlay-build.yml`.
- **Checked by:** `tests/sri-ui.test.mjs`, run by the pull-request
  checks, checks that the bar has no label and what the line under the
  column of panels reads for the real service; what it reads in a test
  build is not checked. Tried by hand from source with a mark file,
  against the test copy, and packaged for Linux, both from when a test
  build still had its label. A test build updating itself has not been
  watched on any system.
- **Since:** Never in a release, by its nature.

## The SRI workspace

The second side of the desktop app's window: a research workspace kept on
this computer, for whoever is signed in to Zulip (S12). It sends nothing to the overlay
service, except for the projects, which are kept there for the people in
them (S11) with the artifacts that are in them, files included (S4), and
what a person lets their agents see (S14); what it reads from
Zulip and sends to Zulip and to Google is said under S2, S3, S5, S9, S10 and S15 to S17. `development.md`, "SRI workspace", describes each part at length;
the entries here say what each is, what it keeps and sends, and what it
meets. None of them has a switch.

### S1 · Overview and command line

- **Does:** SRI's start page, in three parts. "Your to-dos": the open
  to-dos of the person's projects that are theirs or nobody's yet, ticked
  off where they stand, each with its project and the meeting it came out
  of; under them one line of what else waits (meetings to look at,
  artifacts to mark, topics not sent, the Google sign-in). "Upcoming
  meetings": the planned meetings and events ahead, a meeting with who
  leads it, its agenda (each topic with what the meeting is to bring on
  it) and what is to be read beforehand; "Plan a (recurring) meeting"
  beside the heading plans one. "Projects": for each project, in its
  colour, its next meeting, how its topics stand and its first open
  to-dos. Above every SRI page a command line (Cmd/Ctrl+K) searches
  everything in the library and runs commands; words that match nothing
  can be added as a topic or made a project. The column of panels on the
  left names six places: Overview, Meetings, Projects, Topics, Artifacts,
  Agents.
- **Where:** Desktop app, SRI side.
- **Switch:** None.
- **Data:** Reads the library and the count of meetings waiting. Keeps and
  sends nothing of its own.
- **Meets:** Shows what S2 to S6 and S10 hold, so a new kind of thing in
  SRI has to be added here to be found and counted. A to-do ticked here
  is the project's (S5), and in a project kept on the service (S11)
  everyone's. A topic added from the command line goes where the open page
  would put it: into the project whose page is open, or the one project
  the Topics page is narrowed to, and otherwise into none; in a project
  it has its thread opened like any other (S2).
- **Code:** `app/renderer/js/pages/sri.ts`, `sri-views.ts`.
- **Checked by:** `tests/sri-ui.test.mjs`, run by the pull-request checks.
- **Since:** 0.3.5.

### S2 · Topics

- **Does:** A list of topics, which were called questions before and
  still are in the code and the data: each with a title, a statement, who
  asked and its Zulip threads, and a page of its own with its answers. A
  topic is a conversation in Zulip. One added in a project that has a
  Zulip channel, naming no thread, has a conversation opened for it in
  that channel by the app, named after it, and keeps the link; one made
  from a Zulip message (F8) has that message's thread. A topic's thread
  is also chosen by finding it: the dialog that changes a topic has,
  under the box of its threads, two lists, the person's Zulip channels
  under the folders Zulip has them in and then the conversations of the
  channel chosen, the one last written in first; the conversation chosen
  is added to the box as a link, so that none has to be pasted. A topic
  can be made with no thread: each topic of the New project dialog (S5)
  says whether a Zulip thread is created for it, which is ticked at
  first, or is linked to a conversation found in the same two lists. A
  topic that has
  no thread (its project had no channel then, no Zulip tab was signed
  in, or it was made to have none) has a button on its own page that
  opens one. A topic is open,
  then sent, then answered. "Bundle open topics" copies the chosen topics
  as text and marks them sent. An answer has who gave it, a verdict, key
  points and optionally a file; an answer a model wrote is marked as
  unverified model output. The list is narrowed to any number of
  projects, or to the topics in no project, and to the people who work on
  them. A topic says who is working on it, as names added on its page, and
  the day it was asked; an answer the day it was given. Both days can be
  changed. A topic added from the box on the Topics page or on a
  project's page has at most 240 characters, the New project dialog (S5)
  takes no more for one of its topics, and the command line (S1) cuts a
  longer one to that; the dialog that
  makes a topic of a Zulip message (F8) and the one that changes a topic
  take up to 500, as the library does.
- **Where:** Desktop app, SRI side: the page Topics, a page for each topic,
  and a list on a project's page.
- **Switch:** None. A topic's thread is opened without anything being
  pressed but Add; it is not opened for a topic in no project, in a
  project without a Zulip channel, or while no Zulip tab of the
  organization is signed in. In the New project dialog (S5) each topic
  has a box "create a Zulip thread": unticked, none is opened for that
  topic.
- **Data:** Kept in the library on this computer, and a project's topics
  with the project on the overlay service (S11). Opening a topic's thread
  posts one message in Zulip as the person signed in there, in the
  project's channel, in a conversation named with the topic's words (the
  first 60 characters): the topic's words in bold, and under them its
  statement, or where it has none one line saying that it is a topic of
  that project, opened in Central Command, and by whom. The link to the
  conversation is kept on the topic. Where Zulip could not be asked or
  refused, nothing is posted, nothing is said, and the app does not try
  again later. Finding a thread reads from Zulip, with the person's own
  session, what their channels are called (S5) and, once a channel is
  chosen, what its conversations are called, the 300 last written in at
  most; the names are shown in the lists and not kept, and the one
  chosen is kept as a link on the topic. Beyond that SRI itself sends
  nothing: a bundle goes to the
  clipboard, and sending it is the person's act. Who works on a topic is
  a list of names; nobody is told. A new library starts with three sample
  topics and answers, marked as examples, which name no day.
- **Meets:** F8 fills its new-topic dialog from a Zulip message, with the
  day the message was posted as the day it was asked. A link to a Zulip
  conversation opens it on the Zulip side (A1). Belongs to projects (S5):
  a topic added while the list is narrowed to one project is added in that
  project. The names offered for who works on it are those S9 knows and
  who was in the meetings of S3. Its page says when the next meeting about
  it is and when the last was held, and plans one (S10); filed under
  another project or deleted, it is off the meetings it was on. A topic
  made from a message (F8) in the Zulip channel a project is linked to is
  filed under that project, unless the person chooses otherwise. The
  Zulip page of the organization for opening a thread, through Zulip's own
  interface with the page's request token, as S10 posts. The message
  begins with words in bold, so F2 and F3 do not take it for a reply or a
  thread; the conversation is named with the topic's words as they are,
  so one with " / " in them is nested by F3. The topics of the New
  project dialog (S5) whose box is ticked get their threads the same way:
  at once where the project has its channel, once the channel is made
  where one is to be made, and not at all in a project without a
  channel. One that is linked to a conversation there, and each topic of
  a project made of a channel (F9), has that conversation and gets no
  other. The two lists need a Zulip tab of the organization signed in:
  without one there is no channel to choose, or the second list says
  that Zulip could not be asked, and a link is pasted as before. The
  sprint planner (S10) opens no topics any more. A topic that arrives from the service (S11), added by
  someone else's app or by an agent's tool (S13), gets no thread from this
  app; one an agent has this app add (S14) does. An answer's file is the
  answer's own and is not an artifact (S4): it goes when the answer does.
- **Code:** `app/renderer/js/pages/sri.ts` (`topicThread`, `questionDialog`,
  `pickChannel`, and `apply`, whose second argument says whether a change
  brings its thread with it), `sri-views.ts` (`threadPick`);
  `app/renderer/js/pages/sri-zulip.ts` (`zulipPost`, `zulipTopics`);
  `app/main/sri-store.ts`; `app/common/sri.ts`; `app/main/sri-samples.ts`.
- **Checked by:** `tests/sri-store.test.mjs` (topics and answers in the
  library), `tests/sri-share.test.mjs` (what of them reaches the others)
  and `tests/sri-ui.test.mjs` (the Topics page, a topic's page and the
  dialogs, a topic's thread being opened with a stand-in Zulip, or
  not, a thread found by its channel, and a topic made with no thread),
  run by the pull-request checks. A topic's thread was opened once
  by hand against the real organization, with a test account in a test
  channel. The thread finder was tried against Zulip itself in a test
  channel.
- **Since:** 0.3.5.

### S3 · Meetings

- **Does:** Fetches the transcripts of the person's Google Meet meetings,
  has a model write notes and a brief from each, and takes them through
  review. The person says whether a meeting was a research meeting; for one
  that was, passages are censored and only an approved version can be
  saved, to the person's own Google Drive or to Artifacts (S4). Notes and
  brief are typed into where they are read. Meetings can be searched, and
  each side of a meeting downloaded as a file. A notification says when a
  new meeting is ready. The same page lists above them what is ahead, the
  planned meetings (S10) and the events (S6) in the order they come, with
  the sprint, and below them what is past. When Google refuses a
  request, the app says why as far as Google does: "Google refused the
  request for" what it was, with the number of the answer and Google's
  one word for its reason, and after it what that means in plain words
  where the app knows (the Calendar is not switched on for the Google
  client this copy of the app carries; only whoever organises an event
  can change it; too many requests just now; Google's limit for today is
  used up). A request refused because the sign-in lacks a permission
  says that a box was left unticked on Google's page and what to press.
- **Where:** Desktop app, SRI side. Fetches nothing until the person has
  signed in to Google, with the one button on the Meetings page (while
  Google's page is waited for, it can be opened again, its link copied or
  the waiting given up), and
  writes no notes until Codex is installed and signed in
  (`development.md`, "Setting up meetings"). Someone whose sign-in to
  Google is from before the app asked for the calendar is told so on the
  Meetings page and given "Allow the calendar too": Google asks once
  more, with the calendar included, and the person stays signed in. So
  is someone who left the calendar's box unticked on Google's page, on
  which each permission can be unticked: the permissions the app keeps
  with a sign-in are those Google says it granted, and not those that
  were asked for. Where Google refuses a request to the calendar for want of that permission, the app takes the calendar out of what it keeps of the sign-in, so that the Meetings page offers "Allow the calendar too" from then on; the line there says that the sign-in does not include the calendar, whether it is from before the calendar was asked for or the box was left unticked.
- **Switch:** None in the app. Without a connected Google account nothing
  is fetched, and without Codex signed in nothing is written.
- **Data:** This is one of the parts of SRI that send something. From
  Google it reads Meet's conference records and transcripts and the names
  of the transcript files, with the person's own sign-in, every two minutes
  while the app is open; meetings from before Google was connected are not
  fetched. The sign-in also asks for the events of the person's calendars,
  which this feature does not use: S10 does; whether the sign-in kept on
  this computer includes them is read from it without asking Google. Of
  what Google answers to a request it refuses, the app reads the one
  word that names the reason, and only where it is a word (letters,
  digits, ".", "_" and "-"); it is shown to the person in the refusal,
  and nothing else of Google's answer is shown, kept or sent anywhere.
  Each new transcript is given to the `codex` command installed on
  the computer, signed in as the person, which sends it to a model at
  OpenAI;
  that happens unasked for every new transcript, research meeting or not.
  It writes to Google Drive only when the person saves approved notes
  there. Kept on this computer: meetings under `~/.local/share/sri/meetings`
  and the Google sign-in under `~/.config/sri`, readable by this user only.
- **Meets:** Saves notes into S4 as a self-made artifact. S1 counts the
  meetings waiting. Its page lists the meetings planned (S10) above those
  held, and S10 uses its Google sign-in, so a refusal of a calendar
  request reads as said here, on a planned meeting's page and after the
  sprint planner's invitations too. A meeting held with a transcript
  and a meeting planned in S10 know nothing of each other yet, even when
  they are the same meeting. Runs in the app's main process, so it fetches and
  prepares while the Zulip side is in front. Codex runs with a read-only
  sandbox and no tools, and gets the transcript and nothing else.
- **Code:** `app/main/sri-meetings.ts`, `sri-meetings-google.ts`
  (`calendarGranted` for the calendar; `call` for what a refusal says;
  `withoutScope`),
  `sri-meetings-prepare.ts`, `sri-meetings-text.ts`; `app/main/sri.ts`;
  the pages in `app/renderer/js/pages/sri.ts` and `sri-views.ts`.
- **Checked by:** `tests/sri-meetings.test.mjs` and `tests/sri-ui.test.mjs`,
  run by the pull-request checks, with a stand-in Google and model.
  Whether a sign-in includes the calendar is checked in the first, and
  that the page then offers to add it in the second; what a refusal
  says, the permissions kept after a sign-in and the calendar taken out
  of them after a refusal are in the first as well. The consent itself
  was not tried against Google.
- **Since:** 0.3.5.

### S4 · Artifacts

- **Does:** Holds papers, notes, data and figures, uploaded or dropped on
  the page. The page lists them by project, each project a section under
  its name and colour, and last those in no project; inside a project by
  the planned meeting an artifact is to be read before (S10), then those
  of no meeting. Each says whether it is self-made or context kept for
  reference, or asks which, and who added it, by name. Each has a page
  with its name, a description, its project and tags. A PDF, an image or
  plain text opens inside the app; other kinds open in their default app.
  An artifact that is in a project is shared with the people of that
  project: each of them has it in their own Artifacts, under that
  project, and opens it as they open their own. Its file is kept on
  Iliad's server and comes to a person's computer when they first open
  it; until then its row says "on the server". What is said of it (its
  name, description, tags, kind and who added it) is the same for
  everyone in the project, and anyone in the project but an observer
  (S5) changes it. An artifact is filed under one project and can be
  shared in more: its page has "Also shared in", with each further
  project, a × that takes it out of that one, and "Share in another
  project…"; its row then says "also in" and their names. Putting an
  artifact on a meeting to be read (S10) makes it an artifact of that
  meeting's project. Taken out of a project, or deleted, it is gone for
  the others in that project; whoever added it keeps it when someone
  else takes it out, filed under the next project it is shared in or
  under none. An artifact in no project is on this computer alone. A
  file larger than the service takes (50 MB now) stays on the computer
  it was added on and its row says "too large to share": the others see
  it listed and are told, when they open it, that its file is not on the
  server.
- **Where:** Desktop app, SRI side: the page Artifacts, a page for each
  artifact, and the list on a project's page, which holds and counts
  every artifact shared in the project, not only those filed under it.
- **Switch:** None. An artifact is shared by being in a project and
  unshared by being taken out of it; nothing is ticked for each, and
  nothing asks before a file is sent. Where the overlay service keeps
  no files (its `/health` says whether it does, as `files`), or a
  project is not on the service yet, no file is sent and nobody else can
  open one.
- **Data:** SRI keeps its own copy of each file in the library on this
  computer, and with it the name of whoever added it (an artifact from
  before this was kept names nobody). For an artifact in a project that
  is on the service (S11), two things leave the computer, by themselves
  and at the next bringing up to date, also for an artifact that was
  filed under a project before files were shared. What is said of it
  goes with the project's documents: its name, file name, size, tags,
  kind, description, who added it, a SHA-256 of its bytes and when it
  was added. Its file is sent to the overlay service and kept there with
  the project, under the artifact's id, for everyone in the project; the
  service's administrators can read it, and the files are in a directory
  beside the service's database that is not part of its daily copy.
  Files go from whichever computer has one the service lacks, at most
  four files or 60 MB at each bringing up to date. The same bytes are
  not sent twice where the service can help it: a file that is there
  under that artifact with the same SHA-256 is left alone, and before a
  file's bytes are sent the service is asked to copy them, by their
  SHA-256, from another project the person is in. A file someone else
  shared is fetched from the service when the artifact is first opened
  on this computer, and kept in the library from then on. Taking an
  artifact out of a project, or deleting it, deletes what is said of it
  there for everyone; the others' apps drop it at their next bringing up
  to date, with their copy of the file, unless it is theirs or they have
  it in another project. The file on the service is deleted later: by
  the app of someone in the project, when it next goes through the
  project's files and the file has been there for an hour or more. An
  app goes through a project's files when what it has of that project
  changed, and otherwise every ten minutes. A
  copy that someone opened or saved in another program is not reached by
  any of this. With the first switch of S14 on, the artifacts, what is
  said about them and their files are also kept on the service for the
  person and their agents.
- **Meets:** S11, whose bringing up to date it rides: what is said of an
  artifact is one more document of the project (`paper`), brought
  together like the others when two change it at once, and the files
  follow in the same round. A project that leaves the person's computer
  (S11, S15) takes with it the artifacts that came from it, with their
  files; the person's own stay on their computer, in no project. What
  they had shared in that project stays in it for the others all the
  same, file included, until one of them takes it out: whoever wants an
  artifact gone from a project takes it out before they leave. F0: the service is asked for
  files with the token the overlay holds in the Zulip page, from the
  app's main process, so with no tab of the organization signed in
  nothing is sent or fetched, and opening an artifact whose file is
  still on the server says so. S5, whose projects the page is laid out
  by: deleting a project takes its artifacts out of it, and an observer
  of a project neither adds an artifact to it, changes one in it, nor
  takes one out. S10, whose meetings the page is laid out by inside a
  project: an artifact to be read before two meetings stands under both;
  one taken out of a project is off the reading of that project's
  meetings, except where its file is in Zulip already, when its name
  and that link stay. Posting a meeting still uploads what is to be
  read to Zulip (S10), which is a second place the file then is. S14
  keeps files on the service by the same addresses, with the library's
  own place; an artifact an agent files under a project is shared with
  that project like any other. A file is shown in a web view that
  shares nothing with the Zulip side, neither cookies nor sign-in. S3
  saves approved notes here, in no project. S17 lists memos and charters
  at the foot of the page. S7 finds words in an opened file, except in a
  PDF. An answer's file (S2) is not an artifact and is not shared.
- **Code:** `app/main/sri-files.ts` (`sendProjectFiles`,
  `fetchPaperFile`, `filesAsk`); `app/main/sri-store.ts` (`paper-share`,
  `notePaper`, `fileHash`); `app/main/sri.ts` (`sri-import`, `sri-open`,
  `sri-view`, `sri-project-files`, `sri-paper-fetch`);
  `app/common/sri.ts` (`by`, `shares`, `sha256`, `here` and `origin` of a
  paper, `paperProjects`); `app/common/sri-share.ts` (`sharedDocs`,
  `applyDocs`, `unshare`); `app/renderer/js/pages/sri.ts` (`sendFiles`,
  `haveFile`), `sri-views.ts` (`papersPanel`, `paperShareTags`,
  `artifactPanel`).
- **Checked by:** `tests/sri-store.test.mjs` (the files, who added one,
  an artifact shared in a further project and taken out again),
  `tests/sri-share.test.mjs` (what is said of a shared artifact reaching
  the others and leaving them again), `tests/sri-files.test.mjs` (files
  sent, copied by their hash and fetched, and the limits, with a
  stand-in for the service) and `tests/sri-ui.test.mjs` (the page laid
  out by project, the tags on a row, an artifact's page with "Also
  shared in", the reader, a file fetched on opening), run by the
  pull-request checks. File sharing was tried once in the running app
  with two test accounts against a copy of the service started for it:
  one upload, the other person's app fetched the file on opening it with
  the same bytes, a second project got it by its hash without a second
  upload.
- **Since:** 0.3.5.

### S5 · Projects

- **Does:** A project groups topics, planned meetings, to-dos, notes,
  artifacts and links. A to-do, which was called a next step before and
  still is in the code, says whose it is to do, the day it is to be done
  by, the meeting it came out of if any, and where it stands: open, done,
  at risk or renegotiated. It is added on the project's page with its
  words, whose it is, which has to be said and is chosen among the
  project's people, and its day, filled in with the day of the project's
  next meeting and changed at will: the words before the day read "by
  the next meeting," while it is that day and "by" once another is
  typed. Renegotiating one asks for its new
  words and day and keeps the old ones; every change of where it stands
  is kept with who made it, when (shown with the day and the time of
  day), and on which meeting's page. Notes are saved as they are typed. A
  project has people, each its manager, its scientific lead, a member or
  an observer, with the Google account linked to each. Whoever makes it
  is its manager, and the New project dialog takes the others one at a
  time: a name chosen from those offered is added at once, as a pill
  with a × that takes it out again, and the box is empty for the next,
  offering those not yet chosen. A name that is typed is added with
  Enter or "+" if it is one the app knows; one that is nobody's stays in
  the box, and "Create" refuses it. The same dialog takes the project's
  topics, each typed and added with Enter or "+" as a row of its own:
  its words, which can still be changed, a × that takes it out, a box
  "create a Zulip thread", ticked at first, and "link a Zulip thread",
  which shows two lists to find a conversation by its channel (S2); a
  topic linked to a conversation has that one and none is made for it.
  A project has one manager, always, who puts people
  in and takes them out. Making another person its manager makes whoever
  was before a member; the manager is not made anything else until then:
  the page says that a project always has one manager and how to change
  who that is, and changes nothing. There is one scientific lead, and a
  manager is nothing beside that; the lead has no rights of their own. An
  observer reads a project and changes nothing in it: their app refuses
  any change of theirs to its name, notes, to-dos, links, topics,
  answers, meetings and artifacts, and says why, and the project's page
  says "You are an observer of this project: you read it, and change
  nothing in it." An observer still takes themselves out and links their own Google
  account. A project that is on Iliad's server is deleted by its manager
  alone, for everyone in it, after a question that says what goes with
  it; anyone else has "Leave", which takes them out of it and leaves it
  to the others. A to-do that is nobody's (one an agent or a proposal
  made without an owner; the page's own form asks whose it is) says
  "Unclaimed" in red until someone is chosen. A
  project that is not on Iliad's server yet (S11) is marked "Not saved
  yet" in the list. A project may name the Zulip channel it is
  discussed in, or have a private channel made for it, named
  after it, with its people in it. The channel is chosen from a list,
  in the New project dialog and in Edit project, and no link is pasted:
  "No Zulip channel", for a new project "Make a new private channel,
  named after the project", and then the person's own channels by name,
  the private ones first and the public ones after them; a channel the
  project names that is none of the person's stands in the list too.
  Making one first asks which of the
  organization's channel folders it goes into, and puts it in none unless
  one is chosen, which Zulip lists under "Other". Where Zulip has a
  channel of that name already, none is made, nobody is put in that
  channel and the project is not linked to it: the app says which channel
  it is and whether it is public, and the project is given another name
  first. A project also names
  the one conversation of its channel that its meetings are posted in
  (S10), set in the Edit project dialog, where it is found in the two
  lists, first the channel and then the conversation, or opened by the
  app. A project's page has, under its name, its people, its topics, its
  to-dos, a timeline, its meetings and its artifacts, and then its notes
  and its links. Two round buttons stand before "Edit": "!" shows and
  hides where the project is discussed and kept (its channel by name, in
  the channel's colour, the conversation its meetings are posted in, and
  the line of S11 that says whether it is on Iliad's server, with that
  line's buttons), and "?" shows and hides the lines
  that say what parts of the page are for. Both are hidden at first;
  that a project has no Zulip channel yet, with "Create one for it", and
  the line an observer reads are always shown. The timeline is the
  project's meetings that have a day, as dots on a line from the first
  to the last, each with its day and its type, today marked. One meeting is
  chosen, at first the next one, or the last where none is ahead, and
  another by pressing its dot: under the line stand its name, which
  leads to its page, when it is and its type, and the to-dos due by it,
  which are those due on its day or after the meeting before it and
  those that came out of it, "Your to-dos by then" first and then "The
  others'", each with whose it is, its day and where it stands. Beside
  the line is a month, Monday first, with "‹" and "›" for the months
  around it: a day with a meeting is a button in the project's colour
  that chooses that meeting, and today is outlined. A project with no
  meeting that has a day says so there. "Relevant
  threads and pages" on its page is a list of links that bear on it,
  each with what it is called: Zulip conversations elsewhere and pages
  such as a wiki's. A link is added by pasting it, followed by what it
  is called, or, for a Zulip conversation, by finding it in the two
  lists. A Zulip link opens on the Zulip side, any other in
  the person's browser. The Projects page lists the projects by the
  channel folder Zulip has each one's channel in: a section for each
  folder, then "Other" for channels in no folder, then "No Zulip
  channel". A project has a colour, shown wherever it is named: the
  colour Zulip shows its channel in to whoever is signed in, or without a
  channel one of its own.
- **Where:** Desktop app, SRI side.
- **Switch:** None.
- **Data:** Kept in the library on this computer, and from when it is made
  on the overlay service for the people in it: see S11 for what goes
  there, which includes what each person is in it, the meetings thread
  and the links. A manager is called an owner in the data and on the
  service. Making a channel for it asks Zulip, with the person's own
  session, to make a private channel with the project's people who have a
  Zulip account in it, in the folder chosen; Zulip tells them, as it does
  of any channel they are put in. Zulip is also asked, once a minute
  while the app runs, whichever side of it is shown, before the
  folder is chosen, and when a dialog that offers channels opens before
  they are known, for what the person's channels are called, their
  colours, the folder
  each is in, which of them are private (S17) and the organization's
  channel folders; that is kept only while the app runs. Where a
  conversation is found by its channel, and when a project is made of a
  channel (F9), Zulip is asked what that channel's conversations are
  called, the 300 last written in at most; the names are not kept
  beyond the dialog or the page and are sent nowhere, and a conversation
  that is chosen becomes a link, kept with the project or the topic.
  Changing who
  manages a project that is on the service asks the service to make the
  new person its manager and then, for each who managed it before, to
  make them a member. A link to a page
  that is not Zulip's is handed to the computer's browser when it is
  clicked, and only if it begins with https; nothing is fetched from it
  by the app.
- **Meets:** S2 and S4, whose things it groups, and S10, whose meetings
  live in it: a project is not deleted while one of its meetings is still
  in Google Calendar. The page refuses that before the service is asked,
  so that nobody is out of a project there and still has it here, and
  says to delete that meeting first, which asks whether its calendar
  event goes too (S10). S4: an artifact in a project is shared with its
  people, and a project that is deleted has its artifacts taken out of
  it. Its people are those S9 knows, or names typed by
  hand; the New project dialog takes only names the library knows. F9
  makes a project of a channel, the other way round, and F8 puts a
  message's thread on its list of links. Its channel is where S10 posts
  its meetings, where S2 opens a topic's thread, and whose people S10
  suggests. The topics of the New project dialog are S2's: one whose
  box is ticked has its thread opened as S2 says, at once in a project
  made with a channel, and in a project that has its channel made only
  after the channel is there; in a project with no channel it has none.
  The New project dialog has a box, ticked at first, that
  brings up S10's sprint planner once the project is made: after the
  channel if one is made too, which asks for its folder first, and after
  the threads of the topics that waited for it. Given up at the folder,
  no channel is made, the topics have no thread and the planner still
  comes up. The timeline shows S10's meetings and leads to their pages;
  a meeting without a day is in the list of meetings only. An observer is left out of the meetings
  the sprint planner makes (S10) and is not reminded of a weekly memo
  (S17), and the library on their computer refuses their changes to the
  project; nothing looks at who is lead. That refusal is this app's
  alone, and the tool for agents (S13) has it too, since it runs the
  same store. The overlay service takes an observer's change as it takes a
  member's, so a version of the app from before this, or a copy of the
  tool from before it was built out of the app's code, which does not
  look at it, still changes the project for an
  observer. What arrives from the service is not an observer's change,
  and is taken in as for anyone.
  Because an observer changes nothing in the project, they cannot make
  themselves something else either: someone else in it does. A project
  that had several managers before there was only one keeps them until
  one person is made its manager, who is then the only one, or until all
  but one of them are made something else: only the last manager cannot
  be. A link to a Zulip
  conversation in its notes or among its links, and the link to its
  channel, open on the Zulip side (A1). On the service (S11), who is in
  it and who manages it is the service's to say, and only people with a
  Zulip account can be; its manager deletes it there for everyone, and
  anyone else only leaves it. A project the person is no longer in on the service
  leaves their computer (S11): nothing is a project on one computer
  alone but one that is not saved yet. S15 keeps its people and its channel's the same.
  S1 lists its open to-dos. With no Zulip tab of the organization signed
  in the folders are not known, and every project with a channel stands
  under "Other"; the list of channels then offers none of the person's
  channels, only "No Zulip channel", the making of a new one and the
  channel the project names already, and the two lists find nothing. A
  dialog opened before Zulip has said what the channels are is filled in
  when it has, with what was chosen left chosen. So it does on an older Zulip without channel folders,
  where a new channel goes into none.
- **Code:** `app/renderer/js/pages/sri.ts` (`projectDialog`, `setSeat`,
  `createChannel`, `chooseFolder`, `loadColors`, `zulipChannels`,
  `pickChannel`, `refreshPickers`), `sri-views.ts`
  (`projectsPanel`, `projectPanel`, `projectTimeline`, `membersSection`,
  `stepForm`, `channelSelect`, `threadPick`, `channelName`);
  `app/renderer/js/pages/sri-zulip.ts` (`zulipCreateChannel`,
  `zulipColors`, `zulipTopics`); `app/common/sri.ts` (`sriMemberSeats`, `memberSeat`,
  `sriOneManager`);
  `app/main/sri-store.ts` (`member-role`, `member-as`, `project-meetings`,
  `project-link`, `project-unlink`, and in `act` and `importFiles` what
  an observer is refused); `app/main/sri.ts`, `sri-open-link`.
- **Checked by:** `tests/sri-store.test.mjs` (to-dos, what each person is
  in a project, the one manager, what an observer is refused and what
  not, the meetings thread and the links as the library keeps
  them), `tests/sri-share.test.mjs` (that they reach the others, and two
  changing them at once) and `tests/sri-ui.test.mjs` (the pages, the
  dialogs, the form for a to-do, the one manager as the page and the
  service see it, the line an observer reads, the mark "Not saved yet",
  the sections by channel folder, a
  channel made in the folder chosen with a stand-in Zulip, the list of
  links and a link found by its channel, the New project dialog with its
  list of channels, its people and its topics, a project's page with
  its two round buttons, its timeline and its month, and the words
  before a to-do's day), run by the pull-request checks. The folders
  offered and the
  sections were looked at once in the running app against the real
  organization; no channel was made there in a chosen folder. The
  manager rule was looked at in the running app without a service. So
  were the new-project dialog, the project page with its timeline and
  month, and a to-do's words. A project made of a channel and the thread
  finder were tried against Zulip itself in a test channel, with the
  dialog given up so that nothing was made.
- **Since:** 0.3.5.

### S6 · Events and the sprint

- **Does:** Events are listed with the planned meetings on the Meetings
  page (S3), nearest first, each event with a page of its own, and the
  sprint as a line with the events marked on it. The bar across the top of
  the window counts down to the nearest event and to the end of the
  sprint, in days and in weeks; the × hides an event's notice. There is a
  sprint a month: unless one was set that is not over yet, the sprint is
  the calendar month.
- **Where:** Desktop app. The countdown shows on the Zulip side too.
- **Switch:** None. A new library has no event, and the bar then counts
  down to the end of the month alone.
- **Data:** Kept in the library on this computer. Nothing is sent, and
  nothing is read from a calendar: events are typed in.
- **Meets:** A1's bar, the one place where SRI shows while Zulip is in
  front. S1 and S3 list what is coming up. The bar does not count down to
  planned meetings (S10).
- **Code:** `app/renderer/js/pages/sri.ts` (`mountSri`), `sri-views.ts`;
  `app/main/sri-store.ts`; `app/common/sri.ts`.
- **Checked by:** `tests/sri-store.test.mjs` and `tests/sri-ui.test.mjs`,
  run by the pull-request checks.
- **Since:** 0.3.5.

### S7 · Finding words on an SRI page

- **Does:** Cmd/Ctrl+F shows a small bar that finds words on the SRI page
  that is open and goes from match to match.
- **Where:** Desktop app, SRI side. Not in a PDF, and the bar says so.
- **Switch:** None.
- **Data:** None.
- **Meets:** It takes Cmd/Ctrl+F and Cmd/Ctrl+G only while the SRI side is
  in front; on the Zulip side the keys are Zulip's. Matches are highlights
  laid over the page and never change it, so notes being typed into (S3)
  are saved unchanged. In an opened artifact (S4) the finding is done by
  the artifact's own page.
- **Code:** `app/renderer/js/pages/sri-find.ts`; `app/main/sri.ts`
  (`sri-reader-find`).
- **Checked by:** `tests/sri-ui.test.mjs`, run by the pull-request checks.
- **Since:** 0.3.5.

### S8 · Command panel style

- **Does:** The command "Command panel style" of the command line (S1)
  switches SRI to a starship-console look and back. It changes colours,
  shapes and type only.
- **Where:** Desktop app, SRI side.
- **Switch:** The command itself.
- **Data:** The choice is remembered on this computer.
- **Meets:** Every SRI page has to be legible in both looks. In this look
  a model's answer (S2) is marked with a dashed line instead of its colour.
- **Code:** The last section of `app/renderer/css/sri.css`;
  `app/renderer/js/pages/sri.ts`.
- **Checked by:** Nothing automated.
- **Since:** 0.3.5.

### S9 · People from Zulip

- **Does:** SRI knows the organization's people, so that someone is chosen
  by name wherever a person is added: to a project, to a planned meeting,
  to a topic, to a to-do. It also knows which of them is the person at this
  computer, shown as "(you)". Each person may have a Google account linked
  to them, shown and changed where they stand in a project.
- **Where:** Desktop app, SRI side. The reading is done in the Zulip page
  of the overlay's organization.
- **Switch:** None. With no tab of the organization open, or nobody signed
  in to Zulip there, nothing is read, and people are names typed by hand.
- **Data:** Reads from Zulip, with the session of whoever is signed in
  there, the list of the organization's accounts (number, name, and the
  address as far as Zulip shows it to that account) and which one is
  signed in: when the SRI side is opened, at most every ten minutes. Bots
  and accounts no longer active are left out. Kept in the library on this
  computer, where nobody is ever taken out again. An address in the
  organization's Google domain becomes the person's linked Google account
  until changed. Nothing is sent anywhere.
- **Meets:** The Zulip page of the organization, where the window runs a
  short script of SRI's own; it is not part of the overlay's script, so it
  runs whichever of the overlay's features are switched off (F0), and only
  in a page of the overlay's organization. A1, since the Zulip side has to
  be loaded and signed in for it. S5, S10 and S2 choose among these
  people. A name typed by hand before Zulip was read turns out to be the
  account of the same name. Signed out, Zulip refuses and SRI goes on with
  what it has.
- **Code:** `app/renderer/js/pages/sri-zulip.ts` (`zulipPeople`);
  `app/renderer/js/main.ts` (`inZulip`); `app/renderer/js/pages/sri.ts`
  (`syncPeople`); `app/main/sri-store.ts` (`sync-people`, `link-google`).
- **Checked by:** `tests/sri-store.test.mjs` and `tests/sri-ui.test.mjs`,
  run by the pull-request checks, with a stand-in Zulip. Tried once by
  hand against the real organization.
- **Since:** 0.4.0.

### S10 · Planned meetings

- **Does:** A meeting that is still to be held is planned in a project,
  about topics of that project: from a topic's page, a project's page or
  the Meetings page, where the link reads "Plan a (recurring) meeting". A
  meeting has a name, a day and time, a length, a place if one is said,
  and above its agenda a box "Objectives and deliverables" for what it is
  to bring. Each topic on its agenda has one box of the same name, and
  once the meeting is marked as held one for what was agreed. The boxes a
  topic had before (who owns the goal, what counts as success, what is
  going to be tried, what has been tried) are no longer shown; what was
  written in them is kept. Whoever plans a meeting is in it from the
  start, others are added by name,
  and each may have a role; whoever is in the project's Zulip channel is
  suggested, and someone without a Zulip account is invited by address,
  for that meeting alone. Its page shows the people as names across the
  top, with "Add members" for the rest, and keeps its middle for the
  agenda (the topics) and the to-dos of the project that come out of the
  meeting. A to-do is added there with its words, whose it is, which has
  to be said, and the day it is due by, filled in with the day of the
  next meeting and changed at will, with the words before it following
  the day as on a project's page (S5). Artifacts are put on a
  meeting to be read beforehand, chosen from the library or added there;
  an artifact put on a meeting is from then on an artifact of the
  meeting's project, shared with its people (S4).
  A meeting has a type, which says how its agenda starts out: a kick-off
  (how the sprint is organised, object of study, hypothesis for the month,
  success criteria, 4-week deliverables, decision criteria, week 1
  to-dos), a checkpoint (to-do check, blockers and key updates, next
  week's to-dos, with minutes for each), a round-off (review
  against the sprint charter, the decision to continue, pivot or stop,
  which is recorded, and a retro), or plain. The parts are named, timed
  and noted under where they stand, and can be taken away and added to;
  topics of the project come after them. A checkpoint's to-do check shows
  the to-dos of the meeting before it in its series, each with
  where it stands, to be set there. A meeting can repeat: every so
  many weeks, so many times or up to a day; on a meeting without a day
  the button for it reads "Set the time, or make it repeat". Each meeting
  of the series is then a meeting of its own, with its own agenda, to-dos
  and record, and it is the same meeting again: it has the first one's
  name and type, and each can be given another type, time, length and
  people. A change to one of them asks whether it is for this meeting,
  this and the following, or all; so does deleting one. Deleting a
  meeting always asks first: "Delete…" on its page opens a dialog that
  says that the meeting is deleted for everyone in its project, that
  this cannot be undone and that its to-dos stay in the project. Where
  the meeting, or any meeting of its series, is in Google Calendar as an
  event of the person's own, the dialog asks whether the event goes too.
  "Delete here only" is chosen at first: Google Calendar is not touched,
  the event stays there as it is and nobody is told. "Also delete the
  event from Google Calendar" deletes it there first, and Google emails
  those invited that it is cancelled, as the dialog says beforehand;
  where every meeting of a repeating event goes, the whole
  repeating event is deleted. An event in someone else's calendar that a
  meeting was linked to stays there in any case. The notice afterwards
  says which of the two happened. A sprint's
  meetings are laid out with "Plan sprint meetings" on a project's page,
  which also comes up when a project has just been made unless its box
  was unticked (S5). It has two steps. The first asks how many weeks the
  sprint runs (2 to 26, 4 unless changed), how long a meeting is, the
  first day and time, what the meetings are called and the sprint's
  objectives and deliverables. It asks for no topics and no channel any
  more, which are the New project dialog's and Edit's (S5): it names the
  project's channel, in the channel's colour, and says that the meetings
  are posted in its meetings thread, or says that the project has no
  Zulip channel yet, so that its meetings are posted nowhere, and that
  Edit on its page gives it one. The second shows what would be made: a kick-off, a
  checkpoint for each week between and a round-off, a week apart, each
  with its day and time to change, one time zone and one place for all;
  each can be opened to give it another name, type, length and
  objectives. A meeting is taken out with the × at the end of its row,
  down to the last one, and "+ Add a meeting" adds a checkpoint a week
  after the last meeting, or, where the last is the round-off, in the
  round-off's place, the round-off moving a week on; the new one has the
  last one's time and the name, length and objectives of the first
  step. The rows are numbered anew each time and the button says how
  many will be made. Under the rows "Once they are planned" is one of
  two: "Accept and send Google Calendar invitations" or "Accept and keep
  only in Central Command", which is chosen at first. "Plan N meetings"
  then makes the meetings as they
  stand on the page, as one series, with the
  project's people in them but for its observers. Kept in Central
  Command only, nobody is invited, and any of the meetings can be put in
  Google Calendar from its own page later. With invitations, once the
  dialog has shut the series is put in the person's Google Calendar as
  the button on a meeting's page would put it: one event that repeats,
  with a Meet link, and Google emails everyone in the meetings who has a
  Google account linked; a single meeting goes in as an event of its
  own. Where Google cannot be asked or refuses, the meetings stay
  planned, the app says why (S3), and the button on a meeting's page
  is there to try again.
  Nothing is made before "Plan N meetings"; what the meetings are to
  bring and their
  place can be left empty and filled in later. A meeting's time is said in a time zone, this computer's
  unless another is chosen, and shown in that zone and in this computer's.
  "New meeting" can make the project the meeting is to live in. A project
  has one conversation in its Zulip channel where its meetings are posted,
  its meetings thread: the one the project names, or one called
  "Meetings" that the app opens when the first meeting is made in the
  project. "Post in the project's meetings thread" on a meeting's page
  posts the meeting there, its name first, with its to-dos and links to
  what is to be read; a meeting that was posted in a thread of its own
  before keeps that thread. Another button puts it in Google Calendar as
  an event
  with a Meet link and invites everyone in it who has a Google account
  linked; the event is brought up to date and deleted from the calendar
  from the same page, the meeting staying planned. The button that
  deletes it reads "Delete the calendar event", for one meeting of a
  series "Delete this meeting's calendar event" and for the series
  "Delete the whole repeating calendar event"; pressed, it asks once
  more and says that those invited are emailed. In the calendar the event is named after the project, the topic
  it is about (and how many more), its type and place in its series, and
  who leads it (whoever is in it as Lead, failing that as Moderator), and
  what it shows begins with the agenda in a few lines. A series goes into
  the calendar as one event that repeats, with one Meet link, so that
  those invited get one invitation; each meeting is an occurrence of it
  with its own name and agenda, and its own time, length and people where
  it differs, and can be brought up to date or cancelled alone, as can the
  whole series. An event that is in the person's Google Calendar already
  is made a meeting with "From Google Calendar…" (on the Meetings page,
  and on a project's page for that project), and one that repeats a
  series, one meeting for each time it is held in the coming ten weeks:
  nobody is invited again. "New meeting" can be connected to such an
  event while it is planned: "Connect…" lists the events and chooses
  none of them; once the person picks one, the dialog says what it is
  connected to and fills in its name, and the meeting takes the event's
  day, time, length and people. A meeting that is planned already is linked to one
  from its page, and keeps everything else it has. Such an event that is
  someone else's stays theirs to change, and is only unlinked from here.
- **Where:** Desktop app, SRI side: a page of its own for each meeting, and
  lists on the Meetings page, a project's page and a topic's page.
- **Switch:** None. A meeting is posted, and put in the calendar, only
  when its button is pressed, each time; a sprint's meetings are put in
  the calendar from the sprint planner only where "Accept and send
  Google Calendar invitations" is chosen there, which it is not at
  first. One message is posted without a
  button: the one that opens a project's meetings thread (under Data).
  A project that names its meetings thread, or has no Zulip channel, has
  none opened.
- **Data:** Kept in the library on this computer, and with its project on
  the overlay service (S11), its objectives and its place included. What
  is to be read goes there as its name, where it is in Zulip, and, where
  the artifact is shared in the meeting's project (S4), which artifact
  it is, so that it is the same one on everyone's page.
  Opening the meetings thread posts one message in Zulip as the person
  signed in there, in the project's channel, in a conversation named
  "Meetings": one line saying that the meetings of the project, which it
  names, are posted in this thread from Central Command, each as it is
  planned and what it came to once it was held. The app does that by
  itself when a meeting is planned in the project, made of a calendar
  event or laid out by the sprint planner, and when a meeting is posted
  or a summary accepted (S16), if the project has a channel, names no
  meetings thread and a Zulip tab of the organization is signed in; the
  link is then kept on the project. "Post in the project's meetings
  thread" sends the meeting's name and
  the meeting as text (when, where, who with which role, the meeting's
  objectives and deliverables, each topic with what
  the meeting is to bring on it and what was agreed, with the owner and
  criteria an older meeting still holds, its to-dos and the names of
  what is to be read) to Zulip, as a message from
  the person in the project's channel. The calendar event's description
  carries the same text. Before
  the message, each file to be read
  that is not in Zulip yet is uploaded there as the person (up to 20 MB;
  a larger one stays on the computer), so that the thread links to it.
  Zulip lets those open it who can read a message that links to it. "Put in Google Calendar and invite"
  sends to Google, with the person's own sign-in, the meeting's name and
  time, the same text as the event's description, and the Google addresses
  of those invited, with the addresses of the guests invited by email; Google then mails them, and again at every update and
  at the cancellation. The sprint planner's invitations are that same
  request, made for the series once its meetings are planned. Deleting a meeting asks Google nothing unless the
  person chooses there that the event goes too. It reads back from Google the event's page, its
  Meet link and, before an update, who is invited to it, and the address
  of the signed-in account, which becomes the person's own linked account.
- **Meets:** S5, in which it lives, and S2: only topics of its own
  project, and one filed elsewhere or deleted is off it. S9 for the people
  and their Google accounts: someone without one is in the meeting but not
  invited, and the page says who. Who is in the project's Zulip channel is
  asked of Zulip when a meeting's page opens; without a Zulip tab signed
  in nobody is suggested. Guests' addresses are kept on the meeting, go to
  Google with the invitation and to the overlay service with a shared
  project (S11), and are left out of what is posted to Zulip, which only
  says how many there are. S3 for the Google sign-in, which must
  include the calendar (the Meetings page offers to add it to a sign-in
  from before, or to one that Google then refuses for want of it), for
  what a refusal from Google says, and for the Meetings page. The Zulip page of the
  organization for posting, through Zulip's own interface with the page's
  request token, not through the compose box that F2, F3 and F7 write
  into; with no such tab signed in nothing is posted and no meetings
  thread is opened: that is tried again with the next meeting made or
  posted. Both messages begin with words in bold, so F2 and F3 do not
  take them for a reply or a thread. Only where the meetings thread
  could not be opened is a meeting posted in a conversation of its own,
  named with its day and name, with no " / " unless the name has one (F3
  would then nest it); a meeting whose name was made up for it takes its
  first topic as that name. A1 shows the thread on the Zulip side. S1
  lists the meetings ahead with their agendas; the bar of S6 does not
  count down to them. S4: what is put on a meeting to be read becomes
  an artifact of the meeting's project and is shared with its people,
  who have it under the meeting in their own Artifacts and open it from
  there; once the meeting is posted it is in Zulip as well. Something to
  read that was put on a meeting before this, and whose artifact is in
  another project or none, still gives the others only its name and its
  place in Zulip. An artifact taken out of the project is off the
  reading of its meetings, unless its file is in Zulip already. S5: a
  project is not deleted while one of its meetings is in the calendar;
  the person is told to delete that meeting first, and is asked there
  what becomes of the event. S5 again: a to-do
  of a meeting is a to-do of its project, and the day it is due by is
  filled in with the next meeting of the series, or failing that the
  project's next meeting after this one. S5 too for the sprint planner:
  observers are left out of its meetings, and it no longer opens topics
  (S2) or gives the project a channel, which the New project dialog and
  Edit do; where the New project dialog makes a channel, the planner
  comes up after it. S5 shows a project's meetings that have a day on
  its timeline. S16 puts an accepted summary in
  the meetings thread. A series repeats
  by weeks only, has an end (at most 52 meetings), and its meetings that
  were held are left alone by a change for "all". The sprint planner's
  series counts as many weeks between its meetings as its first two are
  apart. Putting a series in the
  calendar tells those invited once of the series, and again only of a
  meeting whose time, length or people differ from the rest; one Meet link
  serves all its meetings. A meeting is of one project: a kick-off for
  several projects at once is planned in one of them.
- **Code:** `app/common/sri.ts` (`SriPlan`, `planPeople`, `planInvited`,
  `planMarkdown`, `planName`, `planAgenda`, `planTopic`, `planLead`,
  `planSteps`, `planTemplate`, `seriesOf`, `seriesScope`); `app/main/sri-store.ts`
  (`plan-meeting`, `save-plan`, `plan-repeat`, `plan-sprint`,
  `plan-reading`, `delete-plan` and its `events`); `app/main/sri-plan-events.ts`
  (`sendPlanEvent`, `sendSeriesEvent`, `cancelSeriesEvent`);
  `app/main/sri-meetings-google.ts` (`saveEvent`, `instances`,
  `cancelEvent`);
  `app/renderer/js/pages/sri-zulip.ts` (`zulipPost`, `zulipUpload`);
  `app/renderer/js/pages/sri.ts` (`planDialog`, `sprintDialog`,
  `sprintProposal`, `planEvent`, `meetingsThread`, `postPlan`,
  `deletePlanDialog`, `deletePlan`), `sri-views.ts`
  (`planPanel`, `planCalendar`, `stepForm`).
- **Checked by:** `tests/sri-store.test.mjs` (meetings, a series as the
  same meeting again, a sprint's meetings made in one go, objectives and
  place, a meeting in the calendar deleted with its event left there,
  what is to be read becoming the project's), `tests/sri-share.test.mjs`
  (that they reach the others, and that something to read names the
  shared artifact),
  `tests/sri-ui.test.mjs` (the pages, posting, the dialog that deletes a
  meeting with and without an event in the calendar, the renamed
  buttons, "Connect…" choosing nothing) and
  `tests/sri-meetings.test.mjs` (the calendar, a sprint's meetings as one
  event that repeats), run by the pull-request checks, with a
  stand-in Zulip and a stand-in Google; the sprint planner's two
  dialogs, with meetings added and taken out in the second and its
  choice between invitations and keeping them in Central Command, and
  the meetings thread, opened and posted in, are among what
  the third checks. The meetings thread was opened and a meeting posted
  in it once by hand against the real organization, with a test account
  in a test channel; creating, changing and cancelling an
  event was tried once against Google itself, with a test account and
  nobody notified; so was a series: one repeating event, one occurrence
  moved and shortened, one brought up to date alone, and the whole
  cancelled. The sprint planner's add and remove, its choice and the
  delete dialog
  were looked at in the running app without a service.
- **Since:** 0.4.0.

### S11 · Shared projects

- **Does:** A project is kept on Iliad's server for the people in it from
  when it is made, by itself: there is no button to share it. A project
  that was made before this, or while the service could not be reached, is
  put there at the next bringing up to date; its page says "Saved on
  Iliad's server", or why it is not there yet, once the round "!" button
  of the page is pressed (S5). Everyone in it has the
  project in their own SRI, with its topics and their answers, its to-dos
  and notes, its planned meetings, its meetings thread and its links,
  the artifacts that are in it (S4),
  what each person is in it and the Google account linked to each
  person, and what one of them changes the others see within a quarter of
  a minute while their app runs, whichever side of it is shown, or at
  once with "Bring up to date", which stands in that line. A project someone was put
  in arrives by itself. Changes made at the same time are brought
  together: two people's to-dos are both kept, two fields of the same
  meeting too; the same link added by two is one link, and where two each
  make someone the scientific lead there is still one, the same for
  everyone. A text of several lines (the notes, a topic's statement,
  an answer) that two changed at once is brought together line by line,
  and where both changed the same lines both versions are kept, one after
  the other; where both changed the same name or other single line, the
  one that reached the service first stands. Notes that are being typed
  into take in what someone else added meanwhile, around what is typed.
  Only the manager (an owner, to the service) puts people in or takes them
  out;
  anyone takes themselves out ("Leave" on the project's page), leaving
  it to the others. Its manager deletes it for everyone: the app takes
  every other person out of it on the service and then the manager, and
  the service keeps nothing of a project nobody is in, its files
  neither; the others' apps drop it at their next bringing up to date.
  While that runs the project's people are not taken out of its Zulip
  channel (S15), which stays as it is. Nothing is a project on one computer
  alone, but for one that is not on the service yet. A project the
  person is no longer in on the service (they were taken out of it, took
  themselves out, or it was deleted there) leaves their computer at the
  next bringing up to date, with its meetings, its topics and their
  answers, and a notice says that it is no longer theirs on Iliad's
  server and so is gone from here too. Their own artifacts stay, in no
  project or under another they are shared in, while the project keeps
  what they had shared in it for those still in it; artifacts that came from
  the project and are in no other go, with their files. A copy of what
  the project held is first written into a folder `removed` beside the
  library, where the newest twenty are kept. A project that an earlier
  version of the app left on the computer in that case stays there; its
  page says so and offers "Save it there again", in the same line.
- **Where:** Desktop app, SRI side: a line on a project's page, shown
  and hidden with the page's "!" button and hidden at first; in
  the list of projects the mark "Not saved yet" on one that is not on
  the service yet; and under the column of panels one line that says
  where projects are kept: "Projects are kept on Iliad's server", in a
  test build (A4) "Projects are kept on the test copy of Iliad's
  server", and for any other service that service's host in their
  place. The
  service is asked through the Zulip page of the overlay's organization.
- **Switch:** None: every project goes to the service. Where the overlay
  service does not keep projects (its `/health` says whether it does)
  projects stay on the computer, and their pages say so.
- **Data:** This is the part of the app that puts what people wrote on
  Iliad's server, and it does so for every project without being asked.
  For a project the overlay service keeps: who is
  in it, by Zulip user id, and as owner or member; its name, description,
  notes and to-dos with whose each is, the link to its channel and to its
  meetings thread, its links with what each is called, and who is its
  scientific lead and who an observer; each topic with its statement, who asked, the links to
  its Zulip threads, who works on it and when it was sent; each answer's
  text, verdict and key points; each planned meeting with its objectives,
  place, goals,
  owners, criteria, outcomes, people and roles, the names of what is to be
  read before it, where that is in Zulip and which shared artifact it
  is, the link to its thread and
  to its calendar event with the addresses invited; what is said of each
  artifact in it (its name, file name, size, tags, kind, description, who
  added it, a SHA-256 of its bytes and when it was added); and the name and
  linked Google account of each person in it. The files of those
  artifacts are kept with the project too (S4 says how they get there
  and how they go again). An answer's file is not sent and stays on the
  computer it was added on.
  The service gives a project to the people in it and to nobody else; its
  administrators can read its database and its files. On this computer `share.json`
  keeps what was last seen of each shared project, and the folder
  `removed` beside it a file for each of the last twenty projects that
  left this computer: the project's documents as they were then (not its
  files), readable by this user only and never sent anywhere or read
  again by the app. While the app runs, whichever side of it is shown,
  it asks the service every quarter of a minute for what
  changed.
- **Meets:** S5, whose projects it shares, and with them S2 and S10; S9 for
  the people, who in a shared project must have a Zulip account, and whose
  linked Google accounts become known to everyone in the project. F0: the
  service is asked with the token the overlay holds in the Zulip page,
  through the relay the overlay uses, so with no tab of the organization
  open, or the overlay not signed in to its service, nothing is brought up
  to date and the project's page says so; what is changed meanwhile is
  kept and sent later. It does not look at the overlay's switches. The
  page is not drawn afresh under a box that is being typed into; what
  arrived shows when the box is left. The notes box is the exception: it
  is not drawn afresh either, but what the others changed in the notes is
  put into it at once (`reconcileNotes`), since it would otherwise save
  its own older text over theirs. A form that is open (a topic being
  edited) still saves what it shows over what arrived meanwhile; the
  boxes of a memo and a charter save only the one that was typed into
  (S17). Who is
  scientific lead and who an observer is part of the project's document
  (`seats`), not of the service's list of who is in it, so anyone in the
  project can change it, as they can the links and the meetings thread;
  an app from before these were kept writes the project without them and
  takes none of them away. A document of a kind this version does not
  write, which a later version's would be, is left on the service as it
  is and changes nothing here. A version from before this did not leave
  such documents alone: it took off the service what it did not write
  itself. So an app from before artifacts were shared, at work in the
  same project, takes the artifacts' documents away again, and with
  them the artifacts out of the project for everyone, until it is
  updated. The step that makes a project leave this computer rests on
  the service's list of the person's projects: a service that answers
  with a list that lacks a project, for whatever reason, makes it leave,
  which is what the copies in `removed` are for; nothing in the app puts
  one back. The library's own place for agents (S14) never leaves this
  way: it is only let go. S13 is
  another way the same projects are changed. S10's calendar event stays in the
  calendar of whoever put it there, and only their app changes or cancels
  it. S4: an artifact that is in a shared project is shared with it,
  file and all. S15: someone taken out of the project's Zulip channel is
  taken out of the project, which then leaves their computer as said
  above. S3: meetings with transcripts are not shared by this.
- **Code:** `app/common/sri-share.ts` (what is shared, `sharedDocs`,
  `merge3`, `mergeText`, `applyDocs`, `shareKinds`, `forgetProject`,
  `unshare`); `app/main/sri-share.ts` (what was last seen,
  bringing together, `SriShare.step`, `SriShare.gone` and the copies in
  `removed`); `app/common/sri-round.ts` (the round itself, which the tool
  of S13 runs too: `shareRound` with the step `gone` for a project the
  service no longer lists and `leaving` for one that is being deleted
  here; `putOnService`, which first checks a project that is there
  already; `memberOnService`); `app/main/sri.ts`, `sri-share`;
  `app/renderer/js/pages/sri.ts` (`syncShared`, `syncOnce`, `putOnServer`,
  `shareProject`, `shareMember`, `reconcileNotes`, `keptWhere`);
  `app/renderer/js/pages/sri-zulip.ts` (`zulipService`). The service's side
  is in the service's own repository.
- **Checked by:** `tests/sri-share.test.mjs` (what is shared and brought
  together, the artifacts' documents, a kind of document this version
  does not write, a project that leaves with its copy in `removed`) and
  `tests/sri-ui.test.mjs` (the page's side of it: projects put on the
  service, the line that says where they are kept, a project that is
  gone there leaving here),
  run by the pull-request checks, with a stand-in for the service
  (`tests/share-service.mjs`). Tried by hand with two accounts in two
  copies of the app against a copy of the service with project storage,
  before artifacts were shared; what was tried of those since is said
  under S4. That an app from before this takes the artifacts' documents
  away follows from its code and was not tried.
- **Since:** 0.4.0. Needs a version of the overlay service that
  keeps projects.

### S15 · A project and its Zulip channel have the same people

- **Does:** For a project that names a Zulip channel, the people of the
  project and the people of the channel are kept the same by the app of
  whoever manages the project: someone put in the project is put in the
  channel, someone put in the channel is put in the project, and someone
  taken out of one is taken out of the other. A notice says what was
  done, and what Zulip refused. Nobody is taken out of either the first
  time the two are compared. More than forty people of a channel who are
  not in the project are not put in it unasked; the notice says so.
  Someone taken out of the channel is so taken out of the project, and
  the project then leaves their computer at their own app's next
  bringing up to date (S11). The artifacts they added to it stay on
  their computer, in no project; the project keeps them for the others.
- **Where:** Desktop app, while it runs, whichever side of it is shown:
  once a minute.
- **Switch:** None. It applies to projects kept on the service (S11) that
  have a channel and of which the person is a manager; a project without
  a channel is left alone.
- **Data:** Asks Zulip, with the person's own session, who is in the
  channel, and asks it to put people in or take them out, as the person;
  Zulip tells them as it does of any such change. Asks the overlay service
  to put people in the project or take them out. On this computer the
  project keeps the Zulip numbers of who was last in both, which is what
  tells someone newly put in one from someone taken out of the other.
- **Meets:** S5 and S11, whose people it changes, and S9: only people the
  library knows from Zulip are put in a project, so bots and accounts it
  does not know are left in the channel alone. Zulip decides whether the
  person may put others in a channel or take them out; where it refuses,
  the app does not ask again until it is started anew, and someone it
  could not take out of the channel is not put back in the project. With
  no Zulip tab of the organization signed in nothing is compared. S10
  suggests the channel's people for a meeting; they are the project's.
  Someone put in the project from the channel is a member; a scientific
  lead or an observer is in the channel like anyone else of the project.
  A project has one manager (S5), so it is one person's app that does
  this, and while that app is closed nothing is compared. S4: what
  someone who is taken out had shared in the project stays in it for the
  others, what is said of it and its file, until one of them takes it
  out; their own app no longer writes to a project they are not in. S17
  reminds of a memo only in a project whose channel is private.
- **Code:** `app/renderer/js/pages/sri.ts` (`syncChannelPeople`,
  `syncChannelOf`); `app/renderer/js/pages/sri-zulip.ts`
  (`zulipChannelMembers`, `zulipChannelPeople`); `app/main/sri-store.ts`
  (`channel-people`).
- **Checked by:** `tests/sri-ui.test.mjs`, run by the pull-request checks,
  with a stand-in Zulip and a stand-in service. Not tried against the real
  Zulip: the accounts this was built with may not change who is in a
  channel.
- **Since:** 0.4.0.

### S17 · A sprint's meetings: owner, weekly memo, charter and record

- **Does:** A planned meeting is someone's: whoever planned it, or
  whoever is chosen on its page. A checkpoint has a weekly memo, written
  on its page in four short parts (current state, what changed, blockers,
  next week's to-dos): it is shown under what is to be read before
  the meeting, and its blockers stand in the agenda's part for them. If a
  checkpoint has no memo a day before it starts, each other person of the
  project, but for its observers, gets a direct message in Zulip, once,
  from the account of whoever the meeting is. It is sent also while no
  app is open: the owner's app, the next time it runs after the meeting
  has its day and time (whichever side of it is shown), puts the messages
  in Zulip as scheduled messages for the moment the memo is due, and
  Zulip sends them then. The owner sees them among their scheduled
  messages in Zulip. They are taken back, by the owner's app when it next
  runs, once the memo is written or the meeting is held, moved (and then
  scheduled anew), deleted or someone else's; so a memo written while the
  owner's app stays closed until the memo is due does not stop the
  reminder, which says for that case that nothing is needed if the memo
  has been written since. A memo that is due within a minute and a half,
  or already was, is sent from the owner's app directly as soon as it
  runs, and not after the meeting has begun. With a memo nobody
  is reminded. Reminders go only to the people of a project whose Zulip
  channel is private: in a project without a channel, or with a channel
  that is not private, nobody is reminded, and the memo's section says
  so. A memo and a charter are written in by several people, so only the
  box that was typed into is saved, over the memo or charter as the
  library has it at that moment: what someone else wrote in another box
  meanwhile is kept, also where this page does not show it yet. Two who
  write in the same box at once: the later one stands. Clicking into a
  box of a memo or a charter, or into the notes of a part of the agenda,
  fetches what the others wrote at once. Where the project has nobody else
  to remind, that is said once and the meeting is not noted as one whose
  people were reminded, so whoever joins before it starts still is. A kick-off has the sprint's
  charter (object of study, hypothesis for the month, success criteria,
  4-week deliverables, decision criteria, the day of the decision
  meeting): started from what was noted under the kick-off's parts,
  changed where it stands and approved by a person; changed again, it is
  to be approved again. The round-off of the series shows it above its
  agenda. A meeting that was held has a record: a summary and the
  decisions it took, typed in or said yes to (S16). Memos and charters
  are listed on the page of artifacts.
- **Where:** Desktop app, SRI side: a meeting's page, and the foot of
  the Artifacts page.
- **Switch:** None. The reminder is scheduled and sent by itself, from
  the account of the meeting's owner alone; the owner can delete a scheduled one in Zulip itself, and the app does not put it back (once the memo is due it takes it as sent). A meeting that is nobody's, has no day and time,
  is not a checkpoint, or is of a project whose Zulip channel is not
  private, reminds nobody.
- **Data:** Owner, memo, charter, summary and decisions are part of the
  meeting, kept in the library and with its project on the overlay
  service (S11). The reminder is a direct message in Zulip from the
  owner's own account to each other person of the project who has a
  Zulip account and is not an observer of it (S5); it names the project,
  the meeting and its time. Ahead of time it is kept by Zulip as a
  scheduled message of the owner's, one for each person, which Zulip
  sends when the memo is due; Zulip's numbers for these, whom each is
  for and whose account scheduled them are kept on the meeting, so with
  its project on the overlay service, and on the owner's computer the
  numbers are also kept beside the app's settings (so that one whose
  meeting is gone can still be taken back). That the reminder
  was sent is kept on the meeting. Which of the person's channels are
  private is read from Zulip with their colours (S5), once a minute, and
  kept only while the app runs; until Zulip has said, nobody is
  reminded.
- **Meets:** S10, whose meetings these are; a memo and a charter are not
  files and so are not artifacts of S4 in the library, only listed there.
  S9 for the people. The Zulip page of the organization for the message,
  with the page's request token: with no such tab signed in nothing is
  sent and it is tried again a minute later. S5 for whether the
  project's channel is private; a channel made for a project by the app
  is. Until Zulip has said which channels are, the memo's section still
  says that the people will be reminded. S11: clicking into a box
  starts a bringing up to date where a project is on the service, and
  the one-box saving is what keeps a page that is behind from putting
  old text back over someone else's; with no memo or charter yet, all
  the boxes are saved as the page shows them. S16 proposes a charter and
  decisions. S13's tool reads and writes memo and charter; it never
  sends, schedules or notes as owed the reminder, and neither does the
  overlay's bot, since only the owner's app knows whether the channel is
  private and only the owner's account can take back what waits. It
  tells an agent whether reminders wait (`scheduled` is on the meeting).
- **Code:** `app/common/sri.ts` (`memoDue`, `sprintCharter`);
  `app/main/sri-store.ts` (`plan-owner`, `plan-memo`, `plan-reminded`,
  `plan-scheduled`,
  `plan-charter`, `plan-charter-approve`, `plan-summary`, `plan-decided`);
  `app/common/sri-due.ts` (`memoReminder`: to whom and in what words;
  `effectPost`: when it is due from the app, which is never while one
  waits in Zulip);
  `app/renderer/js/pages/sri.ts` (`scheduleReminders`,
  `scheduleReminder`, `unscheduleStrays`, `remindMemos`, `remindMemo`,
  `memoReminder`, `changePlanRecord`, `closedChannels`),
  `sri-views.ts` (`memoSection`, `remindable`, `charterSection`,
  `recordSection`);
  `app/renderer/js/pages/sri-zulip.ts` (`zulipDirect`, `zulipSchedule`,
  `zulipScheduled`, `zulipUnschedule`, and `closed` of `zulipColors`).
- **Checked by:** `tests/sri-store.test.mjs`, `tests/sri-share.test.mjs`
  and `tests/sri-ui.test.mjs` (among it the reminder only where the
  channel is private and while the Zulip side is shown, and a memo's and
  a charter's boxes saved one at a time), run by the pull-request
  checks, with a
  stand-in Zulip. Tried by hand in the running app, before these last. Scheduling, listing and taking back a message were tried against
  Zulip itself through the app's page, between two test accounts, with a
  message six days ahead that was taken back at once. The reminder was not
  sent to anyone for real. That observers are left out of it is not
  checked yet.
- **Since:** 0.4.0.

### S16 · The follow-up of a meeting, drafted by Muse

- **Does:** On the page of a planned meeting that was marked as held,
  "After the meeting" has Muse draft what follows from it. The person
  chooses what Muse reads: the approved shared notes of a research meeting
  kept on this computer, or notes typed into the page. Muse answers with
  cards, each one change: what was agreed on a topic of the agenda, a
  to-do with whose it is, an answer to a topic, a meeting to follow
  this one with a guessed day, agenda and people, and a summary for the
  thread; each with the words of the notes it rests on. Each
  card has Yes, Edit and No, and "Accept all" says yes to all that are
  open. Yes does what the card says: notes the agreement on the agenda,
  adds the to-do, adds the answer, plans the meeting, posts the
  summary in the thread. Nothing is changed before that. A card says who
  decided it, and one said no to can be put back. Cards are also written
  by the agent of whoever the meeting is, with the tool of S13, from the
  meeting's transcript: then they may also change where an earlier to-do
  stands (done, at risk, renegotiated with its new words and day), note a
  decision in the meeting's record, and after a kick-off set the sprint's
  charter; a new to-do has the day it is due by. The meeting's page says
  where this stands: waiting for the transcript, drafted, or decided.
  Where the meeting was posted in Zulip, the owner's app says in the
  thread it was posted in, once for a draft, that proposals are there to
  be decided. A summary said yes to is kept on the meeting as its record,
  and where the project has a Zulip channel a copy goes into Zulip: into
  the thread the meeting was posted in, or for a meeting that was never
  posted into the project's meetings thread (S10), under a line with the
  meeting's name.
- **Where:** Desktop app, SRI side: a held planned meeting's page.
- **Switch:** None. Nothing is sent until "Draft the follow-up" is
  pressed, each time.
- **Data:** Pressing the button sends to Muse's service
  (`mcp.iliad.ac/muse/compose`), with the overlay's sign-in: the notes
  chosen (up to 60 000 characters), the meeting's name, day, people and
  roles, its agenda with goals, owners and what was noted as agreed, the
  names of the project's people, the project's topics and its to-dos
  that are not done. Never a
  transcript, and no notes of a research meeting that were not approved.
  What Muse keeps of a request is Muse's to say (its compose API's
  documentation). The cards are kept on the meeting, in the library and,
  with the project, on the overlay service (S11). Yes on a summary posts
  it to Zulip as the person, inside a spoiler block labelled as Muse's
  words, as F7's answers are: "read, not verified" where the person said
  yes to that card, "posted unread" where to all at once. What was said
  yes to as agreed, as a to-do or as an answer becomes the meeting's and
  the project's own text, and carries no such label where the meeting is
  later posted as a thread.
- **Meets:** S10, whose meeting it is and whose agenda, to-dos and thread
  it changes. A summary no longer needs the meeting to have been posted:
  it then goes into the project's meetings thread, which is opened for it
  if the project names none (one more message, as S10 says under Data).
  In a project without a Zulip channel, or where that thread cannot be
  opened, the summary is kept on the meeting and posted nowhere. S5 for
  the to-dos and S2 for an answer, which is the
  project's own (not marked as a model's: a person read it and said yes).
  S3 for the approved notes, read through the page of meetings; a private
  meeting's notes are not offered. S11: everyone in the project sees the
  cards and can decide them; two people deciding different cards at once
  both stand, and two saying yes to the same card make its to-do, answer
  or meeting once. Where one drafts anew while another says yes to a card
  of the old draft, what the card made stays but the card, and with it
  who said yes, is gone. F7 and F0: Muse is asked as Ask Muse is, through the Zulip
  page of the organization with the overlay's sign-in, so without that
  tab signed in nothing is drafted; it does not look at F7's switch. A
  person named in a card whom the library does not know owns nothing and
  is in no meeting: the card says so.
- **Code:** `app/common/sri-follow.ts` (what is sent and taken back);
  `app/common/sri.ts` (`SriFollowCard`); `app/main/sri-store.ts`
  (`plan-follow`, `follow-card`, `follow-accept`);
  `app/renderer/js/pages/sri.ts` (`draftFollow`, `acceptCard`),
  `sri-views.ts` (`followSection`); `app/renderer/js/pages/sri-zulip.ts`
  (`zulipMuse`); `tools/muse-follow-up-stand-in.mjs`.
- **Checked by:** `tests/sri-store.test.mjs`, `tests/sri-share.test.mjs`
  and `tests/sri-ui.test.mjs`, run by the pull-request checks, with a
  stand-in for Muse. Tried by hand in the running app against the stand-in
  in `tools/`. Muse's service does not draft follow-ups yet: until it
  does, the button says so and nothing else happens. A summary going
  into the project's meetings thread is checked with a stand-in Zulip and
  was not tried against Zulip itself.
- **Since:** 0.4.0.

### S12 · The library of whoever is signed in to Zulip

- **Does:** SRI shows the questions, projects, artifacts, events and
  planned meetings of whoever is signed in to Zulip in the app. Signed
  out of Zulip, SRI shows nothing and says so; when someone else signs
  in, they get a library of their own, and the first one's is there
  again when they are back. An account whose library holds nothing is
  told on its overview of the other libraries on the computer that hold
  something (another account's, or the one from before accounts were told
  apart), and can take a copy of one.
- **Where:** Desktop app, SRI side.
- **Switch:** None.
- **Data:** Asks the Zulip page of the overlay's organization who is
  signed in, with that page's own session: when the SRI side is opened
  and every quarter of a minute while the app runs, whichever side of it
  is shown. Each account's
  library is kept in a folder of its own on this computer
  (`sri/accounts/<Zulip user id>` under the app's data folder, with
  `share.json` and the folder `removed` of S11 beside it), and who
  was signed in last is kept beside them, so that the app opens on their
  library before Zulip has answered. Nothing is sent.
- **Meets:** A1 and the Zulip page (the same passage as S9): with no tab
  of the organization open, or Zulip not answering, SRI stays with whoever
  was signed in last. S1 to S6, S9, S10 and S11, all of which keep what
  they keep in the library, so all of it changes hands together,
  including what was last seen of shared projects. A library from before
  accounts were told apart goes to the account it says it is of, or else
  to whoever signs in first; it is moved, not copied. Where that guess
  files it under another account than the person is signed in as now, the
  overview's offer of the other libraries is how they get it back: a copy,
  files included, into a library that holds nothing; nothing is ever
  deleted or taken from the other account. S3 is the
  exception: meetings with a transcript and the Google sign-in are this
  computer's, whoever is signed in to Zulip, because they are kept under
  the home folder and are shared with the command-line SRI tool. The
  overlay's own settings and sign-in to its service are Zulip's page's
  (F0), apart for each account already.
- **Code:** `app/main/sri-accounts.ts`; `app/main/sri-store.ts` (`use`,
  `signedOut`); `app/main/sri.ts`, `sri-account`;
  `app/renderer/js/pages/sri.ts` (`whoIsSignedIn`);
  `app/renderer/js/pages/sri-zulip.ts` (`zulipMe`).
- **Checked by:** `tests/sri-store.test.mjs` and `tests/sri-ui.test.mjs`,
  run by the pull-request checks, with a stand-in Zulip. Tried by hand
  that a library from before goes to the signed-in account; signing out
  and in as another was not tried by hand.
- **Since:** 0.4.0.

### S13 · An agent in a person's Central Command (`sri-cli`)

- **Does:** A person lets an agent (a Claude with a shell, such as a
  Claude Code session, anywhere) work in their SRI for them with the
  command-line tool `sri-cli/sri.mjs`, **with their app closed**: their
  projects with notes and to-dos, topics and answers, planned meetings
  with agenda, people, record, memo and charter, sprints laid out as
  meetings, links, who is in a project and as what, and which projects an
  artifact is shared in. The agent signs in by
  giving the person one sentence, which says what it allows and what the
  agent calls itself; the person sends it to the overlay's bot in Zulip as
  a direct message. What the agent changes shows in the app of everyone in
  the project like any other change, and what they change the agent sees
  at its next command.
  The tool is built from the app's own code and makes every change by
  running one of the app's actions, the list the app's buttons use: `sri
actions` prints that list, each action with its fields and what it is
  for, read out of the code, and `sri act TYPE --field value` runs one. A
  thing is said by its id or its name. `sri show` prints a project or any
  one thing as the app keeps it. Reading writes nothing to the service,
  and a change sends only the documents it changed.
  By itself the agent reaches the projects the person is in. Where the
  person switches it on in the app (S14), it also reaches what is in no
  project (events, the sprint, topics outside projects, artifacts and
  their files, held meetings with what was said), and asks the app to do
  what only the app can, which then needs the app open: a meeting into
  Google Calendar, a post in Zulip, deleting a project, adding or
  removing an artifact's file, the review of a held meeting.
  What the app does by itself after a change happens for an agent's
  change too, with the app closed: the project's Meetings thread and a
  topic's own thread are posted by the overlay's bot at once, and the
  note that proposals are ready when `sri due` is run,
  each with a first line that says for whom and through which agent. The
  reminder of a checkpoint's memo (S17) is the one thing of this kind the
  tool never does: it is the app's alone, of whoever the meeting is, so
  the tool does not send it, schedule it or note it as owed, and `sri
due` only lists the person's checkpoints whose memo is due and not
  written, each with whether reminders wait in Zulip. What
  cannot be posted (the bot is not in a private channel) is noted on the
  project as owed, with why and since when, said in the tool's answer,
  and done by the person's app as the person when it is next open; `sri
due` lists what is owed and tries it again, and lists apart the
  meetings nobody owns that have proposals nobody has decided, of which
  nobody is told. A meeting's calendar event
  is handed to the agent as the exact event to make in the person's own
  calendar (`sri meeting event`) and owed until it is linked or the app
  makes it.
  What an agent does is marked as done through it: where the app notes who
  did something (a to-do's history, a decision, a yes to a proposal) it
  reads the person's name "through their agent" and the agent's.
  The agent casts, changes and withdraws the person's own vote on a topic
  or a message (`sri vote`), and reads scores and the top list.
  Saying yes to a proposal, approving a charter, and approving or
  publishing a research meeting's shared notes are refused to an agent
  unless the person ticked "Let them say yes for me" (S14). The person
  is told of every post made for them (it mentions them), and `sri posts`
  lists them. A person's agents cast at most 50 votes a day for them; `sri
votes` lists those that stand.
  What holds for the person in the app holds for their agent, since the
  tool runs the app's store: in a project the person only observes the
  agent changes nothing (S5), and a project has one manager, so
  appointing someone makes whoever was manager a member and the only
  manager cannot be made one. A project the service no longer lists for
  the person leaves the tool's library as it leaves their app (S11), and
  the tool says so; no copy of it is kept on the agent's machine. A
  meeting that is in Google Calendar is deleted only where the agent says
  that its event stays there (`--events keep`, what the app asks the
  person in a dialog, S10); the tool says what the choice is. An artifact
  is shared in a project or taken out of one (`paper-share`), and `sri
file` lists the artifacts shared in the person's projects and fetches
  a file from a project that has it, without S14's switch. The
  tool asks the app to cancel a meeting's calendar event only where the
  app itself made the event; one that was linked to is the person's to
  cancel, and no action of the tool deletes an event. A mention of many
  (`@**all**`, a group) in what the bot posts for an agent is made silent
  by the service, and the tool says which.
  `sri changes` tells the agent what the others changed since it last
  asked; `sri log` what it changed itself; `sri restore` puts back what it
  removed. `sri agents` lists the agents signed in as the person and ends
  a sign-in.
  For the follow-up of a meeting it lists the person's meetings that wait
  for it, gives what the app itself would send a drafter (agenda, the
  commitments of the meeting before, charter), and writes proposals onto
  a meeting as cards for a person to decide in the app (S16), in the
  app's own form of a proposal. `sri-cli/after-a-meeting.md` is what a
  scheduled agent is told to do with these.
- **Where:** Not in the app or the extension: a file of this repository
  that is fetched and run with Node 20 wherever the agent runs.
  `sri-cli/README.md` is what a person gives their agent; `sri help` is
  the manual.
- **Switch:** Nothing happens until a person sends the sentence. A
  sign-in ends after 90 days, with `sri logout`, or when the person or
  any agent of theirs revokes it (`sri agents revoke`, or the Agents page
  of S14).
- **Data:** Reads and writes, on the overlay service, the same documents
  as S11 for the projects the person is in, and asks it for the names of
  the organization's people (`/people`). On the agent's machine it keeps,
  in `~/.config/sri-cli`, its sign-in (the service's address, a token, the
  person's Zulip number, its own name) and a library as the app keeps one:
  everything the agent may see of the person's SRI, with what was last
  seen of the service, what the agent changed (for `sri log` and `sri
restore`) and the library as it was when it last asked what changed.
  All of it is readable by that account only, and `sri logout` removes
  the library. The service records which agent made a document's last
  change (`updated_via`) and when each agent last asked anything. The
  sentence the person sent stays in their Zulip direct messages with the
  bot. A post the bot makes for the person is a message in Zulip from the
  bot; the service keeps that it was made, for whom, through which agent
  and where, not its text. A vote cast through an agent is the person's
  one vote with the agent's name beside it, shown to the person alone.
  Nothing is sent anywhere else.
- **Meets:** S11: it runs the app's own round with the service
  (`shareRound`), so what it and an app at work in the same project
  change is brought together as between two apps. It is on the agent's
  side of that: it sends back what it does not know of a document as it
  found it, so a tool older than the app loses nothing; it does not write
  whose Google account is whose unless that is said already. The round
  is also where a project the service no longer lists leaves the library
  (the step `gone`): for the tool as for the window, but on the agent's
  side no copy is written to `removed`. S9: who is
  in a project is asked of the service, as the window does, a new
  manager first and the one before last. S10: a
  meeting the tool plans is not in any calendar until the app puts it
  there, and one that is there is not changed or removed by the tool;
  deleted with `events` `keep`, its event stays in the calendar.
  S14: without its switches, what is in no project is out of its reach,
  and nothing is asked of the app. S4: what is said of the artifacts that
  are in a shared project is among that project's documents, which the
  tool reads and writes like the others (`paper-share`, `save-paper`);
  the file itself is sent by an app that has it, and the tool says so.
  Putting an artifact on a meeting to read and deleting one are still
  asked of the app, where the file is. S5: the refusal of an observer's
  changes is the store's, which the tool runs, so the agent of an
  observer changes nothing in the project either; the overlay service
  itself still takes such a change from whatever does not run that code.
  What is owed in a project an observer's library leaves as it is, for
  the others' apps to do and to tidy.
  S16, S17: proposals, memos and
  charters are the app's actions and forms; the announcement is worded
  and timed by the same code as in the window (`sri-due.ts`), so the two
  never say different things. The memo's reminder is described there for
  the window alone: it goes only where the project's Zulip channel is
  private, which only the app can ask Zulip, and it waits in Zulip from
  the owner's account, so the tool refuses `plan-reminded` and
  `plan-scheduled` as the app's own notes, `owe` does not take it, and a
  record of one from a tool that still noted them is taken off by the
  store. F1: an agent's
  vote is the person's one vote on the service. Every action of
  `sriActionSchema` has to say what it does and be shown to be reached
  by the tool, or the pull-request checks fail. It needs a version of the
  overlay service with projects and agents (its `/health` says so);
  against one without, it says so.
- **Code:** `sri-cli/src/` (`main.ts`, the commands; `catalogue.ts`, the
  actions read out of the schema; `show.ts`, printing; `service.ts`, the
  transport), built into `sri-cli/sri.mjs` by `tools/build-sri-cli.mjs`;
  `app/common/sri-round.ts` (`shareRound`, `putOnService`,
  `memberOnService`, run by the window too; `managerOnService`);
  `app/main/sri-share.ts` (the
  agent's side: `step`, `seen`, `forget`, `gone`); `app/common/sri-share.ts`
  (`spaceBothWays`, `withUnknown`, `applySpaceDocs` for an agent);
  `app/common/sri.ts` (each action's description, `owed`, `sriOwable`, `owe`,
  `owed-drop`, `throughAgent`); `app/common/sri-due.ts` (what is due
  outside the library and its words, run by the window too;
  `memoReminders` for what the tool only lists). The service's side
  (the sign-in, the mark, what an agent's token may do) is in the
  service's own repository.
- **Checked by:** `tests/sri-cli-actions.test.mjs` (every action
  described, every action run through the tool against the stand-in for
  the service with no app there, the built file current) and
  `tests/sri-cli.test.mjs` (signing in, reading, an agent and a person's
  own computer changing the same project, what is in no project, requests
  to the app, the follow-up of a meeting, reading writes nothing, an
  older tool loses nothing, a post made by the bot or left owed and done
  later, the mark of an agent, votes, the memo's reminder never asked of
  the bot and never owed, an artifact shared and taken out and its file
  fetched from a project, a meeting deleted with its event kept, an
  observer's agent refused, one manager, a project that leaves) and
  `tests/sri-ui.test.mjs` (the
  window doing what an agent left owed), run by the pull-request checks. Tried by
  hand against the service's test copy with a real sign-in: a project
  made, changed and read with no app open.
- **Since:** 0.4.0. Needs a version of the overlay service that
  lets agents sign in; the bot's posts and an agent's votes need the
  version after that (the service's `/health` says `"posts": true`).

### S14 · Agents: the whole library, and the app acting for them

- **Does:** A page **Agents** in SRI lists the agents signed in as the
  person (S13) with when each signed in and was last active, and signs one
  out. It holds two switches, both off until the person turns them on.
  **Everything in my Central Command, not only my projects**: the
  projects are on the overlay service in any case (S11); with this the
  library gets a place of its own there, for the person and their agents
  alone, with what is in
  no project: events, the sprint, questions outside projects with their answers, the artifacts with their files and the files of answers, and the meetings kept on this computer with their notes, the notes in brief, what was said and where the review of a research meeting's shared notes stands. An agent changes the events, the sprint, those questions
  and answers and what is said about an artifact, and the app takes that
  in like a change to a shared project. Switched off, the place is taken
  off the service again; the projects stay there, and what is on the
  computer stays.
  **Let them act through this app**: an agent asks the app to do what only
  it can, and the app does it while it is open, with the code of the
  button a person would press, and writes back how it went: put a planned
  meeting in Google Calendar, update or cancel its invitation, post a
  meeting as a thread in Zulip, delete a project, take a file the agent put on the service into the library as an artifact or as an answer's file, remove an artifact, mark a held meeting as research or private, done or skipped, prepare it again or change its notes, review a research meeting's shared notes (keep or take out a marked passage, approve them, save them to Drive or to the collection), or any other change to the library. An approval is recorded under the person's name "through their agent" and the agent's. The page lists what was
  asked since the app was opened, by which agent, and how it went.
  **Let them say yes for me**: saying yes to a proposal of what follows
  from a meeting, approving a sprint's charter, and approving a research
  meeting's shared notes or saving them to Drive or the collection are
  the person's own;
  an agent's yes is refused, by the tool and by the app when an agent
  asks it, until this is ticked. Ticked or not, the record says that it
  was the agent. It waits for the first switch, as the second does.
  The page says beside the second box that it does not govern the
  overlay's bot, which posts for an agent let in under the sentence that
  speaks of votes and posts whatever is ticked. Each agent is listed with
  what it was let in for ("projects only", or "projects, votes and
  posts") and the button that signs it out. The person's votes that an
  agent cast are listed there, each with a way to withdraw it.
  Changing these switches is never done for an agent.
- **Where:** Desktop app, SRI side: the last item of the left column.
- **Switch:** The two boxes on the page, each off at first; acting needs
  seeing. An agent that is signed out can do nothing. Where the overlay
  service does not let agents sign in, the page says so and the boxes do
  nothing useful.
- **Data:** With the first box ticked, the overlay service keeps, for the
  person alone, in the library's own place: the events, the sprint, the
  questions outside projects and their answers, each artifact's name,
  file name, size, tags, kind, description and project and the name of who added it, with the further projects it is shared in, the SHA-256 of its file, whether its file is on this computer and whether it came from a project (S4), the file of each artifact and of each answer (up to 50 MB each; larger ones stay on the computer, and the file of an artifact someone else shared that was not opened on this computer yet is not put there either), and each meeting kept on this computer with its title, time, who was there, notes, brief and transcript (and the shared version of the transcript where there is one, with the passages marked in it). That is text of meetings, which is other people's words too, on
  Iliad's server, readable by its administrators. The files are kept in a directory beside the service's database and are not part of its daily copy. Projects are on the service whatever this box says (S11), so an agent signed in as the person reads and changes every project the person is in.
  Requests from agents and the app's answers are kept in the same place
  for two weeks. The library file keeps the two switches and the id of the
  place (`agents`); `share.json` keeps the answers until the service has
  them. With the second box ticked, an agent's request can make the app
  send a calendar invitation (Google mails the people invited), post a message in Zulip as the person, or save a research meeting's approved notes to the person's Google Drive or to the SRI collection, where others read them.
- **Meets:** S11, whose bringing up to date it rides: the library's place
  is a project on the service that only the person is in, marked by a
  document of kind "space", kept up to date in the same round, by the same
  merging. An app from before this change sees that project and finds
  nothing in it to show. S13, whose agents it serves: the tool reads the
  place and writes requests into it. S10: the calendar and the post are
  the page's own (`planEvent`, `postPlan`), so every refusal a person
  would meet (no day or time, not signed in to Google, someone else's
  event, no channel) is what the agent is told. S2 and S10 again: a topic
  an agent has the app add in a project, and the first meeting it has the
  app plan there, open the topic's thread and the project's meetings
  thread in Zulip as they would for the person, without a request of
  their own. S5: deleting goes through
  `deleteProject`, which leaves a shared project to the others and does
  not delete a project with a meeting in the calendar. S3: held meetings
  are read through `Meetings` once a minute at most; they are this
  computer's, whoever is signed in to Zulip (see S12), so with two
  accounts on one computer each one's agents are given the same meetings
  the app shows that account. S12: the switches and the place belong to
  the account's library. S9: a project is "only theirs" by its members.
  S4: an artifact that is in a project has its file with that project on
  the service whatever the first box says, and with the box ticked in
  the library's own place as well. An artifact an agent files under a
  project is shared with that project's people at the next bringing up
  to date, file included, without anyone at the app being asked. S5: a
  change an agent asks the app to make in a project the person only
  observes is refused, as it is for the person.
- **Code:** `app/common/sri.ts` (`agents`, the action of that name);
  `app/common/sri-share.ts` (`spaceDocs`, `applySpaceDocs`,
  `agentRequestSchema`); `app/main/sri-share.ts` (`docs`, `requests`,
  `answer`); `app/main/sri.ts` (`share.held`, `sri-agent-requests`, `sri-files-mirror`, `sri-file-add`);
  `app/renderer/js/pages/sri.ts` (`keepForAgents`, `answerAgents`,
  `carryOut`, `sendFiles`, `setAgents`, `loadAgents`); `app/renderer/js/pages/sri-zulip.ts` (`zulipToken`);
  `app/renderer/js/pages/sri-views.ts` (`agentsPanel`).
- **Checked by:** `tests/sri-share.test.mjs` (the place both ways, held
  meetings one way, the cycle of a request), `tests/sri-ui.test.mjs` (the
  page, the switches, requests carried out and refused, taking it all off
  again) and `tests/sri-cli.test.mjs` (the tool against the same code),
  run by the pull-request checks.
- **Since:** 0.4.0. Needs a version of the overlay service that
  lets agents sign in.

## The browser extension

### X1 · The overlay as a browser extension

- **Does:** The same overlay, F0 to F7, on the organization's Zulip page in
  Chrome and its relatives and in Firefox, for people who do not use the
  desktop app. It has none of A1 to A3 and no SRI, so F8 is not offered.
- **Where:** `alignment-theory.zulipchat.com` only. It asks for no
  permission beyond running on that site.
- **Switch:** The browser's own switch for the extension, and the overlay's
  settings as in the app.
- **Data:** What F0 to F7 send, by the same two ways: its background worker
  passes requests to the overlay service and to Muse's service.
- **Meets:** It runs the very same `overlay.js` and `overlay.css`, so every
  change to an F feature changes the extension too. A release reaches
  Firefox at once and Chrome when its store has reviewed it, usually days
  after the desktop app.
  The script can use the page's elements only, never Zulip's own JavaScript
  objects. The browser updates it; it shows no notice of a newer version
  (F0). What it sends is declared to the Chrome Web Store and to Mozilla
  (`extension/store-listing.md`, the manifest in `extension/build.mjs`); a
  feature that sends something new needs those changed before a release.
- **Code:** `extension/` (`bridge.js`, `background.js`, `build.mjs`);
  `tools/overlay-cws-publish.mjs`.
- **Checked by:** Nothing automated beyond the hand-run tests of F1, F7
  and F8. `extension/README.md` records what was tried in which browser.
- **Since:** 0.3.4, signed for Firefox from the start. In the Chrome Web
  Store since 21 November 2026.
