# Re-Review (Runde 2): B1 bis B4 aus 2026-12-15-ios-sync-coral-claude.md

- Repo: /Users/nico/yogurt, Branch meeting-buddy-v2, HEAD 1aa595abc4d220aa93e88c4703fb416626e7694c (uncommitteter Working Tree)
- Reviewer: Claude Opus 5.5, frische Session, nicht Autor, 2026-12-15
- Nur gelesen; einzige Schreibaktion ist diese Datei. Probe-Skript im Session-Scratchpad (probe2.mjs).

## Urteil: GO

Alle vier Befunde sind behoben und belegt. Keine neuen Blocker. Zwei Nits, beide ohne Handlungsbedarf vor dem Commit.

## Gates (gelaufen, Ausgabe in Dateien)

| Check | Ergebnis | Datei |
|---|---|---|
| vitest Companion-Suiten inkl. companionAdvertiseDarwin | 12 Dateien, 177 Tests gruen, 0 skipped | /tmp/r2-vitest-companion.txt |
| vitest companionAdvertiseDarwin verbose | 12 Tests gruen; echter SIGKILL-Test lief (848 ms), nicht uebersprungen | /tmp/r2-vitest-darwin.txt |
| `tsc -p . --noEmit` (app) | exit 0, 0 Zeilen | /tmp/r2-typecheck.txt |
| `swift test` YogurtKit (Filter Task/Store) | 58 Tests in 9 Suiten gruen, inkl. aTaskSentAgainKeepsItsPlaceInTheMeeting | /tmp/r2-swift-tasks.txt |
| Waisen nach den Laeufen | `pgrep -fl "dns-sd -R YogurtOrphanTest"` und `YogurtR2` leer | Konsole |

Nicht gelaufen: xcodebuild der iOS-App nach den B3-Aenderungen (HomeView.swift), Simulator/VoiceOver am Geraet, echtes Pairing iPhone gegen Mac.

## B1 (war BLOCKER): BEHOBEN

- Umsetzung: Shell-Huelle mit Watchdog, app/src/main/companion/advertise.ts:21-27 und :78. `exec "$@" 3<&-` ersetzt sh durch dns-sd,
  die Child-pid ist also die von dns-sd. Der Hintergrund-Leser haelt fd 3 (Pipe zur App); EOF ohne Zeile (App tot, auch SIGKILL)
  fuehrt zu `kill -TERM $$` an dns-sd.
- Anforderung (a), dns-sd stirbt mit der App auch bei SIGKILL: erfuellt. Test
  app/test/companionAdvertiseDarwin.test.ts:171-198 (echter Prozess, echtes dns-sd, SIGKILL des Elternprozesses) gruen.
  Gegenprobe (probe2.mjs): mit Watchdog nach SIGKILL nichts uebrig; ohne Watchdog (`exec "$@"` allein) bleibt dns-sd mit
  PPID 1 stehen. Der Test unterscheidet also alt und neu.
- Anforderung (b), stop() deregistriert sofort per SIGTERM an dns-sd selbst: erfuellt. Probe: `ps -o comm= -p <child.pid>`
  liefert `/usr/bin/dns-sd`; nach SIGTERM exit(null, SIGTERM), danach close, keine Prozesse uebrig. advertise.ts:56.
- Anforderung (c), Ende von dns-sd erreicht den exit-Handler: erfuellt, advertise.ts:96-101.
- Race/Leak-Pruefung:
  - Watchdog-Subshell leitet stdout/stderr nach /dev/null (advertise.ts:27), haelt also die stdout-Pipe nicht offen;
    dns-sd bekommt fd 3 nicht (`3<&-`). Keine Verzoegerung von 'close' ausser durch fd 3, und den gibt der Watchdog frei,
    sobald der exit-Handler `lifeline.end('\n')` schreibt (advertise.ts:98). destroy() wartet auf 'close' (:115), die
    Probe zeigt close kurz nach exit.
  - Selbst beendetes dns-sd bei lebender App: Zeile an den Watchdog, der endet ohne Signal (kein Signal an wiederverwendete
    pid). Unit-Test :93-97.
  - SIGTERM vor dem exec (sh lebt noch): sh endet, dns-sd startet nie, exit-Handler gibt den Watchdog frei. Kein Leck.
  - EPIPE auf fd 3 wird geschluckt (:80); tritt nur auf, wenn der Watchdog schon weg ist.
  - quitAndInstall-Frage aus Runde 1 ist damit gegenstandslos: auch ohne will-quit endet dns-sd mit der App.
