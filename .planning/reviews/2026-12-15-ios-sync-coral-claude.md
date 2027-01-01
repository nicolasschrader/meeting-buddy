# Review-Gate: dns-sd Advertiser, iOS Coral, iOS Task-Details und NoteView-Tasks

- Repo: /Users/nico/yogurt, Branch meeting-buddy-v2, HEAD 1aa595abc4d220aa93e88c4703fb416626e7694c
- Gegenstand: uncommitteter Working Tree (23 geaenderte Dateien, neu: app/test/companionAdvertiseDarwin.test.ts)
- Reviewer: Claude Opus 5.5 (frische Session, nicht Autor), 2026-12-15
- Nur gelesen; einzige Schreibaktion ist diese Datei. Probe-Skripte und Renderings liegen im Session-Scratchpad.

## Urteil: NO-GO (ein Blocker, eng umrissen)

Der iOS-Teil ist GO-faehig (kleine Folgepunkte). Der macOS-Teil hat einen echten Regress gegenueber bonjour-service:
ein verwaister dns-sd-Prozess ueberlebt einen Absturz oder Force Quit der App, wirbt bis Logout, Neustart oder manuellem
kill weiter und ueberdeckt danach die TXT-Daten der neuen App-Instanz (Befund B1). Fix ist klein (siehe unten). Danach GO.

## Gates (gelaufen, Ausgabe in Dateien)

| Check | Ergebnis | Datei |
|---|---|---|
| vitest Companion-Suiten | 12 Dateien, 174 Tests gruen | /tmp/review-vitest-companion.txt |
| vitest komplett (app) | 421 Dateien passed, 2 skipped; 5491 Tests passed, 5 skipped | /tmp/review-vitest-all.txt |
| `tsc -p .` (app typecheck) | exit 0, 0 Fehler | /tmp/review-typecheck.txt |
| `swift test` YogurtKit | 310 Tests in 46 Suiten gruen, inkl. der 3 neuen Task-Tests | /tmp/review-swift-yogurtkit.txt |
| xcodebuild Schema Yogurt, iOS Simulator, ohne Signatur | BUILD SUCCEEDED; HomeView, NoteView, Theme, RecordingActivityViews, WatchAppearance, WatchRecorderContent, YogurtOrb kompiliert | /tmp/review-xcodebuild-yogurt.txt |
| ios/Tests/check-lock.py, check-recording-activity.py, check-watch-recorder.py | alle exit 0 (check-lock prueft AccentColor == LaunchPurple) | /tmp/review-check-*.txt |

Scope-Check nach allen Laeufen: `git status --short` identisch zum Start (nur .planning/ und der neue Test untracked);
Build-Artefakte liegen in ignorierten Ordnern (ios/YogurtKit/.build, Scratchpad-DerivedData).

Nicht gelaufen: App im Simulator oder auf dem Geraet geoeffnet (kein VoiceOver- oder Sicht-Test der NoteView), echtes
Pairing iPhone gegen Mac mit dns-sd, Verhalten bei verweigerter Local-Network-Berechtigung.

## (1) Umsetzung gegen den Plan

