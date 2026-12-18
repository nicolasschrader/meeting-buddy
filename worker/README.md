# Meeting Buddy Live Co-Worker Worker

A self-contained container that joins a Google Meet as a silent participant (mic and camera off),
listens to the transcript that `server/` forwards, and produces deliverables on its own while the
meeting runs:

| Kind | Trigger (example) | Output |
|---|---|---|
| `spec` | "Can you write a spec for the onboarding flow?" | Markdown feature spec (`.md`) |
| `research` | "Buddy, research vector databases." | Cited Markdown brief (`.md`) |
| `excel` | "Put the Q3 budget into a spreadsheet." | Formatted `.xlsx` (openpyxl), opened in LibreOffice Calc on the virtual desktop |

The desktop (Xvfb 1280x800 + fluxbox) is visible through noVNC on port `6080`. Meet can present that
desktop on request.

## Run

```bash
docker build -t meeting-buddy-worker worker/
docker run -d --name coworker --shm-size=2g \
  -p 8790:8790 -p 6080:6080 \
  -v coworker-data:/data \
  -e WORKER_SECRET=$(openssl rand -hex 32) \
  -e VNC_PASSWORD=change-me \
  -e NOVNC_PUBLIC_URL='http://localhost:6080/vnc.html?autoconnect=1&resize=scale' \
  meeting-buddy-worker
```

On the server side, set `COWORKER_WORKER_URL=http://<worker>:8790` and
`COWORKER_WORKER_SECRET=<same WORKER_SECRET>`.

### Google sign-in (once)

The browser profile lives in `/data/browser-profile` (persistent volume). If Meet requires sign-in, or
Google shows a CAPTCHA or "unusual traffic" check, the session goes to `needs_login` and carries
`previewUrl` (noVNC). A human opens it and completes the sign-in. The worker keeps polling and joins
once the gate is gone. **The worker never solves, bypasses or hides from CAPTCHAs or anti-bot checks.**

If Google refuses to sign in inside the automated browser, sign in while no session is running with
a plain, non-automated browser that uses the same profile:

```bash
docker exec -it coworker /app/scripts/login-browser.sh   # then use noVNC, close the window when done
```

### Environment

| Variable | Default | Purpose |
|---|---|---|
| `WORKER_SECRET` | required (16 or more characters) | Bearer token for every route except `/healthz` |
| `PORT` | `8790` | Control server |
| `VNC_PASSWORD` | unset (no password, warns) | noVNC password. **Set it:** noVNC controls a signed-in Google browser |
| `NOVNC_PUBLIC_URL` | `http://localhost:6080/vnc.html?...` | Sent to users as `previewUrl` |
| `MAX_SESSIONS` | `1` | One persistent Chromium profile can only be opened once |
| `COWORKER_LLM_URL` / `_API_KEY` / `_MODEL` | unset (heuristics) | OpenAI-compatible, Anthropic (`api.anthropic.com`) or Ollama (`:11434`) |
| `COWORKER_LLM_PROVIDER` | inferred from the URL | `openai`, `anthropic` or `ollama` |
| `COWORKER_SEARCH_URL` | unset | Optional SearxNG-compatible JSON search, used in addition to Wikipedia |
| `COWORKER_CAPTURE_SOURCE` | `Entire screen` | Source Chromium auto-selects when Meet starts presenting |
| `COWORKER_FAKE_DRIVER` | unset | `1` = no browser, scripted fake Meet (local dev) |

Without an LLM, every task runs on deterministic heuristics: request-phrased sentences trigger
tasks, requirement and question sentences become the spec, amounts become a budget table, and
"I'll…" sentences become action items.

## HTTP contract

All routes except `GET /healthz` require `Authorization: Bearer <WORKER_SECRET>`. Errors are
`{ error, message }` with status 400 (`invalid_json` / `invalid_request`), 401, 404
(`session_not_found`), 409 (`session_exists` / `session_ended` / `not_in_call`), 429 (`worker_busy`)
or 502 (`screen_share_failed` / `screenshot_failed`).

| Route | Body | Response |
|---|---|---|
| `GET /healthz` | | `{ ok: true, activeSessions }` |
| `POST /sessions` | `{ sessionId, meetingId, meetUrl, displayName?, callbackUrl, callbackToken, patToken? }` | 202 `SessionView` |
| `GET /sessions/:id` | | `SessionView` |
| `GET /sessions/:id/screenshot[?source=desktop]` | | `image/png` |
| `POST /sessions/:id/transcript` | `{ chunks: [{ speaker?, text, tsMs? }] }` | 202 `{ accepted, tasks: [{ taskId, kind, topic }] }` |
| `POST /sessions/:id/command` | `{ text }` | 202 `{ taskId, kind, topic }` |
| `POST /sessions/:id/screen-share` | `{ enabled }` | `{ screenSharing }` |
| `POST /sessions/:id/stop` | | `SessionView` (status `stopped`) |

`meetUrl` must be `https://meet.google.com/<meeting>` with no port, no credentials and no other path.
Unknown body fields (for example `title` from `server/`) are ignored. `callbackToken` and `patToken`
are never returned or logged.

`SessionView`: `{ sessionId, meetingId, meetUrl, displayName, status, screenSharing, previewUrl,
error, createdAt, updatedAt, activity: Activity[], artifacts: ArtifactMeta[] }`, where `status` is
one of `joining | needs_login | awaiting_admit | active | stopping | stopped | error`.

### Callbacks to `server/`

Both use `Authorization: Bearer <callbackToken>`, are sent in order, and are retried twice on
network errors, 5xx and 429.

- `POST <callbackUrl>/events` on every activity:
  `{ sessionId, meetingId, status, screenSharing, previewUrl, event: { id, ts, type, message, taskId?, kind?, artifactId? } }`.
  `type` is one of `status | task_detected | task_started | task_completed | task_failed | command | screen_share | info | error`.
  On `status: "error"`, `event.message` holds the reason.
- `POST <callbackUrl>/artifacts` for each finished task:
  `{ sessionId, meetingId, artifactId, taskId, kind, title, filename, mimeType, sizeBytes, createdAt, contentBase64 }`.

## Develop

```bash
cd worker
COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install
pnpm typecheck && pnpm test      # offline: fake Meet driver, local callback server, canned web
```

`worker/` is its own pnpm root (`pnpm-workspace.yaml`) and stays out of the repo lockfile.
`scripts/make_xlsx.py` needs only `openpyxl`. The real-workbook tests skip when it is missing.

## Limits

- The Meet driver finds controls by their English accessible names ("Join now", "Ask to join",
  "Leave call", "Share screen"/"Present now"). Meet UI changes can break it. It has not been run
  against a live Meet yet.
- Meeting audio plays into the PulseAudio sink `meet_sink`. Its `meet_sink.monitor` can be used for
  capture. The default microphone is `silent_mic`, which only ever carries silence.
- Wikipedia (plus optional SearxNG) is the only research source. Arbitrary URLs from the transcript
  are never fetched.
