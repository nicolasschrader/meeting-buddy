# Vorschlag: den Chat vereinfachen

Gehört zu [PLAN.md](../../PLAN.md), Teil 2-02. Wie der Chat heute arbeitet, steht im [Bestand](bestand.md).
Nichts davon ist gebaut. Nicolas entscheidet (D-4).

## Kurzfassung für Nicolas

- Der Chat kann heute mehr, als er braucht. Sieben Dinge können einfacher werden.
- Für Nutzer wird es ruhiger: weniger Pausen, eine klare Frage „Wer nimmt weiter auf?“, weniger Knöpfe.
- Was bleibt: Nie nehmen zwei Geräte unbemerkt lange zugleich auf. Nichts nimmt von selbst wieder auf. Stop löscht.
- Die 24 bekannten Fehler verschwinden durch das Vereinfachen allein nicht. Sie haben zwei Ursachen und werden in den Teilen 2-07, 2-08 und 2-09 behoben.

**Die Fragen an dich (D-4)**

1. Sollen alle sieben Punkte so gebaut werden? **Empfehlung: ja.** Du kannst auch einzelne streichen.
2. Soll der Chat nur mit Servern laufen, die ihre Antworten kennzeichnen? **Empfehlung: ja.** Mit einem älteren Server gibt es dann keinen Chat. Der Abgleich der Meetings läuft dort weiter.

## Die sieben Vereinfachungen

Die Nummern S, M und I führen zu den Zeilen im [Bestand](bestand.md).

### V1: Der Chat glaubt nur noch gekennzeichneten Antworten

Die App schickt mit jeder Anfrage einen Zufallswert. Der Server gibt ihn zurück. Fehlt er oder ist er falsch, zählt die Antwort als „keine Verbindung“.

- **Entfällt:** das Raten, ob eine Antwort echt ist. Am Mac die Liste der bekannten Ablehnungen und die Formprüfungen (M55, M57, M59), am iPhone die einzelnen Prüfungen (I50, I51). Auch D6 entfällt. Die eigene Runde wird weiter geprüft (M58, I52).
- **Für Nutzer:** Ein fremdes Netz, zum Beispiel ein Hotel-WLAN mit Anmeldeseite, kann keine Aufnahme mehr stoppen. Mit einem älteren Server steht beim Chat „nicht verfügbar“.
- **Risiko, das bleibt:** Entfernt ein Proxy die Kennzeichnung, geht dort kein Chat. Die Aufnahme ohne Chat geht trotzdem.

### V2: Eine Wartephase statt zwei

Heute fragt der Server erst eine Person nach der anderen, höchstens 2 Minuten lang. Danach ist der Raum 5 Minuten eingefroren. Künftig werden nach der verlorenen Minute alle im Raum zugleich gefragt, 5 Minuten lang. Wer zuerst drückt, nimmt auf.

- **Entfällt:** die Reihenfolge, die 30 Sekunden je Person, die 2 Minuten, die Liste der Ablehnungen am Server, der Zustand „eingefroren“ samt Schreibverbot (S3, S15, S43 bis S45, S57). Auch D8 entfällt.
- **Für Nutzer:** Es geht schneller weiter, und man kann beim Warten schreiben. „Nein“ blendet die Frage nur bei einem selbst aus. Ein vergessener Raum schließt spätestens nach 6 statt 8 Minuten.
- **Risiko, das bleibt:** Zwei drücken zugleich. Der Server nimmt den Ersten, der Zweite liest „Schon übernommen“. Übernimmt niemand, sind auch die Nachrichten aus der Wartezeit weg.

### V3: Ein Raum gilt erst mit dem ersten Lebenszeichen

Heute ist ein Raum sofort für alle sichtbar. Geht die Antwort darauf verloren, weiß die App nicht, ob sie Gastgeber ist, und muss nach einer Minute pausieren. Künftig sieht niemand den Raum, bis sein Gastgeber sich das erste Mal gemeldet hat. Vorher läuft auch keine Minute.

**Bedingung, ohne die V3 nicht gebaut werden darf:** Die Minute der App beginnt, wenn sie das erste Lebenszeichen **abschickt**, nicht erst mit der Antwort. Bleibt die Antwort aus, pausiert die Aufnahme nach einer Minute. Sonst könnte der Raum schon offen sein, ohne dass die App es weiß, und zwei Geräte nähmen auf.

