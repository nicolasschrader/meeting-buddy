# Function Register

It answers one question before new code is written: does this already exist? Started with part 1-01 of `PLAN.md`; older functions are not listed yet, so search the code too.

- **Before new code:** search this table and the code. Something fits → use or extend it.
- **After new code:** add or update the line in the same commit, for every function another file can use. Private helpers stay out.
- **Removed or renamed:** change the line in the same commit. A line that points nowhere is a bug.
- **Errors:** say what the caller gets when it fails. "Returns empty" hides a failure and needs a reason.

| Function | File | What it does | On failure |
|---|---|---|---|
| `pnpm testenv up\|status\|down [mb-test]` (command, in `server/`) | `server/testenv/testenv.ts` | Starts, checks or removes the throwaway server, Postgres 16 and mail catcher; every `up` is empty and has new keys. "Ready" means its own containers run and Docker holds both ports, checked before the first request | Exit 2 for another project name or wrong usage, before Docker is asked; exit 1 when Docker is not local or fails, a container is not provably from this folder, `compose.yml` opens another port, another program holds a port, or something does not run or answer. A failed `up` stops only the containers it started |
| `seedLegacy(db, { at, chatKey, password })`, ids in `LEGACY` | `server/test/legacyData.ts` | Fills an empty database with the fixed, made-up data of an installation in use, for tests of upgrades and existing data; what is in it: the list in `legacyData.test.ts`. Same input, same rows. Returns the device that is behind a gap in the change log | Throws when the database already has accounts, or when a row does not fit the schema; then nothing is written |
| `dumpRows(db)` | `server/test/legacyData.ts` | Every row of every table as text in a fixed order, to compare two databases or one before and after | Passes the database's error on |
| `Repo.getReceipt(ctx, mutationId)`, `Repo.saveReceipt(ctx, mutationId, result)` | `server/src/db/repo.ts` | The stored answer to a change of this account, with the team it was applied in. Finds receipts of other teams too, so never hand `result` out from here: only `SyncService.push` does, after its check in `repeat`, and a test fails when a second place reads receipts. Saving keeps the first receipt | `null` when the change was never applied; passes the database's error on |
| `Repo.getNoteById(ctx, id)` | `server/src/db/repo.ts` | One note of any kind, also a conflict copy, when the account may read it: summaries, and its own. A note of a deleted meeting comes too, so check the meeting as well | `null` when there is none or the account may not read it; passes the database's error on |
| `Repo.getTimeEntry(ctx, id)` | `server/src/db/repo.ts` | One own time entry of this team, also a deleted one | `null` when there is none, or it is someone else's or another team's; passes the database's error on |
| `Repo.teamHasMeeting(orgId, meetingId)` | `server/src/db/repo.ts` | Whether this team ever had the meeting, deleted or not. Checks nobody's access, so never answer a request with it directly: it tells "not yours to read" from "never here", which `getMeeting` doesn't | `false` when the team never had it, also when another team does; passes the database's error on |
| `teamApi(call)` | `server/test/harness.ts` | `team` and `push` over the real routes, for any `call`; `harness` has them built in | Throws with the server's answer when a team, a member or a push is not accepted |
| `startServer(kind)`, `SERVER_KINDS`, `canRun(kind)` | `server/test/liveServer.ts` | One test against both stores and, as `postgres 16`, against the running server of `pnpm testenv up`; that kind runs only with `MB_TESTENV_RUNNING=1` and otherwise shows as skipped. At most three accounts in ten seconds there, and no `db` and no `advance` | Throws when `pnpm testenv status` is not ready or a sign-up fails |
