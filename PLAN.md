# PLAN: Meeting Buddy, Auftrag vom 31.12.2026 in fünf Etappen

Stand 2027-01-01, erste Fassung 2026-12-31 (`a70c7344`) · Branch `meeting-buddy-v2` · Basis `def366f5` · Größe XL.
Dieser Commit enthält nur die Planung, keinen Produktcode.

Der Plan ist die Arbeitsanweisung für alle, die bauen und prüfen. Er steht für sich: Jedes „Fertig wenn" ist in Worten
beschrieben. Kürzel in eckigen Klammern (zum Beispiel [R4], [B1], [G3-11]) sind nur Marken für Funde aus früheren Prüfungen.
Marken mit „P-" ([P-B1], [P-A1], [P-H1]) stammen aus dem Plan-Review vom 2027-01-01; Abschnitt 14 ordnet sie zu.

**Die Reihenfolge der Etappen ist verbindlich: 1 → 2 → 3 → 4 → 5.** Eine Etappe beginnt, wenn das Gate der vorigen GO sagt.
Einzige Ausnahme: Die Proben 4-01 und 5-01 ändern keinen Produktcode und dürfen früher laufen, weil ein Nein den Schnitt
ihrer Etappe ändert. Innerhalb von Etappe 1 läuft die Probe 1-27 als erste, sobald D-11 beantwortet ist.

Status je Teil: `offen` · `in Arbeit` · `wartet auf Review` · `fertig` · `wartet auf Entscheidung` · `optional` · `zurückgestellt`.

---

## 1. Regeln für jeden Teil

1. **Größe.** Ein Teil hat etwa 400 geänderte Zeilen, Tests eingerechnet; erzeugte Dateien und Lockfiles zählen nicht.
   Wird ein Teil beim Bauen größer, wird er vor dem Weiterbauen geschnitten und der Schnitt hier eingetragen.
   Die Zahlen unter „Umfang" sind Schätzungen.
2. **Test zuerst.** Jeder Punkt aus „Fertig wenn" bekommt einen Test, der zuerst rot ist, oder eine benannte Prüfung, wo
   kein billiger Test möglich ist. Der rote Lauf wird als Beleg aufbewahrt. Ein Punkt ohne bestandene Prüfung ist nicht fertig.
   Eine Prüfung, die abbricht, leer bleibt oder übersprungen wird, zählt als „nicht gelaufen".
   Jeder Lauf, auf den sich ein Review oder Gate stützt, liegt mit Prüfsumme an einem bleibenden Ort außerhalb des
   Repos, nie nur in einem temporären Ordner; frühere Belege gingen so verloren.
   Die Zeilen in 14.1 bis 14.12, die einen Teil nennen, gelten wie Punkte seines „Fertig wenn".
3. **Zwei Reviews, nacheinander, auf dem Diff des Teils.** Erst Logik und Fehler, nach deren GO Sicherheit. Beide sind
   frische, nur lesende Läufe auf einem anderen Modell als dem, das gebaut hat (Abschnitt 2). Bei NO-GO geht der Teil mit
   den Funden zurück, danach laufen beide Reviews neu. Höchstens zwei Korrekturrunden für beide zusammen; was dann offen
   ist, wird ein eigener Teil. Ein Review, das nicht lief, lässt den Teil offen.
4. **Sichtbares wird angesehen.** Jeder Teil mit Oberfläche bekommt zusätzlich eine visuelle Prüfung an der echten
   Oberfläche: Mac-Fenster, iPhone-Breite, Web in Desktop-Breite und 375 px. Je Breite ein Bildschirmfoto als Beleg.
5. **Funktionsregister.** Vor jeder neuen Funktion wird in `FUNCTIONS.md` und im Code gesucht und Passendes
   wiederverwendet. Das Register entstand mit 1-01; ältere Funktionen stehen noch nicht darin. Jeder Teil pflegt
   seine Zeilen im selben Commit.
6. **Harte Fehler.** Keine verschluckte Ausnahme, kein erfundener Standardwert, keine alten oder nachgebildeten Daten an
   Stelle eines fehlenden Ergebnisses. Einen Ersatzweg gibt es nur, wo dieser Plan ihn nennt, und dann sieht ihn die
   Person oder das Protokoll.
7. **Nur erfundene Daten.** Tests, Proben und Bildschirmfotos nutzen erfundene Konten, Teams und Texte. Kein Abzug einer
   laufenden Installation, keine echten Adressen, keine echten Aufnahmen. Schlüssel entstehen beim Start einer
   Testumgebung und liegen nie im Repo. Einzige Ausnahme: die als Testwerte gekennzeichneten, erfundenen Schlüssel der
   Beispieldateien aus 1-28; ein Test belegt, dass die Apps sie außerhalb von Tests ablehnen.
8. **Commits.** Ein Teil endet in einem atomaren Commit im Stil des Repos (`art(bereich): …`), mit der Teilnummer in der
   ersten Zeile des Textes. Nach dem zweiten GO trägt der Root Status und Commit hier in einem eigenen `docs`-Commit ein.
   Signier-, Berechtigungs- und Xcode-Projektdateien committet kein Agent (Entscheidung D-8). Signierte Builds entstehen
   nur nach Zustimmung (D-11), lokal und außerhalb des Arbeitsbaums; kein Teil dieses Plans schreibt
   Kennungen oder Namen von Signaturen ins Repo.
9. **Bau und Prüfung getrennt.** Reviews und Gates prüfen einen festen Commit in einer Kopie, nie den Arbeitsbaum.
   Vor jedem Teil wird der aktuelle Stand gelesen; hat sich in den betroffenen Pfaden etwas bewegt, wird erst neu geprüft.
10. **Offene Funde als Tests.** Ein bekannter, noch nicht behobener Fund steht als Test im Repo, der genau an seiner
    Behauptung scheitert und nach dem Fix zum Umdrehen zwingt. Die Form der Marke ist Entscheidung D-5.
11. **Etappen-Gate.** Am Ende jeder Etappe urteilt ein unabhängiger Lauf über den ganzen Diff der Etappe (GO, NO-GO, OPEN).
    Bei Konten und gespeicherten Daten kommt eine Prüfung der Datenbankschritte dazu.

## 2. Rollen

| Rolle | Wer | Aufgabe |
|---|---|---|
| Root | Orchestrator | schneidet, vergibt Teile, startet jedes Review und jedes Gate, trägt Status ein, pusht allein |
| Bau: Server, Mac-Kern, iPhone-Logik, Tests | Claude Opus 5.6 | baut einen Teil in seinen Dateien und committet ihn |
| Bau: Oberfläche (Mac, iPhone, Web, Widgets) | Codex Astra | baut alles Sichtbare und committet es |
| Logik-Review | frischer Lauf: Fable 5.2 für Opus-Teile, Opus 5.6 für Astra-Teile | Fehler, Logik, Treue zum „Fertig wenn" |
| Sicherheits-Review | dieselbe Zuordnung, erst nach GO der Logik | Zugriff, Eingaben, Geheimnisse, Datenabfluss |
| Visuelle Prüfung | frischer Lauf der Design-Spur, nicht die Bau-Sitzung | Bildschirmfotos je Breite, Kontrast, Zustände |
| Etappen-Gate | Fable 5.2, nie Bauender | Urteil über den Diff der Etappe |
| Auftraggeber | Mensch | Entscheidungen zu Produkt, Geld und Datenschutz; Anmeldungen; echte Geräte und echte Anrufe |

Ein Teil mit Logik und Oberfläche wird geteilt oder bekommt zwei Commits, je einen pro Spur.

---

## 3. Erledigt (Bestand vor diesem Plan)

Nichts hiervon ist ein Teil dieses Plans. Es ist der Stand, auf dem er aufsetzt.

| Arbeit | Commits | Beleg |
|---|---|---|
| Live-Chat für Server, Mac und iPhone, überall standardmäßig aus | `bd2e38af`, `8cbdce5e`, `6dc9577e`, `9c660c65` | technisches Gate: GO mit Auflagen für internen Test; keine Freigabe |
| Mac: fremde Antworten im Chat (Stop, 404, eigener alter Raum) | `f9fc87d3`, `19510424`, `56256629`, `128f4649`, `e327b635` | zweites Chat-Gate: GO für den Diff; zwei Blocker blieben offen ([B1], [B2]) |
| iPhone: Absturz als Gastgeber, übernommener Raum, instabiler Stop-Test | `f1d47e72`, `b7869563`, `31c8bb51`, `34777f58`, `8b51da4f`, `9f690294`, `e6d2000b`, `def366f5` | Gate über diese acht Commits: GO für den Diff; Beta NO-GO; echtes iPhone nicht gelaufen |

Nicht erledigt, obwohl oft genannt: kein Freigabetest (0 von 18), kein Lauf auf einem echten iPhone, kein signierter Build.

## 4. Eingänge ohne Commit

Diese Vorarbeiten liegen außerhalb des Repos. Sie sind Grundlage, kein Nachweis für fertige Arbeit.