- **Entfällt:** das ganze Nachforschen nach einer verlorenen Antwort. Am Mac `making` mit seinen Regeln (M10, M37 bis M39), am iPhone `asked`, `unheard`, `neverSent` (I9, I10, I31 bis I34). Auch D2 entfällt. Die App fragt einfach noch einmal. M40 und M41 bleiben: Dort gehört der Raum schon jemand anderem oder zu einer anderen Notiz.
- **Für Nutzer:** Geht nur die Antwort auf das Anlegen verloren, pausiert die Aufnahme nicht mehr.
- **Risiko, das bleibt:** Ein Raum, der nie bestätigt wird, belegt den Termin eine Minute lang. In dieser Minute kann niemand anderes einen Raum dazu öffnen. Ab dem ersten Lebenszeichen gilt die Minute wie immer.

### V4: Übernehmen darf man zweimal sagen

Heute lehnt der Server ab, wenn dasselbe Gerät noch einmal übernehmen will, weil seine Antwort verloren ging. Künftig bekommt es dasselbe Ja mit derselben Runde.

**Bedingung, ohne die V4 nicht gebaut werden darf:** Das zweite Ja erneuert auch die Minute am Server. Sonst zählt die App ab dem zweiten Druck und der Server ab dem ersten. Dann könnten zwei Geräte bis zu eine Minute zugleich aufnehmen.

- **Entfällt:** das Gedächtnis für „vielleicht übernommen“. Am Mac `claimed` und das Nachsehen (M11, M23), am iPhone das Nachsehen und die Zwischenzustände dafür (I12, I21). Auch D3 entfällt. Ob ein Gerät Gastgeber ohne Aufnahme ist, steht im Raum selbst.
- **Für Nutzer:** Nach einem Verbindungsfehler hilft es, den Knopf noch einmal zu drücken.
- **Risiko, das bleibt:** Drückt niemand noch einmal, wartet der Raum eine Minute, bevor wieder alle gefragt werden. Das ist heute auch so.

### V5: Der Knopf „Aufnahme anfragen“ entfällt

Wer aufnehmen möchte, schreibt es in den Chat. Der Gastgeber übergibt dann wie heute.

- **Entfällt:** eine Anfrage am Server, ein Ereignis, ein Hinweis und die Knöpfe auf beiden Geräten (S52).
- **Für Nutzer:** ein Knopf weniger. Übergeben bleibt.
- **Risiko, das bleibt:** Der Gastgeber übersieht die Nachricht. Eine Erwähnung mit @ meldet sich, am Mac aber nicht während einer Bildschirmfreigabe.

### V6: Drei Angebote und zwei Pausengründe auf beiden Geräten

- **Angebote:** „Wer nimmt weiter auf?“, „Du sollst übernehmen“, „Deine Aufnahme wartet“. Heute sind es fünf am Mac und vier am iPhone (M6, I4).
- **Pausengründe:** „keine Verbindung“ und „du kannst weitermachen“. Heute sind es drei am Mac und vier am iPhone (M7, I5). Dass jemand abgemeldet ist, sagt schon die Verfügbarkeit.
- **Entfällt:** die übrigen Texte und Fälle, dazu der nie gesetzte Wert `connecting` am Mac (M2).
- **Für Nutzer:** dieselben Worte auf beiden Geräten.
- **Risiko, das bleibt:** Der eigene alte Raum heißt dann wie jeder andere wartende Raum. Der Titel im Angebot sagt, welcher es ist.

### V7: Eine Regel für wiederholte Stops

Kommt ein Stop nicht an, versuchen es beide Geräte alle 5 Sekunden, höchstens 10 Minuten lang. Danach hat der Server den Raum von selbst geschlossen. Am Mac gilt das auch für den letzten Stop nach dem Abmelden; heute gibt er nach 1 Minute auf. Beim Beenden der App und beim Abschalten des Chats bleiben zwei kurze Versuche.

- **Entfällt:** am iPhone die wachsenden Abstände und die 24 Stunden (I20). Der Rest von D5 bleibt: Das iPhone merkt sich den Stop weiter über einen Neustart, weil iOS die App jederzeit beenden kann.
- **Für Nutzer:** Ein Stop vom iPhone kommt nach einem Funkloch schneller an.
- **Risiko, das bleibt:** Ist der Server selbst länger als 10 Minuten aus, hört er den Stop nicht mehr. Dann werden die anderen noch gefragt, und der Raum schließt nach spätestens 6 Minuten Serverzeit.

## Die Wartezeit nach einer Annahme ohne Aufnahme

**Festgelegt für Teil 3-13: Die Wartezeit bleibt. Ihr Neustart entfällt.**

