# STATUS – Teil 1-03j, Korrekturrunde 2 nach dem zweiten Logik-Review (2027-01-01)

- Goal: B1 bis B4, A1 bis A4 aus `d17-mac/fix1/review-logic.txt`. Das Mac-Update sendet nur, was der alte Bestand beweist; der Rest liegt gezählt beiseite (`team.unclear()`). cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, Code `cb626bba`, `7b6e79f2`, Plan `a491efeb`, `90445a6c` = HEAD. Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `0d8bd42d..90445a6c`, danach Sicherheit. Runde 2 von 2, keine weitere übrig.
- Belege: `~/Library/Logs/MeetingBuddy/d17-mac/fix2/` mit SHA256SUMS.txt.

| Check | Result | Log |
|---|---|---|
| Ausgangsstand `0d8bd42d`, zwei Testdateien | 151 grün | `00-baseline.txt` |
| Sonden des Reviews am Ausgangsstand | gleich wie beim Review | `02a` bis `02c` |
| Neue Tests am alten Stand | 102 rot, ein Teil nur, weil `team.unclear` fehlte | `03-red-first.txt` |
| Abgemeldet beim Update: Uhrzeit als Beweis löschte Wiederhergestelltes erneut (nach dem ersten Commit gefunden) | 2 Fälle je Speicherart rot, danach grün | `18-red-…`, `19-…` |
| Endstand: Update 152, Rechte 98, Client und Sicherung 88, Typprüfung | grün / 0 | `19-…` |
| Update-Datei zehnmal, fünf zugleich | 10 mal 152 grün | `20-repeat-…` |
| Vier Sonden der Reviews am Endstand, beide Speicherarten gleich | B1 bis B4 behoben; erstes Review: Serverergebnisse gleich, nur die Zahl „beiseite" bei D2, E2, E3, E4 0 → 1 | `21-probe-compare.txt` |
| Fehlereinbauten | erster Lauf 29 von 34 rot (Skript druckte fälschlich überall GREEN, es zählen die Testzahlen), nach 5 Testergänzungen 34 von 34; nach der letzten Korrektur die 8 betroffenen samt einem neuen: 8 von 8 | `12-mutations-first.txt`, `12-mutations.txt`, `22-…` |
| Server-Tests zu Verträgen und Besitzer | 232 grün, 59 übersprungen | `15-contracts.txt` |
| Ganze Mac-Suite, allein, `--maxWorkers=3`, / Typprüfung | 6240 grün, 8 übersprungen / 0 | `23-suite.txt`, `23-typecheck.txt` |

- Geänderte alte Erwartung: `teamSyncRights.test.ts`, „… stays so when this one is updated with a title waiting": „beiseite" ist 1 statt 0, weil Unklares gezählt werden muss.
- Assuming: „Keine neuen fremden Kopien" = kein Meeting und kein Inhalt kopiert; nur Titel und Liste, wie dieser Mac sie zeigte, bis geklärt oder das Meeting hier weg ist.

Open:
- [ ] Not run: beide Reviews, Postgres 16, echte App, iPhone, Datenbank aus einer ausgelieferten App.
- [ ] Root an Nico: Meeting nach wartendem Herausnehmen beim Update von selbst aus dem alten Ordner nehmen? Ohne Antwort: nichts senden, zählen, zeigen.
- [ ] Anzeigen und Entscheiden des Unklaren: 1-03k (6), (7). Davor 1-03l. Beide vor jeder Freigabe.
- [ ] Aufwand „high" aus der Sitzung nicht belegbar; Modell Opus 5.6 stimmt.
- Liegen noch da: `/tmp/mb-d17-mac-fix2.*`, `/tmp/mb-d17-fix2-mut-*`, `/tmp/mb-fix2-*`.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03j, Korrekturrunde 1 nach dem Logik-Review (2027-01-01)

- Goal: B1, B2, A1, A4, A5 aus `d17-mac/review-logic.txt`; A2 und A3 als eigener Teil 1-03l eingetragen, 1-03k nur Anzeige. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, Code `17634553` (B1), `72b4c93f` (A1, A4), `54a74d6a` (B2), Plan `0d8bd42d` = HEAD. Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `76fcb17e..0d8bd42d`, danach Sicherheit. Runde 1 von 2.
- Belege: `~/Library/Logs/MeetingBuddy/d17-mac/fix1/` mit SHA256SUMS.txt.

| Check | Result | Log |
|---|---|---|
| Ausgangsstand `76fcb17e`, zwei Testdateien | 85 grün | `01-…` |
| Tests zuerst, am alten Code, beide Speicherarten | 40 von 147 rot | `03-red.txt` |
| Erste Freigabe wartet beim Update (eigener Fehler, beim Gegenlesen gefunden) | 2 rot, danach grün | `06-…` |
| Endstand, zwei Testdateien / Typprüfung | 151 grün / 0 | `07-green.txt`, `09-…` |
| Jeder der drei Code-Commits für sich | 93, 109, 151 grün; Typprüfung 0 | `11-…` |
| Fehlereinbauten (21 des Bauers, 7 des Reviews, 17 neue) | 43 von 45 rot; grün nur Z4 und Z7, laut Review gleichwertig | `08-mutations.txt`, erster Lauf `08a-…` |
| Ganze Mac-Suite, allein, `--maxWorkers=3`, keine Zeitgrenze geändert | 6088 grün, 8 übersprungen, 0 rot, vor dem Commit und am sauberen HEAD | `10-suite.txt`, `18-suite-head.txt` |
| Sonde des Logik-Reviews am HEAD, 64 Zeilen, beide Speicherarten gleich | geändert nur B4, B6, D2, E2 bis E4 mit Update und H3, alle wie verlangt | `17-probe-compare.txt` |
| Server-Tests zu den Verträgen | 144 grün, 22 übersprungen | `15-contracts.txt` |

- Abweichung vom Review: Die „Grenze" einer schon fertig gebauten Sendung ist gemessen und behoben, weil offline Getipptes beim Update meist so daliegt.
- Assuming: Wartet beim Update eine Änderung, bleibt das Meeting im Zweifel zu. Freigabe, Ordnerwechsel, Herausnehmen und Wiederherstellen, die da noch warten, macht die Person noch einmal; nach einem Herausnehmen liest der Ordner bis dahin weiter mit.
- Gelesen, nicht gemessen: Hat ein alter Mac ein fremdes Meeting schon endgültig entfernt und das noch nicht gesendet, gehen die Löschungen von Meeting und Aufgaben nach dem Update noch hinaus.

Open:
- [ ] Not run: beide Reviews, Postgres 16, echte App, iPhone, Update mit einer echten alten Datenbank (nachgestellt).
- [ ] Root an Nico: Freigabe nach abgelehntem Ordner zurückhalten? Vorläufig ja, so gebaut.
- [ ] 1-03l (A2, A3), dann 1-03k, beide vor jeder Freigabe.
- [ ] Aufwand „high" aus der Sitzung nicht belegbar; Modell Opus 5.6 stimmt.
- Liegen noch da: Kopien `/tmp/mb-d17-mac-fix1.*` und `/tmp/mb-d17-fix1-mut-*`.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03j, Mac: eine Inhaltsänderung ändert keine Rechte (2027-01-01)

- Goal: A1, H4 und SC3 aus den Reviews von 1-03g/h: Der Mac nennt Liste, Ordner, Freigabe, Termin und Löschung nur, wenn sie hier geändert wurden. 1-03g und 1-03h als geprüft eingetragen, alle Auflagen verteilt (PLAN.md 14.11), 1-03k für die Oberfläche angelegt. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `76fcb17e`. Plan `05d8168e`, Code `631ef9cc` und der zweite Commit in PLAN.md. Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `05d8168e..76fcb17e`, danach Sicherheit.
- Belege: `~/Library/Logs/MeetingBuddy/d17-mac/` mit SHA256SUMS.txt.

| Check | Result | Log |
|---|---|---|
| Ausgangsstand `453023d4`, betroffene Mac-Tests / Typprüfung | 160 grün / 0 | `01-…`, `02-…` |
| Tests zuerst, zwei Macs gegen den echten Dienst im selben Prozess (Prozess-Speicher und PGlite), am alten Code | 33 von 85 rot, 52 grün (Gegenproben) | `04-red.txt` |
| Abgelehnter Ordnerwechsel nimmt Liste nicht mit | 2 rot, danach grün | `10-red-refused-part.txt` |
| Endstand, betroffene Tests / Typprüfung | 194 grün / 0 | `06-green.txt`, `05-…` |
| Fehlereinbauten, je in eigener Kopie | 21 von 21 erkannt (erster Lauf: 9 von 21 nicht; eine Zeile gestrichen, Tests ergänzt) | `08-…`, `08a-…` |
| Ganze Mac-Suite am HEAD, zwei Teile gleichzeitig | 6020 grün, 2 rot (Zeitmessungen), 8 übersprungen | `07-suite-1.txt`, `07-suite-2.txt` |
| Die Zeitmessungen allein | 46 grün, 1 übersprungen | `07b-three-alone.txt` |
| Server-Tests, die Verträge nennen | 144 grün, 22 übersprungen | `09-contracts.txt` |

- Assuming: Nach dem Zusammenführen gilt am Mac die Liste des Besitzers; die eigene steht in der Konfliktkopie.
- Assuming: Eine Liste, die die Person an einem fremden Meeting selbst ändert, geht weiter hinaus; lehnt der Server ab, geht der Text allein.
- Größe: rund 510 geänderte Zeilen in App und Tests statt ~400, davon rund 390 Tests; erst beim Bauen gewachsen, nicht geteilt.

Open:
- [ ] Not run: beide Reviews, Postgres 16, echte App, iPhone. Zweitmeinung am Ende brach mit Zeitüberschreitung ab.
- [ ] 1-03k (Oberfläche, Astra): Abgelehntes nicht anbieten, zurückgenommene Freigabe am zweiten Mac anzeigen, abgelehnte Teile zeigen.
- [ ] Root an Nico: Frage aus SC3 (ohne Antwort: Titeländerung lädt niemanden ein, so gebaut), Sätze zu H8 und SN4.
- [ ] Aufwand „high" aus der Sitzung nicht belegbar; Modell Opus 5.6 stimmt.
- Liegen noch da: Kopien unter `/tmp/mb-d17-mac.*` und `/tmp/mb-d17-mut-*`.

Next: Root startet das Logik-Review.

---

# STATUS – Teile 1-03g und 1-03h, Entscheidung D-17 (2027-01-01)

