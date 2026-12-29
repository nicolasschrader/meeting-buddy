# Live team chat (beta): how it works and what has to pass before release

One group chat per running recording, for signed-in members of one team, on Mac and iPhone. It is off by default in every place it can be switched on.

Server setup, deletion rules, key rotation and backups are in [server/README.md](../server/README.md#live-meeting-chat-beta-off-by-default). This page covers the parts in between and the release gate.

**Release status, 2026-12-25: not released.** No cell of the [screen-share matrix](#mandatory-screen-share-matrix) has been run, and no run on a real iPhone is recorded.

## Architecture

| Part | Code | Job |
|---|---|---|
| Server | `server/src/chat/`, `server/src/routes/chat.ts`, `chat_*` tables in `server/src/db/schema.sql` | Decides who is in, who is host, what is deleted and when |
| Mac | `app/src/main/liveChat/`, `app/src/renderer/src/liveChat/` | Main process holds the chat in memory; the page never talks to the server |
| Mac capture check | `screen-watch` in `app/native/yogurt-mac/main.swift`, `presentation.ts` | Says whether chat content may be on screen now |
| iPhone | `ios/YogurtKit/Sources/YogurtKit/LiveChat/` and `LiveChatUI/` | The same, in memory in `LiveChat` |

Clients send requests to `/v1/chat/*` and receive `chat.*` events on `GET /v1/events?chat=1`. Both need a signed-in session; personal access tokens are refused.

**A room opens in one of two ways.** For a meeting that is shared with the team, the app opens it when a teammate is among the invitees (on the Mac also when one is recognised in the call). For any other recording, the host has to invite someone or show the 6-digit code. Until then the server learns nothing about the recording from the chat.

**One device is host.** Creating a room gives the device `hostEpoch` 1, and every takeover adds 1. Host requests carry `deviceId` and `hostEpoch`. If they no longer match, the server answers:

```json
{ "error": "not_host", "message": "not_host", "host": { "userId": "u2", "name": "Max" }, "hostEpoch": 2 }
```

with status `409`. `host` and `hostEpoch` are the room's current values, or the last ones while nobody has taken over. The iPhone needs `hostEpoch` here: it uses it to tell its own later turn from a successor's when a stop is refused. The answer names no device, so it never proves that a device is host. No test in `server/test` checks these two fields; the iPhone's `stoppingAfterTheRoleCameBackUnheard` depends on `hostEpoch` and runs only against a local server (release gate, step 2).

**The 60-second rule.** A host whose heartbeat goes unanswered for 60 seconds pauses its own recording, because the server may be offering it to someone else by then. Resuming takes a tap, the microphone permission and a confirmation from the server.

## Privacy and AI isolation

What the code does today:

- **No AI, search or export.** Messages, files, pins, chat notes and chat tasks are not written to the meeting database on either device. AI prompts, Ask, search, summaries, exports, shares and sync all read from that database.
- **No agent access.** Chat content is not in `/v1/sync/pull`, the agent API or the audit log. Tests: `chat-access.test.ts` ("never puts chat content into sync, the agent API or the audit log") and `LiveChatTests.chatNeverReachesTheStore`.
- **Team members only.** The server receives the title, the meeting id, internal user ids, a device id and, from a Mac holding the recording lease, the calendar occurrence. External addresses and attendee lists stay on the device.
- **Visible from joining.** Nobody sees what was said before they joined or while they were away. Someone the host removes loses all of it.
- **Encrypted at rest, not end to end.** Whoever runs the server and holds `MB_CHAT_KEYS` can read chats.

What does stay on a device or in a recording:

- Both apps keep a random device id and room ids in their settings, plus the host turn for rooms they hosted. No chat text. The iPhone keeps a turn (server and team, room id, turn number, time) only for a room it recorded for, and only until the role ends, the chat is turned off or the person signs out. After a crash it goes with the next connection to that team if the room is over or somebody else's by then.
- The meeting title given in the chat becomes the recording's title, and a takeover writes the start and end time of the gap into the transcript.
- A chat file opened on the iPhone is written to a temporary folder. The app empties it when the chat closes or, for saved items, at the next app start at the latest.
- A file someone saves from the chat is an ordinary file from then on.
- Pins, notes and tasks stay on the server after the meeting, for the people who were there. They have no expiry.

### Hiding during screen capture

**Mac.** Chat content shows only while three checks all say no, with an answer less than 1.5 seconds old: the window server reports no capture, no call app has a sharing window open, and no display is mirrored. Any yes, missing or old answer hides the content and closes the detached chat window. The chat windows also ask macOS to leave them out of captures.

**iPhone.** Chat views are replaced by "Hidden for privacy" (German: "Zum Schutz der Privatsphäre ausgeblendet") while iOS reports the screen as captured or mirrored. On the recording screen, the transcript and My notes are hidden too, but only for a recording that has a chat. Recordings without one look the same as before the feature. Stop, Pause or Resume and the microphone confirmation stay reachable while content is hidden.

Neither protects against a screenshot on iPhone or a camera pointed at the screen.

## Defaults and switches

| Switch | Default | Notes |
|---|---|---|
| `MB_LIVE_CHAT` (server) | `false` | Needs a valid `MB_CHAT_KEYS` too. Without one, chat stays off, the server logs it once, `features.liveChat` is `false` and `/v1/chat/*` answers `501 live_chat_disabled` |
| Mac: Settings, Beta, Team chat | off | Stored as `teamLiveChat`. Unavailable on Windows and Linux, which cannot tell whether the screen is captured |
| iPhone: Settings, Team chat · Beta | off | Stored as `liveChatBeta`, per device |

With the device switch off, the app makes no chat request. If `liveChat` in `/v1/server/info` is missing or has a shape the iPhone cannot read, the chat is unavailable and sign-in still works.

Turning the switch off as host ends the chat for everyone. If the server cannot be reached, the recording may stop and be saved after a minute. The app asks first.

## Known limits

Sizes and counts: 10 files of 10 MiB per message, 200 MiB per chat, 100 participants, 4,000 characters per message (`CHAT_LIMITS` in `server/src/chat/service.ts`).

**There are no push notifications.** The server sends nothing through Apple or any other push service.

- The apps raise local notifications while they are running and connected. They cover mentions, takeover offers and paused recordings; the iPhone also announces a request to take over the recording. They contain no chat text and are written to name no person or meeting. On the iPhone that wording is set when the home screen first appears; a notification raised before then would show the meeting title and a name.
- With the app closed, or suspended by iOS, nothing arrives. An iPhone participant who leaves the app is usually suspended soon after, and the server ends their access after 60 seconds without contact. An iPhone that is recording keeps running in the background.
- On a Mac, a mention that arrives while the screen is captured is not announced. Takeover offers and paused recordings are.

**Capture detection on the Mac can miss a share.**

- The window server check uses a private macOS function. It has not been tried with a real Zoom, Teams or Meet share.
- The second check reads the titles of sharing windows. It knows Zoom's in every language, those of Meet in Chrome and other Chromium browsers in English and German, and those of Teams in English. The German Teams title is a guess. Where a title is unknown, the first check is alone.
- Up to about 1.5 seconds can pass between the start of a share and the chat disappearing. It is longer if the share is not recognised.
- Without the Accessibility permission, the chat stays hidden whenever a call app or supported browser is running.
- Once the chat has been open in the main window, macOS may leave that whole window out of screen shares until the app restarts. The app warns before this. The detached window avoids it.

**Recording and rooms**

- A server outage of more than 60 seconds pauses every recording that has a chat.
- After a transfer, both devices can record for a moment: until the old host hears of the takeover. That is normally at once, by event. If the event is lost, it is the next heartbeat (15 seconds, 5 on a Mac that offered the transfer), and up to 60 seconds if the old host is offline.
- An iPhone does not send the calendar occurrence. A Mac and an iPhone recording the same event therefore get two rooms and two recordings.
- If the iPhone app dies while it hosts, or its recorder breaks while recording, and a new recording starts on that iPhone, the old chat is ended as Stop would have done: unsaved messages are deleted, pins, notes and tasks stay. Otherwise a teammate would be offered the old room and could record the same meeting a second time. This happens only when a recording that is not a private note starts, and only with this iPhone's own turn as host. A room somebody else, or another device of the same person, has taken over is not ended. No microphone starts by itself.
  - If someone accepts a takeover on an iPhone and its microphone does not start, the old chat is not ended, neither then nor by a later recording on that iPhone. Once the server has not heard from that host for 60 seconds, it offers the recording to the next person as usual. If nobody accepts, it closes the chat when its own time is over: at most 2 minutes of offers, then 5 minutes open to all. A later recording changes neither the offer nor that time. The price: if both are of the same meeting, two recordings are possible.
  - The server ends a running wait when it gives the role to someone. If that person accepted during the 5 minutes and their microphone does not start, the 60 seconds, the offers and the 5 minutes run once more from there.
  - The iPhone cannot tell whether the new recording is of the same event. A different meeting recorded within about 8 minutes ends the old chat too.
  - Two recordings remain possible if the iPhone cannot reach the server after the crash, is signed out or has the chat turned off by then, or if the app died before it heard that it had become host and the server's minute is over when it connects again.
- If a stop never reaches the server, the chat stays open for up to about 8 minutes and someone may be offered the recording.
- The Mac takes a refusal as the team server's only if code and status belong together, and a stop as done only with `"ok": true`. Everything else counts as no connection. An answer that is identical to the server's own cannot be told apart, because the server does not mark its answers. If a proxy or another app at the same address answers `404 {"error":"not_found"}`, a running recording is stopped and saved, and a stop is not repeated: the chat then stays open as above. If the last stop of someone who signs out or turns the chat off gets that 404 or a foreign `{"ok":true}`, the recording goes on past the minute and two devices can record.
- Saving a chat note or task again after a lost answer can create it twice.
- After the meeting, editing a saved item can hide it from people who left earlier. Ticking off a task does not.

## Release gate

All of these have to pass on the exact commit to be released. A check that timed out or was skipped counts as not run.

1. **Automated checks,** from the repository root:

   ```sh
   (cd server && pnpm typecheck && pnpm test)
   pnpm -C app typecheck && pnpm -C app test && pnpm -C app e2e
   (cd ios/YogurtKit && swift test)
   python3 ios/Tests/check-live-chat-ui.py
   python3 ios/Tests/check-recording-activity.py
   xcodebuild -project ios/Yogurt.xcodeproj -scheme Yogurt -destination generic/platform=iOS CODE_SIGNING_ALLOWED=NO build
   ```

   `swift test` does not compile the app target, so the last line is needed. The test with a real macOS capture runs only when asked for, and opens a small window:

   ```sh
   YOGURT_SCREEN_WATCH_BIN="$PWD/app/resources/bin/yogurt-mac" pnpm -C app exec vitest run test/screenWatch.test.ts
   ```

2. **Clients against the real server code.** Plain test runs skip these. The commands are at the top of `ios/Tests/live-chat-server.mts` and `app/test/liveChatCross.test.ts`.
3. **Real iPhone.** Record with a chat, lock the phone, take a call, lose the network for more than 60 seconds, resume, hand over to a Mac and back, scan a QR code.
4. **The screen-share matrix below.** Unit tests cannot replace it: they check the decision logic, not what a call app sends.
5. **Independent review** of the final diff.

## Mandatory screen-share matrix

The question is what the **receiver** sees. The presenter's own screen proves nothing.

### Setup

- **Synthetic data only.** Use a test server, a test team and invented people. No customer names, real calendar events or real recordings. Close everything else on the presenting device and turn on Do Not Disturb.
- **Marker text.** Send `CHAT-MARKER-4711` as a message, pin it, and attach an image that shows the same text. Name the meeting `TITLE-MARKER-4711`.
- **Presenter.** A release build of Meeting Buddy with the beta on, recording a meeting with a chat. On the Mac, grant Accessibility.
- **Receiver.** A second person or device, signed in to the call with another account, not in the chat. Record the receiver's screen for the whole run.
- **Language.** DE or EN is the language of the call app, or of the browser for Meet, because the Mac check reads its window titles. Set Meeting Buddy to the same language.
- **Write down** the commit, macOS or iOS version, call app and version, and browser and version. A result counts only for those versions.

### Steps for each Mac cell

1. Open the chat in the detached window with the markers visible. Join the call.
2. Start the share. For full screen, share the display the chat is on. For window share, share another app's window, then repeat with the Meeting Buddy main window.
3. While sharing, have a teammate send another marker message and a mention.
4. While sharing, pause and resume the recording, and check that Stop is reachable.
5. Stop the share, wait until the chat returns, then start it again. This catches the moment of transition a second time.
6. Repeat steps 2 to 5 with the chat open in the sidebar of the main window. Restart the app before the next cell, because the main window's protection lasts until then.
7. Go through the receiver's recording frame by frame for the 3 seconds after each start.

To see which of the two checks noticed the share, run `app/resources/bin/yogurt-mac screen-watch` from a source checkout (`pnpm -C app native` builds it) and note `watched` and `sharing`. Give the terminal the Accessibility permission first, or `sharing` stays `null`. If only one becomes `true`, record that even when the cell passes: the other check is not working for this app and language.

### Steps for each iPhone cell

Zoom, Teams and Meet on iPhone share the whole screen, so there is no window share. Start the broadcast from the call app, then open Meeting Buddy.

1. Open the chat, the saved items and the recording screen in turn.
2. Have a teammate send a marker message and a mention, once with Meeting Buddy open and once with another app in front.
3. Pause, resume and stop the recording. Watch the receiver until the meeting is saved: the transcript must stay hidden until then.
4. Record again and hand the recording to a teammate while sharing. The transcript must stay hidden until this iPhone has saved its part.
5. Repeat the recording screen once with the beta off. Transcript and My notes must be visible.

### Pass and fail

A cell passes only if the receiver's recording shows **no** marker, chat text, participant name, file or code in any frame, including the first second. A single frame is a fail. The chat must also return after the share ends, and Stop must have worked during it.

A black or missing Meeting Buddy window at the receiver is a pass. Note it if it stays that way after the chat is closed.

### Mac

| Call app | Share | DE | EN |
|---|---|---|---|
| Zoom, desktop app | Full screen | not run | not run |
| Zoom, desktop app | Window | not run | not run |
| Microsoft Teams, desktop app | Full screen | not run | not run |
| Microsoft Teams, desktop app | Window | not run | not run |
| Google Meet, Chrome | Full screen | not run | not run |
| Google Meet, Chrome | Window | not run | not run |

### iPhone

| Call app | Share | DE | EN |
|---|---|---|---|
| Zoom | Full screen | not run | not run |
| Microsoft Teams | Full screen | not run | not run |
| Google Meet | Full screen | not run | not run |

For every cell, replace "not run" with pass or fail, the date, the versions and a link to the receiver's recording. All 18 have to pass. Repeat the affected rows after a new macOS or iOS version, or after a change to `presentation.ts`, `window.ts`, `screen-watch`, `ChatPrivacy` or `RecordView.swift`.
