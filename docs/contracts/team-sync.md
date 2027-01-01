# Contract: sync of team content

`POST /v1/sync/push` and `GET /v1/sync/pull`, for what a team shares. The server reads this content. Private content is not part of this contract.

## One change

A change has a `mutationId`, made once by the device and kept for every retry.

| # | Promise | Today |
|---|---|---|
| 1 | One change is one unit, together with its receipt (the stored answer): all of it is there, or nothing | Gap, 1-06: the change, its side effects and the receipt are separate steps |
| 2 | The answers of a push stand in the order of the changes, one each. Each change is its own unit: when a later one fails, earlier ones stay, and sending the whole batch again is safe | Holds as long as nothing breaks off in between: `sync.ts`, `sync.test.ts`. Gap when it does, 1-06 |
| 3 | `status` is `ok`, `conflict`, `merged`, `rejected` or `forbidden`. There will be no sixth: a shipped iPhone app can't read the whole batch then | Holds (read): `sync.ts`, `ServerSyncModels.swift` |
| 4 | `merged` has a `canonicalId` and a `serverRecord`. `ok` has a `record`. `rejected` and `forbidden` have a `reason`. None of these is ever `null`: the Mac app reads into them without asking | Holds (read): `sync.ts`, `engine.ts` |
| 5 | The same change sent twice at the same time is applied once; the other request gets the receipt | Gap, 1-06, also when the two come through two teams. Without a receipt yet, each team decides for itself: mostly only one applies it, but a new meeting can end up in both. The receipt goes to the team that stores it first, and that can be the one that only refused. The team that has the change then answers `no_access` |

## Who may change what in a meeting

Decision D-17. Checked by the service, and again by the store for the row as it is when it writes. A refused change is refused whole: nothing in it is applied, and no conflict copy is made.

| # | Promise | Today |
|---|---|---|
| 1 | Only the owner takes a meeting out of its folder or moves it to another one. The right to write in the folder, or being an admin of the folder or the team, is not enough: `only_owner_moves_meeting`. A change may name the folder the meeting is in already | Holds: `meeting-owner.test.ts`, with both stores and on Postgres 16 |
| 2 | Filing a meeting in a folder, and sharing it there for the first time, needs the right to write there: `folder_not_writable` | Holds, same test |
| 3 | After a take-back the owner shares the meeting again in the folder it is still in, without a role there. That it was shared there is the server's own record, made at the take-back. Nothing in a request sets it, and no answer shows it. Once the meeting has left the folder, that folder is like any other: rule 2 counts | Holds, same test. Limit: what was taken back before the server had the record needs the right of rule 2 |
| 4 | Who is invited as an editor and may not write in the meeting's folder changes content: title, times, transcript, timeline, kind of note, summary, tasks. Deleting, restoring, the list of people and the calendar event are refused: `content_only`. Against an older version the answer is `conflict` as always, and nothing in the meeting changes | Holds, same test |
| 5 | A change by such an editor invites nobody, also not people somebody else put on the list. The owner's next change does | Holds, same test |

Deleting, restoring and inviting stay open to the owner and to whoever may write in the folder. Deleting a folder or no longer sharing it changes no meeting in it.

For rule 4 a field sent as it is stored is no change, so an app may send everything. The list of people counts as the same when it only names the address where there was no name: the Mac sends it back like that, and the stored list stays. The Mac from part 1-03j on names people, folder, sharing, event and deletion only when they were changed on that Mac, so a changed title can't invite anybody or move the meeting (`teamSyncRights.test.ts`); older ones name them every time. What an older Mac app left waiting when it is updated goes only where its own database proves what the person wanted. Sharing, folder, somebody else's list and a deletion without that proof stay on the Mac, set aside and counted (`teamSyncUpdate.test.ts`). One gap until part 1-03l: a Mac where the meeting is still private takes it back again whenever it signs in. Limit: an invited editor may still propose a task of the meeting to somebody in the team (`ownerLabel`). That person gets the task, not the meeting.

## "Busy" can be repeated

| # | Promise | Today |
|---|---|---|
| 1 | If the server can't get its turn to write in time, the request gets `503` with `server_busy` and `Retry-After`. The change it was at is rolled back whole and has no receipt | Gap, 1-04: writers don't wait for each other |
| 2 | Busy is an answer to the request, never the status of one change. It is never `400`, `401`, `403`, `413` or `422`: apps put changes aside or stop on those | Gap, 1-04 |
| 3 | Apps send the same changes with the same `mutationId` again and put nothing aside | Holds for any `503`: `teamSyncClient.test.ts`, `ServerSyncClientTests.swift`. Shipped apps don't read `Retry-After`, they wait by their own clock |
| 4 | Recording leases and the live chat never answer busy | Holds (read): nothing does. Kept by 1-05 |