| Eingang | Was er liefert | Stand |
|---|---|---|
| Roadmap, Fassung 3 | Entwürfe für Sperre, Quittung, Schema-Versionen, Nachholen, Echo, Stop-Regel | Plan-Prüfung: Fundament GO mit Auflagen; zwei Vertragsstellen NO-GO (Echo im Leerlauf, Zusage „kein Überspringen") |
| Vorabprüfung Konten | 162 Prüfungen zu Link, Google, Apple, Abmelden in Wegwerf-Kopien | gelaufen; Anbieter nachgebildet, kein echter Anbieter, kein Lauf im Server-Abbild |
| Rekonstruierte Chat-Prüffälle | 57 Tests: 24 offene Funde, 33 Kontrollen | in 2-01 nach Tabelle 7.1 neu gebaut, weil die Dateien fehlten; unabhängig geprüft; liegen in `app/test/chatCases/`, siehe `docs/chat/prueffaelle.md` |
| iPhone-Gate | offene Serveranforderung: Annahme ohne Aufnahme darf die Frist nicht neu starten | belegt durch Läufe; Fix fehlt (Teil 3-13) |

Die alte Reihenfolge der Roadmap (Fundament, Server, Updates, Reste, Chat, Konten, iPhone, Meet, Lizenzen, Abnahme) gilt nicht
mehr. Übernommen sind ihre Entwürfe für 1-04 bis 1-08, 1-12 und 2-06 bis 2-09 sowie die Auflagen der Plan-Prüfung, die als
Marke an einem Teil stehen ([G3-11] bis [G3-14]). Ihre einzelnen Abnahmekriterien sind nicht übernommen; maßgeblich ist
das „Fertig wenn" in diesem Plan.

## 5. Entscheidungen

Bauende wählen nicht selbst zwischen diesen Wegen. Jede Entscheidung nennt, wer entscheidet und welcher Teil wartet.
**Entschieden sind D-1, D-2, D-10, D-16 und D-17**; dort steht der Beschluss. Alle anderen sind offen. Eine „vorläufige" Regel gilt
bis zur Antwort; sie löscht nichts zusätzlich und ist keine Zustimmung.

| ID | Frage | Empfehlung oder Beschluss | Wer | Vor |
|---|---|---|---|---|
| D-1 | Wie bestätigt ein bestehendes unbestätigtes Konto seine Adresse? | **Entschieden.** Der Link warnt vorher und setzt Passwort, Anbieter-Verknüpfungen und Geräteanmeldungen erst nach ausdrücklicher Zustimmung zurück. Alternative ohne Verlust: Google aus der angemeldeten Sitzung verknüpfen. Weder Anmeldung noch Zurücksetzen gibt automatisch Zugriff auf Schlüssel. Zustimmen kann nur die Person selbst, nie der Betreiber für sie | Auftraggeber, bestätigt (eingetragen 2027-01-01) | 1-14, 1-14b, 1-16, 1-18, 1-24, 1-30, 3-02 |
| D-2 | Wie kommen private Meetings und Transkripte auf die eigenen Geräte, ohne dass der Serverbetreiber sie lesen kann? | **Entschieden.** Standard aus, erst nach Einschalten; Ende-zu-Ende verschlüsselt zwischen eigenen Macs und iPhone. Neue Geräte gibt ein bestätigtes Gerät frei. Sind alle Geräte weg, stellt eine Datei aus dem eigenen, vom Betreiber unabhängigen Postfach wieder her; kein separater Offline-Code. Akzeptiert: Wer auf das Postfach zugreifen kann, kann wiederherstellen. Ohne Datei und ohne Gerät gibt es keine Wiederherstellung | Auftraggeber, verbindlich seit 2026-12-31 | 1-25 bis 1-60b |
| D-3 | Echte E-Mail- und Google-Anmeldung brauchen einen Mailanbieter und eine Registrierung beim Anbieter | Bis dahin laufen alle Teile gegen Auffangdienst und nachgebildeten Anbieter; „live geprüft" steht erst nach dem echten Lauf | Auftraggeber | Abnahme von 1-17, 1-18, 1-20 |
| D-4 | Welche Vereinfachung des Chats wird gebaut? Dazu: Verlangt der Chat das Echo immer (dann kein Chat gegen ältere Server)? | Alle sieben Punkte aus `docs/chat/vereinfachung.md`; Echo immer verlangen | Auftraggeber | 2-06 bis 2-15 |
| D-5 | Marke für offene Funde: eigener Helfer, der die Ursache prüft, statt der üblichen „darf scheitern"-Marke, die jeden Fehlschlag durchlässt | Helfer annehmen | Root | 2-03 |
| D-6 | Wann laufen die 18 Freigabetests? Etappe 4 und 5 ändern Fenster und Aufnahmeansicht und machen betroffene Zeilen ungültig | einmal am Ende auf dem endgültigen Commit; früher nur mit Wiederholung der betroffenen Zeilen | Auftraggeber | 2-19 |
| D-7 | Meet-Fenster bauen? | nur wenn die Probe 4-01 alle Fragen mit Ja beantwortet; sonst Etappe 4 neu schneiden, keine Umgehung | Auftraggeber | 4-03 bis 4-09 |
| D-8 | Widgets brauchen ein neues Ziel im Xcode-Projekt und wahrscheinlich einen gemeinsamen Datenbereich. Solche Dateien committet kein Agent | Der Auftraggeber committet diese wenigen Dateien aus einer vorbereiteten Änderung; alles andere liegt in normalen Quelldateien | Auftraggeber | 5-03 bis 5-05; in 1-41 nur das direkte Öffnen aus der Mail; 1-27, 1-34 und 1-35 nur, wenn die Schlüsselablage eine Berechtigungsdatei braucht |
| D-9 | Wer wird Admin eines neuen Kundenservers? | Offen. Empfehlung: ein einmaliger Admin-Code aus dem lokalen Serverprotokoll; niemand wird automatisch Admin, auch nicht das erste Konto | Auftraggeber | 3-02, mittelbar 3-05 bis 3-12 und 3-14 |
| D-10 | Testansicht über Tailscale | **Entschieden: Ja.** 5-09 ist verbindlich: eine eigenständige Ansicht, nur privat über die genannte Tailscale-Adresse, mit isolierten Testdaten und einer Anmeldung, die nachweislich gelingt, keine öffentliche Freigabe. Die Adresse steht nie im Repo | Auftraggeber, bestätigt (eingetragen 2027-01-01) | 5-09 |
| D-11 | Womit werden die Builds für die Probe und den privaten Abgleich signiert? | **Offen, Zustimmung steht aus.** Empfehlung: die eigene Apple-Development-Signatur des Auftraggebers, nur lokal auf dem eigenen Mac, ohne Weitergabe. Die Identität wird ausdrücklich genannt; die im Release-Skript voreingestellte und jede andere fremde ist ausgeschlossen. Ein signierter Build auf dem echten iPhone, auch der für 2-19 und die Schlussabnahme, ist eine eigene Zustimmung in derselben Frage. Ohne Antwort wird nichts signiert | Auftraggeber | 1-27, 1-34 bis 1-60b |
| D-12 | Wer ist Herausgeber der App, und mit welchem Schlüssel unterschreibt er Updates? | **Offen**, getrennt von D-11: Eine lokale Entwicklungssignatur ist kein Herausgeberschlüssel. Bis dahin nimmt die App bei eingerichtetem privatem Abgleich gar kein Update vom Teamserver an (1-54) | Auftraggeber | jedes Update über den Teamserver bei privatem Abgleich (Abschnitt 11) |
| D-13 | Was geschieht bei einer Bestätigung ohne Verlust und beim Passwortreset mit dem, was daneben besteht? | **Vorläufig:** Google-Verknüpfungen werden angezeigt und bleiben. Andere Sitzungen werden bei der Bestätigung über Google angezeigt und bleiben, beim Reset enden sie. Agentenzugänge werden ausdrücklich genannt: Sie enden mit der ersten Bestätigung (1-16) und bleiben bei einem späteren Reset. Alles lässt sich einzeln beenden, nichts ist vorausgewählt | Auftraggeber bestätigt oder ändert | Abnahme von 1-14b, 1-18, 1-24 |
| D-14 | Was geschieht bei einer Rücknahme mit Beiträgen anderer: eigene Notizen, angenommene Aufgaben, Zeiteinträge mit dem Titel, Chatbeiträge? | **Offen.** Empfehlung: Der Server löscht auch sie, die Geräte der anderen behalten ihre Kopie; was dort noch nicht angekommen ist, geht verloren. **Vorläufig** bleiben sie am Server und für ihre Verfasser abrufbar, und die App sagt vor der Rücknahme, dass der Betreiber sie weiter lesen kann. Die Frage betrifft nur das Aufbewahren; was eine gespeicherte Antwort noch herausgibt, regelt 1-03b unabhängig davon | Auftraggeber | Abnahme von 1-33, 1-33b, 1-60b |
| D-15 | Reserviert auch ein privates Meeting die Aufnahme seines Termins? Das nennt dem Server die Kalenderkennung | **Offen, ohne vorläufige Änderung.** Laut Code reserviert der Mac heute jede Aufnahme eines Kalendertermins, und neue Meetings sind privat. Ein Nein für alle würde die Reservierung und die Übergabe im Chat, die darauf aufsetzt, also fast überall abschalten. Empfehlung: nein, sobald die Person den privaten Abgleich eingeschaltet hat; sonst wie heute, und die App sagt es. Der Preis: Zwei Personen können denselben Termin aufnehmen, ohne es voneinander zu wissen | Auftraggeber | 1-33c, Punkt 2 |
| D-16 | Bekommt das iPhone eine Ansicht für eigenen Text aus Notiz und Titel, den der Server nicht übernommen hat? | **Entschieden: Ja.** Das iPhone bekommt einen privaten Bereich „Nicht synchronisiert" für eigene Änderungen, die der Server abgelehnt hat. Er liegt nur auf diesem Gerät, der Text lässt sich dort kopieren, und nichts daraus wird automatisch gesendet. Fremde Inhalte zeigt er nicht. Nicht Teil des Beschlusses und weiter offen: ob eine Freigabe auf 1-03e wartet. 1-03c und 1-03d sind davon unabhängig Pflicht | Auftraggeber, entschieden (eingetragen 2027-01-01) | 1-03e |
| D-17 | Wer nimmt ein Meeting aus einem Ordner, wer gibt es dort wieder frei, und was darf ein eingeladener Bearbeiter ohne Ordnerzugriff? | **Entschieden.** (a) Nur der Besitzer nimmt ein Meeting aus seinem Ordner oder verschiebt es. Schreibrecht im Ordner oder die Adminrolle allein reichen nicht. (b) Nach einer Rücknahme gibt er es im bisherigen Ordner auch ohne Ordnerrolle wieder frei, wenn der Server selbst belegt, dass es dort geteilt war und den Ordner seitdem nicht verlassen hat. Zum ersten Mal zeigt es dort nur, wer im Ordner schreiben darf. (c) Ein Eingeladener ohne Schreibrecht im Ordner ändert nur Inhalte. Er entfernt, löscht und stellt nichts wieder her, lädt niemanden ein und ändert weder Rechte noch Teilnehmende. Berichtigt [14.10 A1]: Die erneute Freigabe ohne Ordnerrolle ging nicht schon immer, sie geht auf der ausgelieferten Datenbank erst seit 1-03f; ebenso das Wiederherstellen, die erste Freigabe eines privat abgelegten Meetings und das Löschen und Einladen durch Eingeladene | Auftraggeber, entschieden (eingetragen 2027-01-01) | 1-03g, 1-03h |

---

## 6. Etappe 1: Echte Konten und Abgleich zwischen eigenen Geräten

Ziel: Eine Person meldet sich mit E-Mail oder Google an (Apple optional), bestätigt ihre Adresse ohne böse Überraschung,
und ihre Meetings, Transkripte und Einstellungen sind auf iPhone und mehreren Macs gleich, wenn sie das einschaltet. Was
privat ist, kann dabei auch der Serverbetreiber nicht lesen.

### Grundlage (ohne sie trägt der Abgleich nicht)

**1-01 Lokale Testumgebung**
- Ziel: Wegwerf-Umgebung aus Server, Postgres 16 und Mail-Auffangdienst, getrennt von jeder laufenden Installation.
- Fertig wenn: (1) eigenes Compose-Projekt, Ports nur an der lokalen Schleife, kein bleibender Datenbereich; (2) das
  Startskript bricht bei jedem anderen Projektnamen ab; (3) Start, Bereitschaft und Stopp laufen ohne Handgriff;
  (4) Schlüssel entstehen beim Start, nichts davon liegt im Repo.
- Test zuerst: Skripttest „falscher Projektname bricht ab" und „Port ist nur lokal erreichbar".
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: d942da9c

**1-01b Testumgebung fasst Fremdes nicht an**
- Ziel: Auch wenn ein Start scheitert, bleiben fremde lokale Dienste und Docker-Projekte unangetastet. Behebt die Funde
  der beiden Reviews von 1-01 (F1 bis F5, S1 bis S6).
- Fertig wenn: (1) „bereit" gilt nur bei drei eigenen, laufenden, gesunden Containern, deren Ports nachweislich der
  geprüfte Docker hält; der Nachweis kommt vor der ersten Anfrage, auch wenn ein anderes Programm einen Port erst während
  des Starts belegt; (2) nach einem gescheiterten Start legen die Live-Tests kein Konto an, führen nichts in Containern
  aus und lesen keine Schlüssel; (3) nur ein lokaler Docker-Dienst wird angenommen und für alle Aufrufe festgehalten;
  Container mit fehlendem oder falschem Label gelten als fremd; (4) Ports werden vor dem Start an der gerenderten
  Konfiguration geprüft, also auch in Block- und Langform; (5) ein gescheiterter Start stoppt genau die Container, die er
  selbst gestartet hat; (6) keine `.env*`-Datei geht an den Docker-Build.
- Test zuerst: je Punkt ein Negativfall mit nachgestelltem Docker; dazu live ein echter Portkonflikt vor und während des
  Starts, bei dem das fremde Programm keine Verbindung sieht.
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: 0313fa68

**1-02 Künstliche Altdaten**
- Ziel: Ein fester Erzeuger für Altdaten, mit denen jeder Upgrade- und Bestandstest läuft.
- Fertig wenn: (1) Konten in jeder Form, die die Vorabprüfung zeigte: bestätigt; unbestätigt mit Passwort; nur Link; nur
  Google; Passwort und Google; unbestätigter einziger Admin; entferntes Mitglied; (2) zwei Teams, geteilte und private
  Ordner, je Art von Eintrag lebende und gelöschte Zeilen; ein früher geteiltes, jetzt privates Meeting, dessen Text
  noch am Server liegt, samt Teilnehmenden, Termin, zwei Tonverweisen, Quittungen, Beiträgen anderer und Zeiteintrag;
  (3) eine Lücke im Änderungsprotokoll mit einem Gerät dahinter; (4) ein beendeter und ein laufender Chatraum; (5) zwei
  Läufe ergeben dieselben Zeilen.
- Test zuerst: „Der Erzeuger deckt jede Zeile der Inhaltsliste".
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: 852094e1, 9f0b8558

**1-03 Verträge für Konto, Abgleich und Server-Auskunft ins Repo**
- Ziel: Was Server und Apps einander zusagen, liegt unter `docs/contracts/` und ist durch Tests gebunden.
- Fertig wenn: (1) Konto: Abmelden, Bestätigung, Beitrittsregel; (2) Abgleich der Team-Inhalte (Privates regeln 1-25 und
  1-26): eine Änderung ist eine Einheit samt Quittung, „belegt" ist wiederholbar, eine gespeicherte Antwort gibt es nur
  mit heutigem Zugriff im ursprünglichen Team (gebaut in 1-03b), kein Rückspielen eines Backups, sobald
  der Server wieder geantwortet hat; die Zusage „nichts wird übersprungen" steht in der Fassung, die 1-04 und 1-05
  einlösen; (3) Server-Auskunft: kein Feld entfällt, das ausgelieferte Apps verlangen; (4) eine Beispielantwort liegt
  als Datei vor, ein Server-Test vergleicht sie mit der echten Antwort, ein Swift-Test liest sie mit dem strengen Leser.
- Test zuerst: Vergleich mit der Beispielantwort; in einer Kopie mit entferntem Feld gezeigt rot. Was installierte Apps
  brauchen, steht in beiden Tests eigens und unabhängig von der Liste; eine gekürzte Liste ist in einer Kopie gezeigt rot.
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: de538695, c2858aa9, 153a9024

**1-03b** **Gespeicherte Antworten nur mit heutigem Zugriff** · sieben Teile, vor 1-03c, 1-03d und 1-04
- Kein eigener Teil: Verweise auf „1-03b" meinen alle sieben: 1-03b-1 bis 1-03b-3, 1-03b-4a, 1-03b-4b-1,
  1-03b-4b-2 und 1-03b-4c. „1-03b-4" meint die letzten vier, „1-03b-4b" die beiden mit 4b. Sie folgen direkt
  aufeinander; nur 1-03f bis 1-03h werden vor 1-03b-4b-2 gebaut.
- Ziel: Wer eine alte Änderung wiederholt, bekommt kein Objekt, das das Konto heute im ursprünglichen Team nicht lesen darf.
- Freigabe: Ein Server mit einem dieser Teile geht erst hinaus, wenn alle sieben, 1-03c und 1-03d (Grenze im Vertrag,
  [L3-B1]), 1-03f bis 1-03l und 1-06 fertig sind (dieselbe Änderung gleichzeitig über zwei Teams, 14.5).
- Heutiger Fehler, gemessen in beiden Speicherarten des Servers (Belege: 1-03, `00` und `00c`): Die gespeicherte
  Antwort wird nur nach Konto und Änderungskennung gesucht und ungeprüft ausgeliefert, auch nach Rücknahme, nach dem
  Löschen und über ein anderes Team, selbst nach dem Entfernen aus dem ursprünglichen. Heraus kommen Titel, Transkript,
  Teilnehmende, Termin, Tonverweis, Zusammenfassung und Aufgaben anderer, bei `ok`, `conflict` und `merged`.
- Für alle gilt: Genau eine Stelle prüft vor jeder Auslieferung, jeder Teil ergänzt dort seine Regel. Ohne Zugriff
  kommt immer dieselbe Antwort, `forbidden` mit `no_access`, ohne früheren Status, `canonicalId`, `conflictNoteId` oder Team,
  und nichts wird neu angewendet. Wer Zugriff hat, bekommt die Antwort unverändert. Jeder Test über die
  Serverwege läuft in beiden Speicherarten und gegen den echten Server mit Postgres 16 aus 1-01. Aufgeschoben,
  nicht erlassen, sind dort nur Tests, die die Datenbank selbst in der Hand brauchen, weil ihr Port in 1-01 zu ist und zu
  bleibt: direkt an der Speicherart (nachgeholt in 1-06 (2)) und auf den Altdaten (nachgeholt in 1-03b-4b-2). Jede
  Zugriffsregel ist trotzdem sofort über die Serverwege gegen Postgres 16 belegt.
- „Derselbe Leseweg wie beim Abruf" allein reicht nicht: Der Abruf liefert Gelöschtes weiter aus und Aufgaben an Ersteller
  und Zuständige ohne ihr Meeting. Löschung und Meeting brauchen je eine eigene Prüfung obendrauf [C8, SC2].
- Nicht hier: was der Server aufbewahrt oder löscht. Das regeln D-14 (offen) und 1-33.

**1-03b-1 Nur über das Team der Quittung** · Regel 1 des Vertrags
- Ziel: Über ein anderes Team kommt keine gespeicherte Antwort heraus, und die Änderung wird dort auch nicht neu angewendet.
- Fertig wenn: (1) beide Speicherarten liefern zur Quittung das Team, in dem sie entstand, und halten das erste fest; bisher
  hielt es nur Postgres fest; (2) über jedes andere Team kommt für `ok`, `conflict`, `merged`, `rejected` und `forbidden` nur die
  Antwort ohne Inhalt, bei Mitgliedern beider Teams und bei Entfernten, so oft man auch fragt, und keine Zeile ändert sich;
  (3) eine benutzte Kennung bleibt benutzt, auch mit anderem Inhalt; der Rest des Stapels gilt; (4) Gegenproben: dasselbe
  Team erhält alles unverändert, ein anderes Konto mit derselben Kennung ist nicht betroffen; (5) Quittungen aus den
  Altdaten sind ohne Umbau der Datenbank geschützt; (6) Vertrag und Anleitung nennen Regel 1 als gehalten und die Lücke im
  selben Team weiter als offen; im selben Commit sind A5, S1 und SC1 im Vertragstext geklärt.
- Nicht hier: dieselbe Änderung gleichzeitig über zwei Teams, bevor es eine Quittung gibt. Das schließt 1-06 (2).
- Test zuerst (heute rot): Paul wiederholt je eine Änderung mit jeder Art von Antwort über sein zweites Team.
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: 98a486fe, e2fb7f1c

**1-03b-2 Meeting, Notiz, Zusammenfassung: Zugriff von heute** · Regeln 2 und 4
- Ziel: Wer ein Meeting nicht mehr lesen darf, bekommt es und was daran hängt auch aus einer alten Antwort nicht.
- Vorgänger: 1-03b-1.
- Fertig wenn: (1) geprüft wird das Meeting in der Antwort, bei `merged` also die `canonicalId` und nie die Kennung, die das
  Gerät schickte: Die gibt es am Server nicht, „nie gehabt" darf hier nichts freigeben [SC1]; (2) `ok`, `conflict` und `merged`
  von Meeting, eigener Notiz und Zusammenfassung sind getestet nach Rücknahme, Löschen, Entzug des Ordners, Entfernen aus
  dem Team, Teamrolle von Admin herabgestuft, Ordner nicht mehr freigegeben oder gelöscht, Meeting in einen anderen Ordner
  verschoben; (3) Gelöschtes gilt als kein Zugriff, obwohl der Abruf es liefert; nur die Antwort auf die Löschung selbst
  kommt noch, solange der Zugriff nicht sonst endete [C8, SC2]; (4) kommt der Zugriff zurück, kommt auch der Inhalt zurück
  (wer wieder aufgenommen wird: nach 1-12); (5) wer Zugriff hat, bekommt die Antwort unverändert, auch wenn der Mac unter
  derselben Kennung nur noch die Rücknahme schickt.
- Test zuerst, auf den Altdaten (heute rot): Paul wiederholt `mut-conflict`, `mut-merged` und `mut-note`. Soll: alle ohne
  Inhalt, keine neue Zeile. Gegenprobe: Vera erhält `mut-share` und `mut-take-back` unverändert.
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: 5951fab0, 1ead015a

**1-03b-3 Aufgabe, Zeiteintrag, Ordner: Zugriff von heute** · Regeln 2, 3 und 4
- Ziel: Eine Aufgabe oder ein Zeiteintrag verrät nichts aus einem Meeting, das das Konto heute nicht lesen darf.
- Vorgänger: 1-03b-2.
- Fertig wenn: (1) bei Aufgabe und Zeiteintrag werden zwei Meetings geprüft, das im gespeicherten Abzug und das der Zeile von
  heute; beide müssen lesbar sein [S1]; (2) löst Paul die Aufgabe selbst vom Meeting, oder zeigt er seinen Zeiteintrag auf
  eine andere Kennung, bleibt es bei `no_access` [S1]; (3) ein eigener Zeiteintrag, dessen Meeting im Abzug dieses Team nie
  hatte, kommt unverändert, auch wenn der Server es aus einem anderen Team kennt; die Ausnahme gilt je Kennung und hebt die
  Prüfung der anderen nie auf, und sie gilt nie für Aufgaben oder `merged`; (4) getestet sind für `ok` und `conflict` die Verluste aus 1-03b-2, dazu Aufgabe neu
  zugewiesen, Aufgabe in ein anderes Meeting verschoben, Aufgabe, Zeiteintrag oder Ordner gelöscht, aus dem Ordner
  entfernt; (5) die Antwort auf die eigene Löschung und der zurückgekehrte Zugriff wie in 1-03b-2.
  (6) Löschung [14.6 S1, L1]: Als Antwort auf die Löschung zählt nur ein `ok`, dessen Abzug einen gesetzten Löschzeitpunkt
  trägt, der gleich dem Änderungszeitpunkt ist; leere oder fehlende Zeitpunkte zählen nie. Eine erneut gesendete Löschung
  zählt als Löschung, auch mit weiteren Feldern, und braucht denselben Zugriff von heute. Der Vertrag sagt das in Regel 4 und
  nennt die Grenze „andere Änderung in derselben Millisekunde wie eine Löschung"; ein Test hält sie fest. Ein Test über die
  Serverwege hält für jede Art fest: Die erneute Löschung kommt wieder, eine spätere Änderung ohne Löschung nicht, und nach
  Verlust des Zugriffs keine von beiden. Beim Zeiteintrag stellt jede Änderung ohne Löschung ihn wieder her; dort gilt das
  für die Änderung zwischen zwei Löschungen;
  (7) Unbekanntes [14.6 S2, L2]: Die Prüfung erkennt jede der fünf Arten an einem festen Merkmal. Was sie nicht erkennt, auch
  ein Abzug, der kein Objekt ist, und eine geleerte Antwort, bekommt `no_access`: keinen Inhalt und keinen Fehler für den
  Stapel. Getestet im Prozess mit von Hand gespeicherten Quittungen, darunter ein Meeting ohne `transcript` und eines ohne
  Zeitpunkte.
- Freigabe: (6) und (7) sind fertig, bevor ein Server hinausgeht.
- Test zuerst (heute rot): die zwei Fälle aus (2) nach einer Rücknahme; auf den Altdaten `mut-task` und `mut-time`. Beides im
  Prozess; die Altdaten auf Postgres 16 folgen in 1-03b-4b-2.
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: e61eaf20

**1-03b-4a Nur vollständig geprüfte Antworten kommen heraus** · vor 1-33
- Ziel: Aus einer gemischten oder unvollständigen gespeicherten Antwort kommt nichts heraus, was nicht selbst geprüft ist.
- Heute nicht erreichbar: Der Server schreibt nur die fünf bekannten Formen. Der erste zweite Schreiber ist 1-33.
- Vorgänger: 1-03b-3.
- Fertig wenn [14.7 S1, A3]: (1) jede Antwort wird für alle fünf Status aus geprüften Teilen neu gebaut; was eine Form nicht
  kennt, auch ein zweiter Datensatz daneben oder die Kennung einer anderen Änderung, führt zu `no_access` ohne Inhalt, nicht
  zu einer gekürzten Antwort; (2) je Datensatz gilt genau eine der fünf Arten und nur deren Schlüssel. Die Liste kommt aus
  den Abbildungen der Speicherart, nicht von Hand. Weniger Schlüssel bleiben erlaubt, ältere Quittungen haben sie nicht;
  (3) `merged` gibt es nur mit einem Meeting, `conflict` nur mit Meeting, Notiz oder Aufgabe; (4) eine Konfliktkopie ist die
  eigene, neben einem Datensatz die im selben Meeting, und neben einer Aufgabe gibt es keine; eine eigene Notiz gehört dem
  Konto; (5) nichts wird neu angewendet, und der Rest des Stapels gilt; (6) jede Antwort, die der Server schreibt oder je
  schrieb, kommt unverändert, auch aus den Altdaten.
- Grenze: Eine in sich stimmige Fälschung oder fremder Text in einem erlaubten Feld fällt nicht auf. Das trägt 1-33 (9).
- Test zuerst (heute rot): die zwölf von Hand gespeicherten Formen aus dem Sicherheits-Review, in beiden Speicherarten.
  Die Serverwege laufen wie bisher auch gegen Postgres 16; die zwölf Formen dort folgen in 1-03b-4b-2.
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: 4d05ee36

**1-03b-4b-1 Notizen gegen die Zeile von heute, Lücken im Test geschlossen** · direkt danach, vor jeder Freigabe und vor 1-33
- Ziel: Eine gespeicherte Antwort mit falschem Besitzer, falscher Art oder falschem Meeting gibt keine fremde Notiz heraus.
- Vorgänger: 1-03b-4a.
- Fertig wenn [14.8]: (1) bei jeder Notiz in einer Antwort zählt die Zeile von heute, gelesen mit den Rechten des Kontos: Sie
  muss da sein, Art und Meeting müssen stimmen, eine eigene Notiz oder Konfliktkopie gehört dem Konto, und dieses Meeting ist
  lesbar. Die zehn Formen aus SA1 werden abgelehnt, auch nach der Rücknahme, dazu Formen mit Notizen, die das Konto heute
  findet; (2) jede gültige Antwort kommt unverändert, auch wenn die Notiz später geändert wurde oder die Zusammenfassung
  heute jemand anderem gehört, und aus den Altdaten; (3) die sieben Lücken aus A1 sind im Test, und ein Test hält fest, dass
  jedes Merkmal nur in der Liste seiner Art steht; (4) `mut-refused` kommt nur über das eigene Team wieder und ändert nichts;
  (5) ein Test über die Serverwege hält `conflict` zu einer Aufgabe fest, die in ein anderes Meeting kam [14.7 H1].
- Test zuerst (heute rot): die zehn Formen aus SA1, in beiden Speicherarten. Was schon gilt, also (3) bis (5), bekommt seinen
  roten Beleg durch Fehlereinbauten. Die Serverwege laufen auch gegen Postgres 16, die Formen dort in 1-03b-4b-2.
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: fertig, beide Reviews GO · Commit: 070fd501, e672ae73, 70dc4a85

**1-03f Besitzer ohne Ordnerrolle nimmt zurück und löscht** · direkt nach 1-03b-4b-1, vor 1-03b-4b-2, vor jeder Freigabe und vor 1-33
- Ziel: Wer ein Meeting besitzt, kann seine Freigabe zurücknehmen und es löschen, auch wenn er nicht mehr im Ordner ist.
- Heutiger Fehler, gemessen [14.9 A2]: Auf Postgres bekommt er auf dem neuesten Stand `conflict`. Das Meeting bleibt für
  den Ordner lesbar, und jeder Versuch legt eine Konfliktkopie an, auch mit dem Transkript. Ebenso der eingeladene
  Bearbeiter ohne Ordnerrolle, den die Regeln der App schreiben lassen. Im Prozess-Speicher in beiden Fällen `ok`.
- Zweite Ursache, gemessen: Der Mac nennt beim Löschen den Ordner mit, in dem das Meeting schon liegt. Der Dienst hält das
  für einen Ordnerwechsel und lehnt mit `folder_not_writable` ab, in beiden Speicherarten.
- Vorgänger: 1-03b-4b-1.
- Fertig wenn: (1) der Besitzer ohne Ordnerrolle nimmt zurück und löscht, mit der kurzen Form und mit allem, was der Mac
  sendet. Nach der Rücknahme liest der Ordner nichts mehr davon, auch nicht über den Abruf oder gespeicherte Antworten;
  (2) dabei entsteht keine Konfliktkopie; eine Ablehnung wegen fehlender Rechte heißt `forbidden`, nie `conflict`, und legt
  keine an;
  (3) ein veralteter Stand gibt weiter `conflict` mit Kopie; (4) niemand bringt ein Meeting in einen Ordner, in dem er keine
  Rolle hat: Das hält die Datenbank weiter selbst auf, belegt ohne den Dienst davor; (5) der eingeladene Bearbeiter ändert,
  was `access.ts` ihm erlaubt, und nicht mehr; (6) beide Speicherarten antworten gleich; (7) eine bestehende Datenbank
  bekommt die neue Regel beim nächsten Start, und keine ihrer Zeilen ändert sich.
- Nicht hier: Konfliktkopien, die durch den Fehler schon entstanden sind, bleiben liegen; sie gehören ihrem Verfasser, und
  1-33 (6) führt sie. Wer das Meeting aus dem Ordner nimmt und wer es dort wieder freigibt, regelt D-17
  in 1-03g und 1-03h.
- Grenzen: Nennt das Gerät einen anderen Ordner als den heutigen, bleibt das ein Ordnerwechsel und braucht dort eine Rolle.
  Ein gelöschtes Meeting sieht der Ordner weiter als gelöscht, mit seinem Inhalt, wie jedes gelöschte [14.6 H1, D-14].
- Test zuerst (heute rot): Rücknahme und Löschen durch den entfernten Besitzer, auch auf Postgres 16.
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: fertig, beide Reviews GO mit Auflagen (14.10) · Commit: 0a73e743, ffb9bbe4, 7ff7e42e

**1-03g Nur der Besitzer nimmt ein Meeting aus dem Ordner und gibt es dort wieder frei** · D-17 (a), (b) · direkt nach 1-03f, vor jeder Freigabe
- Ziel: Ein Ordner verliert ein Meeting nur durch dessen Besitzer, und niemand zeigt dort ohne Ordnerrecht etwas zum ersten Mal.
- Vorgänger: 1-03f.
- Fertig wenn: (1) herausnehmen und verschieben lehnt der Server für jeden außer dem Besitzer ab, auch für Schreibende und
  Admins des Ordners und des Teams, auch zusammen mit anderen Feldern; dann gilt die ganze Änderung nicht; (2) der Besitzer
  ohne Ordnerrolle gibt nach der Rücknahme im bisherigen Ordner wieder frei, mit der kurzen Form und der des Mac, solange es
  den Ordner nicht verlassen hat; (3) dass es dort geteilt war, hält der Server selbst fest, aus der Zeile und nie aus
  der Anfrage; kein Gerät kann es setzen, und es steht in keiner Antwort; (4) ohne diesen Beleg und ohne Schreibrecht bleibt
  es beim Nein: erste Freigabe eines privat abgelegten Meetings, der alte Ordner nach dem Herausnehmen, anderer Ordner, Ordner eines anderen Teams; (5) beide Speicherarten
  antworten gleich, und die Datenbank hält (1) bis (4) auch ohne den Dienst und bei zwei Verbindungen, für jede einzelne Anweisung,
  die der Dienst senden kann; den Besitzer selbst hält erst 1-03i (3) [14.11 SC1]; (6) eine bestehende Datenbank
  bekommt die Regel beim nächsten Start, ihre Zeilen bleiben bis auf das neue leere Feld gleich; (7) Vertrag und Anleitung sagen es.
- Grenzen: Was vor diesem Teil zurückgenommen wurde, hat keinen Beleg und braucht das Ordnerrecht. Nimmt der Besitzer es
  heraus, ist der Ordner ein fremder wie jeder andere. Löschen darf, wer im Ordner schreibt, weiter; herausnehmen kann der Ordner ein Meeting
  nicht mehr, auch nicht das eines Entfernten. Löscht jemand den Ordner oder teilt ihn nicht mehr, ist das keine Änderung am Meeting.
- Test zuerst (heute rot): Schreibende und Admin ohne Besitz nehmen heraus; erste Freigabe ohne Ordnerrecht.
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: fertig, beide Reviews GO mit Auflagen (14.11) · Commit: 7ba2eb5b, 9938b835, 5be30950

**1-03h Eingeladene ohne Ordnerrecht ändern nur Inhalte** · D-17 (c) · direkt nach 1-03g, vor jeder Freigabe
- Ziel: Wer nur zu einem Meeting eingeladen ist, bearbeitet es, und bestimmt nicht, ob es da ist und wer es sieht.
- Vorgänger: 1-03g.
- Fertig wenn: (1) Titel, Transkript, Zeitleiste, Zeiten und Zusammenfassung ändert er weiter, auch in der Form, die der Mac für
  fremde Meetings sendet: Titel samt unveränderter Teilnehmerliste; (2) löschen, wiederherstellen, herausnehmen, ablegen, Sichtbarkeit,
  Teilnehmende und Kalendertermin lehnt der Server ab, einzeln und neben einer erlaubten Änderung; dann gilt nichts davon; (3) auch
  mittelbar lädt er niemanden ein: nicht über die Teilnehmerliste, nicht über den Kalendertermin und nicht durch eine Änderung am Inhalt,
  nach der der Server die Liste selbst anwendet; (4) nach jeder Ablehnung sind Meeting, Version, Teilnehmende, Notizen und der
  Abruf der anderen wie zuvor; (5) Besitzer und wer im Ordner schreibt, löschen und laden weiter ein; (6) wie 1-03g (5) bis (7).
- Gleich ist eine Teilnehmerliste, wenn sie nach dem Umweg über den Mac dieselbe ist: Er setzt für einen fehlenden Namen die Adresse ein.
- Grenze: Aufgaben am Meeting zählen als Inhalt: Er ändert und löscht sie weiter und schlägt sie jemandem im Team vor. Das gibt
  Zugriff auf die Aufgabe, nicht auf das Meeting.
- Berichtigte Grenze, gemessen [14.11 A1]: Der Mac sendet bei jedem fremden Meeting seine eigene Teilnehmerliste mit. Weicht sie
  ab, lehnt der Server auch die Titeländerung ab. Das trifft auch ohne Zutun der Person: nach dem Zusammenführen eines selbst
  aufgenommenen Termins und wenn die App Namen aus dem Anruf ergänzt. Der Server ist richtig; die App behebt es in 1-03j.
- Test zuerst (heute rot): jede Ablehnung aus (2) und (3). Gegenprobe: (1) und (5).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: fertig, beide Reviews GO mit Auflagen (14.11); Freigabe nur zusammen mit 1-03j · Commit: 2f10d9dd, 1fa81149

**1-03i Helfer der Datenbank enger, Besitzer und Sichtbarkeit auch ohne den Dienst** · verbindlich vor Gate G-1 und vor jeder Freigabe
- Ziel: Was der Dienst verbietet, lässt auch die Datenbank allein nicht zu, und ihre Helfer verraten und glauben nichts Falsches.
- Vorgänger: 1-03h.
- Fertig wenn [14.10]: (1) `mb_meeting_in_folder` läuft ohne `SECURITY DEFINER` oder entfällt; die Zeile in `FUNCTIONS.md` stimmt [SA1];
  (2) kein Helfer fällt auf eine temporäre Tabelle gleichen Namens herein, gezeigt für jeden, der Tabellen liest, auch für
  die Regeln aus D-17 [SA3, 14.11 SC2]; (3) Besitzer und
  Team eines Meetings ändert niemand mit den Rechten der App, die Sichtbarkeit nur der Besitzer, und ein Teilnehmender mit
  Adminrolle verwaltet keine anderen, belegt mit rohem SQL [SH1]; (4) auf Postgres 16 mit zwei Verbindungen belegt: Ordner gewechselt, Rolle verloren und Freigabe zurückgenommen, während die Änderung wartet [H1, SH2];
  dazu erneute Freigabe gegen Herausnehmen, Einladen beim Ende des Ordnerrechts, Aufnahme gegen Rücknahme [14.11 SN5, H7];
  (5) wer neue Meetings in einen Ordner legt oder dorthin verschiebt, braucht auch in der Speicherart allein das Schreibrecht, mit Test [H2];
  ebenso das Team des Ordners und das Schreibrecht statt irgendeiner Rolle im Prozess-Speicher [14.11 H3]; (6) das Schutzmodell nennt,
  was danach nur der Dienst hält, dass die Datenbank vor Fehlern im Dienst schützt und nicht vor eingeschleusten Anweisungen, und
  dass die Regeln aus D-17 jede Rolle außer dem Besitzer der Tabelle prüfen [14.11 SN1, SN3]; (7) alle drei Prüfstellen verlangen
  für die erneute Freigabe „nicht verschoben und Beleg gleich" [14.11 H1, SN2].
- Test zuerst (heute rot): die Zeilen E, F, A09, B06 und B07 aus der Sonde des Sicherheits-Reviews von 1-03f; aus der
  Sonde des Sicherheits-Reviews von 1-03g und 1-03h A02, A04, A07, A09 und E02 für (3), B01 bis B03 für (2), H1b für (7).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-03j Mac: eine Inhaltsänderung ändert keine Rechte** · D-17 · nach 1-03h, verbindlich vor jeder Freigabe und nur zusammen mit 1-03h
- Ziel: Wer am Mac den Inhalt eines Meetings ändert, speichert den Text, lädt dabei niemanden ein und nimmt es nicht aus dem Ordner.
- Heutiger Fehler, gelesen und in den Reviews gemessen [14.11 A1, H4, SC3]: Der Mac merkt sich nicht, was er mit dem Server zuletzt
  vereinbart hat, und sendet bei jeder Änderung auch Liste, Ordner, Freigabe und „nicht gelöscht" so, wie sie örtlich gerade stehen.
- Vorgänger: 1-03h.
- Weg: Der Mac merkt sich je Meeting den zuletzt vereinbarten Stand von Freigabe, Ordner, Teilnehmenden, Kalendertermin und Löschung
  und nennt eines dieser Felder nur, wenn es hier seitdem geändert wurde. Die erste Freigabe nennt weiter alles.
- Fertig wenn: (1) ein zusammengeführtes Meeting mit abweichender Liste nimmt die Titeländerung an, die Liste des Besitzers bleibt, und
  niemand kommt dazu; (2) ein fremdes Meeting nennt Liste und Titel nur, wenn die Person sie hier geändert hat, nicht, wenn die App
  Namen ergänzt, auch nicht für Ordner-Mitglieder; (3) kennt der Mac den Ordner nicht, auch nach erneuter Anmeldung oder wenn der Ordner
  erst nach dem Meeting ankommt, hier gelöscht oder nicht mehr geteilt ist, nimmt eine Inhaltsänderung das Meeting nicht heraus;
  (4) eine Inhaltsänderung gibt nicht wieder frei und stellt nicht wieder her, was ein anderes Gerät zurückgenommen oder gelöscht hat;
  (5) lehnt der Server eine bewusste Änderung an Liste oder Ordner ab, geht der Text trotzdem hinaus, und die Ablehnung bleibt
  sichtbar gezählt; (6) bewusst Geändertes geht weiter hinaus: erste und erneute Freigabe, Rücknahme, Herausnehmen, Verschieben,
  Löschen, Wiederherstellen, Liste; auch wenn es ohne Verbindung geschah; (7) wird ein fremdes Meeting hier endgültig aus dem Papierkorb
  entfernt, von Hand oder nach Ablauf der Frist, löscht das auf dem Server weder das Meeting noch seine Aufgaben; (8) Inhalt, der vor dem Senden privat wurde, geht weiter nicht hinaus;
  (9) ein Mac mit Bestand übernimmt seinen heutigen Stand als vereinbart, außer wo beim Update noch etwas wartet oder der Mac abgemeldet
  ist. Dann geht von selbst hinaus, was eindeutig ist: Titel, eigene Liste, Rücknahme, ein Wiederherstellen und eine Löschung, die
  beweisbar hier geschah, auch wenn es schon fertig gebaut war. Abgemeldet beweist das keine Uhrzeit. Freigabe, Ordner, die Liste eines fremden Meetings und jede andere Löschung
  werden nicht gesendet, sondern dauerhaft beiseitegelegt, in „beiseite" gezählt und in `team.unclear()` genannt, bis der Server es
  genauso hat oder die Person neu entscheidet. Nichts davon macht eine Entscheidung eines anderen Geräts rückgängig, auch kein
  Wiederherstellen [14.12 R2-B2, R2-B4];
  (10) kennt der Server den Ordner nicht, den der Mac zeigt, weil er ihn abgelehnt hat, weil das Meeting beim Update privat war oder weil
  dort eine Änderung wartete, nennt die nächste Freigabe Ordner und, soweit unbekannt, Liste wieder mit: Das Meeting öffnet sich nie im alten
  Ordner [14.12 A1, R2-B1];
  (11) ein alter Löschauftrag für ein Meeting, von dem nichts beweist, dass es das eigene ist, geht nach dem Update nicht hinaus, auch nicht die
  Aufträge für seine Aufgaben. Einzeln von Hand gelöschte Aufgaben gehen weiter hinaus [14.12 R2-B3];
  (12) das Update ist ganz oder gar nicht geschehen und nach einem Abbruch an jeder Stelle wiederholbar [14.12 R2-A1].
- Überholt seit dem dritten Logik-Review [14.12 R3]: In (9) gehen ein Wiederherstellen und eine „beweisbare" Löschung beim Update von
  selbst hinaus. Der alte Bestand beweist das nicht. Der letzte Satz von (11) fällt ebenso. Beides ersetzen 1-03j-4 und 1-03j-5; bis dahin
  steht hier, was der Code heute tut. Die Punkte zum laufenden Betrieb, (1) bis (8) und (10), halten.
- Assuming: Nach dem Zusammenführen gilt am Mac die Liste des Besitzers; die eigene steht in der Konfliktkopie, die der Server dabei anlegt.
- Assuming: Der alte Bestand sagt nicht, welches Feld die Person geändert hat. Was er beweist, geht hinaus: Solange etwas wartet, liest der
  Mac nichts vom Server, also ist ein Papierkorb, der danach kam, von hier. Und nur beim eigenen Meeting nannte die alte Sendung die Freigabe.
- Widerlegt [14.12 R3-B3]: Die Annahme, Titel und Liste eines fremden Meetings lägen nur beiseite, bis es hier weg ist. Sie bleiben liegen: 1-03j-4.
- Grenzen: Nach einem Herausnehmen oder Verschieben, das beim Update wartete, liest der alte Ordner weiter, bis die Person neu entscheidet;
  ob der Mac das Meeting von selbst herausnehmen soll, fragt die Wurzel den Auftraggeber. Eine Löschung ohne Beweis bleibt auf dem Server
  aus, auch für ein eigenes Meeting, das ohne Verbindung gelöscht und gleich geleert oder abgemeldet gelöscht wurde, und bleibt gezählt, bis
  1-03k sie zu klären erlaubt. Wer den Mac mit einem anderen Team verbindet, verliert mit allem Wartenden des alten auch das Unklare:
  Es gehört zu Meetings, die hier dann privat sind; gesendet oder gelöscht wird nichts. Der Update-Test braucht die Commits 453023d4 und 90445a6c in der Git-Geschichte; fehlen sie, ist er rot (1-03j-1). Eine
  Rücknahme bei erneuter Anmeldung und ein Wiederherstellen von einem anderen Gerät: 1-03l. Den Ordner löschen oder nicht mehr teilen nimmt auch vom Mac aus kein Meeting mehr heraus, wie im Vertrag. Ob die Person im Ordner schreiben
  darf, weiß der Mac beim Senden nicht; das sagt der Server. Zeigt ein Mac ein Meeting als geteilt, das ein anderes Gerät zurückgenommen
  hat, bleibt die Anzeige stehen: 1-03k. Liegt ein Meeting hier in zwei geteilten Ordnern, zählt wie bisher der erste.
- Test zuerst (heute rot): (1) bis (5) und (7), mit zwei Macs gegen den echten Dienst im selben Prozess. Gegenprobe: (6) und (8).
- Rolle: Mac (Opus) · Umfang: ~500 statt ~400, davon rund 385 Tests; Korrekturrunde 1: rund 300, davon rund 255 Tests; Korrekturrunde 2: rund 735, davon rund 600 Tests · Prüfung: Logik → Sicherheit · Status: in Arbeit, dreimal Logik-Review NO-GO (14.12), beide Korrekturrunden verbraucht, neu geschnitten in 1-03j-1 bis 1-03j-5; das Sicherheits-Review lief nie · Commit: 631ef9cc, 877a8af5, 17634553, 72b4c93f, 54a74d6a, cb626bba, 7b6e79f2
- Neuschnitt: Teil A Prüfstand (1-03j-1, 1-03j-2) → B Serverstand am Mac (1-03j-3) → C Update ohne Raten (1-03j-4) → D alte Löschaufträge (1-03j-5), danach 1-03l, dann 1-03k. Jeder
  Teil hat seine zwei Reviews am eigenen Diff. Danach **abschließende Gesamtprüfung** von 453023d4 bis zum letzten Commit von D, Logik
  und Sicherheit: Erst sie macht 1-03j fertig. Der Code zum laufenden Betrieb bleibt; 54a74d6a, cb626bba und 7b6e79f2 ersetzen C und D.
- Ursache der drei NO-GOs: Das Update rät aus dem Altbestand, was die Person wollte, und der hat das nie aufgezeichnet.

**1-03j-1 Prüfstand: das Update wird wirklich geprüft** · D-17 · vor allen anderen Teilen des Neuschnitts
- Ziel: Ein Lauf ohne Update-Tests ist rot, nicht grün.
- Heutiger Fehler, gemessen: In einer flachen Kopie, wie die CI sie holt, werden 152 von 250 Tests übersprungen, Ergebnis grün. Dazu
  installiert die CI die Pakete in `server/` nie, weil der Ordner nicht zum Workspace gehört: Dort fehlen auch die 98 Rechte-Tests.
- Vorgänger: keiner.
- Fertig wenn: (1) fehlt ein Basisstand in der Geschichte oder fehlen die Pakete des Servers, ist der Lauf rot und nennt den Grund; (2) die
  erwartete Zahl der Tests je Datei steht in `app/test/teamSyncCounts.json`, und der Lauf ist rot, wenn eine andere Zahl bestand, einer
  übersprungen wurde oder eine Datei fehlt; (3) jeder CI-Lauf mit Unit-Tests holt die ganze Geschichte und installiert `server/`.
- Grenzen: Ein Lauf mit Namensfilter (`-t`) zählt nicht und sagt das. Wird der Zweig beim Zusammenführen zu einem Commit, fehlen die Stände,
  und der Test ist rot; Tags entstehen hier nicht.
- Test zuerst (heute grün statt rot): flache Kopie, fehlende Pakete, übersprungener und verlorener Test, fehlende Datei.
- Rolle: Mac (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: in Arbeit · Commit: –

**1-03j-2 Prüfstand: was nach dem Update den Mac verlässt** · D-17 · direkt nach 1-03j-1
- Ziel: Eine erzeugte Matrix schreibt am Netz mit, was der aktualisierte Mac sendet, und nennt, was davon schadet.
- Vorgänger: 1-03j-1.
- Fertig wenn: (1) die Matrix deckt jedes mögliche Paar aus Besitz, Konto, Wartendem, Zeile, anderem Gerät, letzter Aktion des alten Codes
  und dem, was nach dem Update geschieht; die Zahl der Zellen steht fest; (2) Basen sind 453023d4 und 90445a6c mit schon gelaufenem
  Update, beide aus `git archive`, in beiden Speicherarten; (3) R3-B1, R3-A1, R3-B2 (Fall K2) und R3-B3 stehen als „bekannt offen" im
  Test, der genau diese Liste verlangt: eine Zeile mehr oder weniger ist rot; (4) weicht der Versand einer Zelle von der Mitschrift
  `app/test/teamSyncMatrix.json` ab, ist der Test rot.
- Maßstab ist der Schaden: Eine Entscheidung eines anderen Geräts wird rückgängig, Fremdes wird gelöscht, oder Titel und Namen eines
  fremden Meetings liegen noch da, wenn es hier weg ist. Die strengere Regel „nichts Öffnendes und nichts Löschendes" kommt mit 1-03j-4.
- Grenze: Weitere Mac-Stände zwischen 631ef9cc und 90445a6c sind keine Basis; ob es sie gibt, ist offen.
- Test zuerst: dieselbe Matrix mit leerer Liste „bekannt offen"; sie ist rot und nennt R3-B1, R3-A1, R3-B2 (Fall K2) und R3-B3.
- Rolle: Mac (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03j-3 Mac: der Serverstand ist bekannt** · D-17 · nach 1-03j-2, vorgezogen aus 1-03l (5)
- Ziel: Der Mac weiß von jedem Meeting, wie es auf dem Server steht, auch wenn hier etwas wartet.
- Vorgänger: 1-03j-2.
- Fertig wenn: (1) nach Rücknahme, Löschung, Herausnehmen, Verschieben und Wiederherstellen vom anderen Mac steht der Stand des Servers
  am Mac, mit und ohne Wartendes und nach verlorener Antwort; beim Update liest er einmal alles von vorn; (2) die Mitschrift aus
  1-03j-2 ist davor und danach gleich; (3) nach Teamwechsel und mit dem Meeting ist der Stand weg; (4) ein fehlender Besitzer wird aus
  dem Gelesenen gefüllt.
- Test zuerst (heute rot): (1), (3) und (4), mit zwei Macs in beiden Speicherarten. Gegenprobe: (2).
- Rolle: Mac (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03j-4 Mac: Update ohne Raten** · D-17 · nach 1-03j-3
- Ziel: Das Update sendet von selbst nur den Titel des eigenen Meetings und die Rücknahme. Alles andere wartet auf einen Beweis oder die Person.
- Vorgänger: 1-03j-3.
- Fertig wenn, über die ganze Matrix: (1) vor einer Wahl verlässt nichts Öffnendes und nichts Löschendes den Mac; (2) keine Marke fällt durch
  Abmelden, ein anderes Konto, Neustart oder die Frist; (3) ist ein fremdes Meeting hier weg, findet eine Suche in der Datenbankdatei
  weder Titel noch Namen; (4) Titel und Rücknahme gehen; (5) das Update bleibt ganz oder gar nicht und wiederholbar; (6) eine
  zurückgespielte Sicherung sendet nichts zu Rechten; (7) „bekannt offen" nennt R3-B1, R3-B2 und R3-B3 nicht mehr; (8) ein Mac, der
  das Update von 90445a6c schon hinter sich hat, trägt danach Marken statt Einträge mit Titel und Liste.
- Assuming: Beim Wechsel des Teams mit Unentschiedenem ist der Wechsel gesperrt, mit der Zahl als Grund, bis der Auftraggeber es klärt.
  Heute verwirft er es still.
- Preis: Auch ein bewusstes Löschen, Wiederherstellen, Freigeben oder Verschieben von vor dem Update wartet dann auf einen Klick.
- Test zuerst (heute rot): (1) bis (3), (7) und (8), an der Matrix. Gegenprobe: (4) und (5). Jede geänderte Erwartung einzeln nennen.
- Rolle: Mac (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03j-5 Mac: alte Löschaufträge liegen beiseite** · D-17 · nach 1-03j-4
- Ziel: Kein Löschauftrag der alten Version löscht nach dem Update etwas von selbst.
- Vorgänger: 1-03j-4.
- Fertig wenn: (1) jeder alte Auftrag, der nur „gelöscht" nennt, für Meeting oder Aufgabe, liegt beiseite, erkannt am Inhalt und nicht an der
  fehlenden Zeile; (2) ein Eintrag nennt nur Kennungen, Team und Konto; ein anderes Konto zählt 0, und er ist danach noch da; (3) auch
  eine einzeln von Hand gelöschte Aufgabe wartet; (4) „bekannt offen" nennt R3-A1 nicht mehr. Die Sperre aus 1-03j-4 gilt auch hier.
- Assuming: Das Konto beim Update hat den Auftrag auch gegeben. Ob es löschen darf, prüft bei der Wahl der Server.
- Test zuerst (heute rot): (1), (2) und (4) für beide Rollen, im Ordner und nur eingeladen.
- Rolle: Mac (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03l Mac und iPhone: was ein anderes Gerät entschieden hat, kommt an** · D-17 · direkt nach 1-03j, vor 1-03k, verbindlich vor jeder Freigabe
- Ziel: Kein Gerät nimmt zurück oder löscht, was die Person an einem anderen Gerät bewusst freigegeben oder wiederhergestellt hat.
- Heutiger Fehler, gemessen [14.12 A2, A3]: Steht ein Meeting an einem Mac noch privat, nimmt jede erneute Anmeldung dort die Freigabe
  zurück, die der Besitzer inzwischen am anderen Mac erteilt hat. Und wird ein gelöschtes Meeting am ersten Mac wiederhergestellt,
  bleibt es am zweiten im Papierkorb; dessen Leeren, auch das von selbst nach Ablauf der Frist, löscht es dann für alle.
- Vorgänger: 1-03j-5. Punkt (5) ist nach 1-03j-3 vorgezogen; (2) und (3) lesen daraus.
- Fertig wenn: (1) eine erneute Anmeldung sendet „privat" nur, wenn die Person hier seit der letzten Einigung zurückgenommen hat, auch
  ohne Verbindung oder abgemeldet; (2) ein Wiederherstellen von einem anderen Gerät holt das Meeting am Mac aus dem Papierkorb, außer
  die Person hat es hier danach selbst gelöscht; (3) das Leeren des Papierkorbs, von Hand oder nach Ablauf der Frist, löscht auf dem
  Server kein Meeting und keine Aufgabe, die dort inzwischen wiederhergestellt sind, auch bevor der Mac das gelesen hat; (4) ein am
  iPhone abgelehntes Löschen bleibt nicht örtlich stehen [14.11 A1, SC3, vorher 1-03k (3)]; (5) der Mac merkt sich, ob das Meeting auf dem Server
  geteilt ist, in welchem Ordner es dort liegt und ob es dort gelöscht ist, damit 1-03k es zeigen kann [14.12 R2-A4]; (6) Rücknahme, Löschen und Wiederherstellen von Hand gehen weiter hinaus.
- Test zuerst (heute rot): (1) bis (5), mit zwei Macs gegen den echten Dienst in beiden Speicherarten, (4) am iPhone. Gegenprobe: (6).
- Rolle: Mac und iPhone (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03k Mac und iPhone: nur anbieten, was der Server annimmt** · D-17 · nach 1-03l, verbindlich vor jeder Freigabe
- Ziel: Niemand tippt auf etwas, das der Server danach ablehnt, und sieht, wenn etwas nicht angenommen wurde.
- Vorgänger: 1-03l. Anzeige und die Wahl in (7); was sonst gesendet und gemerkt wird, regeln 1-03j und 1-03l.
- Fertig wenn [14.11 A1, SC3; 14.12 A1, R2-B2, R2-B3, R2-A4]: (1) Herausnehmen, Verschieben und Ändern der Freigabe bietet nur der Besitzer an, mit einem Satz, warum
  nicht; (2) Löschen, Wiederherstellen und die Teilnehmerliste nur, wer besitzt oder im Ordner schreibt; (3) der Mac zeigt Freigabe, Ordner
  und Löschung so, wie sie auf dem Server stehen, wenn ein anderes Gerät sie geändert hat: nicht geteilt, in welchem Ordner, gelöscht; (4) eine abgelehnte Änderung an Liste oder Ordner ist als
  solche zu sehen, mit dem Stand des Servers; (5) hat der Server Ordner und Freigabe abgelehnt, zeigt der Mac nicht „geteilt", sondern
  dass das Meeting privat ist und welcher Ordner es nicht annimmt; (6) was seit dem Update unklar ist (`team.unclear()`), steht am Mac
  als eigene Liste: welches Meeting, was dieser Mac zeigte und wie es auf dem Server steht, für Ordner, Freigabe, Liste, Titel und Löschung;
  gelöschte Aufgaben stehen bei ihrem Meeting zusammen. Der Text sagt „noch nicht entschieden", nie „abgelehnt", und nennt beim Ordner,
  dass der alte bis dahin mitliest; (7) je Eintrag wählt die Person „so wie hier" oder „so wie auf dem Server"; danach ist er weg und nicht
  mehr gezählt, auch wenn es das Meeting hier nicht mehr gibt. Für eine Löschung ohne Meeting hier steht dabei, dass sie für alle gilt.
- Dazu gehört ein kleiner Anschluss im Abgleich, der einen Eintrag nach der Wahl sendet oder verwirft (Rolle Mac, Opus); heute liest
  `unclear()` nur.
- Test zuerst (heute rot): (1) bis (5) je App, (6) und (7) am Mac. Dazu die visuelle Prüfung nach Abschnitt 1, Regel 4.
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-03b-4b-2 Altdaten und von Hand gespeicherte Antworten, auch auf Postgres 16** · direkt danach, vor jeder Freigabe und vor 1-33
- Ziel: Die Regel ist an vollständigen Altdaten belegt, auf der Datenbank, die ausgeliefert wird.
- Vorgänger: 1-03b-4b-1, 1-03h.
- Fertig wenn: (1) die Altdaten aus 1-02 sind ergänzt und gebunden, siehe 14.1, und jede Quittung darin hat ein Soll für das
  eigene und ein anderes Team; (2) das ist auch auf Postgres 16 belegt, ohne dessen Port zu öffnen, samt Vergleich aller
  Zeilen davor und danach (14.5 N3); (3) ebenso die von Hand gespeicherten Formen aus 1-03b-3 (7), 1-03b-4a und 1-03b-4b-1
  [14.7 S4, A2]; (4) verbindlich [14.9 A1, R9]: Eine Kennung, die kein Text ist, wird abgelehnt. Im Test steht die Liste mit
  einer echten Kennung für Notiz, Meeting, Aufgabe, Zeiteintrag und Ordner, auch auf Postgres 16, und ohne die Prüfung im
  Code wird er rot; (5) verbindlich [14.9 A1, R1]: Eine eigene Notiz, gespeichert als Konfliktkopie, und umgekehrt wird
  abgelehnt, in allen drei Läufen.
- Test zuerst: Paul wiederholt die ergänzten Quittungen. Was schon gilt, bekommt seinen roten Beleg durch Fehlereinbauten.
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03b-4c Ausgelieferte Apps geprüft, Vertrag und Anleitung** · direkt danach, vor jeder Freigabe und vor 1-33
- Ziel: Beide Apps kommen mit der Antwort zurecht, und Vertrag und Anleitung sagen genau, was gilt.
- Vorgänger: 1-03b-4b-2.
- Fertig wenn: (1) beide ausgelieferten Apps nehmen
  genau diese Antwort an: Sie legen die Änderung beiseite, senden sie nicht noch einmal, und die übrigen Antworten des
  Stapels gelten; die Antwort selbst ändert am Gerät keinen Text, geprüft mit leerem Abruf danach. Mehr sagt dieser Punkt
  nicht zu: Einen Aufgabentext kann ein späterer Abruf ersetzen; das steht als Grenze im Vertrag, kein Test hält es fest,
  und 1-03c und 1-03d beheben es; (2) der Vertrag nennt keine Lücke zu 1-03b mehr, und `server/README.md` sagt dasselbe;
  beide sagen, was eine gespeicherte Antwort erfüllen muss [14.8 H3, SH2];
  (3) der Vertrag nennt bei Zeiteinträgen beide Grenzen [14.7 S2]: Die Ausnahme für ausgelieferte Macs bleibt, und die
  Wiederholung verrät damit, ob eine bekannte Kennung im eigenen Team ein Meeting ist, das das Konto nicht lesen darf oder
  das gelöscht ist; und ein Zeiteintrag, der nur eine Aufgabe nennt, kommt auch, wenn deren Meeting nicht lesbar ist.
  Regel 3 verweist auf die Ausnahme [14.7 H4].
- Test zuerst: Die App-Tests sind am echten Stand grün, ihr roter Beleg sind Fehlereinbauten.
- Rolle: Server (Opus), Tests in Mac-Kern und iPhone-Logik (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03c Mac: eigener Aufgabentext übersteht eine abgelehnte Änderung** · verbindlich, direkt nach 1-03b-4c, vor 1-04 und vor jeder Freigabe
- Ziel: Was die Person an diesem Mac in eine Aufgabe geschrieben hat und der Server nicht hat, verschwindet nie still.
- Heutiger Fehler, gemessen (Belege: 1-03, `fix1/00-probe-mac.txt`): Nach `no_access` zählt die beiseitegelegte Änderung nicht
  mehr als wartend; der nächste Abruf ersetzt den Text ohne Kopie. Nach `conflict` entsteht heute eine.
- Vorgänger: 1-03b-4c.
- Fertig wenn: (1) lehnt der Server eine Änderung an einer Aufgabe ab, gleich aus welchem Grund, und ersetzt oder löscht ein
  Abruf die Aufgabe danach, bleibt der eigene Text als Kopie sichtbar, an derselben Stelle wie heute bei `conflict`; (2) das
  gilt beim Abruf im selben Abgleich, bei einem späteren, nach einem Neustart der App, nach einem neuen `epoch`, beim
  Nachholen aus 1-08 mit neuerer Fassung und bei gelöschter Aufgabe; (3) je Änderung entsteht höchstens eine Kopie, auch wenn
  dieselbe Zeile mehrmals kommt, und keine, wenn der Server denselben Text hat oder nur die schon bekannte Fassung schickt;
  (4) nichts Fremdes wird neu behalten: Die Kopie enthält nur den Text, den die Person hier geschrieben hat, nie Zitat,
  Sprecher, Titel des Meetings oder den Text anderer. Hat sie nur etwas anderes geändert, etwa die Priorität, entsteht keine
  Kopie, obwohl die beiseitegelegte Änderung die ganze Aufgabe trägt. Ist bei Zeilen aus älteren Ständen nicht erkennbar,
  was eigen ist, entsteht keine, und der Vertrag nennt das; (5) die Kopie ist privat und geht nie an den Teamserver; (6) das
  Verhalten bei `conflict` bleibt; (7) die Grenze im Vertrag nennt danach nur noch ältere Stände.
- Vor dem Bau festzulegen [C7, SC3], gilt auch für 1-03d: Hat die Person den Text einer fremden Aufgabe geändert, enthält das
  Feld auch fremde Worte. Empfehlung: Kopie des ganzen Feldes, sonst gehen eigene Worte verloren; das Gerät hatte die fremden
  schon. Dann sagt (4) das so, statt „nie den Text anderer" zuzusagen. In jedem Fall verlässt die Kopie das Gerät nie, auch
  nicht über den privaten Abgleich, ein Backup oder einen Export, mit Markertest; (5) gilt entsprechend weiter.
- Test zuerst (heute rot): eigener Text, Antwort `forbidden` mit `no_access`, dann je ein Abruf aus (2). Gegenproben: nur die
  Priorität geändert, mit Markertext in Text, Zitat und Sprecher (Soll: kein Marker in einer neuen Zeile); gleiche Fassung.
- Rolle: Mac-Kern (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03d iPhone: eigener Aufgabentext übersteht eine abgelehnte Änderung** · verbindlich, direkt nach 1-03c, vor 1-04 und vor jeder Freigabe
- Ziel: Eine am iPhone angelegte Aufgabe, deren Text der Server nicht hat, verschwindet nie still.
- Heutiger Fehler, gemessen (Belege: 1-03, `fix1/00-probe-iphone.txt`): Nach einer Ablehnung ersetzt der nächste Abruf den Text,
  ein neuer `epoch` entfernt die Aufgabe ganz, und auch nach einem echten `conflict` bleibt keine Kopie.
- Vorgänger: 1-03b-4c.
- Fertig wenn: (1) wird das Anlegen abgelehnt oder mit `conflict` und anderem Text beantwortet, bleibt der eigene Text am
  iPhone lesbar; (2) bis (4) wie 1-03c, auch wenn das Meeting vom iPhone verschwindet; (5) der behaltene Text geht weder von
  selbst noch einmal an den Teamserver noch an den Mac; das Kopieren von Hand aus 1-03e ist kein solcher Versand; (6) er
  steht bis 1-03e in einer schon vorhandenen Ansicht, danach im Bereich „Nicht synchronisiert" (D-16). Braucht er schon
  vorher neue Oberfläche, ist sie der Anfang dieses Bereichs, als zweiter Commit der Oberflächen-Spur mit visueller
  Prüfung; (7) Trennen und Teamwechsel leeren wie
  heute; (8) die Grenze im Vertrag nennt danach nur noch ältere Stände.
- Nicht hier: der Haken an einer Aufgabe. Er ist kein Text; nach einer Ablehnung gilt der Stand des Servers.
- Test zuerst (heute rot): Aufgabe angelegt, Antwort `no_access`, dann je ein Abruf: im selben Abgleich, später, neuer `epoch`
  ohne diese Aufgabe, Nachholen mit neuerer Fassung, gelöscht; dazu `conflict`. Gegenproben wie 1-03c: gleicher Text, gleiche
  Fassung, und eine fremde Aufgabe, an der nur der Haken gesetzt wurde (Soll: nichts Neues behalten).
- Rolle: iPhone-Logik (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03e iPhone: Bereich „Nicht synchronisiert", auch für eigenen Text aus Notiz und Titel** · direkt nach 1-03d, nach D-16
- Ziel: Wer nur ein iPhone hat, findet den eigenen Text wieder, den der Server nicht übernommen hat, und kann ihn kopieren.
- Heutiger Stand [C10]: Das iPhone zeigt weder Konfliktkopien noch beiseitegelegte Änderungen, bei jedem `conflict`.
- Vorgänger: 1-03d.
- Fertig wenn: (1) der private Bereich „Nicht synchronisiert", nur auf diesem iPhone, zeigt eigene Notizen und Titel nach
  `conflict` und nach einer Ablehnung, dazu den in 1-03d behaltenen Aufgabentext; (2) nichts daraus wird von selbst
  gesendet, weder an den Teamserver noch an andere eigene Geräte; (3) er zeigt nur eigenen Text, nie den Abzug des Servers
  oder andere fremde Inhalte; (4) Trennen und Teamwechsel leeren ihn wie in 1-03d; (5) jeder Eintrag lässt sich kopieren,
  nur auf Antippen und nur mit dem eigenen Text. Die Kopie bleibt in der Zwischenablage dieses iPhones und geht nicht über
  die gemeinsame Zwischenablage an andere Geräte.
- Vor dem Bau festzulegen, wie C7 in 1-03c: Hat die Person den Titel eines fremden Meetings geändert, kann ihre Eingabe
  fremde Worte enthalten.
- Test zuerst: eigene Notiz, Antwort `conflict`, dann `no_access` (heute in keiner Ansicht); Markertext aus dem Abzug des
  Servers darf weder im Bereich noch in der Zwischenablage erscheinen.
- Rolle: iPhone-Logik (Opus), Ansicht: Oberfläche (Astra) · Umfang: ~300 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-04 Schreibeinheit mit Sperre je Team**
- Ziel: Schreiber eines Teams werden geordnet, damit kein Gerät Änderungen wegen der Reihenfolge von Commits verpasst.
- Fertig wenn: (1) auf Postgres 16 mit zwei Verbindungen überspringt kein Abruf eine Zeile; (2) läuft die Wartezeit ab,
  kommt „belegt" mit Wartehinweis, ohne Quittung, die Einheit ist ganz zurückgerollt; (3) kein Deadlock unter Last, Leser
  eines anderen Teams warten nicht mit; (4) Mac und iPhone wiederholen danach und legen nichts beiseite.
- Test zuerst: der Lückentest mit zwei Verbindungen (heute rot).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-05 Alle übrigen Schreiber und der Wächter**
- Ziel: Team-, Ordner-, Agenten- und Zuweisungswege schreiben in derselben Ordnung; erweiterter Zugriff kommt auch an.
- Fertig wenn: (1) wird ein Ordner freigegeben oder wiederhergestellt, erhalten alle neu Berechtigten seine Meetings beim
  nächsten Abruf [G3-11]; (2) Teamgründung und Nachholen laufen als benannte Systemeinheit [G3-12]; (3) ein Wächtertest
  führt jede schreibende Methode in genau einer Liste und scheitert bei einer neuen ohne Eintrag; (4) Wege für
  Aufnahme-Reservierung und Chat antworten nie „belegt".
- Test zuerst: „Ordner wird freigegeben, Team-Admin erhält dessen Meetings" (heute rot).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-06 Quittung in derselben Einheit** · verbindlich vor jeder Freigabe eines Servers mit 1-03b
- Ziel: Eine wiederholte Änderung wird nie doppelt und nie halb angewendet.
- Fertig wenn: (1) bricht etwas ab, gibt es weder Änderung noch Quittung; (2) kommt dieselbe Änderung zweimal zugleich,
  wendet eine an und die andere liest die Quittung, durch dieselbe Zugriffsprüfung wie in 1-03b, nicht an ihr vorbei;
  auch wenn sie gleichzeitig über zwei Teams kommt, in denen das Konto ist: Höchstens ein Team wendet an, und hat eines
  angewendet, gehört ihm die Quittung. Über das andere kommt `no_access`, und ein zweites Speichern ersetzt die erste
  Quittung nicht. Eine Ablehnung verbraucht die Kennung wie bisher. Gemessen über die Serverwege auf Postgres 16 mit zwei
  echten Verbindungen, ohne den Port der Datenbank zu öffnen;
  (3) die Größe der Quittungen ist gemessen, mit einem Transkript üblicher Länge: Die Altdaten haben je Transkript nur eine
  Zeile, und eine `conflict`-Quittung speichert den Tonverweis mit; (4) eine Wiederholung muss nach Art und Ziel zur
  gespeicherten Änderung passen, sonst kommt `rejected` mit `mutation_id_reused`, ohne Inhalt. Der Zugriff wird zuerst
  geprüft: Ohne heutigen Zugriff kommt `no_access`, ob die Wiederholung passt oder nicht, mit Test für beides. Der Inhalt wird nicht
  verglichen, weil der Mac unter derselben Kennung auch nur die Rücknahme schickt; nach `merged` darf das Ziel die
  `canonicalId` sein.
- Kein Test zu (2) verlangt für ein Konto ohne heutigen Zugriff gleichen Inhalt.
- Test zuerst: Abbruch zwischen Anwenden und Quittung (heute zwei getrennte Schritte). Dazu über zwei Teams die beiden
  gemessenen Fälle aus 1-03b-1: Ein neues Meeting, dessen Termin das eine Team schon hat, landet in beiden; und die Quittung
  gehört dem Team, das nur abgelehnt hat, obwohl das andere angewendet hat und danach `no_access` antwortet.
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-07 Schema mit Versionen**
- Ziel: Neue Tabellen dieser Etappe lassen sich einführen, ohne bestehende Installationen zu gefährden.
- Fertig wenn: (1) Versionstabelle und nummerierte Schritte; der heutige Stand ist Version 1 ohne Datenänderung;
  (2) ist die Datenbank neuer als der Code, startet der Server nicht und führt nichts aus; (3) ein gescheiterter Schritt
  hinterlässt nichts Halbes; (4) die Anleitung nennt im ersten Absatz, wann ein Backup noch eingespielt werden darf, und
  warum: Ein altes bringt auch beendete Sitzungen, Entfernte, Agentenzugänge und Zurückgenommenes wieder [SC6]; (5) Code und Datenbank
  gehören zusammen [14.11 A2, SC4]: Die Anleitung verbietet einen alten Server neben einem neuen und neuen Code mit
  `MB_MIGRATE_ON_START=false` vor dem Einspielen; (6) die Anleitung sagt, dass beim Zurückspielen nur der Daten die Belege früherer Freigaben fehlen: Erneut freigeben braucht dann das Ordnerrecht [14.11 H2].
- Test zuerst: „Server startet gegen eine neuere Datenbank" (Soll: Abbruch).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-08 Nachholen für alle Geräte**
- Ziel: Was Geräte durch die alte Lücke verpasst haben, kommt über den normalen Abruf nach.
- Vorgänger: 1-03c, 1-03d.
- Fertig wenn: (1) ein einmaliger Schritt schreibt je Team alle Zeilen neu ins Änderungsprotokoll; derselbe Lauf steht
  dem Betreiber als Befehl zur Verfügung; (2) eine Abrufseite ist nach Größe begrenzt, die zwei ausgelieferten App-Stände
  ziehen die größte Seite ohne Abbruch [G3-13]; (3) beiseitegelegte Änderungen an Ordner, Zeiteintrag und
  Aufgabe gehen dabei nicht verloren [G3-14]; für Aufgaben belegt das ein echter Lauf dieses Nachholens gegen Mac und
  iPhone auf dem Stand von 1-03c und 1-03d, mit eigenem Text nach `no_access`; (4) kein Gerät setzt etwas zurück; (5) die
  Anleitung sagt dem Betreiber, dass zuerst die Apps aktualisiert werden: Ältere Stände ersetzen solche Aufgabentexte weiter.
- Test zuerst: Upgrade auf den Altdaten: Das Gerät hinter der Lücke erhält die fehlende Zeile.
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

### Konten

**1-09 Abmelden beendet Sitzung und Aufgabenstrom (Server)**
- Ziel: Ein abgemeldetes Gerät erfährt nichts mehr.
- Fertig wenn: (1) nach dem Abmelden antwortet derselbe Zugang auf einen geschützten Abruf mit „nicht angemeldet";
  (2) jeder offene Ereignisstrom dieser Sitzung endet spätestens beim nächsten Lebenszeichen, mit und ohne Chat; ein
  danach erzeugtes Ereignis, etwa eine Aufgabe samt Text, erreicht das Gerät nicht; (3) andere Geräte und Agentenzugänge
  des Kontos bleiben, und der Vertrag sagt das.
- Test zuerst: „Abgemeldetes Gerät erhält danach eine neue Aufgabe" (heute rot).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-10 Mac: „Trennen" meldet am Server ab**
- Ziel: Trennen heißt auch am Server getrennt.
- Fertig wenn: (1) die App meldet ab und zählt das erst als erledigt, wenn der Server den alten Zugang danach ablehnt;
  (2) lokal wird in jedem Fall getrennt; (3) ist der Server nicht erreichbar, sieht die Person den Hinweis „am Server noch
  nicht abgemeldet" und die App holt es beim nächsten Kontakt nach; (4) bis dahin liegt der alte Zugang nur im
  Schlüsselbund, dient nur noch dem Abmelden und wird nach der Ablehnung gelöscht, mit Test [SC4].
- Test zuerst: gegen den echten Servercode: „Nach Trennen gilt der alte Zugang weiter".
- Rolle: Mac-Kern (Opus), Hinweis: Oberfläche (Astra) · Umfang: ~250 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-11 iPhone: „Trennen" meldet am Server ab**
- Ziel und Fertig wenn: wie 1-10, für das iPhone; dazu: wartende Änderungen werden vorher gesendet oder ausdrücklich
  als verloren gezeigt, nie still verworfen.
- Test zuerst: gegen den echten Servercode, wie 1-10.
- Rolle: iPhone-Logik (Opus), Hinweis: Oberfläche (Astra) · Umfang: ~250 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-12 Beitrittsregel: bestehende Mitgliedschaften bleiben, neue nur bestätigt**
- Ziel: Niemand kommt mit einer unbestätigten Adresse neu in ein Team, und niemand verliert, was er hat.
- Fertig wenn: (1) eine neue Mitgliedschaft entsteht nur für ein Konto mit bestätigter Adresse, auf jedem Weg:
  Hinzufügen, stille Aufnahme über einen Ordner, Wiedereintritt, weiteres Team, Teamgründung; durchgesetzt in der
  Datenbank; (2) Lesen, Anmelden und Rollenwechsel eines unbestätigten Bestandsmitglieds gehen weiter, als Dauertest;
  (3) die Ablehnung nennt, wessen Adresse fehlt, und nur Wege, die wirklich offen sind; (4) entfernt dieser Teil
  Teilnehmerzeilen (14.1), gilt das auch für gespeicherte Antworten: Test in der Liste der Verluste aus 1-03b-2 [C8];
  (5) wer aus dem Team entfernt wird, verliert dort jede Ordnermitgliedschaft, auch in Ordnern, die der entfernende Admin
  nicht sieht, und bekommt sie mit der Wiederaufnahme nicht von selbst zurück [14.7 S3]. Test in beiden Speicherarten, auch
  über gespeicherte Antworten, zuerst rot; ein Schritt räumt bestehende Zeilen auf. Vorher festzulegen: was mit dem eigenen,
  nicht freigegebenen Ordner geschieht; heute antworten die Speicherarten darauf verschieden.
- Test zuerst: „Unbestätigtes Konto wird neu ins Team aufgenommen" (Soll: abgelehnt, heute angenommen).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-13 Letzter Admin bleibt, Betreiber sieht Unbestätigte**
- Ziel: Kein Team und kein Ordner verliert seinen letzten Admin, und der Betreiber kennt die offenen Bestätigungen.
- Fertig wenn: (1) Herabstufen und Entfernen des letzten Admins werden abgelehnt, für Team und Ordner, auf jedem Weg;
  (2) Prüfen und Ändern liegen in einer Einheit: zwei gleichzeitige Versuche lassen einen Admin übrig; (3) eine lesende
  Abfrage für den Betreiber listet unbestätigte Mitglieder je Team.
- Test zuerst: „Zwei Admins stufen einander gleichzeitig herab" (Soll: einer bleibt Admin).
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-14 Sicherer Bestätigungsweg (Server)** · nach D-1
- Ziel: Bestätigen ohne überraschenden Verlust und ohne Zugang für Fremde.
- Fertig wenn: (1) kein Weg bestätigt ein Konto und lässt dabei ein Passwort oder eine Verknüpfung stehen, die jemand
  anderes gesetzt haben kann; (2) der Link setzt Passwort, Anbieter-Verknüpfungen und Geräteanmeldungen erst zurück, wenn
  die Person die Warnung gelesen und ausdrücklich zugestimmt hat; das bloße Öffnen ändert nichts; (3) verlustfreie
  Alternative: Die Person verknüpft Google aus der angemeldeten Sitzung; das bestätigt nur, wenn Google genau diese Adresse
  als bestätigt meldet; ein Wechsel des Browsers unterwegs endet in einer klaren Meldung; (4) Teams und Rollen bleiben auf
  jedem Weg; (5) der Schutz gegen vorab fremd angelegte Konten bleibt eingeschaltet, als Wächtertest; (6) weder Anmeldung
  noch Zurücksetzen gibt Zugriff auf Schlüssel für Privates oder gibt ein Gerät frei (1-30), und keines von beiden nimmt
  einem Gerät seine Schlüssel (1-25); (7) die Warnung nennt auch die Agentenzugänge, die nach 1-16 enden.
- Voraussetzung: (1) und (3) vertragen sich nur, solange an einem unbestätigten Passwortkonto keine Sitzung ohne dessen
  Passwort entsteht. Das sichert 1-14b; (3) wird erst mit 1-14b eingeschaltet.
- Test zuerst: die Fälle der Vorabprüfung als bleibende Tests; rot ist „Link ohne bestätigte Ansage nimmt das Passwort".
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-14b Verlustfreier Weg: Voraussetzung, Anzeige, Zustimmung (Server)** · nach D-1, vorläufig nach D-13
- Ziel: Die Bestätigung ohne Verlust trägt nur, wer das Passwort des Kontos kennt, und niemand stimmt für die Person zu.
- Fertig wenn: (1) ein Wächtertest führt jeden Weg, auf dem eine Sitzung entsteht, in genau einer Liste, mit seinem
  Verhalten an einem unbestätigten Passwortkonto: nur mit dessen Passwort oder Ablehnung; ein neuer Weg ohne Eintrag
  scheitert; (2) meldet Google eine andere oder eine unbestätigte Adresse, wird weder verknüpft noch bestätigt, und die
  Meldung sagt das; (3) vor der Bestätigung liefert der Server die anderen Sitzungen, die vorhandenen Verknüpfungen und
  die Agentenzugänge, je mit dem, was daraus wird; Sitzungen und Verknüpfungen bleiben und lassen sich einzeln beenden,
  auch danach; (4) hat der Server keinen Mailversand, liegt der Link beim Betreiber: Dann genügt er allein nie. Zugestimmt
  wird nur in einer Sitzung dieses Kontos, die mit dessen Passwort entstand; ohne sie ändert der Link nichts und meldet
  niemanden an; (5) das Prüfprotokoll hält fest, auf welchem Weg zugestimmt wurde, ohne Link und ohne Geheimnis.
- Grenze, die die Anleitung nennt: Wer den Server betreibt, kann dessen Datenbank ändern und sich als jedes Konto anmelden.
  Das verhindert kein Ablauf; Privates schützt davor D-2. Wer sein Passwort vergessen hat und weder bestätigt ist noch
  einen Mailversand hat, kommt auf diesem Weg nicht hinein.
- Test zuerst: „Betreiber öffnet den Link aus dem Protokoll und stimmt zu" (Soll: nichts geändert, keine Sitzung).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-15 Gehosteter Betrieb: kein Link und kein Konto für unbekannte Adressen**
- Ziel: Im gehosteten Betrieb kann niemand über den Anmeldelink Konten anlegen oder erfragen.
- Fertig wenn: (1) für eine unbekannte Adresse entsteht weder Link noch Konto; (2) die Antwort ist für bekannte und
  unbekannte Adressen gleich; (3) bestehende Konten, die sich nur über den Link anmelden, kommen weiter hinein;
  (4) der eigene Server eines Kunden verhält sich unverändert.
- Test zuerst: „Gehostet, unbekannte Adresse erhält einen Link" (Soll: nein, heute ja).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-16 Agentenzugänge enden mit der ersten Bestätigung**
- Ziel: Ein Zugang für Agenten, der vor der Bestätigung entstand, überlebt sie nicht.
- Fertig wenn: (1) solche Zugänge werden bei der ersten Bestätigung des Kontos ungültig, auf beiden Wegen aus 1-14, auch
  auf dem verlustfreien, und die Person liest das vorher; ihre offenen Ströme enden sofort; (2) Zugänge, die danach
  entstehen, bleiben; (3) eine spätere erneute Bestätigung widerruft nichts; (4) der Vorgang steht im Prüfprotokoll des
  Servers.
- Test zuerst: „Zugang von vor der Bestätigung gilt danach weiter" (Soll: abgelehnt, heute gültig).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-17 Mailversand hinter einer Schnittstelle**
- Ziel: Bestätigung und Anmeldelink kommen per Mail.
- Fertig wenn: (1) beide Mails laufen lokal gegen den Auffangdienst; (2) der gehostete Betrieb startet nicht ohne
  Mailversand und schreibt nie einen Link ins Protokoll; (3) ein eigener Server ohne Mailversand behält den Link im
  Protokoll des Betreibers; an einem unbestätigten Passwortkonto bewirkt dieser Link allein nichts (1-14b); (4) Links
  gelten kurz und einmal.
- Test zuerst: „Gehostet ohne Mailversand startet" (Soll: Abbruch mit Nennung der fehlenden Einstellung).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-18 Passwort zurücksetzen per Mail**
- Ziel: Wer sein Passwort vergessen hat, setzt es über seine bestätigte Adresse neu.
- Fertig wenn: (1) keine Antwort verrät, ob es ein Konto gibt; (2) der Link gilt kurz und einmal; (3) vor dem
  Zurücksetzen steht da, was endet (altes Passwort, alle Geräteanmeldungen) und was bleibt (Anbieter-Verknüpfungen,
  Agentenzugänge, Teams, Rollen, Schlüssel für Privates auf den eigenen Geräten); ohne ausdrückliches Ja geschieht
  nichts; (4) danach enden wirklich alle Sitzungen des Kontos, Verknüpfungen, Teams und Rollen sind unverändert; (5)
  ohne Mailversand gibt es den Weg nicht, und die Seite sagt das; (6) für eine unbestätigte Adresse führt nur die Mail,
  nicht die Antwort der Seite, zum Weg aus 1-14; (7) die Seite sagt, dass ein neues Passwort private Inhalte nicht
  wiederherstellt; dafür braucht es ein freigegebenes Gerät oder die Maildatei (1-42); (8) der Reset löscht keinen
  Schlüssel: Geräteliste, Hüllen und Wiederherstellungskopie sind danach unverändert, und ein freigegebenes Gerät
  braucht nach neuer Anmeldung keinen neuen Code (1-34b, 1-35b).
- Test zuerst: „Antwort unterscheidet bekannte und unbekannte Adresse" (Soll: gleich).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-19 Anmeldecodes überleben einen Neustart**
- Ziel: Die Anmeldung der Apps hängt nicht am Arbeitsspeicher eines Prozesses.
- Fertig wenn: (1) Codes liegen in der Datenbank, gelten kurz und genau einmal; (2) ein Neustart zwischen Start und
  Abschluss der Anmeldung bricht sie nicht ab; (3) ein zweites Einlösen wird abgelehnt.
- Test zuerst: „Code zweimal einlösen" und „Neustart dazwischen".
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-20 Google-Anmeldung**
- Ziel: Anmelden und neues Konto über Google, auf Mac und iPhone.
- Fertig wenn: (1) ein neues Konto über Google gilt nur dann als bestätigt, wenn Google die Adresse als bestätigt
  meldet; (2) trifft die Anmeldung auf ein unbestätigtes Passwortkonto, wird sie abgelehnt und die Meldung nennt den Weg
  aus 1-14; (3) ohne eingetragene Google-Einstellungen zeigt keine App den Knopf; (4) Tests laufen gegen einen
  nachgebildeten Anbieter; der Lauf gegen Google selbst ist als eigener Punkt offen (D-3).
- Test zuerst: „Google meldet unbestätigt, Konto wird bestätigt angelegt" (Soll: unbestätigt).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-21 Apple-Anmeldung** · optional
- Ziel: Anmelden über Apple, einschaltbar über Einstellungen des Servers.
- Fertig wenn: dieselben Punkte wie 1-20, gegen einen nachgebildeten Anbieter; ohne Einstellungen unsichtbar.
- Test zuerst: wie 1-20.
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: optional · Commit: –

**1-22 Anmeldung am Mac**
- Ziel: Ein Startbild mit „Mit E-Mail fortfahren", „Mit Google fortfahren", „Ohne Konto nutzen"; „Eigener Server" unter
  „Erweitert".
- Fertig wenn: (1) jeder Zustand ist gestaltet: Link gesendet, Adresse unbestätigt, abgelehnt, offline; (2) ohne
  eingetragene Cloud-Adresse erscheint keine Cloud-Anmeldung; (3) Tastatur und Bildschirmleser kommen durch.
- Test zuerst: Ablauftest „ohne Cloud-Adresse kein Cloud-Knopf".
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-23 Anmeldung am iPhone**
- Ziel und Fertig wenn: wie 1-22, für das iPhone, hell und dunkel.
- Test zuerst: Ablauftest im Simulator ohne sichtbares Fenster.
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-24 Kontoseite mit den Bestätigungswegen** · nach D-1
- Ziel: Die Person sieht, ob ihre Adresse bestätigt ist, und wählt einen Weg in Kenntnis der Folge.
- Fertig wenn: (1) jeder Weg aus 1-14 nennt vor dem Start, was bleibt und was endet: Passwort, Anbieter-Verknüpfungen,
  Geräteanmeldungen und, auf beiden Wegen, Agentenzugänge; (2) das Zurücksetzen verlangt ein ausdrückliches Ja, nichts
  ist vorausgewählt; (3) die verlustfreie Alternative „Google verknüpfen" steht daneben, wo Google eingerichtet ist; (4)
  Desktop-Breite und 375 px; (5) vor „Google verknüpfen" stehen die anderen Sitzungen und vorhandenen Verknüpfungen da,
  als „bleibt", einzeln beendbar, nichts vorausgewählt; (6) ohne Mailversand sagt die Seite, dass der Betreiber den Link
  weitergibt, dass nur die angemeldete Person zustimmt und dass sie ihm ihr Passwort nicht geben soll.
- Test zuerst: Ablauftest „Zurücksetzen ohne ausdrückliches Ja" (Soll: nichts geändert).
- Rolle: Oberfläche (Astra) · Umfang: ~300 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

### Abgleich zwischen eigenen Geräten, Ende-zu-Ende verschlüsselt

Heute gleicht der Server nur geteilte Team-Inhalte ab; private Meetings verlassen den Mac nicht, und Einstellungen kennt
der Abgleich gar nicht. Die Kopplung zwischen Mac und iPhone im lokalen Netz bleibt unverändert; sie ersetzt keine
Gerätefreigabe aus 1-36. Die Teile ab 1-25 sind am 2027-01-01 nach D-2 neu geschnitten und neu nummeriert; die Nummern
1-25 bis 1-37 der ersten Fassung (`a70c7344`) gelten nicht mehr. Teile mit Buchstaben (1-14b, 1-33b und weitere) kamen nach
dem ersten Plan-Review dazu; sie stehen an der Stelle, an der sie gebaut werden.

#### Schutzmodell (D-2, gilt für 1-25 bis 1-60b)

**In einem Satz:** Was privat ist, wird auf dem eigenen Gerät verschlüsselt und nur auf eigenen, freigegebenen Geräten
wieder lesbar; der Server bewahrt Pakete auf, die er nicht öffnen kann.

*Gegen wen es schützt:*

| Wer | Was er kann | Was er nicht kann |
|---|---|---|
| Serverbetreiber, auch mit Datenbank, Backups, Protokollen und der Möglichkeit, sich als jedes Konto anzumelden | Pakete zurückhalten oder löschen; die unten genannten Metadaten sehen | private Inhalte lesen, unbemerkt ändern, ein eigenes Gerät unterschieben, einen Schlüssel neu ausstellen |
| Wer nur das Konto übernimmt (Passwort, Link, Anbieter, Reset) | sich anmelden; die Wiederherstellungskopie laden, die ohne Maildatei zu bleibt; einen Neubeginn auslösen, der die Pakete am Server verwirft, während freigegebene Geräte ihren Stand behalten | private Inhalte lesen: Anmeldung und Reset geben nie einen Schlüssel heraus |
| Wer auf das Postfach mit der Wiederherstellungsdatei zugreifen kann | mit einer Anmeldung am Konto **alles Private wiederherstellen**; vom Auftraggeber ausdrücklich akzeptiert | dabei unbemerkt bleiben, solange noch ein freigegebenes Gerät online geht |
| Mailanbieter oder Organisation mit Zugriff auf dieses Postfach | dasselbe wie die Zeile darüber | – |
| Widerrufenes oder verlorenes Gerät | behalten, was es schon hatte | Neues lesen, sobald Widerruf und Schlüsselwechsel fertig sind |
| Wer ein freigegebenes Gerät entsperrt in der Hand hat | alles Private darauf lesen, andere Geräte widerrufen, den Schlüssel wechseln und damit die ursprüngliche Maildatei ungültig machen | auf den übrigen Geräten löschen, was dort lokal liegt; unbemerkt bleiben, sobald eines davon online geht |

Betreibt dieselbe Stelle Server und Postfach, ist der Schutz vor ihr dahin. Deshalb muss das Postfach vom Serverbetreiber
unabhängig sein. Technisch beweisen lässt sich das nicht: Die App fragt nach der Adresse, an die die Person senden will,
prüft sie nur auf dem Gerät und lehnt eine Adresse unter dem Namen des Servers ab; sonst verlangt sie eine ausdrückliche
Bestätigung. Ob die Person wirklich dorthin sendet, sieht die App nicht. Die genaue Regel steht in 1-25. Auch wer den
Server selbst betreibt, nimmt ein Postfach, das weder auf diesem Server liegt noch an dessen Mailversand hängt; betreibt
eine Firma Server und Postfach, ist das ein privates.

*Schlüssel.* Nur Funktionen von libsodium, das in Mac- und iPhone-App schon steckt (beide Stand 1.0.22); keine neue
Bibliothek, kein selbst gebautes Verfahren. Passwort und Anmeldung gehen in keinen Schlüssel ein.

| Schlüssel | Entsteht | Liegt offen | Liegt verschlüsselt |
|---|---|---|---|
| Geräteschlüssel (je ein Paar zum Empfangen und Unterschreiben) | zufällig auf jedem Gerät | geheimer Teil nur in der Ablage dieses Geräts | nirgends; der Server kennt die öffentlichen Teile |
| Hauptschlüssel, je Konto und Server, mit Versionsnummer | zufällig auf dem ersten Gerät, neu bei jedem Wechsel | nur auf freigegebenen Geräten | am Server: je freigegebenem Gerät eine Hülle, dazu eine Wiederherstellungskopie |
| Inhaltsschlüssel, je Eintrag | zufällig; neu bei der ersten Änderung nach einem Schlüsselwechsel | nur auf freigegebenen Geräten | am Server, mit dem Hauptschlüssel verpackt |
| Wiederherstellungsgeheimnis, 256 Bit, je Version des Hauptschlüssels | zufällig und unabhängig von allem anderen, in der nativen App | nur in der Maildatei der Person; die App vergisst es nach der Prüfung | nirgends, auch nicht am Server |

Was ein Gerät an Schlüsseln behält, liegt in der Schlüsselablage des Systems, an das Gerät gebunden, ohne Abgleich in
eine Cloud und nicht im Backup der App. Woran „an das Gerät gebunden" gemessen wird und ob die Ablage, die die Mac-App
heute nutzt, dafür genügt, beantwortet die Probe 1-27. Kann ein Mac das nicht (die App ist ohne feste Signatur gebaut
und nutzt heute eine Schlüsseldatei im Profil, oder es gibt keine Schlüsselablage), lässt sich der private Abgleich dort
nicht einschalten, und die App sagt warum. Einen schwächeren Ersatz gibt es nicht. Windows, Linux und Web-App bekommen
den Schalter nicht.

*Neues Gerät.* Angemeldet ist nicht freigegeben. Das neue Gerät zeigt einen einmaligen, zufälligen Code (128 Bit, zehn
Minuten gültig); die Person scannt ihn mit einem freigegebenen Gerät oder tippt ihn dort ein. Der Code geht nie an den
Server. Mit ihm prüfen beide Geräte die öffentlichen Schlüssel und die Übergabe des Hauptschlüssels gegenseitig; ein vom
Server untergeschobenes Gerät und ein untergeschobener Hauptschlüssel fallen auf. Die Geräteliste ist unterschrieben und
nummeriert, eine ältere Liste wird abgelehnt.

*Abmelden und Schlüssel.* Nur die Person selbst entfernt Schlüssel von einem Gerät, mit „Trennen" und nach Warnung. Endet
eine Sitzung aus einem anderen Grund (Passwortreset, Zurücksetzen bei der Bestätigung, Sperre, Beenden durch einen Admin,
Ablauf, eine fremde oder gefälschte Antwort), bleiben Schlüssel, Geräteliste, Hüllen und Wiederherstellungskopie
unverändert; die Schlüssel sind auf dem Gerät nur gesperrt: Es gleicht nicht ab, gibt nichts frei und widerruft nichts.
Meldet sich dieselbe Person am selben Server neu an, weist sich das Gerät mit seinem Geräteschlüssel aus und macht ohne
neuen Code weiter. Für ein anderes Konto öffnen sich die Schlüssel nie. Ausgenommen ist ein Gerät, das auf der gültigen,
unterschriebenen Geräteliste nicht mehr steht, weil es widerrufen wurde oder eine Wiederherstellung oder ein Neubeginn es
abgelöst hat: Es macht auch nach neuer Anmeldung nicht weiter und braucht eine neue Freigabe mit Code.

*Widerruf und Schlüsselwechsel.* Ein freigegebenes Gerät widerruft ein anderes: Dessen Anmeldung und Abruf enden sofort,
dann entstehen neuer Hauptschlüssel, neue Hüllen, neues Wiederherstellungsgeheimnis und neue Maildatei. Bis die neue Datei
geprüft ist, ruht der private Abgleich auf allen Geräten; Änderungen warten lokal. Die alte Wiederherstellungskopie wird
am Server gelöscht, die alte Maildatei öffnet die neue nicht. Einträge von vor dem Wechsel bleiben für jedes freigegebene
Gerät lesbar, auch für später freigegebene und für die Wiederherstellung mit der neuen Datei. Solange der Abgleich ruht,
gibt es keine gültige Maildatei: Gehen in dieser Zeit alle Geräte verloren, ist das Private am Server verloren.

*Wiederherstellung per E-Mail, wenn alle Geräte weg sind.*
1. Beim Einrichten erzeugt die native App das Geheimnis auf dem Gerät. Nur damit entsteht eine authentifiziert
   verschlüsselte Kopie des Hauptschlüssels, gebunden an Konto, Server und Schlüsselversion; nur sie geht an den Server.
2. Die App übergibt eine Wiederherstellungsdatei als Anhang an das Mailprogramm des Geräts. Die Person sendet sie aus
   ihrem eigenen, vom Serverbetreiber unabhängigen Mailkonto an sich selbst. Datei und Geheimnis gehen nie über den
   Meeting-Buddy-Server, dessen Mailversand, eine Internetadresse oder deren Parameter (auch kein `mailto:`), die Web-App,
   Telemetrie oder Protokolle.
3. Die Person öffnet die Datei aus der empfangenen Mail in der App. Erst wenn die App damit die Kopie vom Server lokal
   entschlüsselt hat und das Ergebnis stimmt, wird der Abgleich eingeschaltet. Vorher verlässt nichts Privates das Gerät.
4. Nach dem Verlust aller Geräte: native App, anmelden, die ursprüngliche Maildatei öffnen, lokal entschlüsseln. Danach
   wechselt der Schlüssel, alle früheren Geräte sind widerrufen, und eine neue Datei wird verschickt und geprüft.

Es gibt keinen zusätzlichen Offline-Code zum Aufbewahren. Ein Passwortreset stellt nichts wieder her, und niemand, auch
nicht der Betreiber, kann Datei oder Link neu ausstellen. **Ohne Datei und ohne freigegebenes Gerät ist Privates auf dem
Server endgültig verloren.** Dann bleibt nur ein Neubeginn mit leerem privatem Abgleich, nach einer klaren Ansage.

*Was der Server trotzdem sieht:* Konto, Zahl der Geräte, Schlüsselversion, zufällige Kennungen und Änderungszähler der
Einträge, ihre auf Stufen aufgefüllte Größe, Zeitpunkt und Netzadresse der Übertragung; bei einem zurückgenommenen
Meeting, dass es einmal geteilt war (Kennung, Team, Besitz, Zähler, Zeitpunkte der Änderung); bei Zeiteinträgen, wann
und wie lange, also auch, dass zu dieser Zeit ein privates Meeting lief; und bis D-15 entschieden ist, die
Kalenderkennung eines Termins, solange er aufgenommen wird. *Was er nicht sieht:* Art des verschlüsselten Eintrags,
Titel, Termin, Teilnehmende, Kalenderkennung, Ordner, Gerätenamen, Namen und Werte von Einstellungen.

*Kein Klartext auf Nebenwegen.* Suchindex, Vorschau und Zusammenfassung von Privatem entstehen nur auf dem Gerät. Der
private Abgleich schickt nichts an einen KI-Dienst, Webhook oder automatischen Export, und der Server kann nichts davon
durchsuchen, zusammenfassen oder in Mails und Ereignissen nennen. Server-Backups enthalten von nie
Geteiltem nur verschlüsselte Pakete.
Ruft die Person selbst einen fremden KI-Anbieter auf oder exportiert ein Backup, verlässt dieser Inhalt den Schutz; die
App sagt das an dieser Stelle.

*Teilen.* Nichts Privates wird von selbst geteilt, auch nicht über Kalendereinladung, Ordner oder Teamwechsel. Teilen ist
eine eigene Handlung mit dem Hinweis, dass der Teamserver den Inhalt dann lesen kann. Der Team-Abgleich selbst bleibt für
den Betreiber lesbar, samt der eigenen Notizen an einem geteilten Meeting und der Zeiteinträge dazu; die App
behauptet dort nichts anderes. Zeiteinträge privater Meetings gehen ohne Titel, Notiz und Bezug zum Meeting an den Server
(laut Code heute mit, Teil 1-33c). Was die Person selbst als Namen eines freien Zeiteintrags eintippt, bleibt lesbar.

*Zurücknehmen.* Nimmt die Person eine Freigabe zurück, leert der Server alles, was an diesem Meeting hängt: Text,
Teilnehmende, Termin, Kalenderkennung, Aufgaben, Zeitachse, Konfliktkopien, Quittungen und die Tondateien selbst.
Beiträge anderer folgen D-14. Zurücknehmen macht nicht ungelesen: Der Betreiber konnte den Inhalt lesen, und Kopien auf
Geräten anderer, geladene Tondateien, Exporte und Backups bleiben. Die App sagt das vor der Rücknahme.

*Grenzen, die bleiben:*
- Ein Gerät, das schon gelesen hat, behält das Gelesene; ein Widerruf löscht nicht aus der Ferne.
- Alte Maildatei und altes Server-Backup zusammen öffnen den Stand bis zu ihrem Schlüsselwechsel. Die App bittet deshalb,
  die alte Mail zu löschen, auch aus „Gesendet" und Papierkorb.
- Hält der Server Neues zurück, merkt es ein Gerät erst an einer Lücke oder am Vergleich mit einem anderen Gerät. Nach dem
  Verlust aller Geräte fehlt dieser Vergleich; ein älterer, in sich stimmiger Stand ist dann nicht erkennbar.
- Gelöschtes kann im Speicher der Datenbank (alte Zeilenstände, Schreibprotokoll), in einem Tonspeicher mit Versionen und
  in Server-Backups liegen, bis es dort überschrieben oder abgelaufen ist. Ein Datenbankabzug ohne Fund belegt das nicht.
- Kopien auf Geräten anderer löscht niemand aus der Ferne. Ältere Apps zeigen sie weiter als geteilt.
- Ein entsperrt gestohlenes, freigegebenes Gerät kann die übrigen aussperren. Dann helfen nur deren lokaler Stand, ein neues
  Passwort und ein Neubeginn.
- Wer die App selbst austauscht, liest mit. Deshalb 1-54; der allgemeine Update-Weg bleibt zurückgestellt (Abschnitt 11).
- Auf dem Gerät liegen Meetings wie heute in der Datenbank der App, geschützt durch Gerätesperre und Plattenverschlüsselung.

#### Verträge und Probe

**1-27 Probe: Mailanhang, Rückweg und Schlüsselablage** · zuerst in diesem Block · wartet auf D-11
- Ziel: Vor dem Bau ist mit signierten Builds und einer wirklich empfangenen Mail belegt, dass der Weg aus D-2 auf Mac und
  iPhone trägt.
- Fertig wenn: je Frage Ja, Nein oder „nicht gelaufen" mit Beleg, in einer Wegwerf-Kopie mit erfundener Datei: (1) Übergibt
  die App auf Mac und iPhone eine Datei als echten Anhang an das Mailprogramm, ohne Adresszeile und ohne Parameter? (2) Was
  erfährt die App über das Senden, und was nicht? (3) Lässt sich der Anhang aus der empfangenen Mail in der App öffnen, auf
  dem iPhone auch nur über die Dateiauswahl, also ohne Projektdateien? Welche Projektdateien bräuchte das direkte Öffnen?
  (4) Welche Mac-Builds haben eine Schlüsselablage nach dem Schutzmodell, und liest ein zweiter, neuerer Build derselben
  Signatur den Eintrag ohne Nachfrage? (5) Ist der Eintrag an das Gerät gebunden? Maßstab: Er fehlt oder bleibt zu, wenn
  das Profil der App auf einem anderen Mac liegt, und ebenso nach einem Umzug aus einer Systemsicherung oder einem
  iPhone-Backup auf ein anderes Gerät. Genügt dafür die heute genutzte Ablage, oder braucht es eine Berechtigungsdatei
  (dann D-8)? (6) Trägt jeder Build genau die Identität, die der Auftraggeber für D-11 genannt hat, und keine
  voreingestellte? Der Bericht nennt nur Ja oder Nein, keine Kennung.
- Folge: Ein Nein oder „nicht gelaufen" bei (1), (3), (4), (5) oder (6) hält die Teile ab 1-34 an und geht an den
  Auftraggeber; keine Umgehung. 1-25, 1-26 und, nach deren GO, 1-28 bis 1-33c warten nicht auf die Probe; 1-25 nimmt die
  Ergebnisse auf.
- Prüfung statt Test: der Probenbericht, von einem frischen Lauf gegengelesen. Ein Simulator oder ein nachgebildetes
  Mailprogramm beantwortet keine dieser Fragen mit Ja.
- Braucht vom Auftraggeber: die Zustimmung nach D-11 für Mac und, getrennt, iPhone; einmal die erfundene Datei aus dem
  eigenen Postfach an sich selbst senden und öffnen, auf beiden Geräten; für (5) ein zweites Gerät. Kein Agent sendet eine
  echte E-Mail.
- Rolle: Mac-Kern und iPhone-Logik (Opus) · Umfang: kein Produktcode · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**1-25 Vertrag: Schlüssel, Geräte und Wiederherstellung**
- Ziel: Das Schutzmodell steht unter `docs/contracts/` so genau, dass Mac, iPhone und Server unabhängig dasselbe bauen.
- Fertig wenn: (1) je Schlüssel: Länge, Funktion von libsodium, Ort, Lebensdauer, wer ihn löscht; (2) Format und
  gebundene Angaben (Konto, Server, Art, Kennung, Zähler, Schlüsselversion) für Eintrag, Hülle, Geräteliste,
  Wiederherstellungskopie und Maildatei; (3) Ablauf von Einrichtung, Freigabe, Widerruf, Wechsel, Wiederherstellung und
  Neubeginn, je Schritt mit dem Verhalten bei Abbruch und bei zwei Geräten zugleich; (4) ein Gerät weist sich beim
  Schreiben mit seinem Geräteschlüssel aus, nicht nur mit der Anmeldung; (5) das Bedrohungsmodell und jede Grenze von
  oben stehen darin; (6) Liste aller Metadaten, die der Server sieht, als abschließende Liste; (7) Tabelle aller Gründe,
  aus denen eine Sitzung endet, je mit der Folge für die Schlüssel: nur „Trennen" löscht, jeder andere Grund sperrt, und
  ein Grund ohne Zeile gilt als Sperren; eigene Zeile für widerrufene und abgelöste Geräte: gesperrt, kein Fortsetzen,
  nur neue Freigabe mit Code, erkannt allein an der unterschriebenen Geräteliste; (8) „Trennen" nimmt das Gerät mit
  einer eigenen Unterschrift aus der Geräteliste, ohne Schlüsselwechsel und ohne neue Mail; wer dem Gerät nicht traut,
  widerruft es stattdessen; (9) „Fortsetzen nach Anhalten" je Ursache: Neubeginn an anderer Stelle (1-31),
  Wiederherstellung an anderer Stelle (1-42), altes Backup am Server (1-44), je mit dem Weg zurück, dem nötigen Ja und
  dem Verbleib wartender Änderungen; (10) wie nach einem Wechsel jeder ältere Eintrag mit dem neuen Hauptschlüssel
  lesbar bleibt, auch bei einem Abbruch; (11) die Postfachregel: verglichen wird der Name hinter dem @ der Adresse, die
  die Person in der App eintippt, mit dem Namen des Servers; gleich, über- oder untergeordnet heißt Ablehnung; hat der
  Server nur eine IP-Adresse oder einen Tailscale- oder lokalen Namen, sagt die App, dass sie nicht vergleichen kann,
  und verlangt die Bestätigung; die Adresse geht nicht an den Server; (12) die Antworten der Probe 1-27 sind
  eingearbeitet; solange sie fehlen, steht die Schlüsselablage hier als offen, und 1-34 und 1-35 beginnen nicht.
- Prüfung statt Test: Je Zeile der Tabelle „Gegen wen es schützt" spielt ein frischer Lauf den Angriff auf dem Papier durch.
  Vor dem GO beider Reviews von 1-25 und 1-26 beginnt kein Teil ab 1-28.
- Rolle: Server (Opus) · Umfang: nur Vertragstext · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-26 Vertrag: Inhalte, Konflikte, Löschen**
- Ziel: Was abgeglichen wird und was bei Widersprüchen geschieht, steht fest, bevor jemand baut.
- Fertig wenn: (1) Liste der Arten: Meetings, Transkripte, Notizen, Zusammenfassungen, Aufgaben privater Meetings,
  Einstellungen; Tonaufnahmen nicht; (2) Konfliktregel: Der zuerst angenommene Stand gilt, der andere wird auf dem Gerät zur
  sichtbaren Kopie; trifft Löschen auf eine Änderung, bleibt die Änderung; bei Einstellungen gilt die zuletzt angenommene,
  und die Person sieht es; der Server führt nie zusammen; (3) doppelte Kalendertermine erkennt nur das Gerät;
  (4) Löschen ist ein unterschriebener Eintrag; „nicht gefunden" vom Server löscht nirgends etwas; (5) Ausschalten lässt
  lokale Daten stehen und löscht nach Bestätigung die Pakete am Server; was ältere Server-Backups noch enthalten, steht da;
  (6) Liste der Einstellungen, die wandern, und derer, die nie wandern: Geheimnisse, Pfade, Geräteauswahl, Modelldateien;
  (7) Teilen: Erst wenn der Teamserver das Meeting angenommen hat, weicht das private Paket auf allen eigenen Geräten
  einem unterschriebenen Verweis auf das geteilte; eine noch private Änderung eines anderen eigenen Geräts wird nie von
  selbst geteilt, sondern bleibt als private Kopie; (8) Zurücknehmen: Das auslösende Gerät holt zuerst den neuesten Stand,
  legt dann das Paket an, und erst nach dessen Annahme löscht der Server den Klartext; die frühere Kennung am Teamserver
  steht im verschlüsselten Teil, damit andere eigene Geräte kein Doppel anlegen; nehmen zwei Geräte zugleich zurück,
  gewinnt eines; ist der Abgleich aus, behält jedes eigene Gerät seine Kopie als privat; (9) Beiträge anderer: gemeinsame
  Texte (Zusammenfassung, Transkript, Aufgaben der Person) wandern mit, eigene Notizen anderer nie, denn die Person durfte
  sie nicht lesen; ihr Verbleib folgt D-14; (10) Titel und Bezug eines Zeiteintrags zu einem privaten Meeting reisen im
  verschlüsselten Meeting-Eintrag.
- Prüfung statt Test: Gegenlesen gegen den Code beider Apps und des Servers durch einen frischen Lauf.
- Rolle: Server (Opus) · Umfang: nur Vertragstext · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

#### Bausteine und Server

**1-28 Mac: Verschlüsselungsbaustein**
- Ziel: Eine Stelle am Mac ver- und entschlüsselt alles nach 1-25.
- Fertig wenn: (1) Eintrag, Hülle, Geräteliste, Wiederherstellungskopie und Maildatei lassen sich schreiben und lesen;
  (2) ein geändertes Byte, falsches Konto, falscher Server, falsche Art, falscher Zähler oder falsche Schlüsselversion wird
  abgelehnt, nie halb gelesen; (3) Beispieldateien mit festen erfundenen Schlüsseln liegen im Repo und binden beide Apps;
  (4) nur Funktionen von libsodium, als Wächtertest; (5) Fehler nennen den Grund, nie Schlüssel oder Inhalt.
- Test zuerst: die Beispieldateien und je gebundener Angabe ein Fälschungsfall.
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-29 iPhone: Verschlüsselungsbaustein**
- Ziel und Fertig wenn: wie 1-28, für das iPhone; dazu: Was der Mac schreibt, liest das iPhone, und umgekehrt.
- Test zuerst: die Beispieldateien aus 1-28.
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-30 Server: Geräteliste, Hüllen und Wiederherstellungskopie**
- Ziel: Der Server bewahrt auf, was Geräte zum Austausch brauchen, und kann damit nichts öffnen.
- Fertig wenn: (1) der Server hat eine feste zufällige Kennung, die Auskunft nennt sie; (2) nur das eigene Konto liest, kein
  Agentenzugang, kein Admin-Weg; eine Sitzung ohne Gerätenachweis kann nur ein neues Gerät anmelden und die verschlüsselte
  Wiederherstellungskopie holen, mit Begrenzung der Versuche; (3) ein Schlüsselwechsel verlangt
  den Nachweis eines freigegebenen Geräts oder des entschlüsselten Hauptschlüssels, ersetzt Liste, Hüllen und Kopie in
  einer Einheit, von zwei zugleich gewinnt einer, die alte Kopie ist danach gelöscht; (4) nur Konten mit bestätigter Adresse
  richten ein; (5) ein Feld, das nicht im Vertrag steht, wird abgelehnt, und ein Geheimnis kommt in keinem Feld vor; (6) was
  nach einem Wechsel zum Lesen älterer Einträge nötig ist, liegt in derselben Einheit wie (3); (7) das Ende einer Sitzung,
  gleich aus welchem Grund, ändert weder Liste noch Hüllen noch Kopie.
- Test zuerst: „Sitzung nach Passwortreset trägt ein eigenes Gerät als freigegeben ein" (Soll: abgelehnt).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-31 Server: verschlüsselte Einträge**
- Ziel: Der Server trägt Privates von Gerät zu Gerät, ohne es lesen zu können.
- Fertig wenn: (1) ein Eintrag besteht nur aus den Metadaten des Vertrags und dem Paket; er hängt am Konto, nicht an einem
  Team; (2) je Rolle ein Test auf Postgres mit den echten Zugriffsregeln: kein Mitglied, kein Team-Admin, kein Server-Admin,
  kein Agentenzugang; (3) Schreiber desselben Kontos werden geordnet wie in 1-04 die eines Teams, mit eigener
  Sperre je Konto, eigener Folge von Änderungen und Quittung nach 1-06, im Wächter aus 1-05; kein Abruf überspringt etwas,
  und weil es keinen Altbestand gibt, entfällt das Nachholen aus 1-08; bei veraltetem
  Zähler kommt das aktuelle Paket zurück, der Server führt nichts zusammen; (4) Standard aus; nach bestätigtem Ausschalten,
  das ein freigegebenes Gerät unterschreibt, ist jedes Paket weg; (5) ein Neubeginn ohne Gerät und ohne Datei geht nur nach
  der Ansage aus dem Vertrag; noch vorhandene Geräte halten dann an und melden es, statt ihm zu folgen, und setzen nach 1-25
  fort; (6) der
  Ereignisstrom sagt nur „es gibt Neues".
- Test zuerst: „Team-Admin ruft einen privaten Eintrag ab" (Soll: nicht gefunden).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-32 Server: große Einträge in Stücken**
- Ziel: Auch ein mehrstündiges Transkript kommt auf jedem Gerät an.
- Fertig wenn: (1) große Pakete reisen in Stücken begrenzter Größe; (2) ein abgebrochener Abruf setzt am letzten
  vollständigen Stück fort; (3) ein Gerät erkennt fehlende, vertauschte und doppelte Stücke, bevor es etwas übernimmt;
  (4) die Zugriffsregeln aus 1-31 gelten je Stück; (5) gemessen mit einem erfundenen Transkript von vier Stunden.
- Test zuerst: „Abruf bricht nach dem zweiten Stück ab" (Soll: Fortsetzung).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-33 Server: kein Privates im Klartext**
- Ziel: Über den lesbaren Team-Abgleich gelangt und bleibt nichts Privates in der Datenbank des Servers.
- Fertig wenn: (1) ein neues privates Meeting im Klartext wird abgelehnt, auch von älteren Apps, und bleibt auf dem Gerät;
  (2) nimmt die Person eine Freigabe zurück, leert der Server in einer Einheit alles, was an diesem Meeting hängt. Was das
  ist, sagt keine Aufzählung im Code, sondern ein Wächtertest, der das laufende Schema ausliest: Jede Spalte jeder Tabelle
  mit Bezug zu einem Meeting, einem Termin oder einer Quittung steht in genau einer von zwei Listen, „wird geleert" oder
  „bleibt, weil …"; eine neue Spalte ohne Eintrag scheitert; (3) gelöscht wird nur, wenn das Gerät den neuesten Stand aller
  Teile nennt, auch der gemeinsamen Beiträge anderer, sonst holt es ihn zuerst; (4) früher Zurückgenommenes und Rücknahmen
  älterer Apps listet der Server der Person auf und löscht sie erst nach ihrem Ja (Ansicht in 1-55); (5) was alte
  Server-Backups und der Speicher der Datenbank noch enthalten, steht im Vertrag und in der Anleitung; (6) geleert werden
  mindestens: Titel, Zeiten, Art, Transkript, Teilnehmende samt Rollen, Termin, Kalenderkennung und Serienzeitpunkt,
  Ordner, Notizen, Konfliktkopien, Aufgaben, Zeitachse, Quittungen aller Konten, die Reservierung der Aufnahme
  sowie Titel, Notiz und Bezug der eigenen Zeiteinträge dazu. Es
  bleiben nur Kennung, Team, Besitz, Zähler, „privat" und die Zeitpunkte der Änderung; (7) andere erfahren beim nächsten
  Abruf nur, dass diese Kennung zurückgenommen ist; ihre späteren Änderungen werden abgelehnt und legen nichts neu an;
  (8) Beiträge anderer folgen D-14; bis zur Antwort stehen sie in der Liste „bleibt, weil …" und sind nur für ihre
  Verfasser abrufbar; (9) gespeicherte Antworten: Die Prüfung des heutigen Zugriffs kommt aus 1-03b, gebaut davor;
  sie gilt sofort auch für früher Zurückgenommenes und wartet nicht auf das Ja aus (4). Neu ist hier, und nur hier:
  Auch eine geleerte Quittung gilt als Quittung. Die Änderung wird nicht neu angewendet, und ohne heutigen Zugriff kommt die
  Antwort ohne Inhalt. Für den Besitzer geht dabei keine Rücknahme verloren: Der Mac holt sie heute über die wiederholte
  `ok`-Antwort nach. Dieser Teil legt fest, was er stattdessen bekommt, und ändert den Vertrag im selben Commit. Er regelt
  auch, dass eine Kennung benutzt bleibt, wenn ihre Quittung ganz verschwindet, etwa mit einem gelöschten Team, und dass die
  Kennung eines Meetings nie neu vergeben wird, falls seine Zeile je ganz verschwindet [14.6 L5]. Bis dahin bekommt auch der
  Besitzer auf eine geleerte Quittung `no_access` (1-03b-3 (7)). Dieser Teil leert Quittungen und füllt nie eine, mit Test:
  Eine in sich stimmige falsche Quittung erkennt die Prüfung nicht (1-03b-4a) [14.7 S1]. Das sind fremder Text unter der
  Kennung eines eigenen oder heute lesbaren Datensatzes jeder Art und fremder Text in `reason` einer Ablehnung, der ohne
  Frage nach dem Zugriff herauskommt. Der Teil legt fest, ob `reason` an die festen Gründe des Servers, auch die früheren,
  gebunden wird [14.8 SA1, SH1].
- Test zuerst: „Freigabe zurückgenommen, Transkript, Teilnehmende und Termin stehen noch in der Datenbank" (heute rot): Jede
  Textspalte trägt einen eigenen Markertext, danach wird der ganze Abzug durchsucht.
- Zu (9): Die Tests aus 1-03b laufen nach dem Leeren noch einmal, über jede Quittung eines Kontos ohne heutigen Zugriff.
  Dazu der Besitzer mit zwei Macs: Der erste teilt und verliert die Antwort, der zweite nimmt zurück und teilt erneut, der
  erste nimmt zurück und wiederholt unter der alten Kennung (Soll: Am Ende ist das Meeting am Server privat).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-33b Server: Ton, Chat-Bezug und Prüfprotokoll nach der Rücknahme**
- Ziel: Auch was nicht in der Meeting-Zeile steht, ist nach einer Rücknahme weg.
- Vorgänger: 1-33.
- Fertig wenn: (1) die Tondateien selbst werden aus dem Tonspeicher gelöscht, nicht nur der Verweis, und der Server prüft
  danach, dass sie fehlen; laut Code kann er heute nur Links zum Laden und Ablegen ausstellen; (2) das gilt für jede Datei
  des Meetings: Ein neuer Upload überschreibt heute den Verweis, der ältere steht nur noch im Prüfprotokoll; (3) ab der
  Rücknahme gibt es keine neuen Links; schon ausgestellte laufen ab (heute 15 Minuten zum Ablegen, 10 zum Laden), danach
  wird noch einmal gelöscht; (4) antwortet der Tonspeicher nicht, sieht die Person „Ton noch nicht gelöscht", und der
  Server versucht es weiter; die Rücknahme gilt bis dahin nicht als fertig; (5) hält der Tonspeicher alte Versionen, sagt
  die Anleitung dem Betreiber, was er einstellen muss, und die App verspricht nichts darüber hinaus; (6) Titel, Termin und
  Meeting-Bezug eines Chatraums, die der Server öffnen kann, sind geleert, die Chatbeiträge folgen D-14; (7) das
  Prüfprotokoll behält nur Kennungen und Vorgänge, nie Titel, Namen oder Text, als Wächtertest über alle seine Einträge.
- Test zuerst: „Zwei Tondateien hochgeladen, Freigabe zurückgenommen" (Soll: beide fehlen; heute liegen beide noch da), mit
  nachgebildetem Tonspeicher.
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-33c Mac: nichts Privates über Zeiteinträge und Aufnahme-Reservierung** · Punkt 2 wartet auf D-15
- Ziel: Ein privates Meeting verrät dem Teamserver keinen Titel, und was es sonst verrät, ist entschieden und benannt.
- Fertig wenn: (1) der Zeiteintrag eines privaten Meetings oder einer Aufgabe daraus geht ohne Titel, Notiz und Kennung
  an den Server; laut Code schickt der Mac heute den Titel mit; (2) ob ein privates Meeting seine Aufnahme beim Server
  reserviert, folgt D-15; bis zur Antwort bleibt es wie heute, und die App nennt es vor dem Einschalten; (3) wird ein
  Meeting geteilt oder zurückgenommen, folgen seine Zeiteinträge in beide Richtungen; (4) Titel, die schon am Server
  stehen, zeigt die App in der Liste aus 1-33 und leert sie nach einem Ja; (5) lokal bleiben Titel und Auswertung der
  Zeiten unverändert.
- Grenze: Der Server erkennt Titel älterer Apps nicht als privat; die Anleitung sagt, dass alle eigenen Macs aktuell sein
  müssen. Ob es weitere Wege gibt, etwa über den Chatraum einer laufenden Aufnahme, ist nicht geprüft; das entscheidet der
  Markerlauf in 1-52, nicht diese Liste.
- iPhone: Laut Code ruft die iPhone-App heute weder Zeiteinträge noch Reservierung auf; der Markerlauf in 1-53 hält das fest.
- Test zuerst: „Privates Meeting mit Zeiterfassung aufnehmen" gegen den echten Servercode (Soll: Titel steht nirgends in der
  Datenbank; laut Code heute doch).
- Rolle: Mac-Kern (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

#### Geräte und Schlüssel

**1-34 Mac: Schlüsselablage und Einrichtung** · wartet auf D-11
- Ziel: Der erste Mac richtet den privaten Abgleich ein, ohne dass schon etwas Privates hinausgeht.
- Fertig wenn: (1) Schlüssel liegen nur in der Ablage nach dem Schutzmodell; fehlt sie, wird die Einrichtung mit Grund
  abgelehnt, ohne Schlüsseldatei und ohne verschleierten Klartext als Ersatz; (2) Schlüssel stehen in keinem Protokoll,
  keinem Absturzbericht, keinem Export und keinem Backup der App; (3) bis 1-40 die Datei geprüft hat, sendet die App keinen
  Eintrag; (4) ein Abbruch an jeder Stelle lässt sich fortsetzen oder verwerfen; (5) „Trennen" durch die Person löscht die
  Schlüssel dieses Geräts und nimmt es nach 1-25 aus der Geräteliste, nach Warnung, wenn es das letzte ist; Meetings
  bleiben lokal; (6) eine Anmeldung allein legt keinen Schlüssel an
  und holt keinen; (7) Testläufe ohne gepackte App bekommen eine nachgebildete Ablage eingesetzt, und ein Wächtertest
  zeigt, dass eine gepackte App sie nicht wählen kann; (8) nur Mac: Verliert die App durch ein Update ihre feste Signatur,
  ruht der private Abgleich mit Grund; Schlüssel werden weder gelöscht noch in eine Datei übernommen.
- Vorgänger: 1-27 mit Ja. Die nachgebildete Ablage aus (7) belegt die Abläufe, nicht die echte Ablage; die belegen nur 1-27
  und der echte Weg in 1-60.
- Test zuerst: „Keine Schlüsselablage vorhanden" (Soll: Ablehnung, keine Datei).
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**1-34b Mac: erzwungenes Abmelden sperrt Schlüssel und löscht keinen**
- Ziel: Ein Passwortreset oder eine Sperre kostet niemanden den Zugang zu seinem Privaten.
- Vorgänger: 1-34.
- Fertig wenn: (1) für jeden Grund aus der Tabelle in 1-25 außer „Trennen" sind danach alle Schlüssel noch da, und die App
  nutzt sie nicht: kein Abgleich, keine Freigabe, kein Widerruf; (2) nach neuer Anmeldung am selben Konto und Server läuft
  der Abgleich ohne Code und ohne Maildatei weiter, wartende Änderungen eingeschlossen, aber nur, solange das
  Gerät auf der unterschriebenen Geräteliste steht; ein widerrufenes oder abgelöstes braucht eine neue Freigabe mit Code und
  behält seine wartenden Änderungen lokal; (3) meldet sich ein anderes Konto
  an, bleiben die Schlüssel zu und unverändert; (4) keine Antwort des Servers löst das Löschen aus, auch keine gefälschte;
  (5) die Person liest „gesperrt, bis du dich wieder anmeldest" statt „getrennt"; ihre Meetings bleiben lokal sichtbar.
- Test zuerst: „Passwort zurückgesetzt, dann neu angemeldet" gegen den echten Servercode (Soll: gleicht ohne Code ab) und
  „Gerät widerrufen, dann neu angemeldet" (Soll: bekommt nichts ohne neue Freigabe).
- Rolle: Mac-Kern (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-35 iPhone: Schlüsselablage und Einrichtung** · wartet auf D-11
- Ziel und Fertig wenn: wie 1-34, für das iPhone; dazu: Der Eintrag ist an dieses Gerät gebunden und wandert weder in ein
  Gerätebackup noch in eine Cloud, und eine Neuinstallation übernimmt keine alten Schlüssel.
- Vorgänger: 1-27 mit Ja für das iPhone.
- Test zuerst: „Neue Installation findet einen alten Schlüssel" (Soll: verworfen).
- Rolle: iPhone-Logik (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**1-35b iPhone: erzwungenes Abmelden sperrt Schlüssel und löscht keinen**
- Ziel und Fertig wenn: wie 1-34b, für das iPhone.
- Vorgänger: 1-35.
- Test zuerst: wie 1-34b.
- Rolle: iPhone-Logik (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-36 Mac: neues Gerät freigeben und aufgenommen werden**
- Ziel: Nur ein freigegebenes Gerät nimmt ein neues auf, und beide erkennen ein Unterschieben.
- Fertig wenn: (1) ohne den Code vom neuen Gerät gibt es keine Freigabe; er gilt zehn Minuten und einmal und erscheint in
  keiner Anfrage an den Server; (2) tauscht der Server einen öffentlichen Schlüssel oder liefert er einen eigenen
  Hauptschlüssel, brechen beide Seiten ab; (3) ein angemeldetes, nicht freigegebenes Gerät zeigt, was es braucht, und liest
  nichts; (4) eine ältere oder fremd unterschriebene Geräteliste wird abgelehnt; (5) jedes Gerät meldet ein neu
  hinzugekommenes.
- Test zuerst: gegen den echten Servercode: „Server trägt ein eigenes Gerät ein" (Soll: erhält keinen Schlüssel).
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-37 iPhone: neues Gerät freigeben und aufgenommen werden**
- Ziel und Fertig wenn: wie 1-36, für das iPhone; Mac nimmt iPhone auf und iPhone nimmt Mac auf.
- Test zuerst: wie 1-36, dazu beide Richtungen zwischen Mac und iPhone.
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-38 Mac: Gerät widerrufen und Schlüssel wechseln**
- Ziel: Ein verlorenes Gerät erfährt nichts Neues mehr.
- Fertig wenn: (1) nach dem Widerruf enden Anmeldung, Abruf und Ereignisstrom des Geräts; (2) alles danach Geschriebene ist
  mit dem alten Hauptschlüssel und den alten Inhaltsschlüsseln nicht lesbar, auch nicht mit Hilfe des Servers; (3) bis zur
  geprüften neuen Maildatei ruht der private Abgleich sichtbar; (4) ein Abbruch hinterlässt alten oder neuen Stand, nie
  einen gemischten; zwei Wechsel zugleich enden in einem; (5) ein freigegebenes Gerät, das offline war, bekommt die neue
  Hülle und sendet seine wartenden Änderungen neu verschlüsselt; (6) Änderungen eines widerrufenen Geräts zählen nur, wenn
  sie beim Wechsel schon im Bestand waren; (7) ein Wechsel geht auch ohne Widerruf, etwa wenn die Mail in falsche Hände kam;
  (8) nach dem Wechsel liest ein neu freigegebenes Gerät jeden Eintrag von davor.
- Test zuerst: „Widerrufenes Gerät und Server legen zusammen, was sie haben" (Soll: Neues bleibt zu).
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-39 iPhone: Gerät widerrufen und Schlüssel wechseln**
- Ziel und Fertig wenn: wie 1-38, für das iPhone.
- Test zuerst: wie 1-38, mit Widerruf eines Macs durch das iPhone.
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

#### Wiederherstellung per E-Mail

**1-40 Mac: Wiederherstellungsdatei senden und prüfen**
- Ziel: Vor dem Einschalten ist bewiesen, dass die Person aus ihrer Mail heraus wiederherstellen kann.
- Fertig wenn: (1) die App erzeugt Geheimnis, Kopie und Datei lokal und übergibt die Datei als Anhang an das Mailprogramm,
  nach dem Weg aus 1-27; die Mail nennt weder Inhalte noch das Geheimnis im Text; (2) die Adresse, die
  die Person eintippt, wird nach der Postfachregel aus 1-25 geprüft, sonst bestätigt sie, dass der Serverbetreiber keinen
  Zugriff auf das Postfach hat; drei Fälle als Tests: Adresse unter dem Namen des Servers (abgelehnt), fremde Adresse
  (Bestätigung), Server mit IP-Adresse oder Tailscale-Namen (Hinweis „nicht vergleichbar" und Bestätigung); (3) die
  Übergabedatei ist nur für die Person lesbar und wird nach Übergabe, Abbruch und spätestens beim nächsten Start gelöscht,
  danach kennt die App das Geheimnis nicht mehr; (4) eingeschaltet wird erst, wenn die wieder geöffnete Datei die Kopie vom
  Server öffnet; „gesendet" allein genügt nie; (5) kommt die Mail nicht an, bleibt der Abgleich aus, und ein neuer Versuch
  nimmt ein neues Geheimnis und macht die alte Datei ungültig; (6) kein Byte des Geheimnisses erscheint in Anfragen an den
  Server, in Adressen, Protokollen oder Telemetrie. Dass die Datei wirklich aus der Mail kam, kann die App nicht beweisen;
  sie sagt es der Person und nimmt die eigene Übergabedatei nicht an.
- Test zuerst: „Mail wurde übergeben, kam aber nie an" (Soll: Abgleich bleibt aus), mit nachgebildetem Mailprogramm.
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-41 iPhone: Wiederherstellungsdatei senden und prüfen**
- Ziel und Fertig wenn: wie 1-40, für das iPhone; ohne eingerichtetes Mailkonto bleibt der Abgleich aus, und die App sagt,
  was fehlt. Braucht das direkte Öffnen Projektdateien, gilt der Weg aus D-8; bis dahin genügt die Dateiauswahl.
- Test zuerst: wie 1-40, mit nachgebildetem Mailfenster.
- Rolle: iPhone-Logik (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-42 Mac: wiederherstellen, wenn alle Geräte weg sind**
- Ziel: Mit Anmeldung und ursprünglicher Maildatei ist alles Private wieder da, ohne sie nichts.
- Fertig wenn: (1) ein neuer Mac meldet sich an, liest die Datei, entschlüsselt lokal und zeigt alle Einträge; (2)
  eigene, verständliche Meldungen für: falsches Konto, falscher Server, veraltete Datei nach einem Wechsel, beschädigte
  oder manipulierte Datei; keine davon ändert etwas; (3) danach sind Hauptschlüssel gewechselt, frühere Geräte
  widerrufen und eine neue Datei geprüft, sonst ruht der Abgleich; (4) ein früheres Gerät, das noch lebt, meldet die
  Wiederherstellung, behält seine wartenden Änderungen lokal und setzt nach 1-25 fort; (5) Passwortreset, Link oder
  Anbieter-Anmeldung ohne Datei geben nichts heraus; (6) ohne Datei und ohne Gerät sagt die App, dass nichts zu retten
  ist, und bietet nur den Neubeginn an; (7) nach einem früheren Schlüsselwechsel öffnet die neue Datei auch alle
  Einträge von vor dem Wechsel.
- Test zuerst: „Anmeldung nach Passwortreset ohne Datei" (Soll: kein Inhalt) und je Meldung aus (2) ein Fall.
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-43 iPhone: wiederherstellen, wenn alle Geräte weg sind**
- Ziel und Fertig wenn: wie 1-42, für das iPhone; eine am Mac erzeugte Datei öffnet das iPhone, und umgekehrt.
- Test zuerst: wie 1-42, mit einer am Mac erzeugten Datei.
- Rolle: iPhone-Logik (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

#### Abgleich der Inhalte

**1-44 Mac: empfangene Stände prüfen**
- Ziel: Was der Server liefert, wird erst geglaubt, wenn es von einem freigegebenen Gerät stammt und vollständig ist.
- Fertig wenn: (1) gefälschte, vertauschte, doppelte und ältere Stände werden abgelehnt; der lokale Stand bleibt, die Person
  sieht „Daten vom Server passen nicht"; (2) fehlt in der Folge eines Geräts eine Nummer, wird die Lücke gemeldet; (3) eine
  Löschung ohne gültige Unterschrift löscht nichts; (4) Entschlüsseltes mit ungültigem Aufbau landet beiseite, sichtbar und
  ohne Absturz; (5) spielt der Betreiber ein altes Backup ein, halten die Geräte an, verlieren nichts
  und setzen nach 1-25 fort: Ein freigegebenes Gerät lädt seinen neueren Stand nach einem Ja wieder hoch.
- Test zuerst: gegen den echten Servercode mit veränderter Datenbank: „Server liefert den Stand von gestern" (Soll:
  abgelehnt).
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-45 iPhone: empfangene Stände prüfen**
- Ziel und Fertig wenn: wie 1-44, für das iPhone.
- Test zuerst: wie 1-44.
- Rolle: iPhone-Logik (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-46 Mac: private Meetings und Transkripte senden und empfangen**
- Ziel: Ein zweiter, freigegebener Mac desselben Kontos zeigt dieselben Meetings.
- Fertig wenn: (1) ein Meeting samt Transkript von Mac A erscheint auf Mac B; (2) ein privates Meeting wird durch den
  Abgleich nie geteilt, auch nicht bei einem Termin mit Teammitgliedern; (3) ist der Abgleich aus, verlässt nichts Privates
  den Mac, als Dauertest; (4) auf der Leitung stehen nur die Metadaten aus 1-25; die Kennung am Server ist nicht die lokale;
  (5) wartende Änderungen überleben einen Neustart.
- Test zuerst: zwei Mac-Instanzen gegen den echten Servercode: „Meeting von A fehlt auf B".
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-47 Mac: Konflikte und erster Abgleich**
- Ziel: Zwei Macs mit eigenem Bestand finden zusammen, ohne Verlust und ohne Doppel.
- Fertig wenn: (1) beim ersten Abgleich zweier Macs mit verschiedenem Bestand fehlt danach nichts und nichts ist doppelt;
  (2) ändern beide offline dasselbe Meeting, greift die Regel aus 1-26 auf dem Gerät, und der unterlegene Text bleibt als
  Kopie, selbst verschlüsselt abgeglichen; (3) Löschen gegen Ändern behält die Änderung; (4) ein Abbruch mitten im ersten
  Abgleich lässt sich fortsetzen.
- Test zuerst: „Beide Macs ändern dieselbe Notiz" (Soll: Kopie, heute für Privates kein Weg).
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-47b Mac: teilen und zurücknehmen**
- Ziel: Ein Meeting wechselt zwischen privat und geteilt, ohne Verlust und ohne Doppel, und die Person weiß, wer es lesen
  konnte.
- Vorgänger: 1-33, 1-33b, 1-33c, 1-47.
- Fertig wenn: (1) Teilen und Zurücknehmen laufen nach 1-26, auf allen eigenen Geräten steht danach genau ein Meeting;
  (2) eine offline gemachte private Änderung eines anderen eigenen Geräts wird nie von selbst geteilt; (3) bei der
  Rücknahme liegt der vollständige Stand erst privat vor, dann wird am Server gelöscht; mit ausgeschaltetem Abgleich liegt
  er lokal; (4) nehmen zwei eigene Geräte zugleich zurück, entsteht ein Eintrag; (5) ein Abbruch an jeder Stelle lässt sich
  fortsetzen, und bis zum Ende steht da „am Server noch nicht gelöscht", auch für den Ton; (6) vor dem Teilen steht da, dass
  der Teamserver mitliest; vor dem Zurücknehmen, dass der Betreiber lesen konnte, dass Backups, geladener Ton und Kopien
  auf Geräten anderer bleiben, und was mit deren Beiträgen geschieht (D-14); (7) nimmt jemand anderes zurück, bleibt die
  Kopie auf diesem Mac, ist als „zurückgenommen" benannt und sendet nichts mehr.
- Test zuerst: „Zurücknehmen mit eingeschaltetem Abgleich auf zwei Macs" (Soll: ein Meeting, nichts mehr am Server).
- Rolle: Mac-Kern (Opus), Hinweise: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-48 Mac: Einstellungen abgleichen**
- Ziel: Eine Einstellung, die wandern darf, gilt auf allen eigenen Geräten.
- Fertig wenn: (1) Einstellungen reisen als verschlüsselte Einträge; der Server kennt weder Namen noch Wert; (2) nur
  gelistete wandern, geprüft beim Senden und beim Empfangen; (3) Geheimnisse und Geräteeinstellungen bleiben lokal, als
  Wächtertest über alle Einstellungsschlüssel; (4) ändern zwei Macs denselben Schlüssel, gilt die Regel des Vertrags, und
  die Person sieht, was übernommen wurde.
- Test zuerst: Wächtertest „jeder Einstellungsschlüssel steht in genau einer der zwei Listen".
- Rolle: Mac-Kern (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-49 iPhone: private Meetings und Transkripte senden und empfangen**
- Ziel: Das freigegebene iPhone zeigt dieselben Meetings wie die Macs.
- Fertig wenn: (1) ein Meeting samt Transkript vom Mac erscheint auf dem iPhone und umgekehrt; (2) bis (5) wie 1-46, für das
  iPhone.
- Test zuerst: iPhone-Client gegen den echten Servercode: „Meeting vom Mac fehlt auf dem iPhone".
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-50 iPhone: Konflikte und erster Abgleich**
- Ziel: Ein iPhone mit eigenem Bestand findet mit den Macs zusammen, ohne Verlust und ohne Doppel.
- Fertig wenn: wie 1-47, zwischen iPhone und Mac; dazu: Ein über die lokale Kopplung schon übertragenes Meeting erscheint
  nicht doppelt.
- Test zuerst: „iPhone und Mac ändern dieselbe Notiz" (Soll: Kopie).
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-50b iPhone: teilen und zurücknehmen**
- Ziel und Fertig wenn: wie 1-47b, für das iPhone, für eigene Meetings. Heute zeigt das iPhone nur an, ob etwas geteilt ist,
  und kann es nicht ändern; bis dieser Teil steht, sagt es das und nennt den Mac.
- Vorgänger: 1-47b, 1-50.
- Test zuerst: „Am iPhone zurückgenommen, am Mac geöffnet" und umgekehrt (Soll: ein Meeting, privat auf beiden).
- Rolle: iPhone-Logik (Opus), Hinweise: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-51 iPhone: Einstellungen abgleichen**
- Ziel und Fertig wenn: wie 1-48, für das iPhone; Einstellungen, die es dort nicht gibt, bleiben erhalten und gehen
  beim Zurückschreiben nicht verloren.
- Test zuerst: „iPhone schreibt zurück und löscht dabei einen ihm unbekannten Schlüssel" (Soll: bleibt).
- Rolle: iPhone-Logik (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

#### Nebenwege

**1-52 Mac: kein Klartext auf Nebenwegen**
- Ziel: Ein privates Meeting verlässt das Gerät nur als Paket oder durch eine eigene Handlung der Person.
- Fertig wenn: ein erfundenes Meeting mit Markertexten in Titel, Notiz, Transkript, Teilnehmenden und Kalenderkennung wird
  aufgenommen, mit Zeiterfassung und eingeschaltetem Chat, und abgeglichen, und die Marker stehen (Kalenderkennung nach D-15)
  in keinem davon: (1) Protokolle, Absturz- und Fehlerberichte, Telemetrie; (2) Anfragen an irgendeinen Server; (3) Anfragen
  an KI-Dienste, Webhooks und automatische Exporte, auch wenn sie für anderes eingerichtet sind; (4) Suchindex und Vorschau
  entstehen nur lokal; (5) ruft die Person selbst einen fremden KI-Anbieter auf, teilt oder exportiert ein Backup, sagt die
  App vorher, dass der Inhalt den Schutz verlässt.
- Test zuerst: der Markerlauf. Ist ein Punkt schon grün, bleibt er als Wächter; ist er rot, gehört der Fix hierher.
- Rolle: Mac-Kern (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-53 iPhone: kein Klartext auf Nebenwegen**
- Ziel und Fertig wenn: wie 1-52, für das iPhone; dazu Systemsuche und Mitteilungen.
- Test zuerst: wie 1-52.
- Rolle: iPhone-Logik (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-54 Mac: kein App-Update allein auf das Wort des Teamservers**
- Ziel: Der Betreiber kann den Schutz nicht umgehen, indem er eine veränderte App ausliefert.
- Fertig wenn: (1) bei eingerichtetem privatem Abgleich installiert die App gar nichts vom Teamserver; heute kommen App und
  Prüfsumme vom selben Server, und wer Herausgeber ist, steht nicht fest (D-12); (2) die Ablehnung ist sichtbar und sagt,
  dass ein neuer Stand von Hand kommt; (3) ohne privaten Abgleich ändert sich nichts; (4) das gilt auch, solange der
  Abgleich ruht oder gesperrt ist.
- Test zuerst: „Teamserver liefert veränderte App mit passender Prüfsumme" (Soll: abgelehnt; laut Code heute
  installiert, wenn die laufende App keine Developer-ID-Signatur hat).
- Rolle: Mac-Kern (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

#### Oberfläche und Abnahme

**1-55 Mac: Einschalten und Status**
- Ziel: Die Person schaltet den Abgleich bewusst ein, versteht die Wiederherstellung und sieht den Stand.
- Fertig wenn: (1) Standard aus; vor dem Einschalten steht in einfachen Sätzen, was auf dem Server liegt, dass der Betreiber
  es nicht lesen kann, dass jeder mit Zugriff auf das Postfach wiederherstellen kann und dass ohne Datei und ohne Gerät
  nichts zu retten ist; (2) die Schritte Mail senden, Mail öffnen, geprüft sind einzeln sichtbar, samt „Mail kam nicht an";
  (3) Status: aktuell, läuft, wartet, gesperrt bis zur Anmeldung, Konflikt, Daten passen nicht, ruht bis zur neuen Datei,
  dieser mit dem Satz, dass bis dahin bei Verlust aller Geräte nichts zu retten ist; (4) ein Konflikt führt zur
  Kopie; (5) die Aussage „bleibt auf deinem Mac" stimmt in jedem Zustand, und geteilte Meetings sind als für den Teamserver
  lesbar benannt; (6) die Liste aus 1-33 mit Löschen nach einem Ja.
- Test zuerst: Ablauftest „Einschalten ohne geprüfte Datei" (Soll: bleibt aus).
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-56 Mac: Geräte und Wiederherstellung**
- Ziel: Freigeben, Widerrufen und Wiederherstellen gelingen ohne Fachwissen.
- Fertig wenn: (1) Liste der Geräte mit Namen und Stand, „angemeldet" und „freigegeben" klar getrennt; (2) Code zeigen und
  eingeben; (3) Widerruf nennt vorher, was das Gerät behält und dass eine neue Mail nötig ist; (4) Wiederherstellen mit jeder
  Meldung aus 1-42; (5) Neubeginn verlangt ein ausdrückliches Ja nach der Ansage, dass alte Pakete verloren sind;
  (6) Tastatur und Bildschirmleser kommen durch; (7) hat das Gerät angehalten, nennt die Ansicht die Ursache und den Weg
  zurück nach 1-25, je Ursache einen.
- Test zuerst: Ablauftest „Neubeginn ohne ausdrückliches Ja" (Soll: nichts geschieht).
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-57 iPhone: Einschalten und Status**
- Ziel und Fertig wenn: wie 1-55, für das iPhone, hell und dunkel.
- Test zuerst: wie 1-55, im Simulator ohne sichtbares Fenster.
- Rolle: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-58 iPhone: Geräte und Wiederherstellung**
- Ziel und Fertig wenn: wie 1-56, für das iPhone, hell und dunkel.
- Test zuerst: wie 1-56, im Simulator ohne sichtbares Fenster.
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-59 Abnahme mit mehreren Geräten**
- Ziel: Ein Lauf zeigt den ganzen Weg der Etappe.
- Fertig wenn: zwei Mac-Instanzen und ein iPhone-Client laufen gegen den echten Servercode: (1) Einrichten, zwei Geräte
  freigeben, Meeting, Transkript und Einstellung wandern in jede Richtung; (2) gleichzeitige und offline gemachte Änderungen
  folgen der Konfliktregel; (3) ein abgemeldetes und ein widerrufenes Gerät bekommen nichts mehr, das
  widerrufene auch nicht nach neuer Anmeldung; (4) ein Teamkollege sieht
  nichts Privates; (5) der Lauf wiederholt sich zehnmal grün; (6) nach einem Passwortreset melden sich beide Geräte neu an
  und gleichen ohne neuen Code ab; (7) je Ursache aus „Fortsetzen nach Anhalten" (Neubeginn, Wiederherstellung, altes
  Backup) kommt das angehaltene Gerät zurück, ohne Verlust; (8) ein Meeting wird geteilt und zurückgenommen, je einmal von
  Mac und iPhone, und steht überall genau einmal.
- Test zuerst: dieser Lauf selbst; er ist rot, bis 1-28 bis 1-51 samt den Teilen mit Buchstaben stehen.
- Rolle: Tests (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-60 Abnahme: neugieriger Betreiber und Verlust aller Geräte**
- Ziel: Das Versprechen aus D-2 ist gegen einen feindlichen Server belegt, nicht nur behauptet.
- Fertig wenn: mit erfundenen Daten: (1) Markertexte und Geheimnis stehen nach vollem Betrieb nirgends in Datenbankabzug,
  Backup, Protokollen, Quittungen, Ereignissen, Mail-Auffangdienst, Agenten- und Admin-Schnittstelle; (2) mit allem, was der
  Server hat, samt Anmeldung als dieses Konto, lässt sich kein Eintrag öffnen; (3) alle Geräte weg, neuer Mac und neues
  iPhone stellen mit der ursprünglichen Datei alles wieder her, und nach einem Schlüsselwechsel mit der neuen Datei auch
  alles von davor; (4) falsches Konto, fehlgeschlagene Zustellung, manipulierte
  Datei und fehlende Datei enden wie in 1-40 und 1-42 beschrieben; (5) untergeschobenes Gerät, alter Stand und gefälschte
  Löschung werden erkannt.
- Test zuerst: der Lauf selbst, mit Gegenprobe: Ein absichtlich im Klartext gesendeter Marker wird gefunden.
- Braucht vom Auftraggeber: einmal den echten Weg mit eigenem Postfach, Mac und iPhone, mit signierten Builds nach D-11; bis
  dahin steht er als offen da.
- Rolle: Tests (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-60b Abnahme: teilen, zurücknehmen, Abzug**
- Ziel: Nach einer Rücknahme ist am Server belegt nur noch da, was der Plan nennt.
- Vorgänger: 1-33 bis 1-33c, 1-47b, 1-50b.
- Fertig wenn: ein erfundenes Meeting trägt in jedem Feld einen eigenen Markertext, dazu zwei Tondateien, Kalendertermin,
  Zeiteintrag, Aufgaben und Beiträge eines zweiten Kontos; es wird geteilt und zurückgenommen, einmal am Mac und einmal am
  iPhone: (1) vor der Rücknahme findet der Abzug jeden Marker, als Gegenprobe; (2) danach keinen, in Datenbankabzug,
  Quittungen, Prüfprotokoll, Ereignissen, Agenten- und Admin-Schnittstelle, außer dem, was D-14 stehen lässt, einzeln
  benannt; (3) beide Tondateien fehlen im nachgebildeten Tonspeicher, auch nach einem Upload über einen vorher
  ausgestellten Link; (4) das zweite Konto erfährt die Rücknahme, behält seine lokale Kopie und kann das Meeting nicht
  wieder auf den Server bringen; (5) ein Backup von vor der Rücknahme enthält die Marker noch, und App und Anleitung sagen
  genau das.
- Test zuerst: der Lauf selbst (heute rot).
- Rolle: Tests (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**Gate G-1:** ganzer Diff der Etappe, dazu Datenbankschritte und Sicherheit, darin das Schutzmodell Zeile für Zeile. Ohne
1-03c, 1-03d, 1-03f bis 1-03l und 1-06, alle fertig, gibt es kein GO und vorher keine Freigabe, weder einer App noch eines Servers mit
1-03b. Zum Schutzmodell gehören H1 und H3 aus 14.5, H2 aus 14.6, S2 aus 14.7, SH3 aus 14.8, N4 aus 14.9, H1, SH1, SH2 und SH5 aus 14.10 und SC1, SN1, SN3 und SN5 aus 14.11.
Offen bleiben danach nur, was D-3 verlangt, der echte Mailweg aus 1-60 und der Herausgeber (D-12).
Ohne Antwort auf D-11 laufen 1-27 und die Teile ab 1-34 nicht; dann lautet das Urteil OPEN, nicht GO. Dasselbe gilt für offene Abnahmen nach D-13 bis D-15.

---

## 7. Etappe 2: Chat, erst verstehen, dann vereinfachen, dann fertig machen

Ziel: Ein interner Team-Chat mit weniger Zuständen als heute, in dem alle 57 Prüffälle ihren Platz haben und kein
bekannter Fund offen ist. Der Chat bleibt ausgeschaltet, bis alle 18 echten Freigabetests bestanden sind.

**2-01 Bestandsanalyse**
- Ziel: Ein Dokument sagt, was der Chat heute tut und warum.
- Fertig wenn: (1) jeder Zustand, jede Frist und jede Regel von Server, Mac und iPhone steht darin, mit Fundstelle und
  dem Fund, wegen dem sie entstand; (2) doppelte Logik ist benannt; (3) die bekannten Grenzen sind vollständig;
  (4) ein frischer Lauf, nicht der Autor der Fälle, hat jeden der 57 Fälle gegen seine Beschreibung geprüft: scheitert
  jeder Fund genau an seiner Behauptung?
- Prüfung statt Test: Stichprobe von zehn Regeln gegen den Code durch den Prüfenden.
- Ergebnis: `docs/chat/bestand.md` und `docs/chat/prueffaelle.md`, dazu die Fälle in `app/test/chatCases/`.
- Rolle: Analyse (Opus), Gegenprüfung der Fälle (Fable) · Umfang: nur Dokument · Prüfung: Logik · Status: gebaut, im Pull Request zu Issue #3 · Commit: –

**2-02 Vorschlag zur Vereinfachung und Zuordnung der 57 Fälle** · danach D-4
- Ziel: Ein Vorschlag, was wegfällt, und was das für Nutzer bedeutet.
- Fertig wenn: (1) je Vereinfachung: was entfällt, was es für die Person ändert, welches Risiko bleibt; (2) jeder der
  24 Funde ist zugeordnet: „entfällt durch die Vereinfachung, weil …" oder „wird behoben in Teil …"; (3) jede der
  33 Kontrollen ist zugeordnet: bleibt, oder wird durch eine benannte Kontrolle ersetzt; (4) Tabelle 7.1 unten ist
  entsprechend fortgeschrieben; (5) die Teile 2-13 bis 2-15 sind danach endgültig geschnitten; (6) für die Wartezeit
  nach einer Annahme ohne Aufnahme steht fest, ob die Regel bleibt, denn 3-13 baut darauf.
- Prüfung statt Test: Die Summen stimmen (24 und 33), kein Fall ohne Zeile.
- Ergebnis: `docs/chat/vereinfachung.md` mit V1 bis V7. Kein Fund entfällt, alle 33 Kontrollen bleiben. Die Wartezeit nach
  einer Annahme ohne Aufnahme bleibt, ihr Neustart entfällt (3-13).
- Rolle: Analyse (Opus) · Umfang: nur Dokument · Prüfung: Logik · Status: gebaut, im Pull Request zu Issue #3 · Commit: –

**2-03 Prüffälle ins Repo: Team-Sitzung** · wartet auf D-5
- Ziel: Die 16 Fälle zur Team-Sitzung und der gemeinsame Helfer liegen als Tests vor.
- Fertig wenn: (1) im normalen Lauf sind alle grün: Kontrollen bestehen, Funde sind als offen markiert und scheitern
  genau an ihrer Behauptung; (2) im Soll-Lauf sind genau die 8 Funde rot; (3) fehlen die Abhängigkeiten des Servers, sind
  alle rot und keiner übersprungen; (4) die Typprüfung erfasst die Dateien.
- Ausgang: `app/test/chatCases/session.cases.ts`. Die Datei wird in den normalen Lauf übernommen.
- Test zuerst: die Fälle selbst; dazu die Blindprobe, dass ein kaputter Aufbau rot wird und nicht als offener Fund gilt.
- Rolle: Tests (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**2-04 Prüffälle ins Repo: Chat**
- Ziel: Die 41 Fälle zum Chat liegen als Tests vor.
- Fertig wenn: wie 2-03; im Soll-Lauf sind genau die 16 Funde rot, 25 Kontrollen grün.
- Ausgang: `app/test/chatCases/chat.cases.ts`. Danach fällt der eigene Aufruf für die Fälle weg.
- Test zuerst: wie 2-03.
- Rolle: Tests (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-05 Chat-Vertrag ins Repo**
- Ziel: Der Vertrag zwischen Server und Apps für den Chat liegt unter `docs/contracts/`.
- Fertig wenn: (1) Echo, Stop-Regel und Fristen stehen in der Fassung nach D-4; (2) die Liste der Ablehnungen wird per
  Test gegen den Servercode geprüft, jedes Paar aus Grund und Status; (3) die bekannten Grenzen sind dort die einzige
  Quelle.
- Test zuerst: Vergleich der Liste mit dem Servercode.
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-06 Server: Echo auf jeder Antwort**
- Ziel: Eine App kann eine Antwort des eigenen Servers von einer fremden unterscheiden.
- Fertig wenn: (1) schickt eine Anfrage einen Zufallswert in der festgelegten Form, trägt die Antwort denselben Wert,
  auf jedem Weg: Erfolg, Ablehnung, unbekannter Weg, Ereignisstrom, Dateien; (2) ein Wert in anderer Form wird nie
  zurückgegeben; (3) die Server-Auskunft kündigt das Echo an, kein bisheriges Feld entfällt; (4) ein unbekannter Weg hat
  einen eigenen Ablehnungsgrund, und die Liste der Apps kennt ihn im selben Schritt; (5) „nicht der Host" nennt auch das
  Gerät, aber nur, wenn der Gastgeber dieselbe Person ist. Heute fehlt es, und 2-09 und 2-11 brauchen es.
- Test zuerst: „Antwort auf einen unbekannten Weg trägt das Echo".
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-07 Mac: Chat entscheidet nur mit Echo** · schließt [B1], 14 Funde
- Ziel: Eine fremde Antwort beendet keine Aufnahme und keinen Raum und lässt keine zwei Geräte aufnehmen.
- Fertig wenn: (1) Ja auf Stop, Ja auf das Lebenszeichen, „Raum weg" und „abgemeldet" zählen nur mit dem richtigen
  Echo, sonst als Verbindungsverlust; (2) die 14 Funde sind grün und ihre Marken entfernt; (3) alle Kontrollen und die
  bestehenden Chat-Tests bleiben grün; (4) ein altes Echo zählt nicht.
- Test zuerst: die 14 Funde aus 2-04.
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-08 Mac: fremdes „nicht angemeldet" meldet die Team-Sitzung nicht ab** · schließt [R4], 8 Funde
- Ziel: Nur der eigene Server kann abmelden.
- Fertig wenn: (1) die 8 Funde für Abruf, Senden, Ereignisstrom und Seitenaufruf sind grün; (2) die echte Ablehnung des
  Servers meldet weiter ab; (3) der Weg für abgelehnte Änderungen bleibt unverändert.
- Test zuerst: die 8 Funde aus 2-03.
- Rolle: Mac-Kern (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-09 Mac: zweiter Stop nur für die eigene bestätigte Übernahme** · schließt [B2], 2 Funde
- Ziel: Ein eigener alter Raum endet auch dann, wenn die Antwort auf die Übernahme verloren ging.
- Fertig wenn: (1) beide Funde sind grün, auch nach einem Neustart der App; (2) nennt die Ablehnung ein anderes Gerät,
  eine andere Person oder eine andere Runde, folgt kein weiterer Stop; (3) gezählt wird auf der Leitung, mit
  Wiederholungen.
- Test zuerst: die 2 Funde aus 2-04.
- Rolle: Mac-Kern (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-10 iPhone: Chat entscheidet nur mit Echo**
- Ziel: Das iPhone folgt bei Stop, Lebenszeichen und „Raum weg" denselben Regeln wie der Mac.
- Fertig wenn: (1) die Entscheidungen aus 2-07 zählen auch hier nur mit dem richtigen Echo; (2) für jede Fundgruppe
  [B1-1] bis [B1-4] gibt es ein iPhone-Gegenstück gegen den echten Servercode, zuerst rot; (3) die Swift-Tests laufen
  zehnmal grün.
- Test zuerst: die iPhone-Gegenstücke; die 57 Fälle decken das iPhone nicht ab.
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-11 iPhone: nur der eigene Server meldet ab, zweiter Stop nur für die eigene Übernahme**
- Ziel: Die Regeln aus 2-08 und 2-09 gelten auch am iPhone.
- Fertig wenn: (1) vorher ist gelesen und getestet, ob ein fremdes „nicht angemeldet" das iPhone heute abmeldet; wenn
  ja, ist es behoben, wenn nein, bleibt der Test als Wächter; (2) der eigene alte Raum endet auch nach verlorener Antwort
  auf die Übernahme, auch nach einem Neustart der App; (3) die Grenzen aus 2-09 gelten gleich.
- Test zuerst: iPhone-Gegenstücke zu [R4] und [B2] gegen den echten Servercode.
- Rolle: iPhone-Logik (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-12 iPhone: offene Grenzen aus dem Bestand**
- Ziel: Jede bekannte iPhone-Grenze ist behoben oder bewusst benannt.
- Fertig wenn: (1) jede offene Grenze aus 2-01 hat einen Test gegen den echten Servercode; (2) was zwei gleichzeitige
  Aufnahmen zulässt, ist behoben; (3) was bleibt, steht mit Begründung in den bekannten Grenzen und ist dem Auftraggeber
  genannt; (4) zeigt 2-01 hier mehr als etwa 400 Zeilen Arbeit, wird dieser Teil dort geschnitten.
- Test zuerst: je Grenze ein Test, der den heutigen Zustand festhält.
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-13 Vereinfachung: Server** · Schnitt endgültig, falls D-4 den Vorschlag annimmt · V2, V3, V4
- Ziel: Der Server kennt eine Wartephase statt zwei, zeigt einen Raum erst nach dem ersten Lebenszeichen und nimmt eine
  wiederholte Annahme an.
- Fertig wenn: (1) nach der verlorenen Minute sind alle im Raum zugleich gefragt, 5 Minuten lang, der Erste bekommt die
  Aufnahme, und schreiben geht weiter; `frozen`, die Reihenfolge und die Ablehnungen am Server sind weg; (2) ein Raum ohne
  erstes Lebenszeichen ist für niemanden sichtbar und endet nach einer Minute; (3) dasselbe Gerät bekommt auf eine zweite
  Annahme dasselbe Ja mit derselben Runde, solange es Gastgeber ist, und das erneuert auch die Minute am Server; (4) der
  Titel darf fehlen; (5) die Versionsnummer des Chats ist 2, und beide Apps nehmen nur noch 2 an; (6) jede gestrichene
  Regel ist weg, nicht nur abgeschaltet; (7) die Fälle verhalten sich wie in `docs/chat/prueffaelle.md` angesagt; (8) der
  Vertrag ist im selben Schritt angepasst; (9) weniger Zeilen als vorher.
- Test zuerst: je gestrichener Regel der Fall, der das neue Verhalten festhält.
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**2-14 Vereinfachung: Mac** · Schnitt endgültig, falls D-4 den Vorschlag annimmt · V2 bis V7
- Ziel: Der Mac braucht kein Gedächtnis mehr für verlorene Antworten und zeigt nur noch drei Angebote und zwei Pausengründe.
- Fertig wenn: (1) `making`, `claimed` und das Nachsehen nach einer verlorenen Antwort sind weg, der Schutz aus Regel M40
  (der Raum gehört schon jemand anderem) bleibt; (2) nimmt dieser Mac nichts auf, obwohl der Server ihn als Gastgeber
  nennt, schweigt er und bietet das Übernehmen an; die Minute beginnt, sobald das erste Lebenszeichen abgeschickt ist, und
  ohne Antwort darauf pausiert die Aufnahme; (3) „Aufnahme anfragen" ist weg; (4) ein Stop wird alle 5 Sekunden
  wiederholt, höchstens 10 Minuten, beim Beenden der App und beim Abschalten des Chats nur zweimal kurz; (5) bei einem
  privaten Meeting gehen weder Titel noch Termin an den Server (PRD); (6) die Fälle verhalten sich wie angesagt; (7)
  weniger Zeilen als vorher.
- Test zuerst: wie 2-13, dazu „die Antwort auf das erste Lebenszeichen geht verloren, und nie nehmen zwei auf".
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**2-15 Vereinfachung: iPhone** · Schnitt endgültig, falls D-4 den Vorschlag annimmt · V2 bis V7
- Ziel und Fertig wenn: wie 2-14, für das iPhone (`asked`, `unheard`, `neverSent`, `claiming`). Ein Stop überlebt weiter einen
  Neustart der App. Zusätzlich: Die Anfrage „Aufnahme anfragen" ist auch am Server und im Vertrag weg.
- Test zuerst: wie 2-14.
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**2-16 Interner Chat am Mac: keine KI, keine externen Inhalte**
- Ziel: Was im Chat steht, bleibt zwischen Teamserver und den Geräten der Teilnehmenden.
- Fertig wenn: (1) kein Chattext, Anhang oder Name geht an einen KI-Dienst oder in eine Eingabe für ein Sprachmodell,
  auch nicht über Zusammenfassung, „Fragen" oder die Agenten-Schnittstelle; (2) der Chat lädt nichts von außerhalb des
  Teamservers: keine Linkvorschau, kein fremdes Bild, keine fremde Schrift; (3) Links werden als Text gezeigt und nur auf
  Klick im Systembrowser geöffnet; (4) ein Netzwerktest zeigt für Chatfenster und Seitenleiste nur den Teamserver.
- Test zuerst: der Netzwerktest und ein Wächtertest über alle Eingaben an Sprachmodelle. Ist einer davon schon grün,
  bleibt er als Wächter; ist er rot, ist das ein Fund mit eigenem Fix in diesem Teil.
- Rolle: Mac-Kern (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-17 Interner Chat am iPhone: keine KI, keine externen Inhalte**
- Ziel und Fertig wenn: wie 2-16, für das iPhone; der Netzwerktest läuft im Simulator ohne sichtbares Fenster.
- Test zuerst: wie 2-16.
- Rolle: iPhone-Logik (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**2-18 Sichtbares am Chat**
- Ziel: Die offenen Punkte der letzten visuellen Prüfung sind zu.
- Fertig wenn: (1) Kontrast überall mindestens 4,5:1, hell und dunkel; (2) ein abgeschlossener Teamwechsel am Mac ist
  mit neuem Teamnamen belegt, Abbrechen behält das alte Team; (3) die Liste der bekannten Grenzen entspricht dem Stand
  nach 2-07 bis 2-15.
- Test zuerst: Kontrastmessung der betroffenen Flächen.
- Rolle: Oberfläche (Astra) · Umfang: ~250 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**2-19 Die 18 echten Freigabetests** · Zeitpunkt nach D-6
- Ziel: Belegt ist, was die Gegenseite bei einer Bildschirmfreigabe sieht.
- Fertig wenn: (1) 18 von 18 Zellen bestanden: Zoom, Teams und Google Meet, Deutsch und Englisch, 12 am Mac (ganzer
  Bildschirm und Fenster), 6 am iPhone; (2) echte Empfängerseite, aufgezeichnet und Bild für Bild ausgewertet; (3) nur
  erfundene Daten mit Markertexten; (4) alles auf genau dem Commit, der freigegeben werden soll; (5) bis dahin bleiben
  alle drei Schalter aus; (6) jede spätere Änderung an Chatfenster, Präsentationsschutz, Bildschirmwächter oder
  Aufnahmeansicht macht die betroffenen Zeilen ungültig.
- Prüfung statt Test: je Zelle die Aufnahme der Empfängerseite, mit Commit und Versionen; eine Zelle ohne Aufnahme zählt
  als nicht gelaufen.
- Braucht vom Auftraggeber: Testkonten bei den drei Diensten, ein Empfängergerät, einen signierten Build fürs iPhone.
- Rolle: Auftraggeber mit Root · Umfang: kein Code · Prüfung: unabhängige Auswertung der Aufnahmen · Status: offen · Commit: –

**Gate G-2:** ganzer Diff der Etappe. GO heißt „bereit für die Freigabetests", nicht „Beta".

### 7.1 Zuordnung der 57 Fälle (Stand nach 2-02)

| Gruppe | Fälle | Funde | Kontrollen | Behoben in | Entfällt |
|---|---|---|---|---|---|
| [R4] fremdes „nicht angemeldet" auf Abruf, Senden, Ereignisstrom, Seitenaufruf | 16 | 8 | 8 | 2-08 | 0 |
| [B1-1] letzter Stop nach Abmelden oder Abschalten | 16 | 8 | 8 | 2-07 | 0 |
| [B1-2] Lebenszeichen mit fremder Ablehnung | 9 | 3 | 6 | 2-07 | 0 |
| [B1-3] Stop gedrückt, fremde Antwort | 6 | 2 | 4 | 2-07 | 0 |
| [B1-4] zwischengespeicherte Antwort und toter Strom | 4 | 1 | 3 | 2-07 | 0 |
| [B2] eigener alter Raum nach verlorener Übernahme, auch nach Neustart | 6 | 2 | 4 | 2-09 | 0 |
| Summe Chat-Datei | 41 | 16 | 25 | | 0 |
| **Summe** | **57** | **24** | **33** | | **0** |

Je Fall eine Zeile steht in `docs/chat/prueffaelle.md`. Die 33 Kontrollen bleiben in jedem Teil grün. Die Aufteilung der
25 Chat-Kontrollen auf die Gruppen stammt aus dem Neubau der Fälle in 2-01.

---

## 8. Etappe 3: Self-Hosting, Admin-Dashboard und die Fünf-Minuten-Frist

Ziel: Ein Kunde startet seinen Server mit Compose, legt Konten direkt dort an und verwaltet Nutzer, Teams, Speicher und
Einstellungen in einem Dashboard, das aussieht wie die App.

**3-01 Compose für Betreiber**
- Ziel: Ein Befehl startet einen brauchbaren, sicheren Server.
- Fertig wenn: (1) der Server startet nicht mit fehlendem oder mit dem Beispiel-Geheimnis und nennt die fehlende
  Einstellung; (2) die Bereitschaftsprüfung prüft die Datenbank; (3) Daten liegen in einem benannten Datenbereich und
  überleben ein Upgrade; (4) die Anleitung führt von null bis zum ersten Konto und nennt Backup und Upgrade, auch dass
  Backups nie Geteiltes nur verschlüsselt enthalten und dem Betreiber keine Wiederherstellung davon erlauben, früher
  Geteiltes aber im Klartext, bis sie abgelaufen sind.
- Test zuerst: „Start mit Beispiel-Geheimnis" (Soll: Abbruch).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-02 Ersteinrichtung und Server-Admin** · wartet auf D-9
- Ziel: Das erste Konto entsteht direkt am Kundenserver, ohne Cloud und ohne fremden Dienst.
- Fertig wenn: (1) vor der Einrichtung nimmt der Server keine Registrierung an; (2) der Server-Admin wird nach D-9
  benannt, niemand wird es von selbst; ein Einmal-Code gilt kurz und einmal; (3) ohne Mailversand gibt der Betreiber den
  Link nur weiter; zustimmen kann allein die Person in ihrer eigenen Sitzung (1-14b). Kein Weg der Einrichtung und kein
  Admin-Weg bestätigt eine Adresse oder setzt etwas an ihrer Stelle zurück, als Wächtertest; (4) der letzte Server-Admin
  lässt sich nicht entfernen.
- Test zuerst: „Registrierung vor der Einrichtung" (Soll: abgelehnt) und „Server-Admin bestätigt ein fremdes Konto" (Soll:
  kein Weg).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: wartet auf Entscheidung · Commit: –

**3-03 Mac: Konto am eigenen Server**
- Ziel: Unter „Eigener Server" gibt die Person eine Adresse ein und legt dort ein Konto an oder meldet sich an.
- Fertig wenn: (1) die App prüft Auskunft und Version des Servers, bevor sie Zugangsdaten sendet; (2) außerhalb des
  lokalen Netzes nur verschlüsselt; (3) Zustände: nicht erreichbar, zu alt, Registrierung geschlossen.
- Test zuerst: „Zugangsdaten gehen an eine Adresse, die kein Meeting-Buddy-Server ist" (Soll: nichts gesendet).
- Rolle: Mac-Kern (Opus), Ansicht: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**3-04 iPhone: Konto am eigenen Server**
- Ziel, Fertig wenn, Test zuerst: wie 3-03, für das iPhone.
- Rolle: iPhone-Logik (Opus), Ansicht: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**3-05 Admin-Schnittstelle: Nutzer sehen**
- Ziel: Der Server-Admin sieht alle Konten.
- Fertig wenn: (1) Liste mit Stand der Bestätigung, letzter Anmeldung und Teams, in Seiten; (2) nur Server-Admins, nur
  mit Sitzung, nie mit Agentenzugang; (3) private Inhalte sind über keinen Admin-Weg abrufbar, auch nicht verschlüsselt, als
  Wächtertest über alle Admin-Wege.
- Test zuerst: „Team-Admin ruft die Nutzerliste des Servers ab" (Soll: abgelehnt).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-06 Admin-Schnittstelle: Nutzer sperren, Zugänge beenden**
- Ziel: Der Server-Admin nimmt einem Konto den Zugang, ohne Daten zu löschen.
- Fertig wenn: (1) ein gesperrtes Konto kommt auf keinem Weg hinein: Passwort, Link, Anbieter, Agentenzugang, offener
  Strom; (2) Entsperren stellt den Zugang wieder her, Teams und Inhalte sind unverändert; (3) Sitzungen und
  Agentenzugänge eines Kontos lassen sich einzeln beenden; (4) der letzte Server-Admin lässt sich nicht sperren;
  (5) jede Handlung steht im Prüfprotokoll; (6) Sperren und Beenden ändern keine Schlüssel: Kein Admin gibt Geräte frei,
  widerruft ihre Schlüssel oder setzt die Wiederherstellung zurück, und die Antwort sagt das; nach Entsperren und neuer
  Anmeldung gleicht ein freigegebenes Gerät ohne neuen Code ab (1-34b).
- Test zuerst: „Gesperrtes Konto nutzt einen bestehenden Agentenzugang" (Soll: abgelehnt).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**3-07 Admin-Schnittstelle: Teams**
- Ziel: Der Server-Admin sieht Teams und ordnet Mitglieder und Rollen.
- Fertig wenn: (1) Liste der Teams mit Mitgliedern und Rollen; (2) die Beitrittsregel aus 1-12 gilt auch hier;
  (3) ein Team behält immer einen Admin; (4) Prüfprotokoll wie 3-06.
- Test zuerst: „Admin fügt ein unbestätigtes Konto hinzu" (Soll: abgelehnt).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-08 Admin-Schnittstelle: Speicher**
- Ziel: Der Server-Admin sieht, was wie viel Platz braucht.
- Fertig wenn: (1) Verbrauch gesamt und je Team: Datenbank, Ton, Anhänge; verschlüsseltes Privates nur als eine Summe
  für den ganzen Server; (2) nur Zahlen, nie Titel oder Inhalte;
  (3) die Zahlen stimmen auf den Altdaten mit einer Nachrechnung überein; (4) die Abfrage bremst den Betrieb nicht.
- Test zuerst: Nachrechnung auf den Altdaten.
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-09 Admin-Schnittstelle: Einstellungen**
- Ziel: Der Server-Admin ändert, was ohne Neustart gelten kann, und sieht den Rest.
- Fertig wenn: (1) änderbar: Registrierung offen oder zu, erlaubte Adressen und Domains, Chat an oder aus;
  (2) alles andere wird nur angezeigt, mit dem Hinweis, wo es gesetzt wird; (3) Geheimnisse sind über keinen Weg lesbar;
  (4) jede Änderung wird geprüft, steht im Prüfprotokoll und gilt für neue Anfragen sofort.
- Test zuerst: „Antwort der Einstellungen enthält ein Geheimnis" (Soll: nie).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**3-10 Dashboard: Gerüst, Anmeldung, Nutzer**
- Ziel: Eine Verwaltungsseite im Stil der App.
- Fertig wenn: (1) Farben, Schrift, Abstände und Bausteine der App; (2) nur für Server-Admins erreichbar, sonst
  Anmeldung; (3) Nutzerliste mit Suche, leerem Zustand, Ladezustand, Fehlerzustand; (4) Sperren verlangt eine
  Bestätigung mit Namen; (5) Desktop-Breite und 375 px.
- Test zuerst: Ablauftest „Nicht-Admin öffnet das Dashboard" (Soll: keine Daten).
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**3-11 Dashboard: Teams**
- Ziel und Fertig wenn: Teams, Mitglieder, Rollen; Ablehnungen aus 3-07 werden verständlich gezeigt; beide Breiten.
- Test zuerst: Ablauftest „letzten Admin entfernen" (Soll: verständliche Ablehnung).
- Rolle: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**3-12 Dashboard: Speicher und Einstellungen**
- Ziel und Fertig wenn: Verbrauch als Übersicht; Einstellungen mit klarer Trennung zwischen änderbar und nur angezeigt;
  beide Breiten.
- Test zuerst: Ablauftest „Einstellung ändern, Seite neu laden" (Soll: Wert bleibt).
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**3-13 Die ursprünglichen fünf Minuten bleiben**
- Ziel: Nimmt jemand die Aufnahme an und sein Mikrofon startet nicht, läuft die Wartezeit des Raums weiter, statt neu
  zu beginnen, auch wenn das mehrmals geschieht.
- Fertig wenn: (1) eine Annahme ohne Aufnahme lässt die Frist unverändert, mit anderen im Raum und allein; als Aufnahme
  zählt das erste Lebenszeichen als Gastgeber; (2) nach vier solchen Annahmen schließt der Raum zum ursprünglichen
  Zeitpunkt; (3) eine Annahme mit laufender Aufnahme beendet die Wartezeit wie bisher; (4) der Satz dazu in der
  Chat-Dokumentation und im Chat-Vertrag aus 2-05 stimmt.
- Vorgänger: 2-13. Entschieden in 2-02: Die Wartezeit bleibt, nur ihr Neustart entfällt. Kommt eine Annahme in der letzten
  Minute, darf sie ihre eigene Minute noch nutzen. Lehnt D-4 die eine Wartephase (V2) ab, bleibt auch die Reihenfolge der
  Angebote unverändert.
- Test zuerst: „Vier Annahmen ohne Aufnahme" (heute verlängert sich die Wartezeit jedes Mal).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-14 Abnahme Self-Hosting**
- Ziel: Ein Lauf vom leeren Rechner bis zum verwalteten Team, in der Testumgebung.
- Fertig wenn: Compose startet, Ersteinrichtung, Konto am Server, Team, Team-Abgleich und verschlüsselter privater
  Abgleich zweier Geräte, Dashboard, danach ein Upgrade von den Altdaten, nach dem beide Geräte weiter entschlüsseln;
  alles ohne Handgriff wiederholbar; kein Deploy.
- Test zuerst: dieser Lauf selbst.
- Rolle: Tests (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**Gate G-3:** ganzer Diff der Etappe, dazu Datenbankschritte, Sicherheit und die visuelle Prüfung des Dashboards.

---

## 9. Etappe 4: Meeting anklicken, beitreten, eigenes Google-Meet-Fenster

Ziel: Ein Klick auf das Meeting öffnet ein eigenes Fenster mit Google Meet, ohne Adresszeile und ohne freie Navigation,
rechts Transkript und Chat. Mikrofon, Kamera, Bildschirmfreigabe und Tonaufnahme funktionieren.

Heute gibt es kein eingebettetes Fenster dieser Art im Code. Die frühere Prüfung riet davon ab, solange Anmeldung und Ton
nicht belegt sind. Deshalb beginnt die Etappe mit einer Probe, und alle Teile ab 4-03 sind bis dahin vorläufig.

**4-01 Probe: unterstützte Anmeldung und Ton**
- Ziel: Vor dem Bau ist belegt, ob der Weg ohne Umgehung trägt.
- Fertig wenn: je Frage ein Ja oder Nein mit Beleg, in einer Wegwerf-Kopie: (1) Lässt Google die Anmeldung in einem
  eingebetteten Fenster zu, ohne geänderte Browserkennung und ohne anderen Trick? (2) Nimmt der vorhandene Aufnahmeweg
  die Gegenseite auf, wenn der Anruf im eigenen Fenster läuft? (3) Lassen sich Mikrofon, Kamera und Bildschirmfreigabe
  einzeln freigeben? (4) Bleibt der Schutz des Chats bei einer Bildschirmfreigabe unverändert?
- Prüfung statt Test: der Probenbericht; ein frischer Lauf prüft, dass kein Schritt eine Umgehung nutzt.
- Braucht vom Auftraggeber: ein Google-Testkonto und die Anmeldung von Hand.
- Rolle: Mac-Kern (Opus) · Umfang: kein Produktcode · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**4-02 Entscheidung D-7**
- Ziel: GO oder NO-GO für das Fenster.
- Fertig wenn: Sind alle vier Antworten Ja, werden 4-03 bis 4-09 endgültig geschnitten. Ist eine Nein, hält die Etappe
  an, und der Auftraggeber bekommt einen Vorschlag ohne Umgehung, etwa Meet im Systembrowser mit Transkript und Chat
  in einem angedockten Fenster daneben.
- Prüfung statt Test: Die Entscheidung steht mit Datum und den vier Antworten aus 4-01 in diesem Plan.
- Rolle: Root mit Auftraggeber · Umfang: kein Code · Prüfung: keine, kein Diff · Status: wartet auf Entscheidung · Commit: –

**4-03 Meet-Fenster: Gerüst** · vorläufig
- Ziel: Ein eigenes Fenster, das nur Meet zeigt.
- Fertig wenn: (1) eigene, abgeschottete Sitzung, getrennt von allem anderen in der App; (2) nur der Ursprung von Meet
  und der Anmeldung, nur verschlüsselt; (3) keine Adresszeile, keine freie Navigation: fremde Ziele öffnen im
  Systembrowser oder werden abgelehnt; (4) die Seite erreicht keine Funktion der App.
- Test zuerst: „Seite im Fenster navigiert zu einem fremden Ziel" (Soll: nicht im Fenster).
- Rolle: Mac-Kern (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**4-04 Meet-Fenster: Berechtigungen** · vorläufig
- Ziel: Mikrofon, Kamera und Bildschirmfreigabe funktionieren, und nichts sonst.
- Fertig wenn: (1) Standard ist Nein; (2) die drei Berechtigungen werden einzeln erteilt, nur für den Ursprung von Meet;
  (3) jede andere Anfrage der Seite wird abgelehnt; (4) fehlt die Berechtigung des Systems, sagt die App, wo sie erteilt
  wird.
- Test zuerst: „Seite fragt eine nicht gelistete Berechtigung an" (Soll: abgelehnt).
- Rolle: Mac-Kern (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**4-05 Meet-Fenster: Tonaufnahme** · vorläufig
- Ziel: Das Meeting wird aufgenommen, beide Seiten, ohne Doppelungen.
- Fertig wenn: (1) die Aufnahme startet erst nach dem Beitritt, nie im Warteraum; (2) eigene Stimme und Gegenseite sind
  getrennt vorhanden; (3) kein Satz steht doppelt im Transkript, mit Kopfhörer und mit Lautsprecher; (4) Verlassen oder
  Schließen beendet und speichert die Aufnahme.
- Test zuerst: Ablauf mit nachgebildetem Anruf: „Aufnahme läuft schon im Warteraum" (Soll: nein).
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**4-06 Einstieg: Meeting anklicken, beitreten** · vorläufig
- Ziel: Am Termin steht „Beitreten"; ein Klick führt ins Meeting.
- Fertig wenn: (1) ein Meet-Link öffnet das Meet-Fenster, jeder andere Link wie bisher den Systembrowser; (2) nur
  verschlüsselte Links; (3) der Knopf steht in Heute, in der Vorschau und in Anstehend; (4) ein zweiter Klick holt das
  offene Fenster nach vorn, statt ein zweites zu öffnen.
- Test zuerst: „Link mit unverschlüsseltem Ziel" (Soll: kein Beitritt).
- Rolle: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**4-07 Seitenleiste rechts: Transkript** · vorläufig
- Ziel: Rechts neben dem Anruf läuft das Transkript mit.
- Fertig wenn: (1) neue Sätze erscheinen ohne Springen, die Leiste folgt dem Ende, bis die Person scrollt; (2) Zustände:
  wartet auf Beitritt, Aufnahme pausiert, kein Ton; (3) die Leiste lässt sich schmaler ziehen und ausblenden; (4) bei
  kleiner Fensterbreite bleibt Meet bedienbar.
- Test zuerst: Ablauftest „Person scrollt nach oben, neuer Satz kommt" (Soll: Position bleibt).
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**4-08 Seitenleiste rechts: Chat** · vorläufig
- Ziel: Der interne Chat aus Etappe 2 sitzt unter oder neben dem Transkript.
- Fertig wenn: (1) derselbe Chat, keine zweite Logik; (2) die Regeln aus 2-16 gelten unverändert; (3) der Schutz bei
  Bildschirmfreigabe greift auch für diese Leiste; (4) der Teil nennt, welche Zeilen der Freigabetests er ungültig macht.
- Test zuerst: der Netzwerktest aus 2-16 für die neue Leiste.
- Rolle: Oberfläche (Astra) · Umfang: ~400 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**4-09 Abnahme am echten Anruf** · vorläufig
- Ziel: Der ganze Weg an einem echten Google-Meet-Anruf.
- Fertig wenn: (1) anklicken, beitreten, Mikrofon, Kamera, Bildschirm teilen, aufnehmen, verlassen; (2) beide Tonseiten
  im Ergebnis; (3) Transkript und Chat rechts; (4) Bildschirmfotos für 5-08; (5) nur Testkonten, erfundener Inhalt.
- Prüfung statt Test: Protokoll des Anrufs mit Commit und Versionen; die Tonspuren und das Transkript sind der Beleg.
- Braucht vom Auftraggeber: Google-Testkonto, zweite teilnehmende Person oder zweites Gerät.
- Rolle: Auftraggeber mit Root · Umfang: kein Code · Prüfung: unabhängige Auswertung · Status: offen · Commit: –

**Gate G-4:** ganzer Diff der Etappe, technisch, Sicherheit und visuell.

---

## 10. Etappe 5: iPhone und Widgets

Ziel: Widgets in klein, mittel und groß zeigen den nächsten Termin und führen mit einem Tipp ins Meeting. Alles läuft im
Simulator ohne sichtbares Fenster, und ein Satz Bildschirmfotos belegt den Stand.

Heute hat das iPhone nur die Anzeige der laufenden Aufnahme (Live-Aktivität), kein Widget für den Home-Bildschirm.

**5-01 Probe: Datenweg zum Widget**
- Ziel: Klar ist, wie der nächste Termin ins Widget kommt und welche Projektdateien das berührt.
- Fertig wenn: (1) ein Weg ist in einer Wegwerf-Kopie gezeigt; (2) die Liste der Projekt-, Signier- und
  Berechtigungsdateien, die sich ändern müssten, liegt vor; (3) belegt ist, ob ein unsignierter Build mit Widget im
  Simulator ohne sichtbares Fenster läuft; (4) Entscheidung D-8 ist vorbereitet.
- Prüfung statt Test: Probenbericht, von einem frischen Lauf gegengelesen.
- Rolle: iPhone-Logik (Opus) · Umfang: kein Produktcode · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**5-02 Widget-Modell**
- Ziel: Eine Stelle entscheidet, was ein Widget zeigt.
- Fertig wenn: (1) nächster Termin aus denselben Quellen wie „Anstehend", jeder Termin einmal; (2) Zustände: kein Termin
  heute, läuft gerade, kein Kalenderzugriff, abgemeldet; (3) Beitrittslink nur verschlüsselt; (4) im Speicher des Widgets
  liegen nur Titel, Zeit und Link, keine Teilnehmenden, keine Notizen; (5) der Zeitplan der Aktualisierung ist getestet.
- Test zuerst: Tabelle der Zustände als Tests, vor dem Modell.
- Rolle: iPhone-Logik (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**5-03 Widgets klein und mittel** · wartet auf D-8
- Ziel: Nächster Termin auf einen Blick.
- Fertig wenn: (1) klein: Titel, Zeit, Beitreten; mittel: dazu Ort oder Dienst und der Termin danach; (2) jeder Zustand
  aus 5-02 ist gestaltet; (3) hell, dunkel, getönt, große Schrift; (4) lange Titel brechen sauber.
- Test zuerst: Bildvergleich je Zustand und Größe.
- Rolle: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: wartet auf Entscheidung · Commit: –

**5-04 Widget groß** · wartet auf D-8
- Ziel: Der Tag im Überblick.
- Fertig wenn: (1) die nächsten Termine des Tages, der nächste hervorgehoben, je mit Beitreten; (2) Zustände, Farbschemata
  und Schriftgrößen wie 5-03.
- Test zuerst: Bildvergleich je Zustand.
- Rolle: Oberfläche (Astra) · Umfang: ~300 · Prüfung: Logik → Sicherheit → visuell · Status: wartet auf Entscheidung · Commit: –

**5-05 Direkter Beitritt aus dem Widget** · wartet auf D-8
- Ziel: Ein Tipp auf „Beitreten" führt ins Meeting.
- Fertig wenn: (1) genau ein Tipp bis zum Anrufdienst; (2) ohne Link öffnet der Tipp den Termin in der App;
  (3) ein ungültiger oder unverschlüsselter Link öffnet nichts und zeigt einen Hinweis; (4) ein fremder Aufruf des
  App-Links mit beliebigem Ziel wird abgelehnt.
- Test zuerst: „App-Link mit fremdem Ziel" (Soll: nichts geöffnet).
- Rolle: iPhone-Logik (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**5-06 iPhone: Start mit nächstem Termin**
- Ziel: Die App zeigt oben den nächsten Termin mit „Beitreten".
- Fertig wenn: (1) dieselbe Quelle wie das Widget; (2) Zustände wie 5-02; (3) hell, dunkel, große Schrift;
  (4) der Teil nennt, ob er die Aufnahmeansicht berührt und damit Zeilen der Freigabetests ungültig macht.
- Test zuerst: Ablauftest im Simulator ohne sichtbares Fenster.
- Rolle: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**5-07 Simulator ohne sichtbares Fenster**
- Ziel: Bauen, Testen und Fotografieren laufen, ohne dass ein Fenster aufgeht.
- Fertig wenn: (1) ein Skript baut unsigniert, startet den Simulator ohne Fenster, fährt die Ablauftests und legt Fotos
  ab; (2) es scheitert, wenn ein Test übersprungen würde oder ein Fenster nötig wäre; (3) hell und dunkel.
- Test zuerst: Lauf des Skripts mit einem absichtlich übersprungenen Test in einer Kopie (Soll: rot).
- Rolle: iPhone-Logik (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**5-08 Bildschirmfotos zum Stand**
- Ziel: Ein vollständiger Satz Fotos vom Ergebnis.
- Fertig wenn: (1) Start (Mac und iPhone); Meet-Fenster mit Transkript und Chat; Widgets klein, mittel, groß; Login
  (Mac, iPhone, Web); Admin (Desktop-Breite und 375 px); (2) abgelegt in dem Ordner, den der Auftrag nennt, außerhalb
  des Repos; (3) eine Übersicht nennt je Foto Commit, Datum und Gerät; (4) nur erfundene Daten; (5) steht das
  Meet-Fenster wegen D-7 nicht, sagt die Übersicht das statt eines Ersatzfotos.
- Prüfung statt Test: Vollständigkeit gegen diese Liste durch die visuelle Prüfung.
- Rolle: Oberfläche (Astra) · Umfang: kein Code · Prüfung: visuell · Status: offen · Commit: –

**5-09 Eigenständige Testansicht über Tailscale** · verbindlich nach D-10
- Ziel: Der Auftraggeber meldet sich von seinen eigenen Geräten aus an und sieht den Stand, ohne Deploy.
- Vorgänger: 1-01b.
- Fertig wenn: (1) die Ansicht ist ein eigener, benannter Modus mit eigenem Compose-Projekt, eigenen Ports und eigenen
  Daten; das Startskript lässt genau diesen zweiten Projektnamen zu. Der Normalfall aus 1-01 bleibt unverändert nur lokal
  erreichbar: Seine Tests bleiben grün, auch während die Ansicht läuft, und die Ansicht hat eigene Tests; (2) sie antwortet
  nur an der einen Tailscale-Adresse, die der Auftrag nennt. Die Adresse liest das Skript aus einer Datei außerhalb des
  Arbeitsbaums; fehlt sie oder gehört sie nicht zur Tailscale-Schnittstelle dieses Rechners, bricht der Start ab; (3) weder
  Adresse noch Zugangsdaten stehen im Repo, in Commits oder in einer Datei im Arbeitsbaum, auch nicht in einer unverfolgten;
  ein Test vergleicht alle Dateien des Arbeitsbaums mit beiden; (4) keine öffentliche Freigabe: Lokales Netz und
  öffentliche Adresse antworten nicht, eine öffentliche Weiterleitung von Tailscale ist aus, beides wird vor jeder Übergabe
  geprüft; (5) Datenbank und Mail-Auffangdienst bleiben nur lokal erreichbar; (6) nur erfundene Konten und Inhalte, keine
  Verbindung zu Daten, Schlüsseln oder Netzen der laufenden Installation; (7) die Anmeldung ist möglich: Der Server kennt
  die Tailscale-Adresse als eigene Adresse und zugelassenen Ursprung; die Zugangsdaten eines erfundenen, schon bestätigten
  Kontos entstehen beim Start und liegen außerhalb des Arbeitsbaums, nur für den eigenen Benutzer lesbar; kein Schritt
  braucht eine Mail; (8) Zugriff geprüft von einem eigenen Gerät im Tailnet: Mit den Zugangsdaten gelingt die Anmeldung und
  Inhalte erscheinen, ohne oder mit falschen erscheint nichts; wer sonst im Tailnet die Ansicht erreichen könnte, ist
  benannt; (9) standardmäßig aus, ein Befehl startet und einer stoppt; danach antwortet die Adresse nicht mehr und die
  Zugangsdaten gelten nicht mehr.
- Umfang der Ansicht: die Webseiten des Servers, also Anmeldung, Konto und Dashboard. Mac- und iPhone-App gehören nicht dazu.
- Test zuerst: „Anmeldung über die Adresse der Ansicht gelingt" (heute rot: Der Testserver kennt nur die lokale Adresse) und
  „Dienst antwortet im lokalen Netz oder an einer öffentlichen Adresse" (Soll: nein).
- Braucht vom Auftraggeber: einmal anmelden auf einem eigenen Gerät im Tailnet.
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**Gate G-5 und Schlussabnahme:** ganzer Diff der Etappe; danach, je nach D-6, die 18 Freigabetests (2-19) auf dem
endgültigen Commit und ein Lauf auf einem echten iPhone mit signiertem Build.

---

## 11. Zurückgestellt (nicht Teil des Auftrags vom 31.12.)

| Thema | Grund |
|---|---|
| Update-Weg absichern | eigener Auftrag; bis dahin wird kein Release gebaut. Nur die Lücke, über die ein Teamserver den Schutz aus D-2 umgehen könnte, schließt 1-54 |
| Update über den Teamserver trotz privatem Abgleich | braucht einen Herausgeber und dessen Schlüssel (D-12); bis dahin lehnt 1-54 es ab |
| Prüfnetz in der CI für diesen Branch | braucht einen Push und eingeschaltete Actions, also den Root; bis dahin laufen alle Prüfungen lokal |
| Kontolöschung mit Anonymisierung | braucht eigene Entscheidungen zu Fristen und Nachfolge; verschlüsseltes Privates löscht die Person schon mit 1-31 |
| Private Tonaufnahmen abgleichen | nicht im Auftrag; sie bleiben auf dem Gerät |
| Privater Abgleich unter Windows, Linux und im Web | Auftrag nennt Macs und iPhone; eine Web-App vom Server könnte der Betreiber verändern |
| Team-Inhalte vor dem Betreiber verschlüsseln | D-2 betrifft nur Privates; der Teamserver braucht den Text für Rollen, Zusammenführen und Agentenzugänge |
| Externes Gutachten zur Verschlüsselung | Geldfrage; empfohlen, bevor Fremde den privaten Abgleich nutzen |
| Einladungen per Link | 1-12 regelt nur, wer beitreten darf; der Einladungsweg folgt später |
| Aufräumen alter Reste und toter Code | nur, wo ein Teil dieses Plans die Stelle ohnehin anfasst |
| iPhone-Distribution, Lizenznachweise, Marken | erst vor einer Veröffentlichung |
| Sicheres Rückspielen eines Backups | eigenes Vorhaben; bis dahin ausdrücklich nicht unterstützt (1-03, 1-07) |

## 12. Abdeckung: Auftrag → Teile

| Auftrag | Teile |
|---|---|
| Echte Konten mit E-Mail und Google | 1-17 bis 1-20, 1-22, 1-23; echter Lauf nach D-3 |
| Apple optional | 1-21 |
| Abmeldung beendet den Aufgabenstrom | 1-09, 1-10, 1-11 |
| Unbestätigte Agentenzugänge nach erster Bestätigung ungültig | 1-16 |
| Sicherer Bestätigungsweg ohne überraschenden Verlust von Passwort oder Verknüpfung, ohne Fremdzugriff | D-1, D-13, 1-14, 1-14b, 1-15, 1-24 |
| Betreiber stimmt nicht für Nutzer zu | D-1, 1-14b, 1-17, 3-02 |
| Bestehende Mitgliedschaften erhalten, neue nur bestätigt | 1-12, 1-13, 3-07 |
| Abgleich von Meetings, Transkripten, Einstellungen zwischen iPhone und mehreren Macs | 1-03b bis 1-08, 1-31, 1-32, 1-46 bis 1-51, 1-47b, 1-50b, 1-55, 1-57, 1-59 |
| Privates auch vor dem Betreiber geschützt, Standard aus | D-2, D-11, Schutzmodell, 1-25, 1-27 bis 1-35, 1-33b, 1-33c, 1-52 bis 1-55, 1-57, 1-60 |
| Zwischen privat und geteilt wechseln; Rücknahme leert Text, Termin, Teilnehmende, Ton und Abhängiges, Grenzen ehrlich | D-14, 1-03b, 1-26, 1-33, 1-33b, 1-33c, 1-47b, 1-50b, 1-60b |
| Erzwungenes Abmelden sperrt Schlüssel und löscht keinen | 1-18, 1-25, 1-30, 1-34b, 1-35b, 1-59, 3-06 |
| Neue Geräte durch ein bestätigtes Gerät freigeben, Widerruf, Schlüsselwechsel | 1-25, 1-30, 1-36 bis 1-39, 1-56, 1-58 |
| Wiederherstellung per E-Mail, kein Offline-Code, Grenzen verständlich | 1-25, 1-27, 1-40 bis 1-43, 1-55 bis 1-58 |
| Tests: alle Geräte weg, falsches Konto, Zustellung gescheitert, Datei manipuliert, Server ohne Geheimnis | 1-40 bis 1-43, 1-60 |
| Manipulierte Daten erkennen | 1-28, 1-29, 1-32, 1-44, 1-45, 1-60 |
| Kein Klartext über Titel, Suchindex, Vorschau, Protokolle, KI, Abgleich, Backups | 1-25, 1-33 bis 1-33c, 1-52, 1-53, 1-60, 1-60b |
| Anmeldung und Reset geben keinen Schlüssel | D-1, 1-14, 1-18, 1-30, 1-42 |
| Konflikt- und Datenschutzregeln, auch offline | D-2, 1-25, 1-26, 1-47, 1-48, 1-50, 1-51 |
| Chat: Bestand analysieren, Vereinfachung vorschlagen, umsetzen | 2-01, 2-02, 2-13 bis 2-15 |
| 57 Fälle zuordnen, verbliebene beheben | 2-02, 2-03, 2-04, 7.1, 2-07 bis 2-12 |
| Interner Chat, keine KI, keine externen Inhalte | 2-16, 2-17 |
| Beta erst nach 18 echten Freigabetests mit Zoom, Teams, Meet | 2-19, D-6, Schlussabnahme |
| Self-Hosting per Compose | 3-01, 3-14 |
| Konto direkt am Kundenserver | 3-02, 3-03, 3-04 |
| Admin-Dashboard im App-Stil für Nutzer, Teams, Speicher, Einstellungen | 3-05 bis 3-12 |
| Ursprüngliche fünf Minuten bei Mikrofonfehler trotz wiederholter Annahme | 3-13 |
| Meeting anklicken, beitreten | 4-06 |
| Eigenes Google-Meet-Fenster ohne Browsernavigation | 4-03 |
| Transkript und Chat rechts | 4-07, 4-08 |
| Unterstützten Login und Ton früh prüfen, keine Umgehung | 4-01, 4-02, D-7 |
| Mikrofon, Kamera, Bildschirm, Tonaufnahme | 4-04, 4-05, 4-09 |
| iPhone und Widgets klein, mittel, groß mit nächstem Termin und direktem Beitritt | 5-01 bis 5-06, D-8 |
| Simulator ohne sichtbare Oberfläche | 5-07, dazu 1-23, 1-57, 1-58, 2-17 |
| Bildschirmfotos Start, Meet mit Transkript und Chat, Widgets, Login, Admin | 5-08 |
| Eigenständige, isolierte Tailscale-Testansicht mit prüfbarer Anmeldung, nur privat, ohne Deploy | 5-09, D-10 |
| Etwa 400 Zeilen je Teil, Test zuerst, Rollen, zwei Reviews nacheinander, visuelle Prüfung, Funktionsregister | Abschnitt 1 und 2, je Teil die Zeilen „Test zuerst" und „Rolle" |
| Neue und erledigte Arbeit getrennt | Abschnitt 3 und 4 gegen Abschnitt 6 bis 10 |

## 13. Grenzen dieses Plans

- Für diesen Plan lief kein Test, kein Build, kein Gerät. Gelesen wurden die Eingänge aus Abschnitt 4 und gezielt Code:
  Anmeldung, Ereignisstrom, Agentenzugänge, Wartefristen des Chats, Abgleich am Mac, Compose-Datei, Widget-Ziel am iPhone.
  Für die Fassung vom 2027-01-01 dazu: Schlüsselablage und Verschlüsselung in beiden Apps, Rücknahme einer Freigabe,
  App-Update über den Teamserver. Für die Überarbeitung nach dem ersten Plan-Review dazu: alle Spalten des Datenbankschemas,
  Tonablage, Prüfprotokoll, Abruf nach einer Rücknahme, Zeiteinträge, Aufnahme-Reservierung, Anzeige „geteilt" am iPhone.
  „Laut Code" heißt gelesen, nicht ausgeführt.
  Von der Roadmap wurden Vorgaben, Entscheidungen, Schnittstellen, Phasen und offene Fragen gelesen, die Abnahmematrix
  und der Löschvertrag nicht.
- Mit D-2 wuchs Etappe 1 von 37 auf 60 Teile. Dazu kommen 1-01b aus den Reviews von 1-01 und acht Teile aus dem ersten
  Plan-Review: 1-14b, 1-33b, 1-33c, 1-34b, 1-35b, 1-47b, 1-50b und 1-60b, 1-03b aus den Reviews von 1-02
  und 1-03c und 1-03d aus dem Logik-Review von 1-03, zusammen 72. Nach den Reviews der Korrekturrunde wurde 1-03b in vier
  Teile geschnitten, und 1-03e kam dazu: zusammen 76. Nach den Reviews von 1-03b-3 wurde 1-03b-4 in drei Teile geschnitten:
  zusammen 78, und vor dem Bau von 1-03b-4b dieser in zwei: zusammen 79. Aus den Reviews
  von 1-03b-4b-1 kam 1-03f dazu: zusammen 80, aus D-17 und den Reviews von 1-03f 1-03g bis 1-03i: zusammen 83, aus den Reviews
  von 1-03g und 1-03h 1-03j und 1-03k: zusammen 85, aus dem Logik-Review von 1-03j 1-03l: zusammen 86, aus dem Neuschnitt
  von 1-03j 1-03j-1 bis 1-03j-5: zusammen 91. Die Umfänge sind geschätzt.
  2-13 bis 2-15 sind nach 2-02 geschnitten und warten auf D-4. Vorläufig geschnitten sind 4-03 bis 4-09 (bis D-7) und
  5-03 bis 5-05 (bis D-8).
- Die 57 Prüffälle sind neu geschrieben, nicht das verlorene geprüfte Original, und in 2-01 noch einmal neu gebaut. Ein
  frischer Lauf hat sie dort geprüft. Das Ergebnis steht in `docs/chat/prueffaelle.md`.
- Die Aussagen zur Anmeldung stammen aus Läufen mit nachgebildeten Anbietern und einer Ersatzdatenbank. Echte Anbieter,
  Postgres 16 im Server-Abbild und der Weg der iPhone-App über den Anbieter sind nicht gelaufen.
- Ob Google die Anmeldung in einem eingebetteten Fenster zulässt, ist offen. Deshalb steht 4-01 vor allem anderen in
  Etappe 4.
- Das Schutzmodell ist ein Entwurf. Es gilt als geprüft erst nach beiden Reviews von 1-25. Ob Mailprogramme den Anhang wie
  vorgesehen annehmen und zurückgeben, zeigt erst 1-27; echte Zustellung zeigt erst 1-60.
- Der private Abgleich braucht Mac-Builds mit fester Signatur. Ohne sie bleibt er auf diesem Mac aus. Die Zustimmung dazu
  (D-11) steht aus; bis heute ist für diesen Plan nichts signiert.
- Eine lokale Entwicklungssignatur trägt Probe und eigene Geräte. Ein Weg, die App an andere zu geben, ist sie nicht (D-12).
- Das erste Plan-Review (2027-01-01, Fassung `3e5e3501`) urteilte: D-1 und D-10 GO mit Auflagen, D-2 NO-GO. Das zweite
  (Fassung `ad7ca4b3`) urteilte: D-1 und D-10 GO mit Auflagen; D-2 GO mit Auflagen für 1-25, 1-26 und 1-28 bis 1-33c,
  OPEN für 1-27 und alles ab 1-34, bis D-11 beantwortet ist. Seine Auflagen stehen in 14.2. Sie sind zugeordnet, noch
  nicht in die Texte der Teile eingearbeitet.

## 14. Befunde des ersten Plan-Reviews → Teile

| Befund | Worum es ging | Eingearbeitet in |
|---|---|---|
| [P-B1] | Niemand lieferte signierte Builds; Herausgeber ungeklärt | D-11, D-12, D-8, Regel 8, 1-27, 1-34, 1-35, 1-54 (kommt jetzt ohne Herausgeberschlüssel aus), 1-60, G-1 |
| [P-B2] | Nach Rücknahme blieben Teilnehmende, Termin, Kalenderkennung und Ton am Server | Schutzmodell „Zurücknehmen", 1-02, 1-33, 1-33b, 1-60b, D-14. Beim Nachlesen gefunden: Zeiteinträge und Reservierung, 1-33c, 1-52, D-15 |
| [P-A1] | Verlustfreier Weg trägt nur ohne Sitzung am Passwort vorbei; was daneben besteht | 1-14, 1-14b, 1-24, D-13 |
| [P-A2] | Agentenzugänge enden auch auf dem verlustfreien Weg | 1-14, 1-14b, 1-16, 1-18, 1-24 |
| [P-A3] | Ohne Mailversand lag der Link beim Betreiber | D-1, 1-14b, 1-17, 1-24, 3-02 |
| [P-A4] | Probe braucht empfangene Mail und signierte Builds | 1-27, jetzt zuerst und mit „Braucht vom Auftraggeber" |
| [P-A5] | Erzwungenes Abmelden durfte Schlüssel löschen | Schutzmodell „Abmelden und Schlüssel", 1-14, 1-18, 1-25, 1-30, 1-34, 1-34b, 1-35b, 1-59, 3-06 |
| [P-A6] | Übergang zwischen privat und geteilt fehlte, auch am iPhone | 1-26, 1-47b, 1-50b, 1-59, 1-60b |
| [P-A7] | Ansicht widersprach „nur lokal" aus 1-01 | 5-09, eigener Modus |
| [P-A8] | Kein Anmeldeweg vom Tailnet-Gerät | 5-09, Punkte 7 und 8 |
| [P-A9] | Adresse stand im Arbeitsbaum eines öffentlichen Repos | D-10, 5-09, Punkte 2 und 3 |
| [P-H1] | Prüfregel für das Postfach | Schutzmodell, 1-25, 1-40, 1-41 |
| [P-H2] | Alte Einträge nach einem Schlüsselwechsel | Schutzmodell, 1-25, 1-30, 1-38, 1-39, 1-42, 1-43, 1-60 |
| [P-H3] | Keine gültige Maildatei, solange der Abgleich ruht | als Grenze benannt: Schutzmodell, 1-55, 1-57. Die Reihenfolge bleibt, weil eine länger aufbewahrte alte Kopie den Wechsel nach einer verlorenen Mail entwerten würde |
| [P-H4] | Kein Ausgang aus „Geräte halten an" | 1-25, 1-31, 1-42, 1-44, 1-56, 1-58, 1-59 |
| [P-H5] | Entsperrt gestohlenes Gerät sperrt andere aus | Schutzmodell, Tabelle und Grenzen |
| [P-H6] | Keine eigene Kryptoprüfung im Review | unverändert: Review von 1-25, externes Gutachten in Abschnitt 11 |
| [P-A10] | Oberfläche der Ansicht nicht genannt | 5-09: nur die Webseiten des Servers |
| [P-A11] | Ansicht kommt als Letztes | nicht geändert; früher nur auf Wunsch des Auftraggebers |
| D-9 | offen; Spalte „Vor" nannte nur 3-02 | bleibt offen; Spalte ergänzt |

### 14.1 Folgehinweise der beiden Reviews von 1-02 → Teile

Logik (L) und Sicherheit (S), Belege in `1-02/fix1/`.

| Hinweis | Teil |
|---|---|
| L-N1, S-L1: jede Antwort eines Kontos ohne heutigen Zugriff, auch `ok`, auch über ein anderes Team, für entfernte Mitglieder und gelöschte Meetings | 1-03 (Vertrag), 1-03b |
| S: Was eine Antwort ohne Inhalt noch verraten darf | 1-03, 1-03b-1: nur `forbidden` und `no_access` |
| L-N1, L-N4, S-S4: In den Altdaten fehlen `ok` mit ganzem Meeting, `merged` mit eigenem Transkript und Konfliktkopie, je ein `conflict` zu Zusammenfassung und Aufgabe, alle in Pauls Konto. Die Konfliktkopie trägt einen Platzhalter, der Server schreibt den Titel des Meetings hinein, wenn das Gerät keinen sendet. `mut-refused` ließ sich am Server nicht erzeugen | 1-03b-4b-2 (1) |
| L-N2: Werte von `mut-share`, `mut-note` und `mut-refused`, dazu Team und Datum jeder Quittung, im Test binden | 1-03b-4b-2 (1) |
| L-F6: Wer die Altdaten ändert, schreibt keine Zeile über 160 Zeichen dazu | 1-03b-4b-2 |
| L-N3: Vertrag und Quittung schwiegen zum Zugriff; die Beispielantwort bindet keine Wiederholung | 1-03, 1-06 |
| S-L2: Passt die Wiederholung nicht zur gespeicherten Änderung | 1-06 (4) |
| L-N5: Größe mit üblichem Transkript messen, der Tonverweis zählt mit | 1-06 (3) |
| S-S1, S-S3: Der Erzeuger füllt nur Wegwerf-Datenbanken, mit je Lauf gewürfeltem Schlüssel und Passwort, nie mit Schlüsseln einer Umgebung in Benutzung; die Ausgabe von `dumpRows` einer anderen Datenbank kommt in kein Protokoll; sein zusammengesetztes SQL ist kein Muster für Produktcode | 1-07 und jeder Upgrade-Test |
| L-F5: Das Änderungsprotokoll der Altdaten hat zum zurückgenommenen Meeting und dem, was daran hängt, 6 Einträge, der Server schriebe 13 | 1-08 |
| L-F4, S: In den Altdaten fehlen Sitzungen und Agentenzugänge, darunter ein entferntes Mitglied mit noch gültiger Sitzung | 1-09, 1-16 |
| S: Wer entfernt und wieder aufgenommen wird, hat an geteilten Meetings sofort seine alte Rolle zurück, auch wenn er jetzt nur lesen soll (gemessen in 1-03). Empfehlung: Beim Entfernen gehen auch die Teilnehmerzeilen; bestehende Mitgliedschaften berührt das nicht. Test zuerst | 1-12 |
| L-F4, S-S2: In den Altdaten fehlen Bestätigungen und Google-Tokens; die Google-Kennungen sollen erkennbar erfunden sein | 1-14 |
| L-F4: In den Altdaten fehlt eine Reservierung, die zum zurückgenommenen Meeting gehört; auch fehlgeschlagene Beitrittsversuche im Chat sind leer | 1-33 (2), (6); 1-33b (6) |
| S: Die eigenen Notizen an einem zurückgenommenen Meeting liefert der Abruf ihren Verfassern heute nicht, die Aufgabe und den Zeiteintrag mit Titel aber doch. „Für ihre Verfasser abrufbar" genau festlegen | 1-33 (8), nach D-14 |
| S: Der Tonverweis in gespeicherten Antworten gehört in die Liste „wird geleert" | 1-33 (6), 1-33b (3) |
| S: Drei Prüfungen in `legacyData.test.ts` halten heutiges Verhalten fest, das D-14 noch entscheidet: Paul liest Aufgabe, Zeiteintrag mit Titel und im Chat des zurückgenommenen Meetings auch Veras Beiträge. Neu entscheiden, nie als Begründung nehmen | 1-33, 1-33b |
| L, S: Zugriffsregeln und Altdaten liefen nur auf der Test-Datenbank im Prozess, nicht auf Postgres 16; die zweite Speicherart war nicht gemessen (seit 1-03 gemessen) | Zugriffsregeln: jeder Teil von 1-03b; Altdaten auf Postgres 16: 1-03b-4b-2, ohne den Port aus 1-01 zu öffnen |

### 14.2 Auflagen des zweiten Plan-Reviews → Teile

Wortlaut und Korrektur je Nummer in `plan-3112-review2.txt`. Wer den Teil baut, arbeitet sie vorher ein.

| Auflage | Teil |
|---|---|
| N1 Agentenzugänge und Verknüpfungen beim Reset zeigen und einzeln beenden | 1-18 |
| N2 Wächterliste auch über jeden Weg, der eine Verknüpfung setzt | 1-14b, 1-21 |
| N3 Regel gegen Updates vom Teamserver schon vor dem Einschalten, kein Nachsignieren | 1-54, vor 1-25; Hinweis in 1-55 |
| N4 Probe-Builds aktualisieren sich nie; Ablauf der Entwicklungssignatur nennen | 1-27, Frage D-11 |
| N5 Jede Spalte jeder Tabelle in genau einer von drei Listen, je Verfasser; geleert wird nur Eigenes und Gemeinsames | 1-33 (2), (6) |
| N6 Markersuche auch in Spalten, die der Server versiegelt | 1-33b (6), 1-60b |
| N7 Chat eines privaten Meetings sendet Titel und Kennung; die Reservierung sieht das ganze Team | 1-33c, Frage D-15, vor 1-25 |
| N8 Aufgaben anderer tragen Zitat und Sprechernamen aus dem Transkript | Frage D-14, 1-47b |
| N9 Quelle der Löschliste für Ton und das Recht zu löschen | 1-33b |
| N10 1-25 nach dem Einarbeiten der Probe erneut durch beide Reviews | 1-25 |
| N11 Adresse aus dem Arbeitsbaum nehmen (erledigt); `STATUS.md` und `.planning` lokal ausschließen (offen) | Root |
| N12 HTTP oder HTTPS der Ansicht nennen | 5-09 |
| Z1 Geschwisternamen in der Postfachregel | 1-25 |
| Z2 Wer bei einem gemeinsamen Termin zurücknehmen darf | 1-26 |
| Z3 „Ruht nach Verlust der Signatur" in „Fortsetzen nach Anhalten" | 1-25, 1-34 |
| Z4 Wie der Auftraggeber die Zugangsdaten der Ansicht erhält | 5-09 |

### 14.3 Befunde des Logik-Reviews von 1-03 → Teile

Wortlaut in `1-03/review-logic.txt`, eigene Messungen in `1-03/fix1/`. D-14 bleibt offen.

| Befund | Teil |
|---|---|
| [L3-B1] „Der eigene Text bleibt auf dem Gerät" stimmt für Aufgaben nicht | Vertrag: Grenze benannt, einheitliches `no_access` ohne früheren Status bleibt (1-03). 1-03b-4c (1) auf Nachweisbares begrenzt. Schutz: 1-03c, 1-03d, Gate G-1 |
| A1 „Die Liste wird nie kürzer" band kein Test | 1-03: eigene Untergrenze in beiden Tests |
| A2 Die Antwort ist ein alter Abzug, nicht der heutige Stand | 1-03 (Vertrag); Ziel von 1-03b angepasst |
| A3 Letzter Admin: getestet ist nur das Entfernen im Ordner | 1-03 (Vertrag); Dauertests in 1-13 |
| A4 Zeiteintrag zu einem Meeting, das dieses Team nie hatte | 1-03 (Vertrag), 1-03b-3 (3) |
| C1 Fehlende Zugriffsverluste, Wiederaufnahme, derselbe Leseweg wie der Abruf | 1-03b-2, 1-03b-3 |
| C2 Die Speicherart im Prozess hält das Team der Quittung nicht fest | 1-03b-1 (1) |
| C3 Erst Zugriff, dann `mutation_id_reused` | 1-06 (4) |
| C4 Geleerte Quittung und die Rücknahme des Besitzers | 1-33 (9) |
| C5 „Auch nicht bei geleerter Quittung" hatte zwei Eigner | nur 1-33 (9) |
| C6 Das Nachholen bringt jede Aufgabe erneut | 1-08 (3), (5), nach 1-03c und 1-03d |

### 14.4 Auflagen der beiden Reviews von 1-03 nach der Korrekturrunde → Teile

Wortlaut in `1-03/fix1/review-logic.txt` (A, C) und `review-security.txt` (S, SC). D-14 bleibt offen.

| Auflage | Teil |
|---|---|
| A5 „Das Gerät behält den Text" gilt am iPhone nicht immer | Vertrag, im Commit von 1-03b-1 |
| S1 Zwei Meetings: das im gespeicherten Abzug und das der Zeile von heute | Wortlaut im Vertrag mit 1-03b-1; gebaut in 1-03b-3 (1) bis (3) |
| SC1 `merged`: geprüft wird die `canonicalId`, nicht die geschickte Kennung | Wortlaut im Vertrag mit 1-03b-1; gebaut in 1-03b-2 (1) |
| C8, SC2 Der Leseweg des Abrufs reicht nicht: Gelöschtes, Aufgaben ohne ihr Meeting | 1-03b-2 (3), 1-03b-3 (1) und (4) |
| C8 Als Teilnehmende entfernt: Heute entfernt kein Weg eine solche Zeile | 1-12 (4) |
| C7, SC3 Geänderter Text einer fremden Aufgabe; die Kopie verlässt das Gerät nie | 1-03c, 1-03d, vor dem Bau festzulegen |
| C9, SC5 Serverauskunft: `app` und „Chat an" binden; kein Feld außerhalb des Beispiels, auch im Modus `hosted`. Änderungen nur unter `docs/` lösen den automatischen Lauf nicht aus | vorläufig 1-30, das die Auskunft als Erstes erweitert; der Root kann es vorziehen |
| C10 iPhone zeigt weder Konfliktkopien noch beiseitegelegte Änderungen | D-16, entschieden: Bereich „Nicht synchronisiert". 1-03d behält den Aufgabentext, 1-03e baut den Bereich für Notiz, Titel und Aufgabentext |
| SC4 Zugang eines getrennten Geräts bis zum Nachholen | 1-10 (4), damit auch 1-11 |
| SC6 Was ein altes Backup noch zurückbringt | 1-07 (4) |
| W1 Veröffentlichung vor 1-03b, W2 Freigabe von Regel 1 vorab | Root. W2: Der Auftrag zu 1-03b-1 lässt es bei „keine Freigabe vor allen vier Teilen, 1-03c und 1-03d" |

### 14.5 Auflagen und Hinweise der beiden Reviews von 1-03b-1 → Teile

Wortlaut in `1-03b-team/review-logic.txt` (N) und `review-security.txt` (S, H).

| Auflage oder Hinweis | Teil |
|---|---|
| N1, S2 Dieselbe Änderung gleichzeitig über zwei Teams: Sie kann in beiden landen, und die Quittung kann dem Team gehören, das nur abgelehnt hat | Bau und Test mit zwei Verbindungen auf Postgres 16: 1-06 (2), vor jeder Freigabe. Wortlaut im Vertrag: 1-03b-2 |
| N2, S3 Tests direkt an der Speicherart und auf den Altdaten liefen nicht auf Postgres 16 | begrenzt aufgeschoben: 1-06 (2) und 1-03b-4b-2. Zugriffsregeln über die Serverwege laufen dort in jedem Teil |
| N3 „Keine Zeile ändert sich" vergleicht nur auf der Test-Datenbank alle Zeilen, sonst Abruf und Zeiger | bekannt, gilt auch für 1-03b-2 und 1-03b-3; auf Postgres 16 mit 1-03b-4b-2 |
| N4 Status und Commits von 1-03b-1 | hier eingetragen |
| N5 Postgres gibt die Felder in anderer Reihenfolge zurück | kein Bedarf: „unverändert" meint den Inhalt |
| S1 Ein Test verlangte die Antwort auf das Anlegen eines inzwischen gelöschten Meetings | 1-03b-2, erster roter Test |
| H1 `id_taken` verrät einem anderen Team, dass es eine Kennung gibt; der Server nimmt jede Zeichenfolge an | Schutzmodell, Gate G-1 |
| H2 Kein Test scheitert, wenn ein zweiter Leser von Quittungen dazukommt | 1-03b-2 |
| H3 Ein Versuch über das falsche Team hinterlässt keine Spur im Prüfprotokoll | Schutzmodell, Gate G-1 |
| H4 Verschwindet eine Quittung, gilt ihre Kennung wieder als unbenutzt | 1-33 (9) |

### 14.6 Auflagen und Hinweise der beiden Reviews von 1-03b-2 → Teile

Wortlaut in `1-03b-meeting/review-logic.txt` (L) und `review-security.txt` (S, H). D-14 bleibt offen.

| Auflage oder Hinweis | Teil |
|---|---|
| L1, S1 Vertrag und Code sagten zur erneut gesendeten Löschung Verschiedenes | Entschieden vom Root: Sie zählt als Löschung, nur mit gesetztem Löschzeitpunkt und heutigem Zugriff. 1-03b-3 (6), vor jeder Freigabe |
| L2, S2 Was die Prüfung nicht erkennt, kam heraus oder gab 500 für den Stapel | 1-03b-3 (7), vor jeder Freigabe |
| L3, H4 Der Test „nur eine Stelle liest Quittungen" ist ein Stolperdraht, kein Beweis; `repo['getReceipt']` blieb grün | 1-03b-3: Der Test fängt auch diese Schreibweise. Ein Beweis bleibt er nicht |
| L4 Kein Test hielt die Lücke bei Aufgabe, Zeiteintrag und Ordner fest | 1-03b-3: neue Tests, zuerst rot |
| L5 Verschwände die Zeile eines Meetings ganz, öffnete ein neues unter derselben Kennung die alten Antworten | 1-33 (9) |
| L6 Status und Commits von 1-03b-2 | hier eingetragen |
| H1 Die Antwort auf eine Löschung, auch auf eine erneute, trägt das ganze Meeting | D-14 und 1-33: Soll Löschen Inhalt am Server entfernen, gehört sie in die Liste „wird geleert" |
| H2 Die Ablehnung braucht je nach Ursache verschieden lange | Schutzmodell, Gate G-1 |
| H3 Jede Wiederholung kostet weitere Lesevorgänge, bei Aufgabe und Zeiteintrag bis zu fünf | 1-04, beim Warten der Schreiber messen |
| H5 `getNoteById` liefert auch Notizen gelöschter Meetings | erledigt: steht im Funktionsregister |

### 14.7 Auflagen und Hinweise der beiden Reviews von 1-03b-3 → Teile

Wortlaut in `1-03b-objects/review-logic.txt` (A, H) und `review-security.txt` (S, SH für seine Hinweise). D-14 bleibt offen.

| Auflage oder Hinweis | Teil |
|---|---|
| S1, A3 Geprüft wird ein Merkmal, heraus geht die ganze gespeicherte Antwort. Die Abhilfe aus A3 reicht nicht, es gilt die aus S1 | 1-03b-4a, vor jeder Freigabe und vor 1-33. Was die Form nicht zeigt: 1-33 (9) |
| S2, A1 Die Ausnahme für Zeiteinträge verrät, ob eine bekannte Kennung im eigenen Team ein nicht lesbares oder gelöschtes Meeting ist | Entschieden vom Root: Weg A, die Ausnahme bleibt für ausgelieferte Macs. Wortlaut im Vertrag: 1-03b-4c (3); Schutzmodell, Gate G-1. Weg B (Regel streichen) mit D-14 und 1-33c |
| S2, H2 Ein Zeiteintrag, der nur eine Aufgabe nennt, kommt auch ohne Zugriff auf deren Meeting; seine Bezeichnung ist oft der Text der Aufgabe | Grenze im Vertrag: 1-03b-4c (3). Was der Server behält: D-14 |
| S3 In Postgres überlebt die Mitgliedschaft in einem Ordner das Entfernen aus dem Team, wenn der entfernende Admin ihn nicht sieht. Bestand, nicht aus 1-03b | 1-12 (5) mit Test, spätestens Gate G-1 |
| S4, A2 Von Hand gespeicherte Formen liefen nicht auf Postgres 16 | 1-03b-4b-2 (3) |
| A2 Die gleiche Millisekunde lief nicht auf Postgres 16 | hingenommen: Über die Serverwege steht keine Uhr still, die Zeitpunkte setzt der Server, nicht die Datenbank |
| H1, SH3 `conflict` zu einer verschobenen Aufgabe steht in keinem Test, der Vertrag liest sich anders | 1-03b-4b-1 (5) |
| H1 Die gleiche Millisekunde hält der Test nur für Meetings fest | hingenommen: für Aufgabe und Ordner im Review gemessen, derselbe Code |
| H1 `getTimeEntry` im Prozess ohne Frage nach dem Besitzer bliebe grün; nicht erreichbar | 1-06 (2), Tests direkt an der Speicherart |
| H3 Wem eine Aufgabe aus einem nicht lesbaren Meeting zugewiesen ist, bekommt erst `ok`, dann `no_access`, und die App zählt sie als abgelehnt | so gewollt; mitdenken in 1-03c und 1-03d |
| H4 Regel 3 im Vertrag nennt die Ausnahme nicht | 1-03b-4c (3) |
| H5, SH4 Status und Commit von 1-03b-3 | hier eingetragen |
| SH1 Ersteller und Zuständige bekommen die Aufgabe über den Abruf und neue Änderungen weiter | bekannte Grenze [C8, SC2]: D-14, 1-33 (8) |
| SH2 Keine Spur einer Ablehnung im Prüfprotokoll, Dauer je Ursache | wie 14.5 H3 und 14.6 H2: Schutzmodell, Gate G-1 |

### 14.8 Auflagen und Hinweise der beiden Reviews von 1-03b-4a → Teile

Wortlaut in `1-03b-shape/review-logic.txt` (A, H) und `review-security.txt` (SA, SH für seine Hinweise). D-14 bleibt offen.

| Auflage oder Hinweis | Teil |
|---|---|
| A1 Sieben Fehlereinbauten blieben im Test grün; der Code war in allen sieben richtig | 1-03b-4b-1 (3), auf Postgres 16: 1-03b-4b-2 (3) |
| A2, SA1 Wem eine Notiz gehört, sagte die gespeicherte Antwort und nicht die Zeile von heute | 1-03b-4b-1 (1), auf Postgres 16: 1-03b-4b-2 (3) |
| SA1, Grenzen a bis c: fremder Text unter der Kennung einer eigenen Notiz, einer lesbaren Zusammenfassung oder des eigenen Meetings | 1-33 (9): der Teil leert und füllt nie |
| SA2 Die Punkte dieser Runde hatten keine Zeile | diese Tabelle |
| H1 Kein Test hielt fest, dass jedes Merkmal nur in der Liste seiner Art steht | 1-03b-4b-1 (3) |
| H2 Der Dienst holt die Liste der Felder aus einer der beiden Speicherarten | hingenommen: läuft in beiden, das Laden hat keine Nebenwirkung |
| H3 Vertrag und Anleitung sagen nicht, was eine gespeicherte Antwort erfüllen muss: fünf Formen mit genau ihren Feldern, Kennung der Änderung, eine Art je Datensatz, Kopie im selben Meeting, Besitzer der eigenen Notiz. Für 1-33 ist das die Vorgabe | 1-03b-4c (2) |
| H4 `mut-refused` war als einzige Quittung nicht wiederholt | 1-03b-4b-1 (4) |
| H5, SH5 Status und Commit von 1-03b-4a | hier eingetragen |
| SH1 `reason` einer gespeicherten Ablehnung kommt ungeprüft heraus, auch mit fremdem Text | 1-33 (9) |
| SH2 Drei Formen mit eigenem Inhalt nimmt die Prüfung an, obwohl der Server sie nie schreibt: eigene Konfliktkopie als Datensatz, `conflict` zu einer Notiz ohne Kopie, Meeting mit wenigen Feldern | hingenommen; der Vertrag sagt, dass weniger Felder erlaubt sind: 1-03b-4c (2) |
| SH3 Die Ablehnung braucht je Ursache verschieden viele Lesevorgänge; 1-03b-4b-1 fügt bei Notizen einen hinzu | wie 14.6 H2 und H3: Schutzmodell, Gate G-1; Last in 1-04 |
| SH4 Nach der Prüfung der Feldnamen gilt ein Datensatz im Code als vollständig | hingenommen: Er geht nur als JSON hinaus. Wer dort Felder liest, prüft sie selbst |
| SH6 Zwei Ordner unter `.git` änderten sich während des Reviews | kein Teil: Stand und Arbeitsbaum waren gleich, den eigenen Lauf kennt der Root |

### 14.9 Auflagen und Hinweise der beiden Reviews von 1-03b-4b-1 → Teile

Wortlaut in `1-03b-legacy/review-logic.txt` (A, H) und `review-security.txt` (N, P, Frist zu A1 und A2). D-14 bleibt offen.

| Auflage oder Hinweis | Teil |
|---|---|
| A1, R9 Eine Zeile im Code hält eine Kennung auf, die kein Text ist, und kein Test hält sie fest. Ohne sie kommt auf der Test-Datenbank fremder Text heraus; der Treiber von Postgres 16 ist nicht gemessen | 1-03b-4b-2 (4), verbindlich, vor 1-33 |
| A1, R1 Kein Test trennt die eigene Notiz von der Konfliktkopie | 1-03b-4b-2 (5), verbindlich, vor 1-33 |
| A2 Wer keine Rolle im Ordner hat, bekommt auf Postgres auf jede Änderung am Meeting `conflict` mit Kopie, auch der Besitzer bei Rücknahme und Löschen | 1-03f, vor 1-03b-4b-2, vor jeder Freigabe und vor 1-33 |
| A2, Regel der Datenbank nicht streichen; Ablehnung ist kein `conflict`; beide Speicherarten gleich | 1-03f (2), (4), (6) |
| A2, Produktfrage zum eingeladenen Bearbeiter | D-17 |
| A2, Folge für 1-33: Das Leeren hängt an der Rücknahme | 1-03f liegt davor. Konfliktkopien aus dem Fehler: 1-33 (6) |
| H1, N3 Grenzen a bis c aus 14.8 gelten weiter; das Konto einer Zusammenfassung wird nie verglichen | 1-33 (9) |
| H2 Die Uhr des Tests steht still, ein Vergleich von `updatedAt` fiele nicht auf | 1-03b-4b-2: Uhr vor der späteren Änderung vorstellen |
| H3, N5 Der letzte Testfall lief nicht gegen Postgres 16 | ohne Folge: Er läuft nur im Prozess; die Formen dort in 1-03b-4b-2 (3) |
| H4 Erste Fassung des Tests zu `mut-refused` traf auf A2 | kein Teil: Die jetzige Fassung hält 1-03b-4b-1 (4) fest |
| H5, P1 Status, Commits und die Punkte dieser Runde | hier und bei 1-03b-4b-1 eingetragen |
| H6, N6 Vertrag und Anleitung sagen nicht, dass eine Notiz gegen die Zeile von heute geprüft wird | 1-03b-4c (2) |
| N1 Dass die Zeile einer eigenen Notiz dem Konto gehört, sichert allein die Speicherart | 1-33 (9): Wer die Prüfung anfasst, vergleicht zusätzlich das Konto der Zeile |
| N2 Eine gespeicherte Antwort trägt den Text von damals, auch wenn eine Zusammenfassung später gekürzt wurde | D-14, 1-33 (6) |
| N4 Je wiederholter Notiz ein Lesevorgang mehr, nicht gemessen | wie 14.8 SH3: Last in 1-04, Schutzmodell, Gate G-1 |

### 14.10 Auflagen und Hinweise der beiden Reviews von 1-03f → Teile

Wortlaut in `1-03b-owner/review-logic.txt` (A, H) und `review-security.txt` (SA, SH für seine Hinweise). D-14 bleibt offen.

| Auflage oder Hinweis | Teil |
|---|---|
| A1, SA2 D-17 beschrieb den Stand falsch; was 1-03f auf der ausgelieferten Datenbank mit öffnete, war eine offene Produktfrage | D-17, entschieden und berichtigt |
| SA2 a, b Ein Entfernter gibt ein privat abgelegtes Meeting zum ersten Mal frei; der Ordner sieht es vorher nicht | 1-03g (4) |
| SA2 b Die Ordner-Admin nimmt es heraus, und er bringt es nicht zurück | gilt nach D-17 nicht mehr: herausnehmen darf nur der Besitzer, 1-03g (1); löschen kann sie weiter |
| SA2 c, H6 Ein Eingeladener stellt Gelöschtes wieder her, löscht und lädt weitere ein | 1-03h (2), (3) |
| A2, SH7 Status, Commits und diese Tabelle | hier und bei 1-03f eingetragen |
| SA1, H8 Der neue Helfer läuft mit mehr Rechten als nötig und antwortet jeder Rolle | 1-03i (1), verbindlich, vor Gate G-1 |
| SA3 Eine temporäre Tabelle gleichen Namens täuscht alle Helfer | 1-03i (2), verbindlich, vor Gate G-1 |
| SH1 Besitzer und Sichtbarkeit hält für Schreibende nur der Dienst | 1-03i (3), verbindlich, vor Gate G-1; Schutzmodell |
| H1, SH2, SH3 Zwei Verbindungen sind nur von Hand auf Postgres 16 belegt; der Verlust der Rolle während des Wartens gar nicht | 1-03i (4), Gate G-1. Für ihre eigenen Regeln schon in 1-03g und 1-03h |
| H2 Die Datenbank verlangt im neuen Ordner irgendeine Rolle, der Dienst das Schreibrecht | beim Verschieben 1-03g (4); der Rest mit Test in 1-03i (5) |
| H3 Ein vorhandenes Meeting ohne Version gesendet gibt `conflict` mit Kopie | kein Teil: kein Rechtefall, gilt für alle gleich |
| H4 Die Form des Mac im Test hat eine leere Zeitleiste | 1-03h (1): mit Zeitleiste |
| H5 Notiz, Aufgabe und Zeitleiste machen aus einer Ablehnung der Datenbank weiter „nichts geändert" | 1-06: dort werden Änderung, Folgen und Quittung eine Einheit |
| H7 „Für ihre Verfasser abrufbar" stimmt nach der Rücknahme für die Aufgabe, für die eigene Notiz nicht | D-14, 1-33 (8) |
| H9 Antworten und Kopien aus dem alten Fehler bleiben | 1-33 (6) |
| SH4 Reihenfolge bei der Auslieferung: erst die Datenbank, dann der Code | reicht nicht mehr: Code und Datenbank gehören zusammen, 1-07 (5) [14.11 A2] |
| SH5 `id_taken` gegen `folder_not_writable` verrät, ob es eine Kennung gibt | wie 14.5 H1: Schutzmodell, Gate G-1 |
| SH6 Die neue Ablehnung gibt weniger heraus als zuvor | kein Teil |

### 14.11 Auflagen und Hinweise der beiden Reviews von 1-03g und 1-03h → Teile

Wortlaut in `d17/review-logic.txt` (A, H) und `d17/review-security.txt` (SC Auflage, SN Hinweis). Beide Teile: GO mit Auflagen, kein Blocker.

| Auflage oder Hinweis | Teil |
|---|---|
| A1, SC3 Der Mac sendet bei fremden Meetings seine eigene Liste mit: Die Titeländerung geht verloren, oder die Liste ersetzt die gespeicherte und lädt ein | 1-03j (1), (2), (5); Oberfläche 1-03k; Grenze bei 1-03h berichtigt |
| SC3 Produktfrage: Soll schon die Titeländerung eines Ordner-Mitglieds die Personen seiner abweichenden Liste einladen? | ohne Antwort: nein, 1-03j (2). Die Wurzel legt die Frage dem Auftraggeber vor |
| H4 Ein Mac, der den Ordner nicht kennt, nimmt das Meeting mit jeder Änderung heraus | 1-03j (3) |
| A2, SC4 Code und Datenbank verschieden alt: Ausfall, öffnet nichts | 1-07 (5), und 14.10 SH4 |
| A3, SC5 Status, Commits samt `1fa81149` und diese Tabelle | hier, bei 1-03g und 1-03h eingetragen |
| SC1 Die Datenbank allein hält „nur der Besitzer" nicht über zwei Anweisungen | 1-03g (5) berichtigt; 1-03i (3), verbindlich, mit A02, A04, A07, A09 und E02 als roten Tests |
| SC2 Eine temporäre Tabelle täuscht auch die Regeln aus D-17 | 1-03i (2), verbindlich, mit B01 bis B03 als roten Tests |
| H1, SN2 Ein Beleg, der einen anderen Ordner nennt, würde gelten; über keinen Weg entsteht so eine Zeile | 1-03i (7). Ob eine Installation je den Zwischenstand `7ba2eb5b` hatte, ist nicht geprüft |
| H2 Wer nur Daten zurückspielt, verliert die Belege | 1-07 (6) |
| H3 Zwei Zeilen im Prozess-Speicher ohne Test (Team des Ordners, Schreibrecht statt irgendeiner Rolle) | 1-03i (5) |
| H5 Ohne den Dienst schreibt der Prozess-Speicher dieselbe Liste in der Form des Mac, Postgres lehnt ab | kein Teil: über den Dienst nicht erreichbar, lädt niemanden ein |
| H6 Gegen einen alten Stand heißt auch ein unerlaubtes Löschen `conflict` | kein Teil: so steht es im Vertrag, Regel 4 |
| H7, SN5 Zwei Verbindungen nur von Hand belegt; drei Fälle nicht gelaufen | 1-03i (4), Gate G-1 |
| H8 Ordner und Besitzer können ein Meeting abwechselnd löschen und wiederherstellen; loswerden kann der Ordner das eines Entfernten nicht | kein Teil: folgt aus D-17. Die Wurzel sagt es dem Auftraggeber |
| SN1 Eine rohe Anweisung kann Konto und Rolle wechseln | 1-03i (6), Schutzmodell |
| SN3 Der Auslöser prüft nur die Rolle `mb_app` | 1-03i (6) |
| SN4 Wer aus dem Team entfernt und als Betrachter wieder aufgenommen wurde, gibt im alten Ordner wieder frei | kein Teil: „auch ohne Ordnerrolle" aus D-17. Die Wurzel sagt es dem Auftraggeber |
| SN6 Der Auslöser wandelt bei Eingeladenen die ganze Zeile zweimal um; Last nicht gemessen | kein Teil; messen, wenn lange Transkripte langsam werden |

### 14.12 Befunde des Logik-Reviews von 1-03j → Teile

Wortlaut in `d17-mac/review-logic.txt` (B Blocker, A Auflage, H Hinweis). Urteil: NO-GO. Belege der Korrekturrunde 1: `d17-mac/fix1/`.

| Befund | Teil |
|---|---|
| B1 Wer ein fremdes Meeting endgültig entfernt, auch von selbst nach Ablauf der Frist, löscht dessen Aufgaben für alle | 1-03j (7), Korrekturrunde 1 |
| B2 Update mit wartender Änderung macht Rücknahme, Löschung und Herausnehmen von einem anderen Gerät rückgängig | 1-03j (9), Korrekturrunde 1 |
| B2, Grenze „schon fertig gebaute Sendung trägt alle Felder", im Review gelesen | jetzt gemessen: Sie öffnete ebenso. 1-03j (9), Korrekturrunde 1 |
| A1 Nach einem abgelehnten Verschieben öffnet eine zweite Freigabe im alten Ordner | 1-03j (10), Korrekturrunde 1, auch für Ablehnungen von vor dem Update; Anzeige 1-03k (5) |
| A1 Produktfrage: Soll der Mac die Freigabe dann zurückhalten? | vorläufig ja, so gebaut. Die Wurzel legt die Frage dem Auftraggeber vor |
| A2 Erneute Anmeldung nimmt zurück, was an einem anderen Mac bewusst freigegeben wurde | 1-03l (1), verbindlich; Grenze im Vertrag |
| A3 Wiederherstellen von einem anderen Gerät kommt am Mac nicht an, der Papierkorb löscht es dann für alle | 1-03l (2), (3), verbindlich |
| A4 Acht Fehlereinbauten blieben grün | Tests für Z1, Z2, Z3, Z5, Z6 und Z8 in 1-03j, Korrekturrunde 1. Z4 und Z7 gleichwertig: Für fremde Meetings sendet der Mac weder Ordner noch Freigabe |
| A5 Status und diese Tabelle | hier und bei 1-03j eingetragen |
| H1 Ordner hier nicht mehr geteilt, dann aus dem zweiten Ordner genommen: verlässt den ersten | kein Teil: schließt und entspricht der Anzeige |
| H2 Zwei Ablehnungen legen weiter die ganze Änderung beiseite | kein Teil: für die eine richtig, die andere entsteht nur bei einem Widerspruch im Server |
| H3 Ein Meeting vom Server ohne Besitzer gälte als eigenes | kein Teil: Der Server nennt den Besitzer seit seinem ersten Stand |
| H4 Ohne die Pakete des Servers werden die Rechte-Tests übersprungen, ohne Fehler | 1-03j-1: Dann ist der Lauf rot, und er prüft die Zahl |

Zweites Logik-Review, nach Korrekturrunde 1. Wortlaut in `d17-mac/fix1/review-logic.txt`, hier mit R2 davor. Urteil: NO-GO. Belege der
Korrekturrunde 2: `d17-mac/fix2/`.

| Befund | Teil |
|---|---|
| R2-B1 Privat beim Update, Ordner vorher geändert: Die nächste Freigabe öffnet im alten Ordner, mit der alten Liste | 1-03j (10), Korrekturrunde 2 |
| R2-B2 Eigene Entscheidungen, die beim Update warten, gehen still verloren | 1-03j (9), Korrekturrunde 2: Eindeutiges geht hinaus, der Rest liegt gezählt beiseite; Anzeige und Wahl 1-03k (6), (7) |
| R2-B2, Produktfrage: Soll der Mac ein Meeting, das er beim Update nicht mehr im alten Ordner zeigt, dort von selbst herausnehmen? | vorläufig nein: nichts senden, zählen, zeigen. Die Wurzel legt die Frage dem Auftraggeber vor |
| R2-B3 Alte Löschaufträge löschen Aufgaben und Meeting eines anderen | 1-03j (11), Korrekturrunde 2; Wahl 1-03k (7) |
| R2-B4 Das Update löscht erneut, was ein anderer Mac wiederhergestellt hat | 1-03j (9), Korrekturrunde 2, auch wenn dieser Mac das Wiederherstellen schon gelesen hatte; das Leeren löscht es ebenfalls nicht |
| R2-A1 Der Update-Schritt ist nicht unteilbar und wird nie wiederholt | 1-03j (12), Korrekturrunde 2 |
| R2-A2 Kein Test fährt den alten Code | `teamSyncUpdate.test.ts`: Der Code von 453023d4 schreibt die Datenbank, in beiden Speicherarten |
| R2-A3 Grenzen im Plan sind nicht hingenommen | bei 1-03j berichtigt |
| R2-A4 1-03l (5) und 1-03k (3) nennen Ordner und Löschung nicht | beide ergänzt |
| R2-H1 Nach abgelehntem Verschieben liest der alte Ordner weiter, der Mac zeigt den neuen | 1-03k (4), (5) |
| R2-H2 Von der Liste nehmen entzieht auf dem Server keinen Zugriff | kein Teil: Die Wurzel prüft, ob das gewollt ist |
| R2-H3 Eine fertige Sendung nur mit der Liste eines fremden Meetings wird nicht gegen „privat geworden" geprüft | kein Teil: Ein fremdes Meeting wird hier nicht privat, und beim Update kommt die Liste aus der Sendung heraus |
| R2-H4 Nach „Antwort verloren" und Löschung am anderen Mac steht eine Sendung als `no_access` beiseite | kein Teil: kein Verlust |
| R2-H5 Typprüfungen je Commit waren leer | Korrekturrunde 2: jede Typprüfung mit ihrem Ergebnis in der Datei |

Drittes Logik-Review, nach Korrekturrunde 2. Wortlaut in `d17-mac/fix2/review-logic.txt`, hier mit R3 davor. Urteil: NO-GO. Ursache
und Neuschnitt: `d17-mac/fix2/escalation.txt`.

| Befund | Teil |
|---|---|
| R3-B1 Das Update stellt wieder her, was ein anderer Mac gelöscht hat | 1-03j-4; die Vorbedingung (eine Löschung wird übersprungen, solange etwas wartet) 1-03j-3 und 1-03l |
| R3-B2 Unklares gehört keinem Konto: Ein zweites Konto am Mac räumt es weg, danach löscht der Papierkorb für alle (Fall K2) | 1-03j-4, 1-03j-5; die Wahl je Konto 1-03k (6), (7) |
| R3-B3 Titel und Liste eines fremden Meetings bleiben liegen, wenn es hier weg ist | 1-03j-4 (3) |
| R3-A1 Ein alter Löschauftrag löscht die Aufgabe eines anderen, wenn das Meeting vor dem Update wieder ankam | 1-03j-5 (1) |
| R3-A2 Der Update-Test läuft in der CI nicht | 1-03j-1 |
| R3-A3 Dieser Plan nennt Überholtes | bei 1-03j berichtigt |
| R3-H1 Eine von Hand gelöschte Aufgabe bleibt liegen, wenn das Meeting danach schon gesendet wurde | 1-03j-5 (3): wird zur Regel |
| R3-H2, R3-H3 Einträge mit Titel und Liste für jedes geteilte Meeting; eine Sicherung enthält nichts Unklares | 1-03j-4 (3), (6), (8) |
| R3-H4, R3-H5 Eine geänderte Erwartung; Umfang der Runde 735 statt 400 Zeilen | kein Teil: erklärt |