| Planpunkt | Stand | Beleg |
|---|---|---|
| macOS: dns-sd -R statt bonjour-service auf darwin | umgesetzt | app/src/main/companion/advertise.ts:15-17 (platformAdvertiser), :62 (spawn /usr/bin/dns-sd -R), index.ts:54 |
| Fallback bonjour-service nur bei fehlendem dns-sd (ENOENT) | umgesetzt, getestet | advertise.ts:71-80, companionAdvertiseDarwin.test.ts |
| Prozess-Cleanup bei stop/destroy (SIGTERM, SIGKILL nach 1 s) | umgesetzt fuer den normalen Quit-Weg | advertise.ts:40-47, :86-99; will-quit ruft companion.stop() (index.ts:1828), SIGTERM geht synchron raus |
| Veralteter Kommentar "iPhone app doesn't yet" | korrigiert | handlers.ts:249-251 |
| Coral-Palette iOS | umgesetzt; Kerntokens = styles.css:88-169 (bg, chrome, card, float, ink, muted, heading, accent, danger, priority-high) | ios/Yogurt/Theme.swift:7-25 |
| AccentColor, LaunchPurple, Storyboard | Coral #E2483D in beiden Appearances, Storyboard-Fallback passend | AccentColor/LaunchPurple Contents.json, LaunchGradient.storyboard:41 |
| Opaque Coral AppIcon iOS + Watch | CONFIRMED: 1024x1024, hasAlpha no, Coral-Flaeche (Mitte 227,78,67); iOS- und Watch-PNG byte-identisch | sips/PIL, gerendert angesehen |
| BrandLockup/LaunchGradient PDFs | CONFIRMED Coral (Akzent ca. 209,84,69 nach sips-Render; alter LaunchGradient war Violett 89,13,216) | gerendert im Scratchpad |
| Widget / Live Activity | RecordingColors auf Coral und neue Grautoene | RecordingActivityViews.swift:33-41; Widget hat kein eigenes AppIcon (RecordingAssets nur Symbol/Grain) |
| Watch | accent, signal, LevelMeter, Orb auf Coral | WatchAppearance.swift:5-6, WatchRecorderContent.swift:103, YogurtOrb.swift:23-25, :46-48 (Kanaele bleiben <= 1.0) |
| TaskItem.hasDueTime + owner | umgesetzt | Models.swift:81-89 |
| SQLite-Migration v7 | umgesetzt, idempotent (PRAGMA table_info), in Transaktion, Default fuer has_due_time | Store.swift:24, :35, :76-86 |
| Record speichert hasDueTime/owner | umgesetzt | Store.swift:219-221 |
| HomeView TaskRow: Uhrzeit nur bei hasDueTime, Owner-Kapsel, priorityHigh | umgesetzt | HomeView.swift:382-440 |
| NoteView: Tasks des Meetings, ab- und anhaken, hinzufuegen | umgesetzt | NoteView.swift:86, :162-201; Store.swift:326-327 |
| Tests | neu: aRecordKeepsItsDueTimeAndOwner, aMeetingListsItsOwnTasksTickedOnesLast, versionSixGainsDueTimeAndOwnerAndKeepsItsTasks; 8 dns-sd-Tests | TaskSyncTests.swift:92-148, companionAdvertiseDarwin.test.ts |

Abweichungen in (1): keine fehlenden Planpunkte. Kleine Token-Abweichung: Theme.control 0xECECEE/0x333338 (Theme.swift:20)
gegen Desktop --control #F4F4F6 / control-solid #26262A. Vermutlich gewollt (auf card #F7F7F8 waere F4F4F6 unsichtbar), nicht dokumentiert. Nit.

## (2) Plan-Richtigkeit, Bugs, Edge-Cases

### B1 BLOCKER (CONFIRMED): verwaister dns-sd nach Absturz/Force Quit wirbt weiter und ueberdeckt die TXT-Daten
- Code: advertise.ts:62 spawnt dns-sd mit `stdio: ['ignore','pipe','pipe']`, ohne Bindung an die Lebenszeit des Elternprozesses;
  Aufraeumen nur ueber stop()/destroy() (advertise.ts:40-47, :86-99), also nur wenn will-quit laeuft (index.ts:1828).
  Kein Aufraeumen beim Start.
- Repro 1 (Scratchpad probe.mjs): Node-Elternprozess spawnt dns-sd genau wie advertise.ts:62, beendet sich per SIGKILL.
  Ergebnis: dns-sd lebt weiter mit PPID 1, `dns-sd -B` findet den Dienst weiterhin. bonjour-service hatte das Problem nicht
  (lief im Prozess).
- Repro 2 (Scratchpad overlap.mjs): zwei dns-sd -R mit gleichem Namen/Port, erst pairing=1, dann pairing=0, beide lebend
  (Lage nach Absturz und Neustart). `dns-sd -Z` zeigt nur EINE Instanz mit TXT pairing=1, also die alte. Der neue Prozess
  meldet trotzdem "Name now registered and active", die App haelt sich fuer gesund.