"Can be repeated" means: sending it again is safe. It does not mean that every receipt is handed out again. That is the next section.

## Repeating a change

A change that has a receipt is **never applied again**, whatever the answer is. That a `mutationId` was used doesn't expire; how long the content of its receipt is kept is open (see the end of this section).

**The rule.** A stored answer is handed out only while the account may read the object in it, **today** and **in the team the receipt belongs to**. No object comes out that the account may not read today. Checked at every repeat, for every status:

1. The request comes through the team of the receipt. Through any other team there is no content, even if the account is still in both.
2. The account may read the object in the answer now. For `merged` that is the meeting in the answer, the `canonicalId`, not the id the device sent: the server never had that one. An answer that names only a conflict copy counts for the meeting of that copy. What the request names now never counts.
3. If the object belongs to a meeting, the account may read that meeting now. Two meetings count: the one named in the stored answer, and the one the object belongs to today. Both must be readable. Otherwise an account could take its task out of a meeting it can't read any more, or point its time entry elsewhere, and get the old copy. This is on purpose stricter than pulling, where a task or a time entry stays visible to its people.
4. Something deleted counts as no access. Only the answer to the deletion itself is still handed out, to an account whose access has not ended otherwise. A change that deletes again counts as the deletion too, also with other fields in it. The answer to any other later change of something already deleted is not handed out. Limit: the server tells a deletion by its two time stamps, `deletedAt` being set and equal to `updatedAt`, so another change applied in the same millisecond as a deletion counts as one. Its answer carries the copy of the deleted thing from that moment and needs the same access. For a task or a time entry that includes its meetings: when one of those is deleted, the answer to deleting the task doesn't come either.

A stored answer the server doesn't recognise, or that was emptied, is refused the same way, for everyone and also for the owner, and the rest of the batch goes on. What an emptied receipt gives its owner is settled by 1-33.

What comes out is the copy from the first answer, not today's state. Who may still read the meeting also gets what it said then, including a passage that was cut since. After a take-back and sharing it again that is the state from before the take-back, until 1-33 empties receipts.

Otherwise the answer is this and nothing else:

```json
{ "mutationId": "…", "status": "forbidden", "reason": "no_access" }
```

It is the same for every cause and does not give away the earlier status, `canonicalId`, `conflictNoteId`, the team, or whether the thing still exists. `forbidden` is used because both shipped apps take it for every kind of change, put the change aside and go on with the rest (read in `engine.ts` and `ServerSyncOutbox.swift`; 1-03b tests it). The price: the app counts such a change as refused although it was applied once.

| Stored answer | What is in it | Handed out only while the account |
|---|---|---|
| Meeting: `ok`, `conflict`, `merged` | title, transcript, attendees, calendar event, reference to the audio file | may read the meeting in the answer |
| Summary: `ok`, `conflict` | text, and the id of the conflict copy | may read the meeting |
| Own notes: `ok`, `conflict` | own text | may read the meeting |
| Task: `ok`, `conflict` | text, quote and speaker from the transcript | may read the task, and both meetings of rule 3, as far as there are any |
| Time entry: `ok` | label, which is often the meeting's title, and note | is the owner, and may read both meetings of rule 3. A meeting this team never had takes no access away, even if the server knows it from another team: after a change of team the Mac sends all its time entries again. Each of the two ids is checked by itself: an unknown one today doesn't open an entry whose stored answer names a meeting the account can't read |
| Folder: `ok` | name, settings | may read the folder |
| `rejected`, `forbidden` | only a reason | asks through the same team |

The conflict copy itself can carry the meeting's title: the server writes it in when the device sent none. It is read like any note, so only with access to the meeting.

**Limit: a person's own task text is not safe on the device after this answer.** The answer itself changes no text there. A later pull can:

| Own text in | What happens to it after `no_access` |
|---|---|
| Meeting, own note, summary | Not lost. When the first answer was `conflict`, or `merged` with another title or transcript, the server kept what was sent as a conflict copy (read). That copy can be read again only with access to the meeting. **Mac:** once the account can't read the meeting any more, nothing newer comes by pull and the text stays, also after a new `epoch` (measured for an own note, `1-03/review-logic` and `1-03/fix1/review-logic`). **iPhone:** the text stays until a new `epoch`. That removes every meeting the account can't read any more, with the own note, also without this answer (measured for an own note, `1-03/fix1/review-logic`). The iPhone never shows a conflict copy, and no screen shows the change that was put aside. Meeting and summary are only read |
| Time entry, folder | Not lost. `ok` is the only answer with content, so the server took what was sent (read) |
| **Task** | **Can be replaced without a copy.** The server keeps none for a task, and a task can still come by pull, always to who created it or has it assigned |