- Die 5 Minuten laufen ab der verlorenen Minute. Nur eine laufende Aufnahme beendet sie.
- „Laufende Aufnahme“ heißt: Der neue Gastgeber hat sich als Gastgeber gemeldet. Das ist dieselbe Bedingung wie in V3, der Server braucht sie also nur einmal.
- Die Worte „Reihenfolge der Angebote“ in 3-13 fallen mit V2 weg.
- Kommt eine Annahme in der letzten Minute, darf sie ihre eigene Minute noch nutzen. Sonst schlösse der Raum, während ein Mikrofon gerade startet.
- Wird V2 abgelehnt, bleibt 3-13, wie es heute im Plan steht.

## Was bewusst nicht vorgeschlagen wird

| Idee | Warum nicht |
|---|---|
| Die Minute nur am Server führen | Ohne Verbindung muss jedes Gerät allein aufhören. Sonst nehmen zwei auf |
| Stop ohne Runde | Ein verspäteter Stop könnte die neue Aufnahme einer anderen Person beenden |
| Abmelden oder Abschalten sperren, solange man aufnimmt | Man muss immer herauskommen |
| Sichtbarkeit nur an einer Stelle prüfen | Die Datenbank ist das zweite Schloss, falls der Servercode einen Fehler hat |
| Eine Regel für den eigenen alten Raum auf beiden Geräten | Das iPhone kennt den Termin nicht. Das klärt Teil 2-12 |

## Widerspruch zum PRD, der mitgebaut wird

Ein privater Chat soll ohne Titel und ohne Kalenderkennung laufen. Heute gehen beide mit (M44, I35).
Das ist schon entschieden und steht im PRD. Es ist jetzt in den Teilen 2-13 bis 2-15 eingetragen:
Bei einem privaten Meeting schicken die Apps weder Titel noch Termin. Die anderen sehen „Meeting“ und den Namen des Gastgebers.

## Zuordnung der 57 Fälle

Je Fall eine Zeile steht in [prueffaelle.md](prueffaelle.md). Die Summen:

| | Anzahl | Ergebnis |
|---|---|---|
| Funde | 24 | 0 entfallen, 22 werden durch die Kennzeichnung behoben (8 in 2-08, 14 in 2-07), 2 durch einen zweiten Stop (2-09) |
| Kontrollen | 33 | 33 bleiben, 0 werden ersetzt |

**Warum kein Fund entfällt:** Kein Punkt streicht das Abmelden, das Abschalten, den Stop, das Lebenszeichen oder den eigenen alten Raum. Genau dort sitzen die Funde.

Manche Fälle nennen Zustände, die es nach V2 und V6 nicht mehr gibt. Ihre Aussage bleibt, nur der Aufbau ändert sich. Das steht je Fall dabei.

## Schnitt der Teile 2-13 bis 2-15

| Teil | Was er baut | Geschätzt |
|---|---|---|
| 2-13 Server | V2, V3, V4 und der Titel darf fehlen. Die Versionsnummer des Chats steigt von 1 auf 2, und beide Apps nehmen ab da nur 2 an | ~400 Zeilen |
| 2-14 Mac | V2 bis V7 am Mac, kein Titel und kein Termin bei einem privaten Meeting | ~400 Zeilen |
| 2-15 iPhone | V2 bis V7 am iPhone, kein Titel bei einem privaten Meeting. Danach fällt die Anfrage aus V5 auch am Server weg | ~400 Zeilen |

- V1 steckt schon in 2-06, 2-07, 2-08, 2-10 und 2-11. Dort fallen auch die alten Prüfungen weg.
- Die Reihenfolge bleibt: erst die Funde beheben, dann vereinfachen. So schützen die Fälle den Umbau.
- Die Versionsnummer ist nötig, weil eine neue App sich auf V3 verlässt. An einem alten Server liefe sonst ein Mikrofon ohne Minute. Der Chat ist überall aus, niemand verliert etwas.

## Hinweis für 2-06 und 2-09

Die Ablehnung „nicht der Host“ nennt heute Person und Runde, aber kein Gerät (S42). Teil 2-09 soll aber am Gerät erkennen, ob die Runde die eigene ist.
Der Server muss es also nennen, am besten schon in 2-06, und nur, wenn der Gastgeber dieselbe Person ist.

## Gegenprüfung

Ein frischer Lauf hat diesen Vorschlag am 2027-01-02 auf zwei Dinge geprüft: Stimmt, was er über den heutigen Code sagt? Könnten dadurch zwei Geräte unbemerkt zugleich aufnehmen?

- Bei V3 und V4 war das möglich. Die beiden Bedingungen oben sind deshalb dazugekommen. Sie stehen auch in den Teilen 2-13 bis 2-15.
- Bei V1, V2, V5, V6 und V7 wurde kein solcher Weg gefunden.
- Falsch waren drei Angaben zum heutigen Code (zu V3, V7 und zur Zahl der Teile). Sie sind berichtigt.
