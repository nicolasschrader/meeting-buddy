# Contracts between the server and the apps

What the team server, the Mac app and the iPhone app promise each other. Who changes one side changes the contract first.

| Contract | About |
|---|---|
| [account.md](account.md) | Signing out, confirming an address, joining a team |
| [team-sync.md](team-sync.md) | Sync of what a team shares: one change, its answer, repeating it, pulling, backups |
| [server-info.md](server-info.md) | What a server says about itself before anyone signs in |

Private content that only your own devices can read gets contracts of its own (parts 1-25 and 1-26 of `PLAN.md`).

**Promise and today are kept apart.** Every promise has a "Today" column:

- **Holds**: today's server and apps do this. The column names the test or the run that shows it. **Holds (read)** means: read in the code, no test binds it yet.
- **Gap**: today's server does not do this yet. The column says what it does instead, and the part of `PLAN.md` that closes the gap. A gap is a defect, never a behaviour to rely on or to pin in a test.

The part that closes a gap adds the test that binds the promise and changes the column in the same commit.
Runs outside the repo are named by their folder in the build logs: `auth-preflight`, `1-02`, `1-03`.