- Goal: D-17: Nur der Besitzer nimmt ein Meeting aus dem Ordner und gibt es dort nach einer Rücknahme mit Beleg des Servers wieder frei (1-03g); Eingeladene ohne Schreibrecht im Ordner ändern nur Inhalte (1-03h). 1-03f als geprüft eingetragen (beide Reviews GO), Auflagen verteilt (PLAN.md 14.10); SA1, SA3, SH1, SH2, H1, H2 verbindlich in 1-03i, vor G-1. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `d59db916`. Code: `7ba2eb5b`, `2f10d9dd`, `9938b835`, Tests `5be30950`. Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `7ff7e42e..d59db916`, danach Sicherheit und Datenbankschritte.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/d17/` (`g-` 1-03g, `h-` 1-03h, `n-` und `z-` Endstand nach der Zweitmeinung).

| Check | Result | Log |
|---|---|---|
| Tests zuerst, 1-03g: beide Speicherarten / Postgres 16 | 19 rot / 7 rot | `g-02-…`, `g-04-…` |
| Tests zuerst, 1-03h: beide Speicherarten / Postgres 16 | 28 rot / 11 rot (dieser Lauf nachgeholt am Code von `7ba2eb5b`) | `h-02-…`, `h-04-…` |
| Enge Regel nach der Zweitmeinung, Tests zuerst | 12 rot | `n-02-…` |
| Besitzer, Eingeladene, Schema am Endstand, alle drei Speicher | 143 grün | `z-09-all-three.txt` |
| Gespeicherte Antworten, Postgres 16.16 | 21 grün | `n-09-…` |
| Datenbank ohne Dienst, Umstieg von `7ff7e42e`, vier Fälle mit zwei Verbindungen, Warten gemessen | alles wie verlangt, alle Zeilen beim Umstieg gleich | `n-11-pg16-raw.txt`, Skript `pg16-raw.sh` |
| Fehlereinbauten | alle erkannt bis auf einen gleichwertigen (Sperre nur im Dienst entfernt: die Speicher lehnen selbst ab). Zwei Lücken im Test dabei gefunden und geschlossen | `12-…`, `12b-…`, `12c-…`, `n-12-…`, `z-12-…` |
| Server-Suite am Code von `9938b835` / Typprüfung am Endstand | 559 grün, 68 übersprungen, Zeitgrenze je Test wegen Fremdlast auf 150 s / 0 | `n-06-…`, `z-05-…` |
| Quellen und Schema der Instanz gleich `9938b835`, Port der Datenbank zu | ja | `n-10-instance-check.txt` |
| Fremde Container vorher und nachher | gleich | `00-…`, `15-…` |

- Assuming: „Rücknahme" heißt nicht mehr teilen. Nimmt der Besitzer das Meeting aus dem Ordner, ist der alte Ordner ein fremder.
- Assuming: „Ohne Ordnerzugriff" heißt ohne Schreibrecht im Ordner; wer dort nur liest, zählt dazu, ebenso Eingeladene an Meetings ohne Ordner.
- Assuming: Schreibende im Ordner löschen, stellen wieder her und laden weiter ein. Aufgaben am Meeting sind Inhalt, auch löschen und vorschlagen.
- Eigene Instanzen `mb-d17-*` statt `pnpm testenv up`, weil das die drei vorhandenen `mb-test`-Container ersetzt hätte.

Open:
- [ ] Not run: beide Reviews; 9 Live-Tests der Testumgebung; Mac- und Swift-Suite (kein App-Code geändert, Form des Macs nach `engine.ts` nachgebildet).
- [ ] Mac, gelesen: Ein Eingeladener kann die Teilnehmerliste eines fremden Meetings dort noch ändern. Danach lehnt der Server auch seine Titeländerungen ab, bis das Meeting neu ankommt. Kein eigener Teil im Plan, Root weist zu, vor einer Freigabe.
- [ ] Der Ordner kann das Meeting eines Entfernten nicht mehr herausnehmen, nur löschen; der Besitzer kann es danach wiederherstellen.
- [ ] Vor 1-03g Zurückgenommenes hat keinen Beleg: erneute Freigabe braucht dort das Ordnerrecht.
- [ ] Erst die Datenbank einspielen, dann den Code: Neuer Code auf alter Datenbank (`MB_MIGRATE_ON_START=false`) scheitert bei jeder Änderung an einem vorhandenen Meeting (1-07).
- [ ] D-14 offen. Aufwand „high" aus der Sitzung nicht bestätigt; Modell Opus 5.6 stimmt.
- Liegen noch da: Kopien unter `/tmp/mb-d17-*`, 15 gestoppte Container und fünf Abbilder `mb-d17-*`.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03f, Besitzer ohne Ordnerrolle nimmt zurück und löscht (2027-01-01)

- Goal: A2 aus beiden Reviews von 1-03b-4b-1; 4b-1 als geprüft eingetragen, alle Auflagen verteilt (PLAN.md 14.9), A1 R9 und R1 verbindlich bei 1-03b-4b-2 (4) und (5). cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `7ff7e42e` (Regel bei zwei Verbindungen, zwei Tests), davor `ffb9bbe4` (Code, Tests) und `0a73e743` (Plan). Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `70dc4a85..7ff7e42e`, danach Sicherheit und Datenbankschritte. Danach 1-03b-4b-2.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03b-owner/`.

| Check | Result | Log |
|---|---|---|
| Tests zuerst, Code unverändert | 23 rot in beiden Speicherarten, 10 rot auf Postgres 16 | `03-…`, `05-red-postgres16.txt` |
| Danach, Besitzer und Eingeladene, alle drei | 47 grün | `23-owner-all-three.txt` |
| Gespeicherte Antworten, alle drei | 162 grün, 1 übersprungen (gleiche Millisekunde) | `25-…` |
| Regel der Datenbank ohne den Dienst, Umstieg vom Schema `70dc4a85`, zwei Verbindungen, Postgres 16 über den Socket im Container | 13 von 13, alle Zeilen beim Umstieg gleich | `24-…`, Skript `pg16-raw-volatile.sh` |
| Fehlereinbauten in einer Kopie | 21 von 21 erkannt. Davor fehlte einer, und `STABLE` ließ bei zwei Verbindungen einen Rückweg offen (`15-…`), beides behoben | `19-…`, davor `08-…` |
| Am Commit: Server-Suite / Typprüfung | 503 grün, 44 übersprungen / 0 | `27-…`, `26-…` |
| Code und Schema im Container gleich dem Commit, Port der Datenbank zu | ja | `22-…`, `21-…` |
| Andere Container vorher und nachher | gleich | `00-…`, `29-…` |

- Zwei Ursachen: die Regel in `schema.sql`, und der Dienst hielt den Ordner, den der Mac beim Löschen mitnennt, für einen Wechsel (beide Speicherarten).
- Assuming: `testenv up` ersetzt die eigenen gestoppten Container von `mb-test`; das ist kein Löschbefehl von Hand. Am Ende nur gestoppt.
- Assuming: Der eingeladene Bearbeiter darf auf Postgres jetzt, was `access.ts` und der Prozess-Speicher schon erlaubten.

Open:
- [ ] Not run: beide Reviews; 9 Live-Tests der Testumgebung; Mac- und Swift-Suite (kein App-Code geändert). Den Löschinhalt des Macs bildet der Test nach `engine.ts` nach.
- [ ] D-17 (Produktfrage): Eingeladener nimmt aus dem Ordner; Besitzer ohne Ordnerrolle gibt dort erneut frei. Beides geht heute, im Test festgehalten.
- [ ] Ein gelöschtes Meeting kommt beim Ordner weiter als gelöscht an, mit Inhalt (D-14, 14.6 H1).
- [ ] Schon entstandene falsche Konfliktkopien bleiben liegen. Eine alte `conflict`-Antwort wird unter derselben Kennung nie neu angewendet; was die Apps danach tun, ist nicht geprüft.
- [ ] Nennt das Gerät einen anderen Ordner als den heutigen, bleibt es `folder_not_writable`.
- [ ] D-14 offen. Aufwand „high" aus der Sitzung nicht bestätigt; Modell Opus 5.6 stimmt.
- Liegen noch da: Kopie unter `copy-path.txt`, Abbild `mb-test-server:local`, drei gestoppte Container `mb-test-*`.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03b-4b-1, Notizen gegen die Zeile von heute, Lücken im Test geschlossen (2027-01-01)

- Goal: SA1/A2, A1, H1, H4 aus den Reviews von 1-03b-4a und 14.7 H1; 1-03b-4a als geprüft eingetragen, alle Auflagen verteilt (PLAN.md 14.8), 1-03b-4b vor dem Bau in 4b-1 und 4b-2 geschnitten. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `70dc4a85` (ein Testfall nach der Zweitmeinung), davor `e672ae73` (Code, Tests) und `070fd501` (Plan). Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `4d05ee36..70dc4a85`, danach Sicherheit. Danach 1-03b-4b-2, 1-03b-4c, vor jeder Freigabe und vor 1-33.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03b-legacy/`.

| Check | Result | Log |
|---|---|---|
| Tests zuerst, Notizprüfung von `4d05ee36`, beide Speicherarten | 30 rot: die zehn Formen aus SA1 und fünf mit Notizen, die das Konto heute findet, je Speicherart. Im ersten Lauf 31: Meine erste Fassung des Tests zu `mut-refused` erwartete zu Unrecht ein `ok`, siehe Nebenbefund | `02b-red-final-tests.txt`, erster Lauf `02-red-both-stores.txt` |
| Danach | 141 grün, 22 übersprungen | `18-green-both-stores.txt`, vor dem letzten Testfall `04-…` |
| Fehlereinbauten in Kopien | 53 von 53 erkannt: die 30 aus 1-03b-4a, M1 bis M7 aus dem Logik-Review, 16 neue. M4 auf der neuen Zeile übersah der Test in `e672ae73`, darum `70dc4a85`. Roter Beleg für alles, was schon galt | `19-mutations-final.txt`, davor `05-…`, `17-M4-before.txt` |
| Echter Server mit Postgres 16, nur die Serverwege | alle drei zusammen 160 grün, 1 übersprungen (gleiche Millisekunde), gelaufen vor dem letzten Testfall, der nur im Prozess läuft. Code im Container gleich dem Commit, Port der Datenbank zu | `08-all-three.txt`, `07-db-port.txt`, `09-container-hash.txt` |
| Am Commit: Server-Suite / Typprüfung | 467 grün, 31 übersprungen (21 Postgres 16, 1 Millisekunde, 9 Live-Tests der Testumgebung) / 0 | `20-*.txt` |
| Plan: Verweise, Zählung | 79 Teile in Etappe 1, 0 unbekannte Verweise. Prüfskript an die Nummern 4b-1 und 4b-2 angepasst; „NUM 1-03b-4b-2" ist ein Querverweis | `14-plan-check.txt` |
| Andere Container vorher und nachher | gleich; dazu nur die drei eigenen von `mb-test`, gestoppt | `00-…`, `12-…` |

- Assuming: „Rest unmittelbar danach melden" heißt melden, nicht bauen.
- Assuming: `testenv down` entfernt Container und zählt als Löschen. Die drei Container von `mb-test` sind deshalb nur gestoppt; das nächste `up` ersetzt sie.
- Zwei Fehlereinbauten zielten auf die alte Zeile und sind auf die neue übertragen; M4 läuft auf beiden.
- Die Zusammenfassung wird nicht nach ihrem Konto verglichen: Es ist das des letzten Schreibers.
- Liegen noch da: Kopien unter `copy-path.txt`, Abbild `mb-test-server:local`, drei gestoppte Container `mb-test-*`.

Open:
- [ ] Not run: beide Reviews; Formen von Hand und Altdaten auf Postgres 16 (1-03b-4b-2); 9 Live-Tests der Testumgebung; Mac- und Swift-Suite (kein App-Code geändert).
- [ ] 1-03b-4b-2: Weg ohne Port ist gemessen möglich (`10-next-part-feasibility.txt`): ein Prozess im eigenen Container reicht Abfragen über Ein- und Ausgabe weiter, und das Konto darf je Test eine leere Datenbank anlegen.
- [ ] Nebenbefund, Bestand, nicht aus diesem Teil (`16-side-finding-invited-editor.txt`): Wer als Bearbeiter an einem Meeting teilnimmt, aber nicht im Ordner ist, bekommt mit Postgres auf jede Änderung am Meeting `conflict`, auch auf dem neuesten Stand; im Prozess-Speicher `ok`. Ursache laut Code: `schema.sql:668` verlangt eine Rolle im Ordner. Kein Teil im Plan, Root weist zu.
- [ ] D-14 offen. Aufwand „high" aus der Sitzung nicht bestätigt; Modell Opus 5.6 stimmt.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03b-4a, gespeicherte Antworten nur aus geprüften Teilen (2027-01-01)

- Goal: S1 aus dem Sicherheits-Review von 1-03b-3; 1-03b-3 als geprüft eingetragen, 1-03b-4 in 4a, 4b, 4c geschnitten, alle Auflagen und Hinweise verteilt (PLAN.md 14.7). cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `4d05ee36` (Code, Tests), davor `c99ae845` (Plan). Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `e61eaf20..4d05ee36`, danach Sicherheit. Direkt danach 1-03b-4b und 1-03b-4c, vor jeder Freigabe und vor 1-33.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03b-shape/`.