- Repro 3 (reverse.mjs): umgekehrt, Waise pairing=0, neu pairing=1: `dns-sd -Z` zeigt pairing=0. Der aeltere gewinnt in
  beiden Richtungen.
- Folge: iOS liest pairing aus dem TXT (YogurtKit/Sync/Discovery.swift:95-99). Mit einem Waisen aus einer Pairing-Phase
  zeigt das iPhone "koppelbar", obwohl der Mac nicht koppelt; mit einem Waisen pairing=0 ist Koppeln am iPhone unsichtbar,
  bis der Waise endet (Logout, Neustart, kill). Nur lokal per dns-sd -Z gesehen, nicht vom iPhone aus. Nach Entkoppeln oder Companion aus wirbt der Waise weiter mit der Computer-id im WLAN.
- Gegenprobe Fall A (SIGTERM, dann sofort neu registrieren, wie publish() es tut): sauber, TXT pairing=0. Der normale Weg ist ok.
- Anforderungen an den Fix (kein Snippet, weil ungetestet): (a) dns-sd stirbt mit der App, auch bei SIGKILL; (b) stop()
  deregistriert weiterhin sofort per SIGTERM an dns-sd selbst (eine Shell-Huelle, die nur das sh-Kind bekommt, wuerde
  dns-sd wieder verwaisen lassen); (c) ein Ende von dns-sd erreicht weiterhin den exit-Handler (advertise.ts:82).
  Robuste Alternative ohne Huelle: beim Start alte `dns-sd -R Yogurt <id8>` des eigenen Users beenden (pgrep -U, exakter
  Name). Dazu ein Test, der den Elternprozess hart beendet.
- Nicht geprueft: ob der Update-Pfad quitAndInstall (app/src/main/updates.ts:69) will-quit erreicht; sonst bliebe dort
  bei jedem Update ein Waise.

### B2 MITTEL (CONFIRMED): Reihenfolge der Meeting-Tasks springt bei jedem Desktop-Record
- Store.swift:327 sortiert `done, rowid` ("as typed"), Store.swift:219 schreibt per `INSERT OR REPLACE`. REPLACE loescht
  und fuegt neu ein, die rowid wechselt.
- Repro (sqlite3 :memory:): a,b,c eingefuegt, dann `INSERT OR REPLACE` fuer a: Reihenfolge wird b,c,a (rowid a 1 -> 4).
- Folge: jede Aenderung am Desktop (Text, Faelligkeit, Owner) schiebt den Task in NoteView ans Ende seiner Gruppe. Der Test aMeetingListsItsOwnTasksTickedOnesLast prueft nur Overlay-Edits (UPDATE), nicht
  einen erneut gesendeten Record. openTasks nutzt rowid nur als letzten Tie-Breaker (Bestand, weniger sichtbar).
- Fix: `INSERT ... ON CONFLICT(id) DO UPDATE SET ...` statt REPLACE (rowid bleibt), plus Test mit erneut gesendetem Record.
  Grenze: changesSince liefert nach seq, also nach letzter Aenderung (records.ts:112). Nach einer neuen Epoch ist die
  rowid daher Aenderungs- und nicht Eingabe-Reihenfolge; echtes "as typed" wie am Desktop braucht ein Positionsfeld im
  Record. Mindestens den Kommentar Store.swift:325 anpassen.

### B3 MITTEL (CONFIRMED am Code): VoiceOver sagt bei erledigten Tasks "Mark as done"
- HomeView.swift:397-398: Label immer S.markDone ("Mark as done", Strings.swift:90), bei done nur Trait .isSelected.
  In NoteView (NoteView.swift:175) loest derselbe Button aber Wiedereroeffnen aus. VoiceOver liest "Mark as done, selected"
  fuer eine Aktion, die das Gegenteil tut. Fix: eigener String (z. B. "Mark as not done") je nach task.done.
- Nit dazu: Image(systemName: "person") (HomeView.swift:413) ist nicht ausgeblendet, VoiceOver liest es extra; besser
  `.accessibilityHidden(true)` oder ein kombiniertes Label "Owner: <Name>". Nicht am Geraet geprueft.

