# Handoff: iOS-Details (nur gelesen, Stand HEAD 1aa595abc4d220aa93e88c4703fb416626e7694c, Branch meeting-buddy-v2)

Pfade relativ zu /Users/nico/yogurt. Keine Produktdateien geaendert.

## 1. Desktop-Farben (app/src/renderer/src/styles.css)

Wichtig: Es gibt drei Ebenen. Die Hauptfenster-Palette `:root:not(.widget)` (Zeile 88-134, Dark 136-169) ueberschreibt die alte blaue Basis `:root` (Zeile 7-60, Dark 62-82). Gueltig im Hauptfenster ist die CORAL-Palette.

### Light (`:root:not(.widget)`, Zeile 88-134)
| Token | Hex | Zeile |
|---|---|---|
| --bg | #FFFFFF | 89 |
| --chrome (Fensterboden) | #EBEBED | 90 |
| --card / --surface | #F7F7F8 / #FFFFFF | 91 / 96 |
| --accent, --primary (Coral) | #E2483D | 92-93 |
| --priority-high | #B42318 | 94 |
| --float | #FFFFFF | 98 |
| --ink, --heading | #1B1B1D | 99, 102 |
| --muted | #6C6C6E | 101 |
| --line | #1B1B1D1A (10% ink) | 103 |
| --input-line | #D4D4DA | 104 |
| --control / --control-solid | #F4F4F6 | 107-108 |
| --control-hover / pressed | #EBEBED / #E2E2E5 | 109-110 |
| --selected | ink 7% | 112 |
| --segment | #FFFFFF | 114 |
| --error | #EF4444 | 115 |
| --warning | #F59E0B | 116 |
| --danger, --danger-control-ink | #B91C1C, ink #FFFFFF | 117-120 |
| --overlay (dunkles Overlay) | #1E1E21, ink #F3F3F4 | 130-134 |
| --accent-soft | color-mix(accent 12%, bg), Zeile 44 | 44 |
| --status-live (Live) | #047857 (nur in :root, nicht ueberschrieben) | 45 |
| --primary-ink | #FFFFFF | 43 |

### Dark (`@media (prefers-color-scheme: dark) :root:not(.widget)`, Zeile 136-169)
bg #1E1E21 (138), priority-high #FF91A4 (139), chrome #141416 (140), card/surface #242428 (141-142), float/overlay #2A2A2E (144-145), ink/heading #F3F3F4 (147,149), muted #A9A9AB (148), line #F3F3F41F (150), input-line #FFFFFF1C (151), control #FFFFFF0D (152), control-solid #26262A (153), control-hover #FFFFFF17 (154), pressed #FFFFFF24 (155), segment #FFFFFF14 (156), error #F15757 (157), danger #F87171 (158), danger-soft error 16% (160).
NICHT in der Dark-Palette neu gesetzt: --accent bleibt #E2483D (kein Dark-Override fuer Coral, Zeile 136-169), --status-live wird aus der alten Basis #34D399 (Zeile 72, Dark `:root`) geerbt, --accent-soft dort 18% (Zeile 71).

### Alte blaue Basis `:root` (Zeile 32-60), nur noch Fallback und Widget/Dictation
Light: bg #FFFFFF, card #F7F7F8, ink #1D1D20, muted #6C6C75, line #E3E3E7, accent/primary #105FD9 (37-38), pill-accent #51A2FF (42), live #047857 (45), danger #B91C1C (46), chrome #EDEDF0 (49), pill #232229 (59).
Dark (62-82): bg #121213, card #1B1B1C, ink #F2F2F3, muted #929295, line #FFFFFF14, accent #3A81F6 (69-70), live #34D399 (72), danger #F87171 (73), float #232324, chrome #09090A, pill #25232E.
Widget/Dictation: --pill #232326, --pill-ink #F7F7FA, --widget-line #48484D (Zeile 243).
Header-Kommentar Zeile 82-87 beschreibt "Liquid Glass Light and Dark, coral accent".