It hits a task whose first answer was `conflict`, when the account can't read its meeting any more, or the task or the meeting was deleted. After an earlier `ok` the server has the text. The pull that replaces it can be the one in the same sync, a later one, the one after a new `epoch`, or the catch-up of 1-08. The own text is then left only in the change that was put aside, and no screen shows that.

- **Mac:** measured for the same sync (`1-03/review-logic`), for a later pull, a deletion and a new `epoch` (`1-03/fix1`). With `conflict` it keeps a copy, with `no_access` it does not.
- **iPhone:** measured for a task added there, in the same sync, a later pull and a new `epoch` (`1-03/fix1`). It keeps no copy after a real `conflict` or after any refusal either, and a new `epoch` removes a refused task altogether.

The catch-up of 1-08 isn't built yet. It follows from the later pull: it brings the same row again.

This is a price of giving nothing away, not a promise, and no test may pin it. 1-03c (Mac) and 1-03d (iPhone) will keep the text in new builds, both before a server with 1-03b is released. Builds that are already installed keep this limit until they are updated.

**Today: rules 1 to 4 hold for every kind of answer.**

- **Rule 1 holds** (1-03b-1): `stored-answers.test.ts`, with both stores and against the real server on Postgres 16, for every status, for a member of both teams and for a removed one. Receipts from before count too: the database always kept their team.
- **Rules 2 and 4 hold for meetings, own notes and summaries** (1-03b-2): `stored-answers.test.ts`, with both stores and against the real server on Postgres 16, for `ok`, `conflict` and `merged`: taken back, deleted, removed from the folder, folder deleted or no longer shared, meeting moved to another folder, no longer an admin of the team. With the access the content comes back. Who is removed from the team gets `403` for the whole push there.
- **Rules 2, 3 and 4 hold for tasks, time entries and folders** (1-03b-3): same test, same three servers, for `ok` and, for tasks, `conflict`: the same losses, and a task given to someone else, a task or time entry taken out of a meeting or put into another one, and deleting again for every kind. The limit of the same millisecond and answers that are emptied or not recognised are tested in process, with both stores.
- **Receipts from before count too**, for every rule, tested in process only; on Postgres 16 with 1-03b-4.

**What a repeat has to match** (proposed here, settled and built by 1-06). Kind and target of the change, not its content: after a take-back the Mac sends only the take-back under the same `mutationId`. One exception for the target: after `merged` the Mac rewrites waiting notes, tasks and time entries to the `canonicalId` and keeps their `mutationId`, so a note then names the other meeting. Anything else gets `rejected` with `mutation_id_reused` and no content. Access comes first: without access today the answer is `no_access`, whether the repeat matches or not. Gap, 1-06: nothing is compared.

**Not decided here:** how long the server keeps the content of receipts and what others contributed after a take-back (decision D-14, part 1-33). An emptied receipt still counts as a receipt: it is not applied again, and who has no access today gets the answer above. What the owner gets is settled by 1-33, because the Mac catches up on a take-back through the repeated `ok`.

## Pulling

| # | Promise | Today |
|---|---|---|
| 1 | Nothing is skipped because of the order in which writers commit: who pulls on from their `cursor` gets every change of this team they may read, also one that got its number earlier and was committed later | Gap, 1-04 and 1-05: a device can pass a number that is not committed yet. 1-08 brings back what was missed |
| 2 | Every access given later writes what it opens up into the change log again, so the next pull delivers it | Holds for joining a folder and for sharing a meeting: `sync.test.ts`. Gap for sharing or restoring a folder, 1-05 |
| 3 | `cursor` belongs to one team and one `epoch`. A new `epoch` means: read everything again | Holds: `ServerSyncClientTests.swift`, `teamSyncClient.test.ts` |

This needs one server process with every writer on the state of 1-05. Not promised: every state in between, and a notice when access ends. The change then just stops coming. The Mac keeps its copy. The iPhone keeps it until a new `epoch`, which removes what the account can't read any more.

## Backups

**Once the server has answered a request again, an older backup must not be put back.** The server would give out numbers again that devices already know for other content: changes get lost without a conflict. The `epoch` doesn't help, it is in the backup too. Safe is only a backup from a server that has answered nothing since.

Today nothing stops an operator. The guide says it in its first paragraph with 1-07. A safe way back is a project of its own.
