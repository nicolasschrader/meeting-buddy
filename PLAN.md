# PLAN: Meeting Buddy, Auftrag vom 31.12.2026 in fünf Etappen

Stand 2026-12-31 · Branch `meeting-buddy-v2` · Basis `def366f5` · Größe XL.
Dieser Commit enthält nur die Planung, keinen Produktcode.

Der Plan ist die Arbeitsanweisung für alle, die bauen und prüfen. Er steht für sich: Jedes „Fertig wenn" ist in Worten
beschrieben. Kürzel in eckigen Klammern (zum Beispiel [R4], [B1], [G3-11]) sind nur Marken für Funde aus früheren Prüfungen.

**Die Reihenfolge der Etappen ist verbindlich: 1 → 2 → 3 → 4 → 5.** Eine Etappe beginnt, wenn das Gate der vorigen GO sagt.
Einzige Ausnahme: Die Proben 4-01 und 5-01 ändern keinen Produktcode und dürfen früher laufen, weil ein Nein den Schnitt
ihrer Etappe ändert.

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
3. **Zwei Reviews, nacheinander, auf dem Diff des Teils.** Erst Logik und Fehler, nach deren GO Sicherheit. Beide sind
   frische, nur lesende Läufe auf einem anderen Modell als dem, das gebaut hat (Abschnitt 2). Bei NO-GO geht der Teil mit
   den Funden zurück, danach laufen beide Reviews neu. Höchstens zwei Korrekturrunden für beide zusammen; was dann offen
   ist, wird ein eigener Teil. Ein Review, das nicht lief, lässt den Teil offen.
4. **Sichtbares wird angesehen.** Jeder Teil mit Oberfläche bekommt zusätzlich eine visuelle Prüfung an der echten
   Oberfläche: Mac-Fenster, iPhone-Breite, Web in Desktop-Breite und 375 px. Je Breite ein Bildschirmfoto als Beleg.
5. **Funktionsregister.** Vor jeder neuen Funktion wird in `FUNCTIONS.md` und im Code gesucht und Passendes
   wiederverwendet. Das Register gibt es noch nicht; der erste Teil, der eine von anderen Dateien nutzbare Funktion anlegt
   oder ändert, legt es an. Danach pflegt jeder Teil seine Zeilen im selben Commit.
6. **Harte Fehler.** Keine verschluckte Ausnahme, kein erfundener Standardwert, keine alten oder nachgebildeten Daten an
   Stelle eines fehlenden Ergebnisses. Einen Ersatzweg gibt es nur, wo dieser Plan ihn nennt, und dann sieht ihn die
   Person oder das Protokoll.
7. **Nur erfundene Daten.** Tests, Proben und Bildschirmfotos nutzen erfundene Konten, Teams und Texte. Kein Abzug einer
   laufenden Installation, keine echten Adressen, keine echten Aufnahmen. Schlüssel entstehen beim Start einer
   Testumgebung und liegen nie im Repo.
8. **Commits.** Ein Teil endet in einem atomaren Commit im Stil des Repos (`art(bereich): …`), mit der Teilnummer in der
   ersten Zeile des Textes. Nach dem zweiten GO trägt der Root Status und Commit hier in einem eigenen `docs`-Commit ein.
   Signier-, Berechtigungs- und Xcode-Projektdateien committet kein Agent (Entscheidung D-8).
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
| Rekonstruierte Chat-Prüffälle | 57 Tests: 24 offene Funde, 33 Kontrollen | vom Autor gegengeprüft; **nicht unabhängig geprüft** |
| iPhone-Gate | offene Serveranforderung: Annahme ohne Aufnahme darf die Frist nicht neu starten | belegt durch Läufe; Fix fehlt (Teil 3-13) |

Die alte Reihenfolge der Roadmap (Fundament, Server, Updates, Reste, Chat, Konten, iPhone, Meet, Lizenzen, Abnahme) gilt nicht
mehr. Übernommen sind ihre Entwürfe für 1-04 bis 1-08, 1-12 und 2-06 bis 2-09 sowie die Auflagen der Plan-Prüfung, die als
Marke an einem Teil stehen ([G3-11] bis [G3-14]). Ihre einzelnen Abnahmekriterien sind nicht übernommen; maßgeblich ist
das „Fertig wenn" in diesem Plan.

## 5. Entscheidungen

Bauende wählen nicht selbst zwischen diesen Wegen. Jede Entscheidung nennt, wer entscheidet und welcher Teil wartet.

