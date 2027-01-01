# iOS audit, branch meeting-buddy-v2 (read-only, Stand HEAD 1aa595ab, working tree clean)

Hinweis: Es gibt kein Remote `upstream`. Remotes: `origin` (FrigadeHQ/yogurt), `mine` (nicolasschrader/meeting-buddy). Vergleichsbasis hier: origin/main (merge-base cd47c411), 18 Commits voraus.

## 1. ios/ Aenderungen vs origin/main
- `git diff --stat origin/main -- ios app/src/main/companion`: 57 Dateien, +2738/-2710 (ohne Fixtures-Binaerdaten gerechnet nicht separat geprueft).
- iOS-Commits: 1da03131 (Rebrand iPhone+Watch zu Meeting Buddy), 7766ae4c (Tasks syncen, zeigen, abhaken, anlegen).
- Task-Sync iOS: ios/YogurtKit/.../Sync/Session.swift:77-78 (hello mit "tasks": true), SyncEngine.swift, Store/Models.swift, Store/Store.swift, Views/HomeView.swift, Tests/TaskSyncTests.swift (neu, 180 Zeilen).
- Branding iOS: ios/project.yml:52 und :153 (CFBundleDisplayName Meeting Buddy); PRODUCT_NAME bleibt Yogurt (project.yml:40,122,142); Bonjour: ios/project.yml:99-100 und ios/Yogurt/Info.plist:73-75 (_yogurt._tcp).
- Style iOS: ios/Yogurt/Theme.swift:17-18 accent = 0x105FD9 / dark 0x3A81F6 (BLAU, Stand alt); Desktop v2 ist inzwischen Coral. Style-Angleichung fehlt noch.

## 2. companion/
- advertise.ts:14-67: bonjour-service, publish({name, type:'yogurt', protocol:'tcp', port, txt}); Netzwerkwechsel-Watch alle 2 s (:49-52), Offline = kein Announce (:62), Fehler EHOSTUNREACH/EPERM/EACCES -> onFailure (:24-31, macOS Local-Network-Rechte).
- index.ts:296: Name `Yogurt <id8>`, TXT { v:'1', id, pairing:'0'|'1' }; Werbung nur waehrend Pairing oder wenn gepairt (index.ts:283). Ein Phone gleichzeitig.
- records.ts:33: Entity = meeting | notes | segments | folder | folderMembers | people | task. Felder siehe Doku records.ts:12-26. task: id, meetingId, dayKey, text, done, owner, dueAt, hasDueTime, priority(0..3), completedAt (records.ts:90-97).
- records.ts:35-37: Ops setMine, rename, addToFolder, removeFromFolder, trash, restore; TaskOp toggleTask, addTask (records.ts:127-144).
- handlers.ts:248-273: hello (schema 1, tasks:true), pull (since, limit, tasks), op, uploadMeeting, uploadAudio, ask, audio. Task-Records nur bei tasks:true, Epoch bekommt Suffix ":tasks" (records.ts:111).
- Change-Log: store.ts:267 (meeting_tasks Trigger), :276-304.
- Hinweis: handlers.ts:249-251 Kommentar "iPhone app doesn't yet" ist veraltet, iOS sendet tasks:true schon.

## 3. Neue Desktop-Features v2 und Sync-Eignung
Im Sync-Protokoll schon: Tasks (inkl. Prio, Faelligkeit), people (nur email+displayName), day-Notizen bewusst NICHT (records.ts:65).
Ohne Sync (nur Desktop, Dateien in app/src/main): Today/Day-Note, Tasks Liste/Board/Tabelle/Saved Views/Upcoming, Calendar mit Farben (calendar.ts, calendarRange.ts), Reminders-Sync (reminders/), Contacts und CRM (contacts/crm.ts), Favorites (store.ts:1766ff), Task-Papierkorb, Analytics (analytics.ts), Agents/Proposals (agents/, proposals.ts), Local API, MCP, Webhooks, Menue-Leiste-Panel (menuPanel.ts), dueNotifier.ts, Dock-Badge, Markdown-Import, Task-CSV.
Realistisch fuer iOS: (a) Task-Details Prio/Faelligkeit/Owner anzeigen (Daten schon im Record), (b) Favorites, (c) people mit CRM-Feldern (braeuchte neues Entity/Record), (d) Kalender-Ansicht (braeuchte neues Entity), (e) Task-Trash. Neue Entities brauchen: Eintrag in COMPANION_SOURCES (store.ts), record() Case, Entity-Typ, iOS-Decoder und Epoch-Gate analog tasks.

## 4. Branding
- App-Name: app/package.json:65 productName Meeting Buddy; app/electron-builder.yml:1-2 (appId com.meetingbuddy.app).
- Icons: app/build/icon.png, app/build/icon.icns; iOS: ios/Yogurt/Assets.xcassets/AppIcon.appiconset/AppIcon.png, ios/YogurtWatch/Assets.xcassets/AppIcon.appiconset/AppIcon.png; Tray: app/resources/tray*.png; Raycast: integrations/raycast/assets/icon.png.
- Palette: app/src/renderer/src/styles.css:88-96 (:root:not(.widget)): --bg #FFFFFF, --chrome #EBEBED, --card #F7F7F8, --accent/--primary #E2483D (Coral), --priority-high #B42318; Dark: :138-139 (--bg #1E1E21, --priority-high #FF91A4). Rest in buddy.css. Alte Recorder-Palette Blau :32-37 (#105FD9) = aktuelles iOS-Theme.
- Docs: docs/ui-motion-kit.md, docs/ui-assets-preview.html, docs/assets.

## Offen
- Dark-Werte Coral (--accent dark) nicht separat geprueft (styles.css ab :138).
- Kein Build/Test ausgefuehrt. PRODUCT_NAME Yogurt vs. Anzeigename: Entscheidung offen.
- iOS Bonjour Service-Typ bleibt _yogurt._tcp (Umbenennung brach Pairing mit alten Builds).
