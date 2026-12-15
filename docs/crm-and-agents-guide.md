# Meeting Buddy — Agent Bus (MCP, Local REST/SSE, Webhooks) & CRM Guide

Meeting Buddy stellt drei komplementäre Wege bereit, damit externe Agents (**Claude**, **Codex**, **Hermes Agent**, **OpenClaw**, **Grok Agent**) und CRMs (**Attio**, **Twenty**, **HubSpot**) automatisch Daten austauschen können:

---

## 1. Lokaler MCP-Server (`yogurt-mcp`)
In **Settings → Connections → AI apps** kopierst du den lokalen MCP-Befehl:
```text
/Applications/Meeting Buddy.app/Contents/Resources/bin/yogurt-mcp
```
Damit können lokale Agents direkt Meetings suchen, Transkripte & Notizen lesen, Live-Aufnahmen starten/stoppen und Kontext in Gespräche einbinden.

---

## 2. Local REST + SSE API (`http://127.0.0.1:47821`)
In **Settings → Connections → Local API** aktivieren und den Bearer-Token (gespeichert via macOS `safeStorage`) kopieren.

### Pull (Polling für Hermes / OpenClaw / Grok / Cron-Jobs)
```bash
# Neue oder aktualisierte Meetings seit Timestamp (inkl. nachträglicher Summaries & Imports)
curl -H "Authorization: Bearer $MB_TOKEN" \
  "http://127.0.0.1:47821/api/v1/meetings?since=2026-12-12T00:00:00Z&limit=50"

# Alle strukturierten Tasks & Notion-Style Timeline-Einträge
curl -H "Authorization: Bearer $MB_TOKEN" "http://127.0.0.1:47821/api/v1/tasks"
curl -H "Authorization: Bearer $MB_TOKEN" "http://127.0.0.1:47821/api/v1/timeline"
```

### Live-Push über Server-Sent Events (SSE)
```bash
curl -N -H "Authorization: Bearer $MB_TOKEN" \
  "http://127.0.0.1:47821/api/v1/events"
```
Emittierte Events: `meeting.stopped`, `transcript.ready`, `summary.ready`, `task.created`, `task.dispatched`.

---

## 3. Workspace `AGENT.md` & Outbound Webhooks
Jeder Workspace (Folder) kann:
1. **An einen oder mehrere Kalender gebunden** werden → neue Meetings landen automatisch im richtigen Workspace.
2. Ein **Standard-Summary-Template** (z. B. `Sales / SPICED` oder `1:1 SBI`) definieren.
3. Eine eigene **`AGENT.md`-Instruktion** enthalten (z. B. *„Extrahiere Budget, Entscheider und nächsten Schritt und lege einen Deal-Update-Draft für Attio an“*).
4. Eine **Webhook-URL** hinterlegen (optional mit `X-Meeting-Buddy-Signature` HMAC-SHA256).

### Beispiel-Payload (`summary.ready` / `task.dispatched`)
```json
{
  "event": "summary.ready",
  "meeting": { "id": "...", "title": "Discovery · Acme GmbH", "attendees": ["anna@acme.de"] },
  "workspaceId": "ws-sales",
  "workspaceAgentMd": "Push key pains and next step to Attio CRM.",
  "tasks": [{ "id": "...", "text": "Follow-up Mail mit Angebot schicken", "kind": "email" }],
  "timeline": [{ "label": "Next Step", "detail": "Angebot bis Freitag", "kind": "follow-up" }]
}
```

---

## 4. CRM-Anbindung (Attio / Twenty / HubSpot)
- **Attio:** Webhook → Hermes/OpenClaw/n8n → `POST https://api.attio.com/v2/notes` (Match über Attendee-E-Mail-Domain).
- **Twenty (Open Source):** Webhook → GraphQL `createNote` + `createTask` verknüpft mit `person`/`company`.
- **HubSpot:** Webhook → `POST /crm/v3/objects/notes` + Associations zu Contact/Deal.