| ID | Frage | Empfehlung | Wer | Vor |
|---|---|---|---|---|
| D-1 | Wie bestätigt ein bestehendes unbestätigtes Konto seine Adresse? Der Link nimmt heute Passwort, Verknüpfungen und Geräte; ein milderer Weg ließe ein Passwort stehen, das jemand anderes gesetzt haben kann | Link bleibt, sagt die Folge vorher an und verlangt ein Ja; dazu ein verlustfreier Weg über den verknüpften Anbieter aus der angemeldeten Sitzung | Auftraggeber | 1-14, 1-24 |
| D-2 | Private Meetings und Transkripte bleiben heute auf dem Mac. Für den Abgleich eigener Geräte liegen sie künftig auch auf dem Server | Abgleich je Konto ausdrücklich einschalten, Standard aus; privat heißt: nur das eigene Konto liest; die Aussage in der App wird angepasst. Alternative: Ende-zu-Ende verschlüsselt, eigener größerer Schnitt | Auftraggeber | 1-25 bis 1-37 |
| D-3 | Echte E-Mail- und Google-Anmeldung brauchen einen Mailanbieter und eine Registrierung beim Anbieter | Bis dahin laufen alle Teile gegen Auffangdienst und nachgebildeten Anbieter; „live geprüft" steht erst nach dem echten Lauf | Auftraggeber | Abnahme von 1-17, 1-18, 1-20 |
| D-4 | Welche Vereinfachung des Chats wird gebaut? Dazu: Verlangt der Chat das Echo immer (dann kein Chat gegen ältere Server)? | Vorschlag aus 2-02; Echo immer verlangen | Auftraggeber | 2-06 bis 2-15 |
| D-5 | Marke für offene Funde: eigener Helfer, der die Ursache prüft, statt der üblichen „darf scheitern"-Marke, die jeden Fehlschlag durchlässt | Helfer annehmen | Root | 2-03 |
| D-6 | Wann laufen die 18 Freigabetests? Etappe 4 und 5 ändern Fenster und Aufnahmeansicht und machen betroffene Zeilen ungültig | einmal am Ende auf dem endgültigen Commit; früher nur mit Wiederholung der betroffenen Zeilen | Auftraggeber | 2-19 |
| D-7 | Meet-Fenster bauen? | nur wenn die Probe 4-01 alle Fragen mit Ja beantwortet; sonst Etappe 4 neu schneiden, keine Umgehung | Auftraggeber | 4-03 bis 4-09 |
| D-8 | Widgets brauchen ein neues Ziel im Xcode-Projekt und wahrscheinlich einen gemeinsamen Datenbereich. Solche Dateien committet kein Agent | Der Auftraggeber committet diese wenigen Dateien aus einer vorbereiteten Änderung; alles andere liegt in normalen Quelldateien | Auftraggeber | 5-03 bis 5-05 |
| D-9 | Wer wird Admin eines neuen Kundenservers? | Der Betreiber benennt ihn bei der Ersteinrichtung mit einem Einmal-Code aus dem Serverprotokoll; nicht „wer zuerst kommt" | Auftraggeber | 3-02 |
| D-10 | Optionale Testansicht über Tailscale | nur auf ausdrückliches Ja; ohne Antwort wird 5-09 nicht gebaut | Auftraggeber | 5-09 |

---

## 6. Etappe 1: Echte Konten und Abgleich zwischen eigenen Geräten

Ziel: Eine Person meldet sich mit E-Mail oder Google an (Apple optional), bestätigt ihre Adresse ohne böse Überraschung,
und ihre Meetings, Transkripte und Einstellungen sind auf iPhone und mehreren Macs gleich.

### Grundlage (ohne sie trägt der Abgleich nicht)

**1-01 Lokale Testumgebung**
- Ziel: Wegwerf-Umgebung aus Server, Postgres 16 und Mail-Auffangdienst, getrennt von jeder laufenden Installation.
- Fertig wenn: (1) eigenes Compose-Projekt, Ports nur an der lokalen Schleife, kein bleibender Datenbereich; (2) das
  Startskript bricht bei jedem anderen Projektnamen ab; (3) Start, Bereitschaft und Stopp laufen ohne Handgriff;
  (4) Schlüssel entstehen beim Start, nichts davon liegt im Repo.
- Test zuerst: Skripttest „falscher Projektname bricht ab" und „Port ist nur lokal erreichbar".
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: wartet auf Review · Commit: –

**1-02 Künstliche Altdaten**
- Ziel: Ein fester Erzeuger für Altdaten, mit denen jeder Upgrade- und Bestandstest läuft.
- Fertig wenn: (1) Konten in jeder Form, die die Vorabprüfung zeigte: bestätigt; unbestätigt mit Passwort; nur Link;
  nur Google; Passwort und Google; unbestätigter einziger Admin; entferntes Mitglied; (2) zwei Teams, geteilte und private
  Ordner, je Art von Eintrag lebende und gelöschte Zeilen; (3) eine Lücke im Änderungsprotokoll mit einem Gerät dahinter;
  (4) ein beendeter und ein laufender Chatraum; (5) zwei Läufe ergeben dieselben Zeilen.
