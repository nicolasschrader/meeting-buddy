# Contract: server info

`GET /v1/server/info` is public. Apps read it before they offer team features or sign-in.
The example is [examples/server-info.json](examples/server-info.json): a server with everything turned on. The version in it is the one tests use.

## Promises

| # | Promise | Today |
|---|---|---|
| 1 | No field that a shipped app needs goes away, changes its type or becomes `null`. The list is [examples/server-info.required.json](examples/server-info.required.json): `always`, and `withLiveChat` whenever `liveChat` is not `null`. The list never gets shorter: installed apps stay | Holds: `contracts.test.ts`, `ServerContractTests.swift`. Each keeps what installed apps need written out on its own, apart from the list, and fails when the list or the answer falls below it |
| 2 | `liveChat` is complete or `null`. Apps built before `9c660c65` refuse the whole answer, sign-in included, when it is there but a field is missing | Holds: same tests |
| 3 | `app` is exactly `Meeting Buddy Server`. The iPhone takes anything else for another server | Holds: same tests, `ServerSyncClientTests.swift` |
| 4 | New fields may be added. Apps ignore what they don't know, so a new field must never be the only place for something an older app has to know | Holds: both tests of `liveChat` in `LiveChatWireTests.swift`; for the Mac only read |
| 5 | The answer names no account, team, address or key, and nothing that only an operator should know | Holds: the server test compares the whole answer with the example |

`features.liveChat` is not on the list: servers from before the chat don't send it, and apps take a missing one as "no chat".
Servers from before the chat (`f21476ae`) send neither `features.liveChat` nor `liveChat`; apps still have to accept that.

## Changing it

1. Change the server and the example together. The server test compares the whole answer with the example.
2. An app that starts to need a field adds it to the list. The Swift test fails until it does. When that app ships, the field also goes into what both tests keep for installed apps.
   An app that stops needing a field changes neither: the apps already installed still need it.
3. A server that doesn't send a field yet must not break an app that wants it: such a field is optional in the app.
