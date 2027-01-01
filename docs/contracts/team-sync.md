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
| 5 | The same change sent twice at the same time is applied once; the other request gets the receipt | Gap, 1-06 |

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

**The rule.** A stored answer is handed out only while the account may still read what is in it, **today** and **in the team the receipt belongs to**. It never gives more than reading the same things fresh in that team would. Checked at every repeat, for every status:

1. The request comes through the team of the receipt. Through any other team there is no content, even if the account is still in both.
2. The account may read the object in the answer now.
3. If the object belongs to a meeting, the account may read that meeting now. This is on purpose stricter than pulling, where a task or a time entry stays visible to its people.
4. Something deleted counts as no access. Only the answer to the deletion itself is still handed out, to an account whose access has not ended otherwise.

Otherwise the answer is this and nothing else:

```json
{ "mutationId": "…", "status": "forbidden", "reason": "no_access" }
```

It is the same for every cause and does not give away the earlier status, `canonicalId`, `conflictNoteId`, the team, or whether the thing still exists. `forbidden` is used because both shipped apps take it for every kind of change and keep the person's own text on the device (read in `engine.ts` and `ServerSyncOutbox.swift`; 1-03b tests it). The price: the app lists such a change as refused although it was applied once.

| Stored answer | What is in it | Handed out only while the account |
|---|---|---|
| Meeting: `ok`, `conflict`, `merged` | title, transcript, attendees, calendar event, reference to the audio file | may read the meeting |
| Summary: `ok`, `conflict` | text, and the id of the conflict copy | may read the meeting |
| Own notes: `ok`, `conflict` | own text | may read the meeting |
| Task: `ok`, `conflict` | text, quote and speaker from the transcript | may read the task, and its meeting if it has one |
| Time entry: `ok` | label, which is often the meeting's title, and note | is the owner, and may read its meeting. A meeting this server never had takes no access away: then the entry is handed out |
| Folder: `ok` | name, settings | may read the folder |
| `rejected`, `forbidden` | only a reason | asks through the same team |

The conflict copy itself can carry the meeting's title: the server writes it in when the device sent none. It is read like any note, so only with access to the meeting.

**Today: gap, 1-03b.** The server looks for the account and the `mutationId` only, not for the team, and hands out whatever is stored. Measured with both of its stores (`1-03`, `00` and `00c`; `1-02/fix1`): after a meeting was taken back, after it was deleted, through another team, and through another team after the account was removed from the first. Out came all of the above, for `ok`, `conflict` and `merged`. No test may pin this, and no example file shows a repeat with content.

**What a repeat has to match** (proposed here, settled and built by 1-06). Kind and target of the change, not its content: after a take-back the Mac sends only the take-back under the same `mutationId`. One exception for the target: after `merged` the Mac rewrites waiting notes, tasks and time entries to the `canonicalId` and keeps their `mutationId`, so a note then names the other meeting. Anything else gets `rejected` with `mutation_id_reused` and no content. Gap, 1-06: nothing is compared.

**Not decided here:** how long the server keeps the content of receipts and what others contributed after a take-back (decision D-14, part 1-33). An emptied receipt still counts as a receipt: no content, not applied again.

## Pulling

| # | Promise | Today |
|---|---|---|
| 1 | Nothing is skipped because of the order in which writers commit: who pulls on from their `cursor` gets every change of this team they may read, also one that got its number earlier and was committed later | Gap, 1-04 and 1-05: a device can pass a number that is not committed yet. 1-08 brings back what was missed |
| 2 | Every access given later writes what it opens up into the change log again, so the next pull delivers it | Holds for joining a folder and for sharing a meeting: `sync.test.ts`. Gap for sharing or restoring a folder, 1-05 |
| 3 | `cursor` belongs to one team and one `epoch`. A new `epoch` means: read everything again | Holds: `ServerSyncClientTests.swift`, `teamSyncClient.test.ts` |

This needs one server process with every writer on the state of 1-05. Not promised: every state in between, and a notice when access ends. The change then just stops coming, and the device keeps its copy.

## Backups

**Once the server has answered a request again, an older backup must not be put back.** The server would give out numbers again that devices already know for other content: changes get lost without a conflict. The `epoch` doesn't help, it is in the backup too. Safe is only a backup from a server that has answered nothing since.

Today nothing stops an operator. The guide says it in its first paragraph with 1-07. A safe way back is a project of its own.