- Test zuerst: „Der Erzeuger deckt jede Zeile der Inhaltsliste".
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-03 Verträge für Konto, Abgleich und Server-Auskunft ins Repo**
- Ziel: Was Server und Apps einander zusagen, liegt unter `docs/contracts/` und ist durch Tests gebunden.
- Fertig wenn: (1) Konto: Abmelden, Bestätigung, Beitrittsregel; (2) Abgleich: eine Änderung ist eine Einheit samt
  Quittung, „belegt" ist wiederholbar, kein Rückspielen eines Backups, sobald der Server wieder geantwortet hat; die Zusage
  „nichts wird übersprungen" steht in der Fassung, die 1-04 und 1-05 einlösen; (3) Server-Auskunft: kein Feld entfällt,
  das ausgelieferte Apps verlangen; (4) eine Beispielantwort liegt als Datei vor, ein Server-Test vergleicht sie mit der
  echten Antwort, ein Swift-Test liest sie mit dem strengen Leser.
- Test zuerst: Vergleich mit der Beispielantwort; in einer Kopie mit entferntem Feld gezeigt rot.
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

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

**1-06 Quittung in derselben Einheit**
- Ziel: Eine wiederholte Änderung wird nie doppelt und nie halb angewendet.
- Fertig wenn: (1) bricht etwas ab, gibt es weder Änderung noch Quittung; (2) kommt dieselbe Änderung zweimal zugleich,
  wendet eine an und die andere liest die Quittung; (3) die Größe der Quittungen ist auf den Altdaten gemessen.
- Test zuerst: Abbruch zwischen Anwenden und Quittung (heute zwei getrennte Schritte).
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-07 Schema mit Versionen**
- Ziel: Neue Tabellen dieser Etappe lassen sich einführen, ohne bestehende Installationen zu gefährden.
- Fertig wenn: (1) Versionstabelle und nummerierte Schritte; der heutige Stand ist Version 1 ohne Datenänderung;
  (2) ist die Datenbank neuer als der Code, startet der Server nicht und führt nichts aus; (3) ein gescheiterter Schritt
  hinterlässt nichts Halbes; (4) die Anleitung nennt im ersten Absatz, wann ein Backup noch eingespielt werden darf.
- Test zuerst: „Server startet gegen eine neuere Datenbank" (Soll: Abbruch).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-08 Nachholen für alle Geräte**
- Ziel: Was Geräte durch die alte Lücke verpasst haben, kommt über den normalen Abruf nach.
- Fertig wenn: (1) ein einmaliger Schritt schreibt je Team alle Zeilen neu ins Änderungsprotokoll; derselbe Lauf steht
  dem Betreiber als Befehl zur Verfügung; (2) eine Abrufseite ist nach Größe begrenzt, die zwei ausgelieferten App-Stände
  ziehen die größte Seite ohne Abbruch [G3-13]; (3) beiseitegelegte Änderungen an Ordner und Zeiteintrag gehen dabei
  nicht verloren [G3-14]; (4) kein Gerät setzt etwas zurück.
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
  nicht abgemeldet" und die App holt es beim nächsten Kontakt nach.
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
  (3) die Ablehnung nennt, wessen Adresse fehlt, und nur Wege, die wirklich offen sind.
- Test zuerst: „Unbestätigtes Konto wird neu ins Team aufgenommen" (Soll: abgelehnt, heute angenommen).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-13 Letzter Admin bleibt, Betreiber sieht Unbestätigte**
- Ziel: Kein Team und kein Ordner verliert seinen letzten Admin, und der Betreiber kennt die offenen Bestätigungen.
- Fertig wenn: (1) Herabstufen und Entfernen des letzten Admins werden abgelehnt, für Team und Ordner, auf jedem Weg;
  (2) Prüfen und Ändern liegen in einer Einheit: zwei gleichzeitige Versuche lassen einen Admin übrig; (3) eine lesende
  Abfrage für den Betreiber listet unbestätigte Mitglieder je Team.
- Test zuerst: „Zwei Admins stufen einander gleichzeitig herab" (Soll: einer bleibt Admin).
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-14 Sicherer Bestätigungsweg (Server)** · wartet auf D-1
- Ziel: Bestätigen ohne überraschenden Verlust und ohne Zugang für Fremde.
- Fertig wenn: (1) kein Weg bestätigt ein Konto und lässt dabei ein Passwort oder eine Verknüpfung stehen, die jemand
  anderes gesetzt haben kann; (2) kein Weg nimmt Passwort, Verknüpfung oder Geräte, ohne dass die Person die Folge vorher
  gelesen und bestätigt hat; (3) der verlustfreie Weg über den verknüpften Anbieter funktioniert aus der angemeldeten
  Sitzung; ein Wechsel des Browsers unterwegs endet in einer klaren Meldung; (4) Teams und Rollen bleiben auf jedem Weg;
  (5) der Schutz gegen vorab fremd angelegte Konten bleibt eingeschaltet, als Wächtertest.
- Test zuerst: die Fälle der Vorabprüfung als bleibende Tests; rot ist „Link ohne bestätigte Ansage nimmt das Passwort".
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**1-15 Gehosteter Betrieb: kein Link und kein Konto für unbekannte Adressen**
- Ziel: Im gehosteten Betrieb kann niemand über den Anmeldelink Konten anlegen oder erfragen.
- Fertig wenn: (1) für eine unbekannte Adresse entsteht weder Link noch Konto; (2) die Antwort ist für bekannte und
  unbekannte Adressen gleich; (3) bestehende Konten, die sich nur über den Link anmelden, kommen weiter hinein;
  (4) der eigene Server eines Kunden verhält sich unverändert.