## 2. iOS: wo noch Blau, Lila, "Yogurt"

iOS ist komplett auf der ALTEN blauen Palette, nichts Coral.

### Theme.swift (ios/Yogurt/Theme.swift, Light/Dark)
- bg FFFFFF/121213 (7), chrome EDEDF0/09090A (8), card F7F7F8/1B1B1C (9), float FFFFFF/232324 (10)
- ink 1D1D20/F2F2F3 (11), muted 6C6C75/9898A2 (12), heading (13), written 3D3D43/C8C8CE (15)
- line E3E3E7/2A2A2E (16)
- **accent 105FD9/3A81F6 (17)** blau, accentSoft E8F1FD/142642 (18), onAccent FFFFFF (19)
- control ECECEF/27272A (20), rowPressed EAEAEE/222224 (21)
- live 15803D/4ADE80 (22), danger DC2626/F87171 (23)
- Kein priority-Token, keine Coral-Variante. Kopfkommentar Zeile 4-5 verweist auf Desktop `:root:not(.widget)`, der Stand ist veraltet.
- PrimaryButtonStyle nutzt Theme.accent (38-53), SheetHeader Theme.accent (100).

### Assets
- ios/Yogurt/Assets.xcassets/AccentColor.colorset/Contents.json:3-6: Light 0x10/0x5F/0xD9 (#105FD9), Dark 0x3A/0x81/0xF6 (#3A81F6).
- LaunchPurple.colorset/Contents.json: identisch blau (#105FD9 / #3A81F6), trotz Namen "Purple". Verwendet in YogurtApp.swift:279 (`lockPurple`), 310-311, 460, 495, 585. Der Name ist irrefuehrend, kein Lila.
- LaunchGradient.storyboard:27 backgroundColor "LaunchPurple"; Zeile 40-42 hartkodiert sRGB 0.0627/0.3725/0.8510 = #105FD9. Zeile 3 `appearance="dark"` fest. Mark: LaunchMark (Zeile 18).
- LaunchGradient.imageset: nur LaunchGradient.pdf (Vektor, Farben im PDF nicht gelesen, nicht geprueft).
- BrandLockup.imageset: BrandLockup-light.pdf, BrandLockup-dark.pdf (PDF-Inhalt nicht geprueft). Mark.imageset/Mark.png, AppIcon.png: nicht geprueft.
- Verwendung LaunchMark: SettingsView.swift:141, OnboardingView.swift:28, YogurtApp.swift:489.

### Recording-Widgets / Live Activity
- ios/RecordingShared/RecordingActivityViews.swift:35-39 RecordingColors: ink 29,29,32 / white; muted 108,108,117 / 152,152,162; control 236,236,239 / 39,39,42; **accent 16,95,217 / 58,129,246** (Zeile 39); background white / black (36).
- Asset-Namen YogurtSymbol (Zeile 10), YogurtGrain (83).
- RecordingWidgets.swift:6 Logger "so.yogurt.ios"; sonst keine Farbwerte.
- RecordingAssets.xcassets: YogurtSymbol.symbolset, YogurtGrain.imageset.

### YogurtWatch
- WatchAppearance.swift:5 accent (16,95,217) blau; :6 signal (191,215,254) hellblau; :8 waiting (173,145,0); :10 synced (74,222,128); :12 recording (248,113,113).
- WatchRecorderContent.swift:103 Color(58,129,246).
- YogurtOrb.swift:47: Orb-Farbe aus floor + chroma * (16,95,217)/217, also blau.
- Typen/Dateien heissen noch Yogurt* (YogurtOrb, YogurtOrbGeometry, YogurtWatchApp:6).

### "Yogurt" im Benutzer-Text
- Sichtbare Texte sind schon "Meeting Buddy": Strings.swift:8 appName, 17-66 u.a.; YogurtWatch/Info.plist:8 und 24.
- Strings.swift:9 attribution enthaelt einen Geviertstrich im Bestand (nicht von mir). Text "based on Yogurt by Frigade" ist beabsichtigte Attribution.
- Localizable.xcstrings: 0 Treffer fuer "yogurt".
- Rest nur technisch: Bundle-IDs so.yogurt.ios* (project.yml:39,121,141), Schema `yogurt://` (RecordingLink.swift:4, Info.plist:63), Bonjour `_yogurt._tcp` (Info.plist:75, project.yml:100), Ordner "Yogurt" in Application Support (YogurtApp.swift:157,165), Datei yogurt.sqlite (YogurtApp.swift:37). Diese NICHT umbenennen ohne Migration (Companion/Bonjour-Kompatibilitaet).
- Sonst Blau: RecordView.swift:122 und NoteView.swift:226,236 nutzen .systemRed (kein Blau).

## 3. iOS-Task-Stand

Vorhanden (Commit 7766ae4c "iPhone: sync, show, tick and add tasks"):
- Handshake: Session.swift:77-78 sendet `"tasks": true` in hello/pull.
- Wire-Record: Models.swift:366-377 `TaskRecord` hat id, meetingId, dayKey, text, done, owner, dueAt (ms Double), hasDueTime, priority, completedAt. Kommentar Zeile 366: priority 0 none, 1 high, 2 medium, 3 low.
- Lokales Modell: Models.swift:70-85 `TaskItem` hat NUR id, meetingId, dayKey, text, done, dueAt (Date?), priority (Int). **owner, hasDueTime, completedAt gehen verloren.**
- DB: Store.swift:66-68 Tabelle `tasks (id, meeting_id, day_key, text, done, due_at, priority)`, kein owner, has_due_time, completed_at. Schema-Version 6 (Store.swift:34).
- Speichern: Store.swift:205-209 (`.task` Record -> INSERT OR REPLACE; hasDueTime/owner werden ignoriert). Loeschen Store.swift:233-234.
- Lesen: Store.swift:306-313 `openTasks()`, nur offene (done = 0), Sortierung due_at (NULL zuletzt), dann Prioritaet (0 zaehlt als 4), dann rowid.
- Offline-Edits: Ops `toggleTask`, `addTask` (Models.swift:88,108,112-119), Overlay Store.swift:396-410, dropTask 413-415, Senden SyncEngine.swift:576,598. addTask kann nur text (+ optional meetingId), neue Tasks haben dueAt NULL, priority 0 (Store.swift:405).
- Anzeige: HomeView.swift:85-110 (Tab "Tasks" im FolderFilter, nur wenn gepairt oder Tasks da), Add-Feld 164-174, Liste 176-190, `TaskRow` 380-418.
  - priority: nur `== 1` (high) faerbt den Haken-Ring in Theme.danger (HomeView.swift:392), sonst Theme.muted. Medium/Low werden nicht unterschieden. Kein Prioritaets-Text.
  - dueAt: als Text `Format.day(dueAt)` in der Detailzeile (HomeView.swift:411-414), zusammen mit Meeting-Titel, mit " · " getrennt. Keine Uhrzeit (hasDueTime fehlt im Modell), keine Ueberfaelligkeits-Faerbung.
  - owner: nirgends gespeichert oder angezeigt.
- Bearbeiten: nur Abhaken (`toggleTask(id, done: true)`, HomeView.swift:186; es gibt kein Wieder-Oeffnen in der Liste, da nur offene Tasks) und Hinzufuegen. KEIN Bearbeiten von priority, dueAt, hasDueTime, owner, text. Der Companion-Op-Satz kennt dafuer auch keine Ops (records.ts:36-37 nur toggleTask und addTask).
- NoteView.swift: keine Task-Anzeige (kein Treffer fuer task/priority). Ein Meeting zeigt seine Tasks nicht.
- Vorschau-Daten: SampleData.swift:228-234 (priority, dueAt, hasDueTime false, owner null). PreviewSyncEngine.swift:91 behandelt toggleTask/addTask.
- Strings: Strings.swift:86-89 (tasks, addTask, noOpenTasks), markDone.

## 3b. Companion-Protokoll (Desktop-Seite, app/src/main/companion/)
- Records-Doku: records.ts:8-31. Task-Record Zeile 23-25 und Serialisierung 90-96: { id, meetingId (null fuer Inbox oder Tag), dayKey ("2026-12-13"), text, done, owner, dueAt (ms oder null), hasDueTime (bool), priority 0-3, completedAt }.
- Entities: records.ts:33 `'meeting'|'notes'|'segments'|'folder'|'folderMembers'|'people'|'task'`.
- Ops: records.ts:36-37 `toggleTask {taskId, done}`, `addTask {taskId, text, meetingId?}`; Anwendung applyTaskOp records.ts:127-142 (Fehler 'gone' oder 'bad-op').
- Task-Records nur an Phones mit `tasks: true` (records.ts:30, handlers.ts:249-258); eigene Epoch `:tasks` (records.ts:111).
- Weitere Dateien: frames.ts, handlers.ts (Op-Dispatch 195), session.ts, noise.ts, cpace.ts (Pairing), server.ts, advertise.ts (Bonjour: Name `Yogurt <id8>`, TXT v=1, id, pairing; index.ts:296).
- Fuer Priority/Due/Owner-Bearbeitung auf dem iPhone muesste das Protokoll um neue Op-Kinds erweitert werden (heute nicht vorhanden): Entscheidung offen.

## 4. Build Meeting-Buddy-mac-arm64.dmg
- Name: app/electron-builder.yml:78 `artifactName: Meeting-Buddy-mac-${arch}.${ext}`, Targets dmg+zip arm64 (Zeile 80-84), productName Meeting Buddy (Zeile 2).
- Skript (signiert, notarisiert): `sh app/scripts/release-mac.sh` (Kopf Zeile 2; es macht `cd` ins app-Verzeichnis). Output: app/dist/Meeting-Buddy-mac-arm64.dmg. Ablauf: rm -rf dist, notification-native.mjs, native.sh, `npx electron-vite build`, `CSC_NAME="$ID" npx electron-builder --mac --publish never` (Zeile 18 im Block ab Zeile 30), Smoke-Checks, notarytool.
- Lokaler Build ohne Apple-Upload: `YOGURT_NOTARIZE=0 sh app/scripts/release-mac.sh` (Zeile 4). Ohne Developer-ID-Zertifikat: `YOGURT_SIGN_ID='Yogurt Local' YOGURT_NOTARIZE=0 sh app/scripts/release-mac.sh` (Zeile 10-13, braucht lokale Identitaet "Yogurt Local"). `YOGURT_FUSES=0` nur fuer lokales Debugging.
- Voraussetzung: Node 24, pnpm 10.7.0, `pnpm install --frozen-lockfile` (docs/building.md:5,22). Nicht laufen lassen, waehrend eine Kopie aus app/dist laeuft (Zeile 7). Ablauf loescht dist/.
- package.json hat KEIN dmg-Script (app/package.json:7-14: dev, build, test, e2e, native, typecheck). `pnpm -C app build` baut nur electron-vite, kein Installer.
- Vollrelease (nicht ausfuehren ohne Freigabe): `sh app/scripts/release.sh X.Y.Z [--mac-local]` committet, taggt, pusht (release.sh:2-12).
- Vorhanden in app/dist (nur ls): Meeting-Buddy-mac-arm64.dmg, Yogurt-mac-arm64.dmg/.zip, latest-mac.yml, mac-arm64/. Alter/Inhalt nicht geprueft. App-Version 0.3.115 (app/package.json:3).

## Nicht geprueft
PDF- und PNG-Assets (BrandLockup, LaunchGradient.pdf, AppIcon), Laufzeitverhalten, ob release-mac.sh hier lauffaehig ist (Zertifikate).
