# Function Register

It answers one question before new code is written: does this already exist? Started with part 1-01 of `PLAN.md`; older functions are not listed yet, so search the code too.

- **Before new code:** search this table and the code. Something fits → use or extend it.
- **After new code:** add or update the line in the same commit, for every function another file can use. Private helpers stay out.
- **Removed or renamed:** change the line in the same commit. A line that points nowhere is a bug.
- **Errors:** say what the caller gets when it fails. "Returns empty" hides a failure and needs a reason.

| Function | File | What it does | On failure |
|---|---|---|---|
| `pnpm testenv up\|status\|down [mb-test]` (command, in `server/`) | `server/testenv/testenv.ts` | Starts, checks or removes the throwaway server, Postgres 16 and mail catcher; every `up` is empty and has new keys. "Ready" means its own containers run and Docker holds both ports, checked before the first request | Exit 2 for another project name or wrong usage, before Docker is asked; exit 1 when Docker is not local or fails, a container is not provably from this folder, `compose.yml` opens another port, another program holds a port, or something does not run or answer. A failed `up` stops only the containers it started |