- Test zuerst: „Gehostet, unbekannte Adresse erhält einen Link" (Soll: nein, heute ja).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-16 Agentenzugänge enden mit der ersten Bestätigung**
- Ziel: Ein Zugang für Agenten, der vor der Bestätigung entstand, überlebt sie nicht.
- Fertig wenn: (1) solche Zugänge werden bei der ersten Bestätigung des Kontos ungültig, ihre offenen Ströme enden
  sofort; (2) Zugänge, die danach entstehen, bleiben; (3) eine spätere erneute Bestätigung widerruft nichts; (4) der
  Vorgang steht im Prüfprotokoll des Servers.
- Test zuerst: „Zugang von vor der Bestätigung gilt danach weiter" (Soll: abgelehnt, heute gültig).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-17 Mailversand hinter einer Schnittstelle**
- Ziel: Bestätigung und Anmeldelink kommen per Mail.
- Fertig wenn: (1) beide Mails laufen lokal gegen den Auffangdienst; (2) der gehostete Betrieb startet nicht ohne
  Mailversand und schreibt nie einen Link ins Protokoll; (3) ein eigener Server ohne Mailversand behält den Link im
  Protokoll des Betreibers; (4) Links gelten kurz und einmal.
- Test zuerst: „Gehostet ohne Mailversand startet" (Soll: Abbruch mit Nennung der fehlenden Einstellung).
- Rolle: Server (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-18 Passwort zurücksetzen per Mail**
- Ziel: Wer sein Passwort vergessen hat, setzt es über seine bestätigte Adresse neu.
- Fertig wenn: (1) keine Antwort verrät, ob es ein Konto gibt; (2) der Link gilt kurz und einmal; (3) nach dem
  Zurücksetzen enden alle anderen Sitzungen des Kontos, Teams und Rollen bleiben; (4) ohne Mailversand gibt es den Weg
  nicht, und die Seite sagt das.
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

**1-24 Kontoseite mit den Bestätigungswegen** · wartet auf D-1
- Ziel: Die Person sieht, ob ihre Adresse bestätigt ist, und wählt einen Weg in Kenntnis der Folge.
- Fertig wenn: (1) jeder Weg aus 1-14 nennt vor dem Start, was bleibt und was endet; (2) der verlustfreie Weg hat einen
  Knopf; (3) Desktop-Breite und 375 px.
- Test zuerst: Ablauftest „Link anfordern ohne Bestätigung der Ansage" (Soll: kein Link).
- Rolle: Oberfläche (Astra) · Umfang: ~300 · Prüfung: Logik → Sicherheit → visuell · Status: wartet auf Entscheidung · Commit: –

### Abgleich zwischen eigenen Geräten

Heute gleicht der Server nur geteilte Team-Inhalte ab; private Meetings verlassen den Mac nicht, und Einstellungen kennt
der Abgleich gar nicht. Die Kopplung zwischen Mac und iPhone im lokalen Netz bleibt unverändert.

**1-25 Vertrag für den Abgleich eigener Geräte** · wartet auf D-2
- Ziel: Konflikt- und Datenschutzregeln stehen fest, bevor jemand baut.
- Fertig wenn: (1) Liste, was abgeglichen wird: Meetings, Transkripte, Notizen, Einstellungen; (2) Konfliktregel je Art:
  wer gewinnt, wann eine Kopie entsteht, dass nie still etwas verloren geht; (3) Datenschutzregel: wer Privates lesen
  kann und wer nicht, was beim Ausschalten und beim Löschen geschieht; (4) Liste der Einstellungen, die wandern, und
  derer, die nie wandern: Geheimnisse, Pfade, Geräteauswahl, Modelldateien.
- Prüfung statt Test: Gegenlesen gegen den Code beider Apps und des Servers durch einen frischen Lauf.
- Rolle: Server (Opus) · Umfang: nur Vertragstext · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**1-26 Server: private Meetings für eigene Geräte**
- Ziel: Der Server trägt Privates von Gerät zu Gerät, ohne dass es jemand anderes lesen kann.
- Fertig wenn: (1) ein privates Meeting liest nur das eigene Konto: kein Mitglied, kein Team-Admin, kein Server-Admin
  über die Schnittstelle, kein Agentenzugang; je Rolle ein Test auf Postgres mit den echten Zugriffsregeln; (2) der
  Abgleich ist je Konto ausdrücklich eingeschaltet, Standard aus; (3) nach dem Ausschalten und einem bestätigten Löschen
  liegt nichts Privates mehr auf dem Server; (4) Löschen auf einem Gerät löscht auf allen.
- Test zuerst: „Team-Admin ruft ein privates Meeting ab" (Soll: nicht gefunden).
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-27 Server: Transkripte in Seiten**
- Ziel: Auch ein mehrstündiges Transkript kommt auf jedem Gerät an.
- Fertig wenn: (1) Transkripte reisen in Seiten begrenzter Größe; (2) ein abgebrochener Abruf setzt an der letzten
  vollständigen Seite fort, ohne Doppel und ohne Lücke; (3) die Zugriffsregeln aus 1-26 gelten je Seite; (4) gemessen mit
  einem erfundenen Transkript von vier Stunden.
- Test zuerst: „Abruf bricht nach der zweiten Seite ab" (Soll: Fortsetzung, heute nicht möglich).
- Rolle: Server (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-28 Server: Einstellungen als abgleichbare Einträge**
- Ziel: Einstellungen eines Kontos wandern wie andere Einträge.
- Fertig wenn: (1) je Konto, je Schlüssel eine Version; (2) nur Schlüssel aus der Liste des Vertrags werden angenommen,
  jeder andere wird abgelehnt; (3) nur das eigene Konto liest und schreibt.
- Test zuerst: „Unbekannter Schlüssel wird gespeichert" (Soll: abgelehnt).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit, dazu Datenbankschritte · Status: offen · Commit: –

**1-29 Mac: private Meetings und Transkripte senden und empfangen**
- Ziel: Ein zweiter Mac desselben Kontos zeigt dieselben Meetings.
- Fertig wenn: (1) ein Meeting samt Transkript von Mac A erscheint auf Mac B; (2) ein privates Meeting wird durch den
  Abgleich nie geteilt; (3) ist der Abgleich aus, verlässt nichts Privates den Mac, als Dauertest.
- Test zuerst: zwei Mac-Instanzen gegen den echten Servercode: „Meeting von A fehlt auf B".
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-30 Mac: Konflikte und erster Abgleich**
- Ziel: Zwei Macs mit eigenem Bestand finden zusammen, ohne Verlust und ohne Doppel.
- Fertig wenn: (1) beim ersten Abgleich zweier Macs mit verschiedenem Bestand fehlt danach nichts und nichts ist doppelt;
  (2) ändern beide dasselbe Meeting, greift die Konfliktregel und der unterlegene Text bleibt als Kopie; (3) ein Abbruch
  mitten im ersten Abgleich lässt sich fortsetzen.
- Test zuerst: „Beide Macs ändern dieselbe Notiz" (Soll: Kopie, heute für Privates kein Weg).
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-31 Mac: Einstellungen abgleichen**
- Ziel: Eine Einstellung, die wandern darf, gilt auf allen eigenen Macs.
- Fertig wenn: (1) nur gelistete Einstellungen wandern; (2) Geheimnisse und Geräteeinstellungen bleiben lokal, als
  Wächtertest über alle Einstellungsschlüssel; (3) ändern zwei Macs denselben Schlüssel, gilt die Regel des Vertrags und
  die Person sieht, was übernommen wurde.
- Test zuerst: Wächtertest „jeder Einstellungsschlüssel steht in genau einer der zwei Listen".
- Rolle: Mac-Kern (Opus) · Umfang: ~250 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-32 iPhone: private Meetings und Transkripte senden und empfangen**
- Ziel: Das iPhone zeigt dieselben Meetings wie die Macs.
- Fertig wenn: (1) ein Meeting samt Transkript vom Mac erscheint auf dem iPhone und umgekehrt; (2) ein privates Meeting
  wird durch den Abgleich nie geteilt; (3) ist der Abgleich aus, verlässt nichts Privates das iPhone, als Dauertest;
  (4) wartende Änderungen überleben einen Neustart der App.
- Test zuerst: iPhone-Client gegen den echten Servercode: „Meeting vom Mac fehlt auf dem iPhone".
- Rolle: iPhone-Logik (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-33 iPhone: Konflikte und erster Abgleich**
- Ziel: Ein iPhone mit eigenem Bestand findet mit den Macs zusammen, ohne Verlust und ohne Doppel.
- Fertig wenn: (1) nach dem ersten Abgleich fehlt nichts und nichts ist doppelt; (2) ändern iPhone und Mac dasselbe
  Meeting, greift die Konfliktregel und der unterlegene Text bleibt als Kopie; (3) ein Abbruch mitten im ersten Abgleich
  lässt sich fortsetzen.
- Test zuerst: „iPhone und Mac ändern dieselbe Notiz" (Soll: Kopie).
- Rolle: iPhone-Logik (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-34 iPhone: Einstellungen abgleichen**
- Ziel und Fertig wenn: wie 1-31, für das iPhone; Einstellungen, die es dort nicht gibt, bleiben erhalten und gehen
  beim Zurückschreiben nicht verloren.
- Test zuerst: „iPhone schreibt zurück und löscht dabei einen ihm unbekannten Schlüssel" (Soll: bleibt).
- Rolle: iPhone-Logik (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**1-35 Abgleich-Schalter und Status am Mac**
- Ziel: Die Person schaltet den Abgleich bewusst ein und sieht seinen Stand.
- Fertig wenn: (1) der Schalter sagt vor dem Einschalten in einem Satz, was künftig auf dem Server liegt; (2) Status:
  aktuell, läuft, wartet, Konflikt; (3) ein Konflikt führt zur Kopie; (4) die Aussage „bleibt auf deinem Mac" stimmt in
  jedem Zustand.
- Test zuerst: Ablauftest „Einschalten ohne Bestätigung des Hinweises" (Soll: bleibt aus).
- Rolle: Oberfläche (Astra) · Umfang: ~350 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-36 Abgleich-Schalter und Status am iPhone**
- Ziel und Fertig wenn: wie 1-35, für das iPhone.
- Test zuerst: wie 1-35, im Simulator ohne sichtbares Fenster.
- Rolle: Oberfläche (Astra) · Umfang: ~300 · Prüfung: Logik → Sicherheit → visuell · Status: offen · Commit: –

**1-37 Abnahme mit mehreren Geräten**
- Ziel: Ein Lauf zeigt den ganzen Weg der Etappe.
- Fertig wenn: zwei Mac-Instanzen und ein iPhone-Client laufen gegen den echten Servercode: (1) Meeting, Transkript und
  Einstellung wandern in jede Richtung; (2) gleichzeitige Änderungen folgen der Konfliktregel; (3) ein abgemeldetes Gerät
  bekommt nichts mehr; (4) ein Teamkollege sieht nichts Privates; (5) der Lauf wiederholt sich zehnmal grün.
- Test zuerst: dieser Lauf selbst; er ist rot, bis 1-26 bis 1-34 stehen.
- Rolle: Tests (Opus) · Umfang: ~350 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**Gate G-1:** ganzer Diff der Etappe, dazu Datenbankschritte und Sicherheit. Offen bleibt danach nur, was D-3 verlangt.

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
- Rolle: Analyse (Opus), Gegenprüfung der Fälle (Fable) · Umfang: nur Dokument · Prüfung: Logik · Status: offen · Commit: –

**2-02 Vorschlag zur Vereinfachung und Zuordnung der 57 Fälle** · danach D-4
- Ziel: Ein Vorschlag, was wegfällt, und was das für Nutzer bedeutet.
- Fertig wenn: (1) je Vereinfachung: was entfällt, was es für die Person ändert, welches Risiko bleibt; (2) jeder der
  24 Funde ist zugeordnet: „entfällt durch die Vereinfachung, weil …" oder „wird behoben in Teil …"; (3) jede der
  33 Kontrollen ist zugeordnet: bleibt, oder wird durch eine benannte Kontrolle ersetzt; (4) Tabelle 7.1 unten ist
  entsprechend fortgeschrieben; (5) die Teile 2-13 bis 2-15 sind danach endgültig geschnitten; (6) für die Wartezeit
  nach einer Annahme ohne Aufnahme steht fest, ob die Regel bleibt, denn 3-13 baut darauf.
- Prüfung statt Test: Die Summen stimmen (24 und 33), kein Fall ohne Zeile.
- Rolle: Analyse (Opus) · Umfang: nur Dokument · Prüfung: Logik · Status: offen · Commit: –

**2-03 Prüffälle ins Repo: Team-Sitzung** · wartet auf D-5
- Ziel: Die 16 Fälle zur Team-Sitzung und der gemeinsame Helfer liegen als Tests vor.
- Fertig wenn: (1) im normalen Lauf sind alle grün: Kontrollen bestehen, Funde sind als offen markiert und scheitern
  genau an ihrer Behauptung; (2) im Soll-Lauf sind genau die 8 Funde rot; (3) fehlen die Abhängigkeiten des Servers, sind
  alle rot und keiner übersprungen; (4) die Typprüfung erfasst die Dateien.
- Test zuerst: die Fälle selbst; dazu die Blindprobe, dass ein kaputter Aufbau rot wird und nicht als offener Fund gilt.
- Rolle: Tests (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**2-04 Prüffälle ins Repo: Chat**
- Ziel: Die 41 Fälle zum Chat liegen als Tests vor.
- Fertig wenn: wie 2-03; im Soll-Lauf sind genau die 16 Funde rot, 25 Kontrollen grün.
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
  einen eigenen Ablehnungsgrund, und die Liste der Apps kennt ihn im selben Schritt.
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

**2-13 Vereinfachung: Server** · Schnitt vorläufig bis D-4
- Ziel: Der Server setzt den angenommenen Vorschlag um.
- Fertig wenn: (1) jede gestrichene Regel ist weg, nicht nur abgeschaltet; (2) die zugeordneten Fälle verhalten sich wie
  in 2-02 angesagt; (3) der Vertrag ist im selben Schritt angepasst; (4) weniger Zeilen als vorher.
- Test zuerst: je gestrichener Regel der Fall, der das neue Verhalten festhält.
- Rolle: Server (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**2-14 Vereinfachung: Mac** · Schnitt vorläufig bis D-4
- Ziel, Fertig wenn, Test zuerst: wie 2-13, für den Mac.
- Rolle: Mac-Kern (Opus) · Umfang: ~400 · Prüfung: Logik → Sicherheit · Status: wartet auf Entscheidung · Commit: –

**2-15 Vereinfachung: iPhone** · Schnitt vorläufig bis D-4
- Ziel, Fertig wenn, Test zuerst: wie 2-13, für das iPhone.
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

### 7.1 Zuordnung der 57 Fälle (Stand vor 2-02)

| Gruppe | Fälle | Funde | Kontrollen | Behoben in |
|---|---|---|---|---|
| [R4] fremdes „nicht angemeldet" auf Abruf, Senden, Ereignisstrom, Seitenaufruf | 16 | 8 | 8 | 2-08 |
| [B1-1] letzter Stop nach Abmelden oder Abschalten | | 8 | | 2-07 |
| [B1-2] Lebenszeichen mit fremder Ablehnung | | 3 | | 2-07 |
| [B1-3] Stop gedrückt, fremde Antwort | | 2 | | 2-07 |
| [B1-4] zwischengespeicherte Antwort und toter Strom | | 1 | | 2-07 |
| [B2] eigener alter Raum nach verlorener Übernahme, auch nach Neustart | | 2 | | 2-09 |
| Summe Chat-Datei | 41 | 16 | 25 | |
| **Summe** | **57** | **24** | **33** | |

Die 33 Kontrollen bleiben in jedem Teil grün. Die Aufteilung der 25 Chat-Kontrollen auf die Gruppen liefert 2-01.
2-02 kann Funde von „behoben in" nach „entfällt durch die Vereinfachung" verschieben; die Summen bleiben.

---

## 8. Etappe 3: Self-Hosting, Admin-Dashboard und die Fünf-Minuten-Frist

Ziel: Ein Kunde startet seinen Server mit Compose, legt Konten direkt dort an und verwaltet Nutzer, Teams, Speicher und
Einstellungen in einem Dashboard, das aussieht wie die App.

**3-01 Compose für Betreiber**
- Ziel: Ein Befehl startet einen brauchbaren, sicheren Server.
- Fertig wenn: (1) der Server startet nicht mit fehlendem oder mit dem Beispiel-Geheimnis und nennt die fehlende
  Einstellung; (2) die Bereitschaftsprüfung prüft die Datenbank; (3) Daten liegen in einem benannten Datenbereich und
  überleben ein Upgrade; (4) die Anleitung führt von null bis zum ersten Konto und nennt Backup und Upgrade.
- Test zuerst: „Start mit Beispiel-Geheimnis" (Soll: Abbruch).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-02 Ersteinrichtung und Server-Admin** · wartet auf D-9
- Ziel: Das erste Konto entsteht direkt am Kundenserver, ohne Cloud und ohne fremden Dienst.
- Fertig wenn: (1) vor der Einrichtung nimmt der Server keine Registrierung an; (2) der Server-Admin wird nach D-9
  benannt; der Einmal-Code gilt kurz und einmal; (3) ohne Mailversand bestätigt der Betreiber Adressen über den Weg aus
  1-14, mit Ansage; (4) der letzte Server-Admin lässt sich nicht entfernen.
- Test zuerst: „Registrierung vor der Einrichtung" (Soll: abgelehnt).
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
  mit Sitzung, nie mit Agentenzugang; (3) private Inhalte sind über keinen Admin-Weg lesbar, als Wächtertest über alle
  Admin-Wege.
- Test zuerst: „Team-Admin ruft die Nutzerliste des Servers ab" (Soll: abgelehnt).
- Rolle: Server (Opus) · Umfang: ~300 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-06 Admin-Schnittstelle: Nutzer sperren, Zugänge beenden**
- Ziel: Der Server-Admin nimmt einem Konto den Zugang, ohne Daten zu löschen.
- Fertig wenn: (1) ein gesperrtes Konto kommt auf keinem Weg hinein: Passwort, Link, Anbieter, Agentenzugang, offener
  Strom; (2) Entsperren stellt den Zugang wieder her, Teams und Inhalte sind unverändert; (3) Sitzungen und
  Agentenzugänge eines Kontos lassen sich einzeln beenden; (4) der letzte Server-Admin lässt sich nicht sperren;
  (5) jede Handlung steht im Prüfprotokoll.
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
- Fertig wenn: (1) Verbrauch gesamt und je Team: Datenbank, Ton, Anhänge; (2) nur Zahlen, nie Titel oder Inhalte;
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
- Fertig wenn: (1) eine Annahme ohne Aufnahme lässt Frist und Reihenfolge der Angebote unverändert, mit anderen im Raum
  und allein; (2) nach vier solchen Annahmen schließt der Raum zum ursprünglichen Zeitpunkt; (3) eine Annahme mit
  laufender Aufnahme beendet die Wartezeit wie bisher; (4) der Satz dazu in der Chat-Dokumentation und im Chat-Vertrag
  aus 2-05 stimmt.
- Vorgänger: 2-13. Streicht die Vereinfachung diese Wartezeit ganz, entfällt der Teil mit einem Vermerk hier.
- Test zuerst: „Vier Annahmen ohne Aufnahme" (heute verlängert sich die Wartezeit jedes Mal).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: offen · Commit: –

**3-14 Abnahme Self-Hosting**
- Ziel: Ein Lauf vom leeren Rechner bis zum verwalteten Team, in der Testumgebung.
- Fertig wenn: Compose startet, Ersteinrichtung, Konto am Server, Team, Abgleich zweier Geräte, Dashboard, danach ein
  Upgrade von den Altdaten; alles ohne Handgriff wiederholbar; kein Deploy.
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

**5-09 Testansicht über Tailscale** · optional, wartet auf D-10
- Ziel: Der Auftraggeber sieht den Stand von seinen eigenen Geräten aus, ohne Deploy.
- Fertig wenn: (1) die Testumgebung aus 1-01 ist zusätzlich nur an der Tailscale-Adresse des Rechners erreichbar, nie
  öffentlich und nicht im lokalen Netz; (2) nur erfundene Daten; (3) standardmäßig aus, ein Befehl startet und einer stoppt; (4) die laufende
  Installation bleibt unberührt.
- Test zuerst: „Dienst antwortet an einer öffentlichen Adresse" (Soll: nein).
- Rolle: Server (Opus) · Umfang: ~200 · Prüfung: Logik → Sicherheit · Status: optional · Commit: –

**Gate G-5 und Schlussabnahme:** ganzer Diff der Etappe; danach, je nach D-6, die 18 Freigabetests (2-19) auf dem
endgültigen Commit und ein Lauf auf einem echten iPhone mit signiertem Build.

---

## 11. Zurückgestellt (nicht Teil des Auftrags vom 31.12.)

| Thema | Grund |
|---|---|
| Update-Weg absichern | eigener Auftrag; bis dahin wird kein Release gebaut |
| Prüfnetz in der CI für diesen Branch | braucht einen Push und eingeschaltete Actions, also den Root; bis dahin laufen alle Prüfungen lokal |
| Kontolöschung mit Anonymisierung | braucht eigene Entscheidungen zu Fristen und Nachfolge |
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
| Sicherer Bestätigungsweg ohne überraschenden Verlust von Passwort oder Verknüpfung, ohne Fremdzugriff | D-1, 1-14, 1-15, 1-24 |
| Bestehende Mitgliedschaften erhalten, neue nur bestätigt | 1-12, 1-13, 3-07 |
| Abgleich von Meetings, Transkripten, Einstellungen zwischen iPhone und mehreren Macs | 1-04 bis 1-08, 1-26 bis 1-37 |
| Konflikt- und Datenschutzregeln | D-2, 1-25, 1-26, 1-30, 1-31, 1-33 |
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
| Simulator ohne sichtbare Oberfläche | 5-07, dazu 1-23, 1-36, 2-17 |
| Bildschirmfotos Start, Meet mit Transkript und Chat, Widgets, Login, Admin | 5-08 |
| Optionale isolierte Tailscale-Testansicht, ohne Deploy | 5-09, D-10 |
| Etwa 400 Zeilen je Teil, Test zuerst, Rollen, zwei Reviews nacheinander, visuelle Prüfung, Funktionsregister | Abschnitt 1 und 2, je Teil die Zeilen „Test zuerst" und „Rolle" |
| Neue und erledigte Arbeit getrennt | Abschnitt 3 und 4 gegen Abschnitt 6 bis 10 |

## 13. Grenzen dieses Plans

- Für diesen Plan lief kein Test, kein Build, kein Gerät. Gelesen wurden die Eingänge aus Abschnitt 4 und gezielt Code:
  Anmeldung, Ereignisstrom, Agentenzugänge, Wartefristen des Chats, Abgleich am Mac, Compose-Datei, Widget-Ziel am iPhone.
  Von der Roadmap wurden Vorgaben, Entscheidungen, Schnittstellen, Phasen und offene Fragen gelesen, die Abnahmematrix
  und der Löschvertrag nicht.
- Die Umfänge sind geschätzt. Vorläufig geschnitten sind 2-13 bis 2-15 (bis D-4), 4-03 bis 4-09 (bis D-7) und 5-03 bis
  5-05 (bis D-8).
- Die 57 Prüffälle sind neu geschrieben, nicht das verlorene geprüfte Original. Bis 2-01 sie unabhängig geprüft hat,
  sind sie kein Abnahmebeleg.
- Die Aussagen zur Anmeldung stammen aus Läufen mit nachgebildeten Anbietern und einer Ersatzdatenbank. Echte Anbieter,
  Postgres 16 im Server-Abbild und der Weg der iPhone-App über den Anbieter sind nicht gelaufen.
- Ob Google die Anmeldung in einem eingebetteten Fenster zulässt, ist offen. Deshalb steht 4-01 vor allem anderen in
  Etappe 4.
- Dieser Plan ist nicht unabhängig geprüft. Ein Plan-Review vor Teil 1-01 ist Sache des Roots.