- Nit N1: Ein theoretisches Fenster bleibt, wenn dns-sd endet und die App per SIGKILL stirbt, bevor der exit-Handler die
  Zeile schreibt; dann signalisiert der Watchdog eine pid, die in dieser Zeitspanne neu vergeben sein muesste. Praktisch
  vernachlaessigbar, kein Fix noetig.
- Nit N2: Das pgrep-Muster im Test (:176) trifft auch die Watchdog-sh (deren Kommandozeile enthaelt `dns-sd -R <name> `).
  Das macht den Test strenger (beide muessen weg), nicht schwaecher. Nur zur Kenntnis.

## B2 (MITTEL): BEHOBEN

- ios/YogurtKit/Sources/YogurtKit/Store/Store.swift:219-226: `INSERT ... ON CONFLICT(id) DO UPDATE SET` statt REPLACE,
  alle Spalten inkl. has_due_time und owner per `excluded.*`. Voraussetzung `id TEXT PRIMARY KEY` gegeben (Store.swift:69);
  UPSERT braucht SQLite >= 3.24, Plattform ist iOS 26 / macOS 15 (Package.swift:6).
- applyPendingTaskEdits laeuft weiter danach (:228), lokale Haken bleiben vorrangig.
- Test: TaskSyncTests.swift:130 aTaskSentAgainKeepsItsPlaceInTheMeeting (a,b,c, dann a erneut gesendet, Reihenfolge bleibt a,b,c,
  Text und Owner aktualisiert). Mit REPLACE waere die Reihenfolge b,c,a (Repro aus Runde 1), der Test faengt den Regress.
- Kommentar zur Grenze nach neuer Epoch angepasst (Store.swift:330-331 (Kommentar), :222 (ON CONFLICT)), wie in Runde 1 verlangt.

## B3 (MITTEL): BEHOBEN

- ios/Yogurt/Views/HomeView.swift:398-399: Label `task.done ? S.markNotDone : S.markDone`, Trait .isSelected nur bei done.
- Neuer String ios/Yogurt/Strings.swift:91 `Mark as not done`; Localizable.xcstrings hat den Schluessel in allen 32
  Sprachen, dieselbe Menge wie `Mark as done` (per Python geprueft), Status translated, JSON gueltig.
- Nit aus Runde 1 mit erledigt: Personen-Icon `.accessibilityHidden(true)` (HomeView.swift:414).
- Nicht am Geraet mit VoiceOver geprueft; iOS-Build nach dieser Aenderung nicht erneut gelaufen (Aenderung klein und typsicher).

## B4 (NIEDRIG): BEHOBEN

- advertise.ts:81-93: stdout wird zeilenweise gelesen (Teilzeilen gepuffert, :81-84). Jede Zeile `Got a reply for service`
  ohne `Name now registered and active` beendet dns-sd per SIGTERM und meldet onFailure einmal, mit Retry nach 5 s.
- Abgleich mit `strings /usr/bin/dns-sd`: moegliche Antworten nach dem Praefix sind `Name now registered and active`,
  `Name registration removed`, `Name in use, please choose another`, `Error %d`; alle ausser der ersten werden als Fehler
  erkannt. Fehler beim Aufruf selbst beenden dns-sd und laufen ueber den exit-Pfad.
- Tests: Fehlerzeile (:72-83), Teilzeile ueber zwei Chunks (:85-91).
- Bekannt aus Runde 1, unveraendert: bei dauerhaftem Fehler alle 5 s ein Neustart mit Log-Zeile (Rauschen, kein Leck).

## Neue Befunde

Keine ueber N1 und N2 hinaus. B5, B6, B7 aus Runde 1 bleiben als Tickets offen (nicht Gegenstand dieser Runde).
