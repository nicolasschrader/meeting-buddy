# Contract: account

Signing out, confirming an address, joining a team. Nothing here gives or takes a key for private content (parts 1-25 and 1-30).

## Signing out

`POST /api/auth/sign-out` with `Authorization: Bearer <session token>`, `Content-Type: application/json` and the body `{}`.

| # | Promise | Today |
|---|---|---|
| 1 | It ends this one session. Afterwards the same token gets `401` on every protected route | Holds: `auth-preflight`, case S1. Lasting test: 1-09 |
| 2 | `200` is no proof. An app counts as signed out only when `GET /v1/orgs` with the same token answers `401` | Gap, 1-10 and 1-11: no app signs out at the server at all. `200` also comes for a made-up token and when deleting the session failed (S2) |
| 3 | "Disconnect" always disconnects on the device. If the server can't be reached, the person sees that, and the app catches up later | Gap, 1-10 and 1-11 |
| 4 | Every open event stream of this session ends at the next heartbeat (25 s) at the latest, with and without `?chat=1`, and nothing that happens after signing out reaches it | Gap, 1-09: only a stream with `?chat=1` ends. Any other stream still got a new task with its text (S3) |
| 5 | Other devices and agent tokens of the account stay signed in | Holds: S1. Lasting test: 1-09 |

An empty body gets `400`, and the session stays.

## Confirming an address

| # | Promise | Today |
|---|---|---|
| 1 | Opening a link changes nothing. The person first reads what will end, then agrees | Gap, 1-14: the link removes password, linked providers and all sessions at once (L2, L3, L5) |
| 2 | Only the person agrees, never the operator for them. Without a mailer the link alone does nothing on an unconfirmed password account; agreeing takes a session made with its password | Gap, 1-14b and 1-17: whoever reads the server log can use the link |
| 3 | There is a way without loss: link Google from the signed-in session. It confirms only when Google reports this very address as verified | Gap, 1-14 and 1-14b: works only in two steps, and no page offers it (G4) |
| 4 | No way confirms an account and leaves a password or a link to a provider that someone else may have set | Holds for the link and for signing in with Google or Apple (L3, G2, A1). Lasting tests: 1-14, 1-14b |
| 5 | Agent tokens from before the first confirmation end with it, on both ways, and the person reads that first | Gap, 1-16: they stay valid (L3) |
| 6 | Teams and roles stay, on every way | Holds: L3, G2, G4. Lasting test: 1-14 |

Open (decision D-13): what the person sees and can end at a confirmation without loss and at a password reset.

## Joining a team

| # | Promise | Today |
|---|---|---|
| 1 | A new membership needs a confirmed address, on every way: added by an admin, added through a folder, coming back, another team, founding a team | Gap, 1-12: an unconfirmed account joins and founds teams (`1-03`, F) |
| 2 | The refusal is `403` with `email_not_verified`. It says whose address is missing and names only ways that are open | Gap, 1-12: nothing refuses |
| 3 | Who is a member stays one. An unconfirmed member still reads, signs in and can get another role | Holds (read): nothing checks. Lasting test: 1-12 |
| 4 | Who is removed has no access to the team from then on, and open streams of that team end | Holds for routes and streams: `rbac.test.ts`. Gap for stored answers, 1-03b: see [team-sync.md](team-sync.md) |
| 5 | A team and a folder always keep an admin | Holds for removing the last admin of a folder: `rbac.test.ts`. Holds (read) for removing the last admin of a team and for changing the role of a folder's last admin: `orgs.ts`. Lasting tests: 1-13. Gap, 1-13: the only admin of a team or a folder can add themselves again as a viewer, and nobody is admin then (`1-03`, G and `00b`) |

Open (1-12 settles it): what someone gets who was removed and comes back. Today the old access to single meetings is back at once: added again as a viewer, the account is an editor of the meetings it took part in (`1-03`, E). The plan recommends that only the access given now counts.
