# Probe 5-01: Wie kommt das nächste Meeting ins Widget?

Issue #22, Stand 2027-01-02, geprüft auf Commit `be245bf`. Kein Produktcode geändert.

## Ergebnis

- **Es geht.** Die App legt die nächsten Termine in einen gemeinsamen Datenbereich. Das Widget liest sie dort.
- **Kein neues Ziel in Xcode nötig.** Die App hat schon eine Erweiterung für die laufende Aufnahme. Die Widgets passen dort hinein.
- **Vier Dateien ändern sich**, siehe unten. Sie liegen als vorbereitete Änderung bereit und sind nicht angewendet.
- **Es läuft ohne sichtbares Fenster und ohne Apple-Konto im Simulator.** Der bisherige Baubefehl reicht dafür nicht, es braucht einen Zusatz (siehe „Für Issue #23“).

![Mittleres und großes Probe-Widget im Simulator, erfundener Termin](5-01-widget-probe.jpg)

Das Aussehen ist nur für die Probe. Die Zeile „B:“ ist eine Messung.

## Was Nico freigibt (D-8)

Die Änderung liegt in [`5-01-widget-xcode.patch`](5-01-widget-xcode.patch).

| Datei | Was sich ändert | Art |
|---|---|---|
| `ios/Yogurt/Yogurt.entitlements` | neu: Die App darf den gemeinsamen Bereich `group.so.yogurt.ios` nutzen | Berechtigung |
| `ios/RecordingWidgets/YogurtRecording.entitlements` | neu: dieselbe Erlaubnis für die Erweiterung | Berechtigung |
| `ios/Yogurt.xcodeproj/project.pbxproj` | verbindet beide Dateien, gibt der Erweiterung `YogurtKit` und den Ordner `ios/MeetingWidgets` | Xcode-Projekt |
| `ios/project.yml` | dasselbe in der Vorlage des Projekts | Xcode-Projekt |

Nicht nötig: neues Ziel, neue App-Kennung, neues Schema, Änderung an einer `Info.plist`.

- Der Ordner `ios/MeetingWidgets` wird automatisch übernommen. Neue Widget-Dateien brauchen danach keine weitere Freigabe.
- Die Änderung baut auch, solange der Ordner noch fehlt. Sie kann also vor #24 und #25 übernommen werden.
- Für ein echtes iPhone muss das Apple-Konto den gemeinsamen Bereich kennen. Mit der automatischen Signatur legt Xcode ihn normalerweise selbst an. Das ist **nicht geprüft**, weil nichts signiert wurde (D-11). Ebenso offen: ob ein kostenloses Apple-Konto reicht.
- Gehört das im Projekt eingetragene Apple-Team nicht Nico, braucht sein iPhone-Build eine eigene App-Kennung und einen eigenen Namen für den Bereich. Der Name steht dann an drei Stellen: in beiden Berechtigungsdateien und im Quellcode.
- Passt das Konto nicht, lässt sich die **ganze App** nicht auf das iPhone bringen, nicht nur das Widget. Deshalb nach der Übernahme zuerst einen signierten Build auf dem iPhone prüfen.

**Empfehlung:** freigeben. Im Simulator ist es belegt, der erste signierte Build ist die Probe aufs Echte.

## Zwei Wege im Vergleich

| | A: App schreibt, Widget liest | B: Widget liest den Kalender selbst |
|---|---|---|
| Im Simulator gezeigt | ja, iOS 26.5 und 27.3 | ja, iOS 26.5 und 27.3 |
| Vorbereitete Meetings von Mac und Server | ja | nein, sie liegen nur in der App |
| „Abgemeldet“ und „Kalender aus“ erkennbar | ja, wenn die App es mitschreibt | nein |
| Neuer Kalendertermin ohne Öffnen der App | nein, erst beim nächsten Öffnen | ja, bei der nächsten Aktualisierung |
| Echtes iPhone | nicht geprüft | nicht geprüft; ältere Berichte nennen verweigerten Zugriff |

**Gewählt ist A.** Nur so zeigt das Widget dasselbe wie „Anstehend“. B kann später dazukommen. Im Simulator brauchte es dafür keine weitere Projektdatei.

**Grenze von A:** Wird ein Termin im Kalender geändert und die App nicht geöffnet, zeigt das Widget den alten Stand.

## Für Issue #23: Bauen ohne Signatur

Der bisherige Befehl mit `CODE_SIGNING_ALLOWED=NO` baut, aber der gemeinsame Bereich fehlt dann: `containerURL(…)` gibt `nil`. Die Berechtigung muss beim Bauen in das Programm. Das geht ohne Signatur-Identität:

```sh
xcodebuild -project ios/Yogurt.xcodeproj -scheme Yogurt -destination 'generic/platform=iOS Simulator' \
  ARCHS=arm64 CODE_SIGNING_ALLOWED=NO ENABLE_DEBUG_DYLIB=NO \
  "OTHER_LDFLAGS=\$(inherited) -sectcreate __TEXT __entitlements $PWD/ios/Yogurt/Yogurt.entitlements" \
  -derivedDataPath /tmp/mb-sim build
```

- Ohne `ENABLE_DEBUG_DYLIB=NO` landet die Berechtigung in der falschen Datei und fehlt weiter.
- Der Befehl gilt nur für den Simulator und nur mit übernommener Änderung.
- Nicht geprüft: ob ein normaler Simulator-Build mit Xcodes lokaler Signatur den Zusatz überflüssig macht.
- Kalenderzugriff ohne Dialog: `xcrun simctl privacy <id> grant calendar so.yogurt.ios`.
- Widgets auf den Home-Bildschirm legen: Simulator einmal starten, App installieren, ausschalten, dann dieses Skript mit der Simulator-Kennung aufrufen. Es legt eine neue erste Seite an und entfernt die mitgelieferten Widgets der alten ersten Seite. Nur für eigene Wegwerf-Simulatoren.
- Nach einem Neustart steht die neue Seite vorn. Dann `xcrun simctl io <id> screenshot <datei>`.

```python
import plistlib,sys,uuid,pathlib
p=pathlib.Path.home()/f'Library/Developer/CoreSimulator/Devices/{sys.argv[1]}/data/Library/SpringBoard/IconState.plist'
d=plistlib.loads(p.read_bytes())
w=lambda size:{"allowsExternalSuggestions":False,"allowsSuggestions":False,"bundleIdentifier":"so.yogurt.ios.liveactivity","containerBundleIdentifier":"so.yogurt.ios","displayIdentifier":str(uuid.uuid4()).upper(),"elementType":"widget","gridSize":size,"iconType":"custom","uniqueIdentifier":str(uuid.uuid4()).upper(),"widgetIdentifier":"so.yogurt.ios.nextMeeting"}
page=[x for x in d["iconLists"][0] if isinstance(x,str)]
d["iconLists"].insert(0,[w("medium"),w("large")])
d["iconLists"][1]=page
p.write_bytes(plistlib.dumps(d,fmt=plistlib.FMT_BINARY))
```

## Für Issue #24, #25 und #26

- **Der Link zum Beitreten fehlt heute ganz.** `PhoneCalendarEvent` lässt ihn bewusst weg, `Meeting` hat kein Feld dafür. #24 muss ihn aus dem Kalender lesen. Steht ein Termin im Kalender und als vorbereitetes Meeting in der App, zeigt „Anstehend“ nur das vorbereitete Meeting. Auch dann muss der Link aus dem Kalender mit. Die Probe hat keinen Link übertragen.
- Heute bleiben Kalendertermine nur im Arbeitsspeicher. Mit A liegen Titel, Zeit und Link in einer Datei auf dem iPhone. Beim Abmelden und beim Ausschalten des Kalenders muss sie geleert werden.
- Die Datei braucht den Dateischutz „lesbar nach dem ersten Entsperren“. Strenger kann das Widget sie bei gesperrtem iPhone nicht lesen. Sie gehört nicht ins Backup, denn die App verspricht, dass Kalendertermine auf dem iPhone bleiben.
- Entzieht jemand den Kalenderzugriff in den iOS-Einstellungen, während die App zu ist, kann die App die Datei nicht leeren. Das Widget muss den Zugriff deshalb selbst prüfen. Im Simulator konnte es das.
- Fehlt der gemeinsame Bereich, muss das als Fehler sichtbar sein und nicht wie „kein Termin“ aussehen.
- Die App kann mit Face ID gesperrt sein. Das Widget zeigt Titel trotzdem auf dem Home-Bildschirm. #25 muss entscheiden, was dann zu sehen ist.
- Das Widget wird in `ios/RecordingWidgets/RecordingWidgets.swift` mit einer Zeile angemeldet. Das ist normaler Quellcode.
- Ob ein Tipp auf „Beitreten“ direkt in den Anruf führt, wurde hier nicht geprüft.

## Wie geprüft wurde

Xcode 27.3, zwei eigene Simulatoren (iPhone 18 Pro mit iOS 27.3, iPhone 17 Pro mit iOS 26.5), nur erfundene Termine.

| Prüfung | Ergebnis |
|---|---|
| Vorbereitete Änderung allein, Simulator, ohne Signatur | baut |
| Vorbereitete Änderung allein, echtes iPhone als Ziel, ohne Signatur | baut |
| Probe ohne Zusatz beim Bauen | App meldet: kein gemeinsamer Bereich |
| Probe mit Zusatz, iOS 27.3 und 26.5 | App schreibt 3 Termine, das Widget liest 3 in einem eigenen Prozess |
| Widget mittel und groß auf dem Home-Bildschirm | auf beiden iOS-Versionen fotografiert |
| Sichtbare Fenster während aller Simulator-Läufe | keine: 376 Messungen, nie ein Fenster von Simulator oder Xcode, Simulator-App nie gestartet |
| Gegengelesen von einem frischen Lauf (Fable 5.2) | Funde sind eingearbeitet; die überarbeitete Fassung ist nicht erneut gegengelesen |

Protokolle, Fotos und Wegwerf-Code liegen außerhalb des Repos. Prüfsumme der Liste `SHA256SUMS`: `edd43fb6f4b7df5b0f7be13d4973916621fb844a079e193b1e969d019df85be5`.

Nicht gelaufen: echtes iPhone, signierter Build, `xcodegen` (auf diesem Mac nicht installiert; `project.yml` ist von Hand angepasst und nicht damit gegengeprüft).

Nebenbei gefunden: Der Befehl `-sdk iphoneos` aus `ios/README.md` scheitert mit Xcode 27.3 schon ohne diese Änderung, an der Watch-App. Mit `-destination 'generic/platform=iOS'` baut es.