### B4 NIEDRIG (PLAUSIBLE): Fehler ohne Prozessende bleiben unbemerkt
- onFailure kommt nur ueber 'exit' oder 'error' (advertise.ts:71, :82). dns-sd enthaelt Ausgaben wie "Error code %d" und
  "Removed" (strings /usr/bin/dns-sd). Wenn dns-sd nach einem Registrierungsfehler weiterlaeuft, bleibt der Status gruen,
  ohne Werbung. Nicht reproduziert.
- Endlos-Retry alle 5 s mit Log-Zeile, falls dns-sd sofort wieder endet (advertise.ts:37): Log-Rauschen, kein Leck
  (Timer unref, alter Child ignoriert).

### B5 OFFEN (nicht bestaetigt): Local-Network-Verweigerung
- Der alte Weg meldete EPERM/EACCES als onFailure. Ob mDNSResponder bei verweigerter Local-Network-Berechtigung der App die
  Registrierung durch dns-sd zulaesst oder abweist, ist nicht geprueft. Der Fix des Hostname-Konflikts ist damit belegt
  nur im Plan, nicht live am Pairing.

### B6 NIEDRIG (Plan-Ebene, CONFIRMED gerechnet): Kontrast Coral
- Weiss auf #E2483D: 4.02:1; Coral als Text auf Weiss 4.02:1, auf dunkler card #242428 3.85:1. WCAG AA fuer normalen Text
  braucht 4.5:1. Betrifft Theme.accent als Textfarbe (Theme.swift:102, SearchView.swift:168, AskView.swift:353,
  PhoneDraftNotice.swift:38) und weisse Schrift auf dem Record-Button. Gleiche Entscheidung wie Desktop, daher kein Bug der
  Umsetzung; als Design-Ticket fuehren (z. B. dunkleres Coral fuer Text). Altes Blau hatte 5.74:1.

### B7 NIEDRIG (CONFIRMED am Code): v6-Zeilen bekommen owner/hasDueTime erst mit dem naechsten Record
- Store.swift:76-77 sagt es selbst; kein erzwungener Re-Pull. Nur relevant, falls ein v6-Build mit Tasks installiert ist.
  Nach Upgrade zeigt ein solcher Task keine Uhrzeit und keinen Owner, bis er am Desktop geaendert wird oder eine neue Epoch
  kommt. Akzeptabel, wenn bewusst.

### Geprueft und ohne Befund
- Migration: Pfade 0, 1-3, 4, 5, 6 laufen bis user_version 7; Guard `<= 7` (Store.swift:24); Overlay-INSERT ohne neue
  Spalten klappt dank DEFAULT 0 (Store.swift:82, Test versionSixGains...).
- dns-sd-Lebenszyklus im Normalfall: alter Child wird nach Ersetzen ignoriert (child !== p), stop() vor exit verhindert
  falsches onFailure, destroy wartet auf close und killt nach 1 s, retry wird in end() geloescht. stdout ist nicht
  blockgepuffert: die Erfolgszeile kam nach ca. 660 ms an (probe.mjs).
- Tests spawnen kein echtes dns-sd (pgrep nach voller Suite leer).
- NoteView: canAdd sperrt Papierkorb, nicht hochgeladene Phone-Meetings und ungekoppelt (NoteView.swift:166); Desktop
  lehnt trashed/day-Meetings ohnehin mit 'gone' ab (records.ts:137-139). Text bleibt bei Fehler stehen.
- SwiftUI-State: NoteView liest Store synchron im body wie HomeView (Muster im Bestand), body haengt an model.revision,
  daher Aktualisierung nach send(). Nit: Query pro Tastendruck im Add-Feld.

## Zum Freigeben noetig
1. B1 beheben und mit hartem Elternprozess-Kill testen (Blocker).
2. Empfohlen vor Commit: B2 (UPSERT + Test), B3 (Label je Zustand).
3. Als Tickets: B4, B5 (Live-Pairing-Test mit verweigerter Local-Network-Berechtigung), B6, B7.