| Check | Result | Log |
|---|---|---|
| Tests zuerst, Code unverändert, beide Speicherarten | 36 rot: die zwölf Formen aus S1 und sechs weitere, je Speicherart. Eine siebte weitere („nur ihre Konfliktkopie") lehnte schon der alte Code ab | `03-red-both-stores.txt`, mit den endgültigen Tests `03b-red-final-tests.txt` |
| Danach | 89 grün | `05-green-both-stores.txt` |
| Echter Server mit Postgres 16, nur die Serverwege | alle drei zusammen 109 grün, 1 übersprungen (gleiche Millisekunde). Code im Container gleich dem Commit, kein Port der Datenbank offen | `10-all-three.txt`, `11-*.txt` |
| Fehlereinbauten in Kopien | 30 von 30 erkannt. Im ersten Lauf 29: Der übersehene war gleichwertig, die doppelte Abfrage ist entfernt | `06-mutations.txt`, `06-mutations-first.txt` |
| Am Commit: Server-Suite / Typprüfung | 415 grün, 30 übersprungen (20 Postgres 16, 1 Millisekunde, 9 Live-Tests der Testumgebung) / 0 | `14-*.txt` |
| Plan: Verweise, Zählung | 78 Teile in Etappe 1, 0 unbekannte Verweise. Prüfskript an die Nummern 4a bis 4c angepasst; die neue Zeile „NUM 1-03b-4b" ist ein Querverweis, kein Fehler | `13-plan-check.txt` |
| Andere Container vorher und nachher | gleich; `mb-test` abgebaut | `00-…`, `12-…` |

- Assuming: Eine unerwartete Form wird ganz abgelehnt, nicht gekürzt. Die Vorlage S aus dem Review kürzte.
- Assuming: Die `mutationId` in der gespeicherten Antwort muss die der Änderung sein. Der Server schrieb sie immer hinein; deshalb nennen die von Hand gespeicherten Antworten im Test bei :434 sie jetzt auch.
- Assuming: Die Dokumentation zu S2 steht als Entscheidung in PLAN.md 14.7; der Satz im Vertrag folgt mit Vertrag und README in 1-03b-4c (3).
- Über S1 hinaus: Eine gespeicherte Notiz muss eine Zusammenfassung oder die eigene sein.
- Wird ein Feld umbenannt oder entfernt, muss sein alter Name erlaubt bleiben, sonst werden ältere Quittungen abgelehnt (FUNCTIONS.md, `RECORD_FIELDS`).
- Liegen noch da: Kopien unter `copy-path.txt`, Abbild `mb-test-server:local`.

Open:
- [ ] Not run: beide Reviews; die von Hand gespeicherten Formen und Altdaten auf Postgres 16 (1-03b-4b); 9 Live-Tests der Testumgebung; Mac- und Swift-Suite (kein App-Code geändert).
- [ ] Eine in sich stimmige falsche Quittung erkennt die Prüfung nicht: 1-33 (9).
- [ ] S3 (Ordnermitgliedschaft überlebt das Entfernen aus dem Team): 1-12 (5), spätestens Gate G-1.
- [ ] D-14 offen. Aufwand „high" aus der Sitzung nicht bestätigt; Modell Opus 5.6 stimmt.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03b-3, gespeicherte Antworten zu Aufgabe, Zeiteintrag, Ordner nur mit heutigem Zugriff (2027-01-01)

- Goal: Regeln 2, 3 und 4 aus `docs/contracts/team-sync.md` für Aufgabe, Zeiteintrag und Ordner; Kriterien 6 und 7 aus den Reviews von 1-03b-2; 1-03b-2 als geprüft eingetragen, alle Hinweise verteilt (PLAN.md 14.6). cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `e61eaf20` (Code, Tests, Vertrag), davor `fa5ddf34` (Plan). Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `1ead015a..e61eaf20`, danach Sicherheit. Danach 1-03b-4, 1-03c, 1-03d, 1-03e, 1-04. Keine Freigabe vor 1-03b-4, 1-03c, 1-03d und 1-06.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03b-objects/`.

| Check | Result | Log |
|---|---|---|
| Tests zuerst, Code unverändert: beide Speicherarten und Altdaten | 29 rot, 20 grün | `03-red-both-stores.txt` |
| Tests zuerst, echter Server mit Postgres 16 | 13 rot, 7 grün | `04-red-postgres16.txt` |
| Sonde am alten Code: nach der Rücknahme selbst umgehängt, auch auf den Altdaten | 3 von 3 rot | `05-red-moved-by-himself.txt` |
| Danach, alle drei | 69 grün, 1 übersprungen (gleiche Millisekunde, braucht eine stehende Uhr). Code im Container gleich dem Commit (Prüfsummen) | `07-*.txt`, `09-all-three-final.txt` |
| Fehlereinbauten in Kopien | 37 von 37 erkannt, 5 davon nach der Zweitmeinung ergänzt | `10-mutations.txt`, `10b-mutations.txt` |
| Am Commit: Server-Suite / Typprüfung | 375 grün, 30 übersprungen: 20 für Postgres 16, vor dem Commit am gleichen Code gelaufen; 1 Millisekunden-Fall dort; 9 Live-Tests der Testumgebung, nicht gelaufen / 0 | `13-*.txt` |
| Plan: Verweise, Zählung | 76 Teile in Etappe 1, 0 unbekannte Verweise | `11-plan-check.txt` |
| Andere Container vorher und nachher | gleich; `mb-test` abgebaut | `00-…`, `12-…` |

- Zwei neue Lesewege: `Repo.getTimeEntry` und `Repo.teamHasMeeting`. Der zweite fragt ohne Rechteprüfung, ob dieses Team die Kennung je hatte; nur so ist „nie gehabt" von „nicht lesbar" zu unterscheiden.
- Für das Sicherheits-Review: Mit der Ausnahme für Zeiteinträge kann ein Mitglied prüfen, ob eine geratene Meeting-Kennung im eigenen Team existiert. `id_taken` verrät heute schon mehr (14.5 H1, Gate G-1).
- Folge der Regel: Wem eine Aufgabe aus einem für ihn nicht lesbaren Meeting zugewiesen ist, bekommt bei einer Wiederholung `no_access`, obwohl der Abruf die Aufgabe liefert. So steht es im Vertrag („stricter than pulling").
- Ein geleerter Beleg gibt auch dem Besitzer `no_access`, bis 1-33 (9) das festlegt.
- Beim Zeiteintrag stellt jede Änderung ohne Löschung ihn wieder her; „spätere Änderung kommt nicht" ist dort zwischen zwei Löschungen getestet.
- Liegen noch da: Kopien unter `copy-path.txt`, ein Bau unter `/tmp/mb-1-03b-objects-build.*`, Abbild `mb-test-server:local`.

Open:
- [ ] Not run: beide Reviews; Altdaten, von Hand gespeicherte Antworten und die gleiche Millisekunde auf Postgres 16 (Altdaten: 1-03b-4); 9 Live-Tests der Testumgebung; Mac- und Swift-Suite (kein App-Code geändert).
- [ ] Root: Der Test zur gleichen Millisekunde läuft nicht auf Postgres 16; PLAN.md ordnet das keinem Teil zu. Zuweisen oder hinnehmen.
- [ ] Dieselbe Änderung gleichzeitig über zwei Teams: 1-06, vor jeder Freigabe.
- [ ] Vor 1-03c festzulegen: C7, SC3. D-14 offen, D-16 vorläufig. Aufwand „high" aus der Sitzung nicht bestätigt; Modell Opus 5.6 stimmt.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03b-2, gespeicherte Antworten zu Meeting, Notiz, Zusammenfassung nur mit heutigem Zugriff (2027-01-01)

- Goal: Regeln 2 und 4 aus `docs/contracts/team-sync.md` für Meeting, eigene Notiz und Zusammenfassung; 1-03b-1 als geprüft eingetragen, Auflagen seiner Reviews verteilt (PLAN.md 14.5). cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `1ead015a` (ein Testfall und ein Kommentar nach der Zweitmeinung), davor `5951fab0` (Code, Tests, Vertrag) und `8456a347` (Plan). Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `e2fb7f1c..1ead015a`, danach Sicherheit. Danach 1-03b-3, -4, 1-03c, 1-03d, 1-03e, 1-04. Keine Freigabe vor 1-03b-4, 1-03c, 1-03d und 1-06.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03b-meeting/`.

| Check | Result | Log |
|---|---|---|
| Tests zuerst, Code unverändert: beide Speicherarten und Altdaten | 19 rot, 12 grün: 9 ältere Tests, dazu 3 neue, die nie rot waren (Besitzerin, zweimal; nur ein Leser von Quittungen). Deren Beleg sind die Einbauten | `01-red-both-stores.txt` |
| Tests zuerst, echter Server mit Postgres 16 | 9 rot, 4 grün | `02-red-postgres16.txt` |
| Danach | 31 grün; Postgres 16: 13 grün, Code im Container gleich dem Arbeitsbaum (Prüfsummen) | `03-green-both-stores.txt`, `04-green-postgres16.txt`, `09-container-hash.txt`, `10-postgres16-final.txt`; am Code von `1ead015a` noch einmal alle drei, 44 grün: `14-*.txt` |
| Fehlereinbauten in einer Kopie | 17 von 17 erkannt. Den 17. (`conflict` direkt nach der Löschung) übersah der Test in `5951fab0`, darum `1ead015a`. Ein erster Lauf brach an einem Fehler im Skript ab und ist überschrieben | `06-mutations.txt`, vorher `06-mutations-first.txt`, `13-gap-before.txt` |
| Am Commit `1ead015a`: Server-Suite / Typprüfung | 357 grün, 22 übersprungen: 13 für Postgres 16, vor dem Commit am gleichen Code gelaufen; 9 Live-Tests der Testumgebung, nicht gelaufen / 0 | `11-at-commit.txt` |
| Plan: Pflichtzeilen, Verweise, Zählung | 76 Teile in Etappe 1, 0 unbekannte Verweise | `07-plan-check.txt` |
| Andere Container vorher und nachher | gleich; `mb-test` abgebaut | `00-…`, `12-…` |

- Assuming: Die Antwort auf die Löschung selbst ist daran erkannt, dass `deletedAt` gleich `updatedAt` ist; beide Speicherarten setzen sie so. Wird die Löschung noch einmal geschickt, zählt auch das als Löschung.
- Assuming: Jede gespeicherte Antwort zu einem Meeting hat `transcript`, jede zu einer Notiz `markdown`; beide Speicherarten schreiben sie immer. Alles andere gilt bis 1-03b-3 als Aufgabe, Zeiteintrag oder Ordner und kommt durch.
- Ein `conflict` über eine Notiz, die es noch nicht gab, nennt nur die Konfliktkopie. Geprüft wird das Meeting der Kopie (`Repo.getNoteById`, neu).
- Aus dem Team entfernt: 403 für den ganzen Stapel, wie in 1-03b-1. Wiederaufnahme ist nicht getestet, sie gehört zu 1-12.
- „Keine Zeile ändert sich": ganzer Abzug nur auf der Test-Datenbank, sonst Abruf und Zeiger.
- Liegen noch da: Kopie unter `copy-path.txt`, Abbild `mb-test-server:local`.

Open:
- [ ] Not run: beide Reviews; Altdaten auf Postgres 16 (1-03b-4); 9 Live-Tests der Testumgebung; Mac- und Swift-Suite (kein App-Code geändert).
- [ ] Aufgabe, Zeiteintrag und Ordner kommen im selben Team weiter ungeprüft heraus: 1-03b-3.
- [ ] Dieselbe Änderung gleichzeitig über zwei Teams: 1-06, vor jeder Freigabe.
- [ ] Vor 1-03c festzulegen: C7, SC3. D-14 offen, D-16 vorläufig. Aufwand „high" aus der Sitzung nicht bestätigt; Modell Opus 5.6 stimmt.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03b-1, gespeicherte Antworten nur über ihr Team (2027-01-01)

- Goal: Regel 1 aus `docs/contracts/team-sync.md`; 1-03 als geprüft eingetragen, 1-03b in vier Teile geschnitten. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `e2fb7f1c` (Plantext), davor `98a486fe` (Code, Vertrag) und `c9979b61` (Plan). Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `153a9024..e2fb7f1c`, danach Sicherheit. Danach 1-03b-2, -3, -4, dann 1-03c, 1-03d, 1-03e, 1-04. Keine Freigabe vor 1-03b-4, 1-03c und 1-03d.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03b-team/`.

| Check | Result | Log |
|---|---|---|
| Tests zuerst, Code unverändert: beide Speicherarten | 9 rot, 2 Kontrollen grün | `01-red-both-stores.txt` |
| Tests zuerst, echter Server mit Postgres 16.16 | 3 rot, 1 Kontrolle grün | `02-red-postgres16.txt` |
| Danach, alle drei | 15 grün; Code im Container gleich dem Arbeitsbaum (Prüfsummen) | `03-green-both-stores.txt`, `04-green-postgres16.txt`, `09-postgres16-final.txt` |
| Fehlereinbauten in einer Kopie | 9 von 9 erkannt | `06-mutations.txt` |
| Am Commit `98a486fe`, danach nur noch PLAN.md: Server-Suite / Typprüfung | 337 grün, 13 übersprungen: 4 für Postgres 16, vor dem Commit am gleichen Code einzeln gelaufen; 9 Live-Tests der Testumgebung, nicht gelaufen / 0 | `11-at-commit.txt` |
| Plan: Pflichtzeilen, Verweise, Zählung | 76 Teile in Etappe 1, 0 Lücken, 0 unbekannte | `07-plan-check.txt` |

- Der Schnitt von 1-03b ist vor dem Code committet, aufgeschrieben wurde er erst nach dem ersten grünen Lauf.
- „Keine Zeile ändert sich" ist auf der Test-Datenbank am ganzen Abzug geprüft, im Prozess und auf Postgres 16 über den Abruf aller Konten in beiden Teams.
- `FUNCTIONS.md`: drei Zeilen neu. Testumgebung `mb-test` ist wieder abgebaut, das Abbild `mb-test-server:local` ist neu gebaut.
- Assuming: C9 und SC5 liegen vorläufig bei 1-30, der Root kann sie vorziehen.
- Liegen noch da: Kopie unter `copy-path.txt`, `/tmp/mb-1-03b-*`.

Open:
- [ ] Not run: beide Reviews; Altdaten auf Postgres 16 (jetzt 1-03b-4); 9 Live-Tests der Testumgebung; Mac- und Swift-Suite (kein App-Code geändert; die Apps prüft 1-03b-4).
- [ ] Im selben Team gibt eine Wiederholung weiter Zurückgenommenes und Gelöschtes heraus: 1-03b-2 und 1-03b-3.
- [ ] Dieselbe Änderung gleichzeitig über zwei Teams wird in beiden angewendet: 1-06.
- [ ] Vor 1-03c festzulegen: Kopie, wenn die Person den Text einer fremden Aufgabe geändert hat (C7, SC3).
- [ ] D-14 offen, D-16 vorläufig; ob eine Freigabe auf 1-03e wartet, entscheidet der Root. Aufwand „high" aus der Sitzung nicht bestätigt; Modell Opus 5.6 stimmt.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03, Korrekturrunde 1 nach dem Logik-Review (2027-01-01)

- Goal: B1 (Option a) und A1–A4 aus `~/Library/Logs/MeetingBuddy/1-03/review-logic.txt`, C1–C6 auf Teile verteilt. Kein Produktcode. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `153a9024` (Wortlaut), davor `c2858aa9` (Vertrag und Tests), `8296bceb` (Plan), `de538695`. Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf neues Logik-Review** von `de538695..153a9024`, danach Sicherheit. Danach 1-03b, 1-03c (Mac), 1-03d (iPhone), dann 1-04.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03/fix1/`.

| Check | Result | Log |
|---|---|---|
| B1 am Mac: Abruf später, Nachholen mit neuerer Fassung, gelöscht, neuer `epoch` | eigener Aufgabentext jedes Mal ersetzt, keine Kopie; bei gleicher Fassung bleibt er. Derselbe Abgleich: Messung des Reviews | `00-probe-mac.txt` |
| B1 am iPhone (bisher nur gelesen) | ersetzt nach `no_access` und nach echtem `conflict`; neuer `epoch` entfernt die Aufgabe ganz | `00-probe-iphone.txt` |
| A1 vorher, Skript des Reviews | gekürzte Liste: Server und Swift grün, also Lücke | `01-before-*.txt` |
| A1 danach, dasselbe Skript | gekürzte Liste: beide rot. Drei Zeilen bleiben am Server allein grün (Chat-Schalter fehlt, Chat-Schalter falsch, anderer `app`-Name); der Swift-Test bindet sie | `04-after-review-*.txt` |
| Jedes der 17 Pflichtfelder einzeln gestrichen | Server 17 rot, Swift 17 rot; dazu 3 Fälle mit gelockertem Leser wie erwartet | `04-after-each-field-*.txt` |
| Serververgleich / Swift-Leser / Typprüfung | 3 / 3 grün / 0 | `02-green-*.txt`, `03-typecheck.txt` |
| Erste Fehlereinbauten aus 1-03 (8 Server, 5 Swift) gegen die neuen Tests | alle erkannt | `06-first-mutation-set-*.txt` |
| Plan: Pflichtzeilen, Verweise, Zählung | 72 Teile in Etappe 1, 0 Lücken, 0 unbekannte | `07-plan-check.txt` |
| Am Commit `c2858aa9`, danach nur noch Text (`08-after-tested-commit.txt`): Server-Suite / Mac-Abgleich / Swift, verwandte Suiten / Typprüfung | 326 grün, 9 übersprungen (Docker) / 51 / 95 grün / 0 | `05-head-*.txt` |

- Die neuen Tests sind am echten Stand grün, weil die Liste heute vollständig ist. Ihr roter Beleg sind die Fehlereinbauten.
- `first-run-invalid-*.txt`: erster Serverlauf mit einem Fehler im neuen Test (Aufräumen schloss die Datenbank zweimal), korrigiert und wiederholt.
- A2, A3, A4 sind Textkorrekturen am Vertrag, ohne eigenen Test. A3 heißt jetzt „Holds (read)", Dauertests in 1-13.
- `FUNCTIONS.md` geprüft: keine neue Funktion, die andere Dateien nutzen können; keine Zeile geändert.
- Assuming: 1-03d schützt den eigenen Text auch nach einem echten `conflict`, weil er am iPhone genauso verloren geht. Der Haken an einer Aufgabe ist nicht gemeint.
- Kopien unter `/tmp/mb-1-03-fix1*` liegen noch da. Gelöscht habe ich nur die eigene Probedatei in einer Kopie; ihr Text liegt bei den Belegen.

Open:
- [ ] Not run: beide Reviews; echtes Postgres 16; ganze Swift- und Mac-Suite.
- [ ] Schon installierte Apps behalten die Grenze, bis sie aktualisiert sind. Steht im Vertrag und in 1-08 (5).
- [ ] Aufwand „high" aus der Sitzung nicht bestätigt (sie zeigt den Wert 8); Modell Opus 5.6 stimmt.
- [ ] D-14 offen. N11, zweiter Teil (Root), wie bisher.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-03, Verträge (2027-01-01)

- Goal: PLAN.md 1-03, alle vier Kriterien; 1-03b vorgezogen und geplant. Kein Produktcode. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `de538695` (1-03), davor `2cddfb4f` (Plan 1-03b), `7f0e28e6` (1-02 fertig). Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf Logik-Review** von `de538695`, danach Sicherheit. Danach 1-03b, vor 1-04.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-03/`.

| Check | Result | Log |
|---|---|---|
| Heutige Lücken über den echten Serverweg, beide Speicherarten | gemessen | `00-today-probe.txt`, `00b-folder-admin-probe.txt`, `00c-take-back-probe.txt` |
| Tests zuerst, ohne Vertragsdateien | Swift rot; der Serverlauf brach beim Laden ab, zählt als nicht gelaufen. Sein roter Beleg sind die Fehlereinbauten | `01-red-*.txt`, `04-mutations-server.txt` |
| Danach | grün | `02-green-*.txt`, am Commit `06-at-commit-*.txt` |
| Fehlereinbauten in einer Kopie: 8 Server, 5 Swift | alle erkannt; im ersten Lauf 1 am Server übersehen, Test nachgeschärft | `04-mutations-*.txt` |
| Typprüfung / Server-Suite | 0 / 326 grün, 9 übersprungen (Docker-Tests) | `03-typecheck.txt`, `05-server-suite.txt` |
| Swift, verwandte Suiten / Mac-Abgleichstests | 40 grün / 51 grün | `05-swift-related.txt`, `05-mac-sync-client.txt` |

- `FUNCTIONS.md` geprüft: keine neue Funktion, die andere Dateien nutzen können; keine Zeile geändert.
- Assuming: „beide Reviews" sind Logik und Sicherheit zu 1-02 (PLAN 14.1). Die Auflagen des zweiten Plan-Reviews sind nur zugeordnet (14.2).

Open:
- [ ] Not run: beide Reviews; echtes Postgres 16; ganze Swift- und Mac-Suite.
- [ ] Aufwand „high" aus der Sitzung nicht bestätigt (sie zeigt den Wert 8); Modell Opus 5.6 stimmt.
- [ ] Was der Mac von der Auskunft braucht, ist nur gelesen, kein Test bindet es.
- [ ] D-14 (Aufbewahren) offen. N11, zweiter Teil: `STATUS.md` und `.planning` lokal ausschließen (Root).

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-02, Korrekturrunde 1 nach dem Logik-Review (2027-01-01)

- Goal: B1 aus `~/Library/Logs/MeetingBuddy/1-02/review-logic.txt`, dazu F2/F3 (Gerät, übersehene Fehlereinbauten). Kein Produktcode. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `9b45aa2c` (Plan), davor `9f0b8558` (Testdaten), `852094e1`. Not pushed, no PR, no deploy.
- Stage: gebaut und committet. **Wartet auf neues Logik-Review** von `852094e1..9b45aa2c`, danach Sicherheit.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-02/fix1/`.

| Check | Result | Log |
|---|---|---|
| Tests zuerst | 4 rot, alle zu B1 | `01-red.txt` |
| Danach | 42/42 | `02-green.txt` |
| Gleicher Ablauf über den echten Servercode | 6 Quittungen wertgleich (Zufallskennungen ersetzt) | `09-commit-compare-server.txt` |
| 19 Fehlereinbauten in einer Kopie, darunter die 9 übersehenen | alle erkannt | `04-mutations.txt` |
| Zwei Prozesse | identisch, 140 Zeilen | `10-commit-two-processes.txt` |
| Typprüfung / Server-Suite | 0 / 323 grün, 9 übersprungen (Docker-Tests) | `11-commit-typecheck.txt`, `12-commit-server-suite.txt` (am Commit `9b45aa2c`) |

- Serverfehler, nur geplant (PLAN.md 1-33, Punkt 9 mit Negativtest): Wiederholte `conflict`- und `merged`-Änderungen liefern nach der Rücknahme noch das ganze Meeting aus.
- `FUNCTIONS.md` geprüft: Aufruf und Rückgabe unverändert, keine Zeile geändert.

Open:
- [ ] Not run: beide Reviews; echtes Postgres 16.
- [ ] Nicht blockierend, nicht gebaut: F4 (Sitzungen, Agentenzugänge, Google-Tokenspalten, verwaiste Reservierung), F5, F6.

Next: Root startet das Logik-Review.

---

# STATUS – Teil 1-02, künstliche Altdaten (2027-01-01)

- Goal: PLAN.md 1-02, alle fünf Kriterien. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `852094e1ca1eed9b791b930ea01f3117816f3c9e` (davor `3c5831a4` Status von 1-01b, `ad7ca4b3`). Not pushed, no PR, no deploy.
- Stage: gebaut und committet (einmal lokal per Amend ergänzt, vor jeder Weitergabe). **Wartet auf Review** (Logik, danach Sicherheit; startet der Root). 1-01b ist nach zwei GO fertig (`0313fa68`).
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-02/`.

| Check | Result | Log |
|---|---|---|
| Leerer Erzeuger, vor dem Bau | 35 rot, jede Zeile der Inhaltsliste einzeln | `01-red.txt` |
| Mit Erzeuger | 36/36 (eine Zeile kam nach dem roten Lauf dazu, rot gezeigt per Fehler 15) | `02-first-green-attempt.txt`, Endstand in `06-server-suite.txt` |
| 15 absichtliche Fehler | alle erkannt | `03-mutations.txt` |
| Zwei getrennte Prozesse, gleiche Eingabe | 136 Zeilen in 30 Tabellen gleich | `04-run-1.txt`, `04-run-2.txt`, `04-compare.txt` |
| Typprüfung / Server-Suite | 0 / 317 grün, 9 übersprungen (Docker-Tests aus 1-01) | `05-typecheck.txt`, `06-server-suite.txt` |
| Fremde Container vorher/nachher | gleich | `06-containers-*.txt` |

- Assuming: Der Server führt keine Geräteliste. Das Gerät hinter der Lücke ist deshalb Rückgabewert (`device`: Stand und verpasster Eintrag), keine Zeile.
- Notizen und Verlaufseinträge haben im Schema keine Löschmarke; „gelöscht" heißt dort: am gelöschten Meeting.
- Zeitpunkt, Chatschlüssel und Passwort gibt der Aufrufer vor (Plan-Regel 7). Gleiche Zeilen gibt es nur bei gleicher Eingabe.
- N11, erster Teil erledigt: Die Tailscale-Adresse liegt außerhalb des Arbeitsbaums (`~/Library/Logs/MeetingBuddy/5-09-tailscale-adresse.txt`), 0 Treffer im Arbeitsbaum, in Branches, Remotes und Tags.

Open:
- [ ] Not run: beide Reviews; echtes Postgres 16 (gelaufen ist PGlite, die Testumgebung blieb aus).
- [ ] Die Adresse steht noch in lokalen T3-Checkpoints (`refs/t3/*`). Ein Push einzelner Branches nimmt sie nicht mit; `--mirror` oder `refs/*` täte es. Nichts gelöscht.
- [ ] N11, zweiter Teil nicht beauftragt und nicht gemacht: `STATUS.md` und `.planning` lokal ausschließen (Root).
- [ ] 412 Zeilen neu, etwas über der Grenze von rund 400.

Next: Root startet das Logik-Review von `852094e1`, nach GO Sicherheit; danach 1-03.

---

# STATUS – Plan nach dem ersten Plan-Review korrigiert (2027-01-01)

- Goal: Befunde B1/B2, A1–A9, H1–H5 aus `~/Library/Logs/MeetingBuddy/plan-3112-review.txt` in `PLAN.md` einarbeiten. Kein Produktcode. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `ad7ca4b3e553c61afd4ab4339d4cad5613fa38fa` (vorher `0313fa68`). Not pushed, no PR, no deploy.
- Stage: committet, nur `PLAN.md`, ohne Co-Author-Trailer (einmal lokal per Amend ergänzt, vor jeder Weitergabe). **Neues Plan-Review steht aus** (startet der Root). Bis zu dessen GO gilt für D-2 das NO-GO.
- Umfang: 120 Teile (69 / 19 / 14 / 9 / 9). Neu: 1-14b, 1-33b, 1-33c, 1-34b, 1-35b, 1-47b, 1-50b, 1-60b; keine Nummer geändert. Zuordnung aller Befunde: `PLAN.md` Abschnitt 14.

| Check | Result |
|---|---|
| Jeder Teil hat alle Pflichtzeilen, keiner über ~400, Verweise auf Teile und Entscheidungen | 0 Lücken, 0 unbekannte (`/tmp/mb-plan/check.txt`) |
| Zählung der Punkte | 2 Meldungen, beide gewollt: 1-30 verweist im Text auf (3), 1-49 schreibt „(2) bis (5) wie 1-46" |
| Private Adressen, Kennungen, Namen, Pfade in `PLAN.md` | 0 Treffer |
| `git diff --check` | sauber |

Im Code gelesen, nicht ausgeführt:
- Der Server kann Tondateien nicht löschen; ein neuer Upload überschreibt den Verweis, der ältere steht nur im Prüfprotokoll (1-33b).
- Der Mac schickt den Titel privater Meetings über Zeiteinträge und ihre Kalenderkennung über die Aufnahme-Reservierung an den Server (1-33c).
- Nach einer Rücknahme erfahren die Geräte anderer nichts davon (1-33, 1-47b).

Open, beim Auftraggeber:
- [ ] D-11 Signatur der Probe-Builds (Mac, getrennt iPhone); ohne Antwort wird nichts signiert, 1-27 und die Teile ab 1-34 warten. D-12 Herausgeber.
- [ ] D-13 (vorläufig: Verknüpfungen und andere Sitzungen zeigen und behalten), D-14 Beiträge anderer bei Rücknahme, D-15 Reservierung privater Aufnahmen (bis zur Antwort wie heute). D-9 unverändert offen.
- [ ] Am ehesten zu groß, mit neuen Punkten bei ~400 Zeilen: 1-33, 1-34, 1-38, 1-47b, 1-50b, 1-59. Regel 1 verlangt dann einen Schnitt vor dem Weiterbauen.
- [ ] Nicht geprüft: ob der Chatraum einer Aufnahme den Titel eines privaten Meetings an den Server gibt; der Markerlauf 1-52 entscheidet.
- Eigene Entscheidungen über das Review hinaus: 1-54 lehnt jedes Update vom Teamserver ab, statt auf einen Herausgeberschlüssel zu warten; H3 steht als Grenze im Schutzmodell, die Reihenfolge bleibt.
- [x] N11, erster Teil: Die Tailscale-Adresse liegt außerhalb des Arbeitsbaums (Verweis im Abschnitt „Plan an D-1, D-2 und D-10 angepasst"). Weiter kein `git add -A`.
- [ ] Not run: Plan-Review, Tests, Builds, Signierung, Mail, Geräte.

Next: Root startet das Plan-Review von `ad7ca4b3`. Die Reviews von `0313fa68` (1-01b) laufen unabhängig davon.

---

# STATUS – Teil 1-01b, Testumgebung fasst Fremdes nicht an (2027-01-01)

- Goal: F1–F5 und S1–S6 aus den Reviews von 1-01 beheben, vor 1-02. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `0313fa6854f7d2d6f42c8e8a18f58375e6972672` (davor `39b10e6b` Plan, `3e5e3501`). Not pushed, no PR, no deploy.
- Stage: fertig, beide Reviews GO (Logik, Sicherheit). `mb-test` ist gestoppt und entfernt.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-01b/`.

| Check | Result | Log |
|---|---|---|
| Vor dem Bau | 25 rot | `01-red.txt` |
| Live-Tests fragten fremdes Docker ab (eigener Fehler, korrigiert) | erst rot | `04-red-live-guard.txt` |
| Ohne echtes Docker | 35/35 | `02-offline.txt` |
| Live, mit echtem Portkonflikt vor und während des Starts | 9/9 | `07-live.txt` |
| Dieselben zwei Konflikttests gegen das Skript von `d942da9c` | 2 rot | `05-red-live-old-script.txt` |
| Übrige Server-Suite / Typprüfung | 246/246 / 0 | `06-server-suite.txt`, `03-typecheck.txt` |
| `.env*` im echten Build, alte und neue Regel | neu: alle 4 ausgeschlossen | `08-env-build-context.txt` |
| 6 absichtliche Fehler im Code | alle erkannt | `09-mutations.txt` |
| Fremde Container, Netze, Volumes vorher/nachher | gleich | `11-before-after-diff.txt` |

Open:
- [ ] Not run: Docker Desktop, OrbStack, Linux. Bereitschaft ist nur mit Colima belegt; sonst endet der Start im Zweifel mit „nicht bereit".
- [ ] Strg-C während des Starts räumt nicht auf; `pnpm testenv down` entfernt die Reste.
- [ ] Commit 412 Zeilen neu, 79 entfernt, etwas über der Grenze von rund 400.
- [ ] Wegwerf-Kopien unter `/tmp/mb-*` und ältere Test-Images liegen noch da, nichts gelöscht.

Next: erledigt, weiter mit 1-02.

---

# STATUS – Plan an D-1, D-2 und D-10 angepasst (2027-01-01)

- Goal: private Meetings und Transkripte auch vor dem Serverbetreiber schützen. Nur `PLAN.md`, kein Produktcode. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `3e5e3501ffb6e168c1402cdf64f3c9098d2d4932` (vorher `d942da9c`). Not pushed, no PR, no deploy.
- Stage: geschrieben und committet (1 Datei, kein Co-Author-Trailer; zweimal lokal per Amend ergänzt, vor jeder Weitergabe). **Wartet auf Plan-Review** (startet der Root).
- Entschieden: D-1, D-2 (verbindlich seit 2026-12-31), D-10. **Offen: D-9** (Empfehlung: einmaliger Admin-Code aus dem lokalen Serverprotokoll, niemand wird automatisch Admin), dazu D-3 bis D-8 wie bisher.
- Umfang: 111 Teile statt 88 (60 / 19 / 14 / 9 / 9), geschätzt rund 33 700 Zeilen statt 25 500. Ab 1-25 neu nummeriert; alte Nummern 1-25 bis 1-37 aus `a70c7344` gelten nicht mehr.
- **Tailscale-Adresse für 5-09 (D-10):** steht nur lokal in `~/Library/Logs/MeetingBuddy/5-09-tailscale-adresse.txt` (außerhalb des Arbeitsbaums, nur für den eigenen Benutzer lesbar).

| Check | Result |
|---|---|
| Jeder Teil hat Ziel, Fertig wenn, Test oder Prüfung, Rolle, Umfang, Status, Commit | Skript über 111 Teile: 0 Lücken, keiner über ~400, Nummern lückenlos |
| Verweise auf Teile | 0 unbekannte |
| Zählung der „Fertig wenn"-Punkte | 2 Meldungen, beide gewollt: 1-27 verweist im Text auf (1), (3), (4); 1-49 schreibt „(2) bis (5) wie 1-46" |
| Veraltete Annahmen (`wartet auf D-1/D-2/D-10`, Klartext-Abgleich, optionale Testansicht) | 0 Treffer |
| Außerhalb 1-25 ff. inhaltlich geändert (Vergleich mit `d942da9c`) | nur 1-02, 1-03, 1-14, 1-18, 1-24, 3-01, 3-02, 3-05, 3-06, 3-08, 3-14, 5-09; dazu Abschnitte 1, 5, 11 bis 13 |
| Private Pfade, Namen, Adressen in `PLAN.md` | 0 Treffer |
| `git diff --check HEAD~1 HEAD` | sauber |

Im Code gelesen, nicht ausgeführt:
- Mac-Builds ohne stabile Signatur legen Geheimnisse mit einer Schlüsseldatei im Profil ab (`secretVault.ts`). Dort bleibt der private Abgleich aus (1-34).
- Nimmt jemand eine Freigabe zurück, sendet der Mac nur `visibility: private`; der Text bleibt am Server (1-33).
- Mac-Builds ohne Developer ID nehmen App und Prüfsumme vom Teamserver (`updateDirect.ts`); ein Betreiber könnte eine veränderte App ausliefern (1-54).
- libsodium 1.0.22 steckt in beiden Apps; die nötigen Funktionen sind am Mac per Node-Aufruf, am iPhone in den Headern gefunden.

Open:
- [ ] Not run: unabhängiges Plan-Review; kein Test, kein Build, kein Gerät, keine E-Mail, keine Live-Ansicht.
- [ ] Ob Mailprogramme den Anhang wie geplant annehmen und zurückgeben, zeigt erst die Probe 1-27.
- [ ] Für den privaten Abgleich braucht jeder Mac einen Build mit fester Signatur.
- [ ] Eigene Notizen an geteilten Meetings und Zeiteinträge bleiben für den Teamserver lesbar (Team-Abgleich, nicht D-2).
- [ ] 1-31, 1-33 und 1-38 sind am ehesten zu groß; Regel 1 verlangt dann einen Schnitt vor dem Weiterbauen.
- [ ] 5-09 steht weiter am Ende der verbindlichen Reihenfolge.
- [x] Status von 1-01 in `PLAN.md` unverändert „wartet auf Review". Erledigt mit `39b10e6b`.

Next: Root startet das Plan-Review von `3e5e3501`; Reviews von 1-01 laufen unabhängig davon.

---

# STATUS – Teil 1-01, lokale Testumgebung (2026-12-31)

- Goal: nur Teil 1-01 aus `PLAN.md`. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `d942da9c53c792682e965506abdc83554bf3f9a5` (vorher `a70c7344`). Not pushed, no PR, no deploy.
- Stage: gebaut und committet (8 Dateien, +319/−3). **Wartet auf Review** (Logik, danach Sicherheit; startet der Root).
- Compose-Projekt `mb-test`, `server/testenv/`; Server `127.0.0.1:18787`, Mails `127.0.0.1:18025`. Derzeit gestoppt.
- Belege mit Prüfsummen: `~/Library/Logs/MeetingBuddy/1-01/` (`SHA256SUMS.txt`).

| Check | Result | Log |
|---|---|---|
| Tests vor dem Bau | 16/16 rot | `01-red.txt` |
| Ohne Docker: Projektname, fremder Ordner, Fehlstart, Compose-Datei | 9/9 | `02-offline-green.txt` |
| Live: Bereitschaft, Außenadressen, Speicher, Einstellungen, Mail, neue Schlüssel, Stopp | 7/7 | `07-live.txt` |
| Erster Live-Lauf | 1 rot: der Test nutzte eine alte Verbindung weiter, Test korrigiert | `05-live-FAILED-…txt` |
| Typprüfung, jetzt mit `testenv/` | 0 | `03-typecheck.txt` |
| Übrige Server-Tests, vor den letzten Änderungen an Testumgebung, README und tsconfig | 246/246 | `06-server-suite.txt` |
| Außenprobe erkennt einen offenen Port (Kontrolle mit Port 5000) | ja | `08-outside-control.txt` |
| Alle anderen Container, Netze, Volumes vorher/nachher | gleich | `10-before-after-diff.txt` |

Open:
- [ ] Not run: Logik-Review, Sicherheits-Review, Zugriff von einem zweiten Gerät (die Außenadressen wurden von diesem Mac aus geprüft).
- [ ] Der Server kann noch keine Mails senden; der Auffangdienst ist nur mit einer Testmail aus dem Server-Container geprüft. Anmeldelinks stehen bis zum Stopp im Container-Protokoll.
- [ ] `node:22-alpine` (235 MB) wurde geladen und bleibt wie `mb-test-server:local` (387 MB) liegen; geänderte Quellen hinterlassen beim Neubau alte Images. Nichts gelöscht; auf dem Mac sind rund 3 GB frei.
- [ ] Feste Ports: Sind sie belegt, scheitert der Start. `status` prüft nur, ob beide Adressen antworten.

Next: Root startet das Logik-Review von `d942da9c`, nach GO das Sicherheits-Review; danach Commit in `PLAN.md` eintragen.

---

# STATUS – Planung des Auftrags vom 31.12. (2026-12-31)

- Goal: `PLAN.md` für die fünf Etappen (Konten und Abgleich, Chat, Self-Hosting, Meet-Fenster, iPhone und Widgets). Nur Planung.
- cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `a70c7344c247aaefc86c7103c15140e186465f2c` (vorher `def366f5`). Not pushed, no PR, no deploy.
- Stage: Plan geschrieben und committet. **Awaiting plan review and Nico's decisions**; kein Teil begonnen.
- Commit `a70c7344` enthält nur `PLAN.md` (933 Zeilen, 88 Teile: 37 / 19 / 14 / 9 / 9, Summe der Schätzungen rund 25 500 Zeilen). Kein Co-Author-Trailer. Der erste Stand `1f6cc0da` (79 Teile) wurde vor jeder Weitergabe lokal per Amend ersetzt, weil neun Teile über 400 Zeilen geschnitten waren. `.planning/` unberührt, diese Datei bleibt untracked.

| Check | Result |
|---|---|
| Jeder Teil hat Ziel, Fertig wenn, Test zuerst oder benannte Prüfung, Rolle, Umfang, Prüfung, Status, Commit | Skript über alle 88 Teile am committeten Stand: 0 Lücken, kein Teil über ~400, Nummern lückenlos |
| Verweise auf Teilnummern | 0 unbekannte |
| Private Pfade, Namen, Thread-ID in `PLAN.md` | 0 Treffer |
| `git diff --cached --check`, `git diff --check HEAD~1 HEAD` | sauber |
| Commitinhalt | 1 Datei, `PLAN.md` |

Abweichung vom GSD-Ablauf, auftragsgemäß: kein `PROJECT.md`, kein `config.json`, kein `git init`, keine Rückfragen per Dialog, keine Delegation.

Not run:
- [ ] Unabhängiges Plan-Review (nicht Teil des Auftrags; `PLAN.md` Abschnitt 13 sagt das).
- [ ] Kein Test, kein Build, kein Gerät. Gelesen: die fünf Eingänge unter `~/Library/Logs/MeetingBuddy/` und gezielt Code (`server/src/auth.ts`, `routes/sync.ts`, `routes/tokens.ts`, `chat/service.ts` 596-660, `docker-compose.yml` ohne Geheimniszeilen, `teamSync/engine.ts` Treffer, `ios/project.yml` 100-140, `RecordingWidgets.swift` 1-60).
- [ ] Roadmap Fassung 3: gelesen Abschnitte 0, 1, 3, 4, 5, 11, 12 und aus 2 nur die Übersichtstabelle; die Zeilen der Phasen 1 bis 9 gekürzt (Phase 1 auf 420 Zeichen je Zeile). Nicht gelesen: 6 bis 10 (Dateibesitz, Löschvertrag, Migration, Gates, Abnahmematrix).

Open, bei Nico (in `PLAN.md` D-1 bis D-10): Bestätigungsweg (D-1), Privates auf dem Server (D-2), Zeitpunkt der 18 Tests (D-6), Projektdateien für Widgets (D-8), Server-Admin (D-9), Testansicht (D-10); nach Proben: Chat-Vereinfachung (D-4), Meet-Fenster (D-7).

Next: Root startet das Plan-Review von `a70c7344`; danach Teil 1-01. Die Probe 4-01 darf früher laufen.

---

# STATUS – iPhone live chat: G-1 and the unstable stop test (2026-12-26, late)

- Goal: F1 and F2 of `/tmp/mb26-validation.md`, nothing else. cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `34777f58e386c3e9975010c6b977d31ede12cb49`.
- Range for the gate: `e327b6359d6f5febc85aba42e040a52f4dda69f4..34777f58e386c3e9975010c6b977d31ede12cb49`. **Awaiting gate**, not released. Not pushed, no PR, no deploy.
- There is no GSD plan, roadmap or STATE.md for this phase in `.planning/`; the task text was the plan. `.planning/` untouched.

| Point | Commit | State |
|---|---|---|
| F1 `aStopTheChatAnsweredIsNotRepeated` | `f1d47e72` | race in the test, not in the app: a third stop is sent only while the iPhone hasn't heard of the takeover. Both cases are now set up on purpose and checked exactly |
| G-1 / F2 iPhone app dies as host, new recording | `b7869563` | confirmed, fixed: the iPhone keeps its turn (server and team, room, epoch, time) and ends only that one when a new, not private recording starts |
| Docs, one more edge case as a test | `31c8bb51`, `34777f58` | privacy section and Known limits in `docs/live-team-chat.md` |

Assumed: a new, not private recording on the same iPhone means that the old one is over. Contract 4f asks for the same calendar occurrence, which an iPhone never has. Price: another meeting recorded within about 8 minutes ends the old chat too. Also assumed: a room taken over here whose microphone never started counts as this iPhone's, so its next recording ends it (as on the Mac). Rejected: leaving it to the others, since two devices could then record.

| Check | Result | Log |
|---|---|---|
| Stop test alone, before (`e327b635`) | 7 of 10 green | `/tmp/mb27-flake-before.txt` |
| Stop test alone, after | 28/28, again 28/28 on `b7869563` | `/tmp/mb27-flake-after-p*.txt`, `/tmp/mb27-final-flake-p*.txt` |
| Stop test with `not_host` retried (mutation) | red | `/tmp/mb27-mut0.txt` |
| G-1 without the fix: fake server, real server code, real Mac engine | red | `/tmp/mb27-g1-red-p1.txt`, `/tmp/mb27-loop-red-*-p1.txt` |
| G-1 tests and counter-cases, 15 tests, `34777f58` | 12/12 runs | `/tmp/mb27-orphan15-p*.txt` |
| Eleven guards taken out one at a time | all caught | `/tmp/mb27-mutA.txt`, `/tmp/mb27-mutB.txt` |
| Full Swift suite, test runner called directly, `b7869563` | 8/8 runs, 574 tests each; the 26 loopback tests are skipped in it | `/tmp/mb27-final-full-p1.txt` |
| `swift test`, `34777f58` | 3/3 runs, 575 tests each, same skips | `/tmp/mb27-swift-test{1,2,3}.txt` |
| Loopback Mac/iPhone, iPhone alone, `b7869563` | 19/19, 7/7 | `/tmp/mb27-loop-final-*.txt` |
| The new loopback tests repeated, one server per process | 6/6 iPhone alone, 5/5 with the Mac | `/tmp/mb27-rep-*.txt` |
| Recorder scripts live-chat-ui, recording-activity | passed | `/tmp/mb27-check-{ui,rec}.txt` |
| iOS build, unsigned, `b7869563` | succeeded; later commits touch only tests and docs | `/tmp/mb27-ios-build.txt` |

Open:
- [ ] Two recordings are still possible if, after the crash, the iPhone can't reach the server, is signed out or has the chat off, or if the app died before it heard that it was host and the server's minute is over by the time it connects.
- [ ] A private note does not end the old room, on purpose. A crash on the iPhone and then a recording on the same person's Mac is not covered (read, not tested).
- [ ] Contract 4f (`/tmp/mb-livechat-api.md`) still asks every client for the same calendar occurrence; the iPhone's rule is only in `docs/live-team-chat.md`.
- [ ] Not run: independent gate, real iPhone (a real crash included), signed build, screen-share matrix (0 of 18).
- [ ] The disk was down to 0.3 GB for a while (swap and another project's runs); nothing deleted.

Next: independent gate on the range above.

---

# STATUS – live chat, fix round 1 after the 404 gate (2026-12-26)

- Goal: conditions A1–A4 of `/tmp/mb26-chat404-gate.txt` (gate on `f9fc87d3`: GO for that commit only, plan correctness OPEN).
- cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `e327b6359d6f5febc85aba42e040a52f4dda69f4`. Not pushed, no PR, no deploy. **Not released, no beta approval.**
- `f9fc87d3` fixed P2-1/P2-2 for foreign 4xx only. R1, R2 and N1 were separate points and have their own commits:

| Point | Commit | State |
|---|---|---|
| A1 / R1 foreign 2xx on Stop | `19510424` | fixed: done only with `ok === true`, otherwise asked again; other requests unchanged |
| A3 / R2 404 and misplaced codes (also G-2 below) | `56256629` | fixed: code and status must belong together, room gone only with `404 not_found`; also 5xx with a foreign code. Limit documented in `docs/live-team-chat.md` |
| A2 / N1 own old room after a lost take-over | `128f4649`, `e327b635` | fixed for a foreign 404, a cut line, and a claim the server had carried out, also after an app restart. The second commit takes back a Stop with a merely supposed turn, which contract 4f rules out |
| A4 this section | – | done; no ticket filed |
| A5 new server codes only together with the Mac's table | – | standing rule; the test now compares code and status and fails on a refusal it cannot read, in the five files it reads |

| Check | Result | Log |
|---|---|---|
| Gate probes before (`f9fc87d3`) | 28 of 78 red, as in the gate | `/tmp/mb26-fix1-probes-red.txt` |
| Gate probes after | 76 of 78 green; the 2 red ones are the identical `404 not_found` | `/tmp/mb26-fix1-final-probes.txt` |
| New regressions, red first | R1 22, R2 31, N1 7, then 5 red (5 of the R1 ones were a wrong expectation of the test, corrected) | `/tmp/mb26-fix1-{r1,r2,n1,n1b}-red.txt` |
| Chat suites, incl. real server code in PGlite | 214 + 61 passed | `/tmp/mb26-fix1-final-{unit,srv1,srv2,srv3}.txt` |
| Neighbours (Ipc, Save, Team, teamSyncClient) | 63 passed | `/tmp/mb26-fix1-final-neighbours.txt` |
| Typecheck, Mac build | 0, 0 | `/tmp/mb26-fix1-final-tsc.txt`, `/tmp/mb26-fix1-build.txt` |
| Mac e2e, the two chat specs | 2/2 | `/tmp/mb26-fix1-e2e.txt` |
| Mac/iPhone cross-check, iPhone alone | 18/18, 5/5 | `/tmp/mb26-fix1-cross-{swift,phone,host}.txt` |
| `git diff --check f9fc87d3..HEAD` | clean | – |

All "after" checks ran on `e327b635`. Two older tests were turned round on purpose: an empty 200 is no longer a yes to Stop (`liveChat.test.ts`, `liveChatClient.test.ts`).

Open:
- [ ] An answer identical to the server's own (`404 {"error":"not_found"}`, `200 {"ok":true}`) cannot be told apart. On the last stop after signing out or switching off, two devices can still record. Needs a marked server answer.
- [ ] The server carried out a take-over, but this Mac saw neither the answer nor the room before that turn ran out (offline over a minute): a new note of the event does not end the old room, and a colleague may be offered it and record too (read, not tested). Contract 4f allows no Stop with a supposed turn.
- [ ] A server that gives an existing code another status is read as a lost connection by older Macs, so a change of role can act up to 60 s late.
- [ ] Stop on a held recording whose take-back had arrived unseen is refused with the old turn; the room stays until the server hands it on (read, not tested; nothing records twice).
- [ ] R4 of the gate: a foreign 401 on sync or the event stream still signs the team session out.
- [ ] Not run: independent review of these four commits, full vitest suite, the other e2e specs, app behind a real proxy, real iPhone, screen-share matrix (0 of 18).

Next: independent gate on `f9fc87d3..e327b635`.

---

# STATUS – live team chat, state of 2026-12-25

- cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `9c660c654554e6917f089662ac85ba6c4663c926`.
- Local commits not on `mine/meeting-buddy-v2`: `bd2e38af` server, `8cbdce5e` Mac, `6dc9577e` iPhone, `9c660c65` capture scope, lenient decode, docs. **Not pushed**, no PR, no merge, no deploy. This file stays untracked; `.planning/` untouched.
- **Not released.** Beta, off by default in all three places: server `MB_LIVE_CHAT`, Mac `teamLiveChat`, iPhone `liveChatBeta`.
- `9c660c65` is byte for byte the state Fable reviewed: `git diff 6dc9577e HEAD -- ios` has sha1 `617adc86…`, `docs/live-team-chat.md` has `7f283cb1…`, both as in the gate report.

## Final verification

Run on 2026-12-25, 00:28–00:52, on `6dc9577e` plus the iOS edits now in `9c660c65`, before that commit. Not repeated on the new SHA. Server and Mac code are the same in both.

| Check | Result | Log |
|---|---|---|
| Server typecheck, build | 0, 0 | `/tmp/mb-final-srv-typecheck.txt`, `/tmp/mb-final-srv-build.txt` |
| Server tests | 246/246 | `/tmp/mb-final-srv-tests.txt` |
| Postgres 16, two processes, upgrade from `b4f08ec8` | all passed | `/tmp/mb-final-srv-pg.txt` |
| Mac typecheck, build | 0, 0 | `/tmp/mb-final-mac-typecheck.txt`, `/tmp/mb-final-mac-build.txt` |
| Mac vitest | 5865 passed, 8 skipped | `/tmp/mb-final-mac-vitest.txt` |
| Mac e2e, chat specs | 2/2 | `/tmp/mb-final-mac-e2e.txt` |
| B6/B11 tests, before and after the fix | failed, then 84/84 | `/tmp/mb-final-ios-fix-red.txt`, `/tmp/mb-final-ios-fix-test.txt` |
| Full Swift suite | 557/557 | `/tmp/mb-final-ios-full-test.txt` |
| iPhone against the server code | 5/5 | `/tmp/mb-final-ios-server-test.txt` |
| Mac/iPhone cross-check, iPhone alone | 18/18, 5/5 | `/tmp/mb-final-cross.txt` |
| iOS check scripts (chat UI, lock, pause transcript, recording activity, watch recorder) | 5/5 | `/tmp/mb-final-ios-checks.txt` |
| iOS build, unsigned for device / simulator | succeeded / succeeded | `/tmp/mb-final-ios-build.txt`, `/tmp/mb-final-ios-sim-build.txt` |
| Simulator UI test, light and dark | `testHostCode` only, passed | `/tmp/mb-final-uitest-light.txt`, `/tmp/mb-final-uitest-dark.txt` |
| iOS build with signing profiles | **FAILED**, exit 65, no provisioning profiles | `/tmp/mb-final-device-build.txt` |

`check-lock.py` passes now; it did not compile at `b4f08ec8` (`/tmp/mb-final-check-lock-b4f08ec8.txt`).

## Gates

**Technical gate, Fable 5.2: GO WITH CONDITIONS** for a default-off internal beta, no blockers. **NO-GO** for any release or use in meetings with real screen shares. Report: `/tmp/mb-livechat-fable-gate.txt`.

| Condition | State |
|---|---|
| C1 commit exactly the reviewed state | met by `9c660c65` |
| C2 switches stay off by default, internal test only | applies |
| C3 screen-share matrix and real iPhone before release | open, see below |
| C4 tickets for G-1 and G-2, fixed before the beta goes beyond the test team | open: only listed here, no ticket filed |

- [x] **G-1 (P2), iPhone** (fixed by `b7869563`, see the top section)**:** the app dies while hosting, the person records again, and the old room is offered to a teammate, so two devices can record the meeting. Fix: when a recording starts, end this iPhone's own inactive rooms (`LiveChat+Hosting.swift`). At least add it to "Known limits"; it is not there yet.
- [x] **G-2 (P2), Mac** (fixed by `f9fc87d3` and `56256629`, see the top section)**:** any 404 on a room route, a proxy's too, counts as "room ended" and stops and saves the recording. Fix: also require `code === 'not_found'` (`app/src/main/liveChat/engine.ts:384`).
- P3-1 to P3-8: see the report.

**Visual gate, Codex Astra: GO WITH CONDITIONS**, no visible blockers. Screenshots only. Report: `/tmp/mb-livechat-visual-gate.txt`.

- [ ] **P2, Mac:** the screenshots after confirming a team switch still show Atlas, so a finished switch to Cobalt or Borealis is unproven. Show it with the new team name or a state check, and check that Cancel keeps Atlas.
- [ ] **P2, iPhone:** "Aktuelle Version bearbeiten" has too little contrast: 4.02:1 in light mode, 3.47:1 in dark, 4.5:1 needed. Recheck the attachment and archive actions too.
- Three P3 notes: see the report.

## Mandatory before a beta release (not run)

Both on the exact commit to be released, following `docs/live-team-chat.md`:

1. [ ] **Screen-share matrix, 0 of 18 cells run.** Zoom, Teams and Google Meet with a real receiver, German and English: 12 Mac cells (full screen and window), 6 iPhone cells.
2. [ ] **Signed build on a real iPhone.** Needs provisioning profiles first. Lock screen, phone call, more than 60 s offline, resume, handover to a Mac and back, QR scan.

The other steps of the release gate in that document (automated checks, clients against the server, independent review) also have to pass on that commit.

Next: root decides on the push; then G-1, G-2 and the two visual P2 items, then the two runs above.

---

# History

Everything below is the older trail. Its HEADs, "not run" entries and next steps are superseded by the section above.

---

# STATUS – live meeting chat, server

- Goal: `/v1/chat/*` on the team server (`server/` only), contract in `/tmp/mb-livechat-api.md` (draft-6).
- cwd `/Users/nico/yogurt`, branch `meeting-buddy-v2`, HEAD `b4f08ec8`. No commit, no push. This file stays untracked; `.planning/` untouched.

| Stage | State |
|---|---|
| 1 Inspect auth, events, leases, schema | done |
| 2 Contract | draft-5; offline safeguard on the host device decided by root (client work) |
| 3 Baseline at b4f08ec8 | 170/170 tests, typecheck 0 (`/tmp/mb-livechat-baseline-*.txt`) |
| 4 Schema, crypto, service, routes | done (`server/src/chat/`, `server/src/routes/chat.ts`, `schema.sql`) |
| 5 Full server tests | 215/215 (`/tmp/mb-livechat-full-test.txt`) |
| 6 Typecheck, build to a temp folder | 0, 0 (`/tmp/mb-livechat-typecheck.txt`, `-build.txt`) |
| 7 Two server processes on a throwaway Postgres 16, real HTTP | 13/13 checks (`/tmp/mb-livechat-live.txt`, script `/tmp/mb-livechat-live.mjs <log folder>`) |
| 7b Timeouts on the real clock, two processes sweeping | passed (`/tmp/mb-livechat-timeouts.txt`); only the 5 min purge deadline was moved by SQL |
| 8 README, `.env.example` | done |
| 9 Independent review | NO-GO (`/tmp/mb-livechat-opus-review.txt`) |
| 10 Review #1, #3, #7, #8, lost create, #13/#14 in docs | fixed in `server/`; red first (`/tmp/mb-livechat-srv-red.txt`, `-red-create.txt`, `-red-race.txt`); service.ts 52cd515a |
| 11 Typecheck, build, server tests after that | 0, 0, 246/246 (`/tmp/mb-livechat-srv-typecheck.txt`, `-build.txt`, `-tests.txt`) |
| 12 Postgres 16, two processes, real clock | all passed (`/tmp/mb-livechat-srv-live.txt`, script `/tmp/mb-livechat-srv-live.mjs <server dir> <log dir>`); stage 7 script 13/13 alone (`-live-13-rerun.txt`), missed its 300 ms latency limit once under load (`-live-13.txt`) |
| 13 Mac/iPhone cross-check and iPhone server tests against draft-6 | `/tmp/mb-livechat-srv-swift.txt` |
| 14 Second independent review of the server fixes | not run |

Next: independent review of stage 10, then Mac and iPhone against a server with the flag on.

---

# STATUS – iPhone lifecycle and Mac/iPhone cross-check (2026-12-23)

- Scope: iOS live chat and recording without UI, tests, cross-client harness. Same cwd, branch and HEAD (`b4f08ec8`), nothing committed or pushed.

| Stage | State |
|---|---|
| 1 Baseline | 471 Swift tests; `aFailedUploadKeepsItsWavForTheNextTryAndWaitsBeforeIt` failed in 3 of 4 full runs before any change (`/tmp/mb-livechat-xc-baseline-swift*.txt`) |
| 2 Beta off / sign-out / other team while recording for a room | fixed; red first (`/tmp/mb-livechat-xc-red.txt`, second goodbye within the minute: `-red3.txt`) |
| 3 Review #1 lost claim, #5 private meetings, #7 missed events, iPhone side | fixed; red first (`/tmp/mb-livechat-xc-red2.txt`) |
| 4 Real Mac engine + iPhone client, one server, loopback | 8/8 scenarios (`/tmp/mb-livechat-xc-cross-4.txt`), requests in `/tmp/mb-livechat-xc-wire-4.txt`; Mac engine.ts a86bd5dd (review fixes in), server service.ts 00e3bbf0 (draft-5) |
| 5 iPhone alone against the server code | 4/4 (`/tmp/mb-livechat-xc-server-tests.txt`) |
| 6 Full Swift suite | 497/497 in the last run (`/tmp/mb-livechat-xc-swift-full.txt`); the run before failed only in the upload test from stage 1, which passes alone 3/3 (`-wav-*.txt`) |
| 7 Mac chat tests, app typecheck, unsigned iOS build | 74/74, 0, succeeded (`/tmp/mb-livechat-xc-ts.txt`, `-tsc.txt`, `-xcodebuild.txt`) |
| 8 Device, simulator, real microphone, server draft-6 | not run |

### iPhone on draft-6 (2026-12-23, later)

| Stage | State |
|---|---|
| 9 Baseline before any change, server draft-6 | 497/497, 8/8 shared, 4/4 iPhone alone (`/tmp/mb-livechat-d6/baseline-swift.txt`, `base-*.txt`) |
| 10 Lost answer to create and claim, stop retries, saved items after a takeover | fixed; red first, 19 of 21 (`/tmp/mb-livechat-d6/red.txt`), two more found in self-check (`red2.txt`) |
| 11 Mutations of the five rules, in a copy | all caught (`/tmp/mb-livechat-d6/mutations.txt`) |
| 12 Shared Mac/iPhone scenarios, iPhone alone, full Swift suite, unsigned build | see `/tmp/mb-livechat-d6/final-*.txt`, `xcodebuild-final.txt`; hashes `final-hash-after.txt`; script `loopback.sh <label>`. Of three full Swift runs two failed, only in the upload test from stage 1 (`WavExportTests.swift:154`), one passed 530/530. Compared afterwards: 10/10 green each for old and new chat code run alone; with both running at once the same test failed 1/8 on the old code, 0/8 on the new (`ab-*.txt`, `load-*.txt`). Rebuilt after the later UI edits: `xcodebuild-current.txt`, `current-swift.txt`. `orig-swift-*.txt` is no baseline: that scratch copy lacked `app/` |
| 13 Independent review of the iOS changes | NO-GO: B1 blocker, B2–B4 in the same round (`/tmp/mb-livechat-ios-review.txt`) |
| 14 Device, simulator, real microphone | not run |

Run the cross-check: see the top of `app/test/liveChatCross.test.ts`.
Open: the app killed while a create is unanswered forgets the room (nothing records then; the server hands it over or purges it). A request iOS calls "never sent" starts no minute, as the contract allows; if it did arrive, the iPhone learns of it only when it is online again. After a takeover a second device of the successor finds the saved items only in the archive, and `occurrence` isn't matched there yet. The Mac sends one more `stop` after its beta is turned off without a connection.
Next: see "iPhone after the review" below.

### iPhone after the review, B1–B4 (2026-12-23, 17:10–17:30)

Only `ios/YogurtKit/Sources/YogurtKit/LiveChat/` and tests; patch `/tmp/mb-livechat-b14/b14.patch`, state before it `before/`, hashes `final.sha`. Logs below are in `/tmp/mb-livechat-b14/`.
B2 decided by the root: chat off on the server pauses the recording 60 s after the last confirmed heartbeat, Resume needs a confirmed role, Stop saves.

| Stage | State |
|---|---|
| 15 Regressions, new `LiveChatFaultTests.swift` | red on the old code: 14 of 19 tests (`red.txt`), the other 5 were controls. Added after the fix and never seen red: `stoppingAfterTheRoleCameBackUnheard`, three cross tests, one `403 Forbidden` argument. Repeated 5 times: `repeat-*.txt` |
| 16 B1–B4 fixed | done. Also: Resume asks for the server info again after "chat off"; `200 {}` is no answer to a stop; a page instead of the room no longer ends the recording |
| 17 Full Swift suite, alone | 554/554 (`full1.txt`; the server and cross tests in it are skipped without a server) |
| 18 Cross-check against the current Mac code (engine.ts 3ee4a9ca, client.ts 749d6035, server service.ts 52cd515a) | Mac/iPhone 18/18, iPhone alone 5/5, sources unchanged during the run (`loopback.txt`, `/tmp/mb-livechat-d6/b14-*.txt`) |
| 19 Recorder scripts | live-chat-ui, recording-activity, pause-transcript, watch-recorder pass; `check-lock.py` fails to compile, with the errors it has at HEAD (`check-*.txt`) |
| 20 Unsigned iOS build of this state | **not run**: under 200 MiB free, root asked for no large builds. The last one (16:51) is from before B1–B4 |
| 21 Real iPhone, simulator, microphone | not run; no real iPhone reachable (read-only check) |
| 22 Independent review of B1–B4 | not run |

Open: turned off while the answer to taking the recording back is lost for good, the room stays until the server purges it (about 8 min). The contract should name `hostEpoch` in `409 not_host`: the server sends it, and stop now relies on it.
Next: free disk space, stage 20, independent review, then a real iPhone.
