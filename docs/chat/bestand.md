# Der Live-Chat heute: Zustände, Fristen, Regeln

Stand: Commit `be245bf`, 2027-01-02. Gehört zu [PLAN.md](../../PLAN.md), Teil 2-01.
Dazu gehören der [Vorschlag zur Vereinfachung](vereinfachung.md) und die [57 Prüffälle](prueffaelle.md).

Dieses Dokument beschreibt nur, was der Code tut. Der Chat ist überall ausgeschaltet.

## 1. Der Chat in Kürze

- Zu einer Aufnahme gehört ein Raum. Der Gastgeber ist das Gerät, das aufnimmt.
- Das Gerät des Gastgebers meldet sich alle 15 Sekunden beim Server. Das heißt hier **Lebenszeichen**.
- Hört der Server eine Minute lang nichts, fragt er die anderen, wer weiter aufnimmt.
- Hört das Gerät eine Minute lang nichts, pausiert es selbst. So nehmen nie zwei Geräte zugleich auf.
- Jede Übernahme zählt eine **Runde** hoch (`hostEpoch`). Ein Gerät mit alter Runde hat nichts mehr zu sagen.
- Mit Stop endet der Raum. Nur Pins, Notizen und Aufgaben bleiben.

**So liest man die Tabellen**

- „Fundstelle“ führt zur Zeile im Code.
- „Herkunft“ sagt, wegen welches Funds die Zeile entstand. Die Spalte kommt aus der Git-Geschichte der genannten Zeilen.
- „Erstbau“ heißt: Die Zeile stammt aus dem ersten Commit des Chats (`bd2e38a` Server, `8cbdce5` Mac, `6dc9577` iPhone).
  Jeder dieser drei fasst lange Arbeit zusammen. Welcher einzelne Fund dahinterstand, ist **nicht überliefert**.
- Ein Kürzel ohne Erklärung ist ein Commit der Team-Sitzung, den der Chat mitbenutzt.

| Fund | Was passiert war | Commit |
|---|---|---|
| F1 | Die 404-Seite eines Proxys stoppte eine Aufnahme und beendete die Stop-Versuche | `f9fc87d` |
| F2 | Eine Anmeldeseite mit Status 200 galt als „Stop erledigt“: zwei Mikrofone liefen | `1951042` |
| F3 | Eine bekannte Ablehnung mit falschem Status wurde geglaubt | `5625662` |
| F4 | Nach einer Übernahme ohne Antwort blieb der eigene alte Raum offen: zwei Aufnahmen | `128f464` |
| F5 | Ein Stop ging mit einer nur vermuteten Runde hinaus | `e327b63` |
| F6 | Das iPhone stürzte als Gastgeber ab, und der alte Chat wurde einer Kollegin angeboten | `b786956` |
| F7 | Eine Annahme, deren Mikrofon nicht startete, beendete den alten Chat | `8b51da4` |

## 2. Server

### 2.1 Zustände

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| S1 | Raum `active`: Es gibt einen Gastgeber, und sein Gerät meldet sich. | [service.ts:23](../../server/src/chat/service.ts#L23), [schema.sql:324](../../server/src/db/schema.sql#L324) | Erstbau |
| S2 | Raum `handover`: Der Gastgeber ist weg, die anderen werden nacheinander gefragt. | [service.ts:240](../../server/src/chat/service.ts#L240) | Erstbau |
| S3 | Raum `frozen`: Niemand hat übernommen. Nur lesen, und jeder im Raum darf übernehmen. | [service.ts:268](../../server/src/chat/service.ts#L268), [service.ts:620](../../server/src/chat/service.ts#L620), [service.ts:1336](../../server/src/chat/service.ts#L1336) | Erstbau |
| S4 | Raum `ended`: vorbei. Alles nicht Gesicherte ist gelöscht. | [service.ts:282](../../server/src/chat/service.ts#L282) | Erstbau |
| S5 | Aufnahme im Raum: `recording` oder `paused`. Das ist nur eine Anzeige, sie ändert keine Frist. | [schema.sql:325](../../server/src/db/schema.sql#L325), [service.ts:595](../../server/src/chat/service.ts#L595) | Erstbau |
| S6 | Gerät: `online` oder „verbindet neu“. Ein Gerät mit `canHost` darf gefragt werden. | [service.ts:56](../../server/src/chat/service.ts#L56), [service.ts:1323](../../server/src/chat/service.ts#L1323) | Erstbau |
| S7 | Person im Raum: eingeladen, war Gastgeber, entfernt. Daraus folgt, ob sie ohne Code hineindarf. | [service.ts:50](../../server/src/chat/service.ts#L50), [service.ts:1139](../../server/src/chat/service.ts#L1139) | Erstbau |
| S8 | Anwesenheit ist ein Fenster von Nachricht bis Nachricht. Ein entzogenes Fenster (`revoked`) zählt nie mehr. | [service.ts:44](../../server/src/chat/service.ts#L44), [service.ts:1216](../../server/src/chat/service.ts#L1216), [service.ts:1225](../../server/src/chat/service.ts#L1225) | Erstbau |
| S9 | Zugang verloren, mit Grund: entfernt, zu lange still, gegangen, nicht mehr im Team. | [service.ts:24](../../server/src/chat/service.ts#L24), [service.ts:1235](../../server/src/chat/service.ts#L1235) | Erstbau |
| S10 | Angebot an eine Person: `host_lost` (Gastgeber weg) oder `transfer` (Gastgeber übergibt). | [service.ts:1332](../../server/src/chat/service.ts#L1332) | Erstbau |

### 2.2 Fristen und Grenzen

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| S11 | Lebenszeichen alle 15 s. Das sagt der Server den Apps. | [service.ts:9](../../server/src/chat/service.ts#L9) | Erstbau |
| S12 | Nach mehr als 30 s Stille gilt ein Gerät als „verbindet neu“. | [service.ts:12](../../server/src/chat/service.ts#L12), [service.ts:233](../../server/src/chat/service.ts#L233) | Erstbau |
| S13 | Nach 60 s Stille ist ein Gerät draußen. Hat eine Person kein Gerät mehr, ist sie draußen. | [service.ts:232](../../server/src/chat/service.ts#L232), [service.ts:235](../../server/src/chat/service.ts#L235) | Erstbau |
| S14 | Nach 60 s ohne Lebenszeichen des Gastgebers beginnt die Nachfrage. Ist sein Gerät nicht mehr im Raum, beginnt sie sofort. | [service.ts:238](../../server/src/chat/service.ts#L238), [service.ts:239](../../server/src/chat/service.ts#L239) | Erstbau |
| S15 | Jede gefragte Person hat 30 s. Alle zusammen haben höchstens 2 Minuten. | [service.ts:9](../../server/src/chat/service.ts#L9), [service.ts:240](../../server/src/chat/service.ts#L240), [service.ts:271](../../server/src/chat/service.ts#L271) | Erstbau |
| S16 | Danach bleibt der Raum 5 Minuten eingefroren. Dann endet er. | [service.ts:268](../../server/src/chat/service.ts#L268), [service.ts:243](../../server/src/chat/service.ts#L243) | Erstbau |
| S17 | Ohne Chat-Schlüssel oder mit abgeschaltetem Chat: gelöscht nach 8 Minuten (1 + 2 + 5). | [service.ts:321](../../server/src/chat/service.ts#L321) | Erstbau |
| S18 | Zeit, in der der Server aus war, zählt für niemanden als Stille. | [service.ts:220](../../server/src/chat/service.ts#L220) | Erstbau |
| S19 | Der Server prüft die Fristen alle 5 s und vor jeder Anfrage an einen Raum. | [index.ts:53](../../server/src/index.ts#L53), [service.ts:199](../../server/src/chat/service.ts#L199), [service.ts:291](../../server/src/chat/service.ts#L291) | Erstbau |
| S20 | Ein hochgeladener Anhang ohne Nachricht wird nach 10 Minuten gelöscht. | [service.ts:13](../../server/src/chat/service.ts#L13), [service.ts:246](../../server/src/chat/service.ts#L246) | Erstbau |
| S21 | Falscher Code: 5 Versuche je Person und 50 je Team in 15 Minuten. | [service.ts:14](../../server/src/chat/service.ts#L14), [service.ts:524](../../server/src/chat/service.ts#L524) | Erstbau |
| S22 | Höchstens 20 Nachrichten je Person in 10 s. | [service.ts:17](../../server/src/chat/service.ts#L17), [service.ts:737](../../server/src/chat/service.ts#L737) | Erstbau |
| S23 | Höchstens 20 verschiedene Reaktionen je Person und Nachricht. | [service.ts:19](../../server/src/chat/service.ts#L19), [service.ts:785](../../server/src/chat/service.ts#L785) | Erstbau |
| S24 | Text 4000 Zeichen, Titel 200, 10 Dateien je Nachricht, 10 MiB je Datei, 200 MiB je Raum, 100 Personen. | [service.ts:10](../../server/src/chat/service.ts#L10), [service.ts:832](../../server/src/chat/service.ts#L832), [service.ts:1217](../../server/src/chat/service.ts#L1217) | Erstbau |
| S25 | Eine Seite Nachrichten: 100, höchstens 200. | [chat.ts:45](../../server/src/routes/chat.ts#L45) | Erstbau |
| S26 | Beim Ablehnen einer zu großen Datei liest der Server höchstens 64 MiB zu Ende, damit die Antwort ankommt. | [chat.ts:57](../../server/src/routes/chat.ts#L57), [chat.ts:201](../../server/src/routes/chat.ts#L201) | Erstbau |
| S27 | Der Ereignisstrom sendet alle 25 s ein Zeichen. Mit Chat prüft er dabei Sitzung und Teamrecht neu. | [index.ts:37](../../server/src/index.ts#L37), [sync.ts:70](../../server/src/routes/sync.ts#L70), [sync.ts:74](../../server/src/routes/sync.ts#L74) | f21476a |

### 2.3 Regeln: Raum anlegen und hineinkommen

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| S28 | Der Chat ist aus, solange Schalter oder Schlüssel fehlen. Jede Anfrage bekommt dann `501`. | [chat.ts:65](../../server/src/routes/chat.ts#L65) | Erstbau |
| S29 | Nur angemeldete Teammitglieder. Ein Zugriffsschlüssel für Agenten kommt nie hinein. | [chat.ts:64](../../server/src/routes/chat.ts#L64), [sync.ts:38](../../server/src/routes/sync.ts#L38) | Erstbau |
| S30 | Ein Raum braucht eine eingeladene Person oder einen Code. Sonst wird keiner angelegt. | [service.ts:345](../../server/src/chat/service.ts#L345) | Erstbau |
| S31 | Derselbe Wunsch noch einmal gibt denselben Raum, aber nur, solange dieses Gerät noch Gastgeber ist. | [service.ts:349](../../server/src/chat/service.ts#L349), [service.ts:359](../../server/src/chat/service.ts#L359) | Erstbau |
| S32 | Sonst sagt der Server „gibt es schon“. Die Nummer des Raums steht nur dabei, wenn die Person ihn sehen darf. | [service.ts:366](../../server/src/chat/service.ts#L366) | Erstbau |
| S33 | Je Notiz, je Kalendertermin und je Code gibt es nur einen offenen Raum. | [schema.sql:341](../../server/src/db/schema.sql#L341), [schema.sql:342](../../server/src/db/schema.sql#L342), [schema.sql:343](../../server/src/db/schema.sql#L343) | Erstbau |
| S34 | Ein Kalendertermin wird nur gespeichert, wenn dieselbe Person gerade die Aufnahme-Reservierung hält. | [service.ts:417](../../server/src/chat/service.ts#L417) | Erstbau |
| S35 | Eingeladene und frühere Gastgeber kommen ohne Code hinein, alle anderen nur mit Code. | [service.ts:501](../../server/src/chat/service.ts#L501), [service.ts:1139](../../server/src/chat/service.ts#L1139) | Erstbau |
| S36 | Wer entfernt wurde, braucht auf jedem Gerät den Code. | [service.ts:506](../../server/src/chat/service.ts#L506) | Erstbau |
| S37 | Der Code hat 6 Ziffern, bleibt gleich und wird nur dem Gastgeber gezeigt. | [service.ts:485](../../server/src/chat/service.ts#L485), [service.ts:488](../../server/src/chat/service.ts#L488), [service.ts:1299](../../server/src/chat/service.ts#L1299) | Erstbau |
| S38 | Wer einen Raum nicht sehen darf, bekommt dieselbe Antwort, als gäbe es ihn nicht. | [service.ts:114](../../server/src/chat/service.ts#L114), [service.ts:1154](../../server/src/chat/service.ts#L1154) | Erstbau |

### 2.4 Regeln: Lebenszeichen und Gastgeber

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| S39 | Genau ein Gerät ist Gastgeber. Es weist sich mit Gerät und Runde (`hostEpoch`) aus. | [service.ts:1159](../../server/src/chat/service.ts#L1159) | Erstbau |
| S40 | Nur ein Lebenszeichen mit der richtigen Runde hält die Aufnahme am Leben. Da sein allein reicht nicht. | [service.ts:553](../../server/src/chat/service.ts#L553), [service.ts:556](../../server/src/chat/service.ts#L556) | Erstbau |
| S41 | Ein Lebenszeichen wird auch dann als Anwesenheit gezählt, wenn es danach abgelehnt wird. | [service.ts:552](../../server/src/chat/service.ts#L552) | Erstbau |
| S42 | „Nicht der Host“ nennt Person und Runde des Gastgebers, aber kein Gerät. | [service.ts:1163](../../server/src/chat/service.ts#L1163) | Erstbau |
| S43 | Gefragt wird in der Reihenfolge des Beitritts. Nur wer ein aufnahmefähiges Gerät hat und nicht abgelehnt hat. | [service.ts:260](../../server/src/chat/service.ts#L260) | Erstbau |
| S44 | Ein abgelaufenes Angebot zählt als Nein. | [service.ts:258](../../server/src/chat/service.ts#L258) | Erstbau |
| S45 | Übernehmen darf: wer gefragt ist; ein früherer Gastgeber während der Nachfrage; im eingefrorenen Raum jeder im Raum und jeder frühere Gastgeber. | [service.ts:620](../../server/src/chat/service.ts#L620) | Erstbau |
| S46 | Übernehmen geht nur mit bestätigtem Mikrofon. | [service.ts:617](../../server/src/chat/service.ts#L617) | Erstbau |
| S47 | Jede Übernahme zählt die Runde um eins hoch und löscht Angebot, Ablehnungen und Frist. | [service.ts:628](../../server/src/chat/service.ts#L628), [service.ts:633](../../server/src/chat/service.ts#L633) | Erstbau |
| S48 | Damit beginnt die Wartezeit nach einer Annahme ohne Aufnahme von vorn. Das ist der Punkt von Teil 3-13. | [service.ts:634](../../server/src/chat/service.ts#L634), [service.ts:639](../../server/src/chat/service.ts#L639) | Erstbau |
| S49 | Eine zweite Übernahme durch dasselbe Gerät wird abgelehnt, auch wenn nur die Antwort verloren ging. | [service.ts:621](../../server/src/chat/service.ts#L621) | Erstbau |
| S50 | Die Lücke ohne Aufnahme wird mitgeteilt und die Reservierung des Termins wandert mit. | [service.ts:624](../../server/src/chat/service.ts#L624), [service.ts:647](../../server/src/chat/service.ts#L647) | Erstbau |
| S51 | Übergeben: Der Gastgeber fragt eine Person, 30 s. Er nimmt weiter auf, bis sie annimmt. | [service.ts:682](../../server/src/chat/service.ts#L682) | Erstbau |
| S52 | Bitte um die Aufnahme: nur ein Hinweis an den Gastgeber. | [service.ts:694](../../server/src/chat/service.ts#L694) | Erstbau |
| S53 | Der Gastgeber kann nicht einfach gehen. Er stoppt oder übergibt. | [service.ts:571](../../server/src/chat/service.ts#L571) | Erstbau |
| S54 | Stop geht auch nach Verbindungsverlust, solange niemand übernommen hat. | [service.ts:606](../../server/src/chat/service.ts#L606) | Erstbau |
| S55 | Umbenennen, einladen, Code, entfernen und Pause darf nur das Gastgeber-Gerät. | [service.ts:1164](../../server/src/chat/service.ts#L1164) | Erstbau |

### 2.5 Regeln: Inhalte

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| S56 | Jeder sieht nur, was während seiner Anwesenheit geschah. Das gilt auch für Reaktionen, Dateien und Pins. | [service.ts:110](../../server/src/chat/service.ts#L110), [schema.sql:584](../../server/src/db/schema.sql#L584), [schema.sql:796](../../server/src/db/schema.sql#L796) | Erstbau |
| S57 | Im eingefrorenen Raum kann niemand schreiben, auch keine Notiz und kein Häkchen. | [service.ts:1156](../../server/src/chat/service.ts#L1156), [service.ts:938](../../server/src/chat/service.ts#L938) | Erstbau |
| S58 | Dieselbe Nachricht zweimal gesendet erscheint einmal. | [service.ts:733](../../server/src/chat/service.ts#L733) | Erstbau |
| S59 | Erwähnen kann man nur Anwesende. Antworten nur auf Sichtbares. | [service.ts:739](../../server/src/chat/service.ts#L739), [service.ts:742](../../server/src/chat/service.ts#L742) | Erstbau |
| S60 | Löschen darf der Verfasser oder der Gastgeber. Pins gehen mit, Notizen und Aufgaben bleiben. | [service.ts:765](../../server/src/chat/service.ts#L765), [service.ts:767](../../server/src/chat/service.ts#L767) | Erstbau |
| S61 | Notiz, Aufgabe und Pin sieht nur, wer bei allen Stellen dabei war, aus denen sie entstanden. | [service.ts:893](../../server/src/chat/service.ts#L893), [service.ts:958](../../server/src/chat/service.ts#L958), [schema.sql:800](../../server/src/db/schema.sql#L800) | Erstbau |
| S62 | Ein Pin lässt sich nicht ändern. Eine Notiz ändert nur ihr Verfasser. Eine Aufgabe ändern alle, die sie sehen. | [service.ts:948](../../server/src/chat/service.ts#L948), [service.ts:949](../../server/src/chat/service.ts#L949) | Erstbau |
| S63 | Ändern zwei gleichzeitig, bekommt die zweite Person die neue Fassung gezeigt. | [service.ts:951](../../server/src/chat/service.ts#L951) | Erstbau |
| S64 | Ein Häkchen an einer Aufgabe nimmt niemandem die Sicht. | [service.ts:954](../../server/src/chat/service.ts#L954) | Erstbau |
| S65 | Löschen von Gesichertem: wer es angelegt hat, beim Pin auch der Verfasser, sonst der Gastgeber. | [service.ts:977](../../server/src/chat/service.ts#L977) | Erstbau |
| S66 | Ein Bild ist nur ein Bild, wenn seine Bytes das sagen. | [chat.ts:226](../../server/src/routes/chat.ts#L226), [chat.ts:232](../../server/src/routes/chat.ts#L232) | Erstbau |
| S67 | Texte, Titel, Dateien und Code liegen verschlüsselt in der Datenbank, je Raum mit eigenem Schlüssel. | [crypto.ts:42](../../server/src/chat/crypto.ts#L42), [crypto.ts:60](../../server/src/chat/crypto.ts#L60) | Erstbau |

### 2.6 Regeln: Ende und Ereignisse

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| S68 | Stop löscht sofort alles, was nicht gesichert wurde. Gesichertes hat kein Ablaufdatum. | [service.ts:277](../../server/src/chat/service.ts#L277) | Erstbau |
| S69 | Wer aus dem Team geht, verliert sofort jeden Chat, auch bei abgeschaltetem Chat. | [service.ts:331](../../server/src/chat/service.ts#L331), [schema.sql:595](../../server/src/db/schema.sql#L595) | Erstbau |
| S70 | Zeitabläufe werden getrennt gespeichert. Eine abgelehnte Anfrage macht keinen Ablauf rückgängig. | [service.ts:198](../../server/src/chat/service.ts#L198) | Erstbau |
| S71 | Änderungen an einem Raum laufen nacheinander. Ereignisse gehen in derselben Reihenfolge hinaus. | [service.ts:152](../../server/src/chat/service.ts#L152) | Erstbau |
| S72 | Jede Änderung zählt `rev` hoch. So merken die Apps, dass ihnen etwas fehlt. | [service.ts:1267](../../server/src/chat/service.ts#L1267) | Erstbau |
| S73 | Hat ein zweiter Serverprozess etwas geändert, sagt der Server „lies alles neu“ (`ready`). | [service.ts:178](../../server/src/chat/service.ts#L178), [service.ts:317](../../server/src/chat/service.ts#L317) | Erstbau |

### 2.7 Weitere Regeln

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| S74 | Die Runde nennt der Server nur Personen im Raum, das Gerät nur dem Gastgeber. Wer draußen ist, erfährt beides nicht. | [service.ts:1318](../../server/src/chat/service.ts#L1318), [service.ts:1319](../../server/src/chat/service.ts#L1319) | Erstbau |
| S75 | Eine Übernahme setzt die Anzeige immer auf „Aufnahme“, auch wenn vorher Pause war. | [service.ts:630](../../server/src/chat/service.ts#L630) | Erstbau |

## 3. Mac

### 3.1 Zustände

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M1 | Verfügbarkeit: aus, abgemeldet, verbindet, nicht möglich, bereit. | [liveChat.ts:11](../../app/src/shared/liveChat.ts#L11), [engine.ts:119](../../app/src/main/liveChat/engine.ts#L119) | Erstbau |
| M2 | Verbindung: keine, online, verbindet neu. Der vierte Wert `connecting` wird nie gesetzt. | [liveChat.ts:19](../../app/src/shared/liveChat.ts#L19), [engine.ts:1130](../../app/src/main/liveChat/engine.ts#L1130) | Erstbau |
| M3 | Anzeige des Raums: Aufnahme, Pause, Nachfrage, eingefroren. | [liveChat.ts:18](../../app/src/shared/liveChat.ts#L18), [engine.ts:1106](../../app/src/main/liveChat/engine.ts#L1106) | Erstbau |
| M4 | Schutz vor Bildschirmaufnahmen: frei, wird gezeigt, unsicher, mit sechs Gründen. | [liveChat.ts:13](../../app/src/shared/liveChat.ts#L13), [liveChat.ts:16](../../app/src/shared/liveChat.ts#L16), [presentation.ts:22](../../app/src/main/liveChat/presentation.ts#L22) | Erstbau |
| M5 | Chat geschlossen, weil: gegangen, entfernt, beendet, abgelaufen, Verbindung verloren, abgemeldet. | [liveChat.ts:73](../../app/src/shared/liveChat.ts#L73) | Erstbau |
| M6 | Angebot, in fünf Arten: gefragt, übergeben, offen für alle, eigener alter Raum, eigene Pause. | [liveChat.ts:82](../../app/src/shared/liveChat.ts#L82), [engine.ts:867](../../app/src/main/liveChat/engine.ts#L867) | Erstbau |
| M7 | Angehaltene Aufnahme, drei Gründe: keine Verbindung, noch Gastgeber, Rolle verloren. | [liveChat.ts:98](../../app/src/shared/liveChat.ts#L98), [engine.ts:370](../../app/src/main/liveChat/engine.ts#L370) | Erstbau |
| M8 | `joined`: der offene Raum. Darin die eigene Rolle (`hosting`), der Beginn der Minute (`sent`) und ob er geleert ist (`wiped`). | [engine.ts:75](../../app/src/main/liveChat/engine.ts#L75), [engine.ts:82](../../app/src/main/liveChat/engine.ts#L82) | Erstbau |
| M9 | `held`: die angehaltene Aufnahme mit Raum und letzter eigener Runde. | [engine.ts:139](../../app/src/main/liveChat/engine.ts#L139) | Erstbau |
| M10 | `making`: Ein Raum wurde gewünscht, die Antwort ist unklar. | [engine.ts:151](../../app/src/main/liveChat/engine.ts#L151) | Erstbau |
| M11 | `claimed`: Der Server gab diesem Mac die Rolle, oder vielleicht. Aufgenommen wird nicht. | [engine.ts:149](../../app/src/main/liveChat/engine.ts#L149) | F4 |
| M12 | `byes`: Was der Server noch nicht gehört hat. | [engine.ts:157](../../app/src/main/liveChat/engine.ts#L157) | Erstbau |
| M13 | `orphans`: eigene alte Räume, denen schon ein Ende geschickt wurde. | [engine.ts:159](../../app/src/main/liveChat/engine.ts#L159) | Erstbau |
| M14 | `recordedHere`, `declined`, `looked`: eigene Notiz je Raum, abgelehnte Angebote, schon geprüfte Gäste. | [engine.ts:131](../../app/src/main/liveChat/engine.ts#L131), [engine.ts:133](../../app/src/main/liveChat/engine.ts#L133), [engine.ts:141](../../app/src/main/liveChat/engine.ts#L141) | Erstbau |
| M15 | `refused`: eine Sitzung, die der Server abgelehnt hat. Sie wird nicht noch einmal versucht. | [engine.ts:116](../../app/src/main/liveChat/engine.ts#L116), [engine.ts:413](../../app/src/main/liveChat/engine.ts#L413) | Erstbau |
| M16 | `syncing`, `creating`, `accepting`: Es läuft gerade ein Abgleich, ein Anlegen, eine Annahme. | [engine.ts:127](../../app/src/main/liveChat/engine.ts#L127) | Erstbau |

### 3.2 Fristen

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M17 | Lebenszeichen alle 15 s, im Fehlerfall und während einer Übergabe alle 5 s. | [engine.ts:86](../../app/src/main/liveChat/engine.ts#L86), [engine.ts:547](../../app/src/main/liveChat/engine.ts#L547), [engine.ts:595](../../app/src/main/liveChat/engine.ts#L595) | Erstbau |
| M18 | Die Minute: 60 s nach dem Absenden der letzten bestätigten Anfrage. | [engine.ts:120](../../app/src/main/liveChat/engine.ts#L120), [engine.ts:549](../../app/src/main/liveChat/engine.ts#L549) | Erstbau |
| M19 | Zeit im Schlaf zählt mit, auch wenn jemand die Uhr verstellt. | [engine.ts:115](../../app/src/main/liveChat/engine.ts#L115), [engine.ts:1178](../../app/src/main/liveChat/engine.ts#L1178) | Erstbau |
| M20 | Abschied als Teilnehmer und letzter Stop nach dem Abmelden: 12 Versuche alle 5 s, also 1 Minute. | [engine.ts:86](../../app/src/main/liveChat/engine.ts#L86), [engine.ts:230](../../app/src/main/liveChat/engine.ts#L230), [engine.ts:277](../../app/src/main/liveChat/engine.ts#L277) | Erstbau |
| M21 | Stop am Ende einer Aufnahme: 120 Versuche alle 5 s, also 10 Minuten. Nur im Speicher. | [engine.ts:86](../../app/src/main/liveChat/engine.ts#L86), [engine.ts:230](../../app/src/main/liveChat/engine.ts#L230), [engine.ts:329](../../app/src/main/liveChat/engine.ts#L329) | Erstbau |
| M22 | Beim Beenden oder Abschalten: zwei Versuche, zusammen höchstens 1,5 s. | [engine.ts:86](../../app/src/main/liveChat/engine.ts#L86), [engine.ts:234](../../app/src/main/liveChat/engine.ts#L234), [engine.ts:1147](../../app/src/main/liveChat/engine.ts#L1147) | F3 |
| M23 | Übernehmen mit verlorener Antwort: 3 Blicke in den Raum, 2 s Abstand, höchstens 20 s. | [engine.ts:86](../../app/src/main/liveChat/engine.ts#L86), [engine.ts:899](../../app/src/main/liveChat/engine.ts#L899) | Erstbau |
| M24 | Anfrage höchstens 15 s, Datei höchstens 120 s. | [client.ts:45](../../app/src/main/liveChat/client.ts#L45) | Erstbau |
| M25 | Serverauskunft fehlgeschlagen: nach 30 s noch einmal. | [engine.ts:423](../../app/src/main/liveChat/engine.ts#L423) | Erstbau |
| M26 | Teamliste 5 Minuten gemerkt. Hochgeladene Datei 9 Minuten gemerkt. | [engine.ts:86](../../app/src/main/liveChat/engine.ts#L86), [engine.ts:741](../../app/src/main/liveChat/engine.ts#L741), [engine.ts:1022](../../app/src/main/liveChat/engine.ts#L1022) | Erstbau |
| M27 | Höchstens 20 gewählte Dateien warten. | [engine.ts:86](../../app/src/main/liveChat/engine.ts#L86), [engine.ts:1051](../../app/src/main/liveChat/engine.ts#L1051) | Erstbau |
| M28 | Antwort der Bildschirmprüfung gilt 1,5 s. Der Helfer wird nach 1 s neu gestartet. | [presentation.ts:10](../../app/src/main/liveChat/presentation.ts#L10), [presentation.ts:52](../../app/src/main/liveChat/presentation.ts#L52) | Erstbau |
| M29 | Call verlassen: erst nach 60 s ohne Call-Fenster. | [attendance.ts:7](../../app/src/main/liveChat/attendance.ts#L7), [attendance.ts:56](../../app/src/main/liveChat/attendance.ts#L56) | Erstbau |
| M30 | Gemerkt werden die Runden der letzten 20 eigenen Räume und 200 Räume zu Notizen. | [settings.ts:217](../../app/src/main/settings.ts#L217), [settings.ts:221](../../app/src/main/settings.ts#L221) | Erstbau |

### 3.3 Regeln: Raum anlegen

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M31 | Ohne Schalter läuft nichts: keine Anfrage, keine Uhr, kein Fenster. | [engine.ts:107](../../app/src/main/liveChat/engine.ts#L107), [engine.ts:408](../../app/src/main/liveChat/engine.ts#L408) | Erstbau |
| M32 | Ein Meeting nur für diesen Mac bleibt dem Server unbekannt, bis jemand einlädt oder den Code zeigt. | [engine.ts:753](../../app/src/main/liveChat/engine.ts#L753), [engine.ts:770](../../app/src/main/liveChat/engine.ts#L770) | Erstbau |
| M33 | Bei einem geteilten Meeting öffnet der Raum von selbst, wenn ein Teammitglied eingeladen oder im Call ist. | [engine.ts:749](../../app/src/main/liveChat/engine.ts#L749), [engine.ts:763](../../app/src/main/liveChat/engine.ts#L763) | Erstbau |
| M34 | Im Call zählt nur ein voller Name, den genau ein Mitglied hat. | [attendance.ts:13](../../app/src/main/liveChat/attendance.ts#L13) | Erstbau |
| M35 | Nimmt schon jemand denselben Termin auf, öffnet kein zweiter Raum. | [engine.ts:777](../../app/src/main/liveChat/engine.ts#L777) | Erstbau |
| M36 | Fehlt die Reservierung des Termins, wird der Raum ohne Termin angelegt. | [engine.ts:820](../../app/src/main/liveChat/engine.ts#L820) | Erstbau |
| M37 | Ging die Antwort verloren, wird dieselbe Anfrage einmal wiederholt. | [engine.ts:821](../../app/src/main/liveChat/engine.ts#L821) | Erstbau |
| M38 | Bleibt es unklar, läuft die Minute ab der ersten Anfrage. Danach pausiert die Aufnahme. | [engine.ts:468](../../app/src/main/liveChat/engine.ts#L468), [engine.ts:474](../../app/src/main/liveChat/engine.ts#L474) | Erstbau |
| M39 | Die Liste der Räume klärt es: kein Raum heißt frei, eigener Raum heißt weiter. | [engine.ts:480](../../app/src/main/liveChat/engine.ts#L480), [engine.ts:508](../../app/src/main/liveChat/engine.ts#L508) | Erstbau |
| M40 | Ein Raum, der nicht mehr diesem Mac gehört, hält die Aufnahme an. | [engine.ts:499](../../app/src/main/liveChat/engine.ts#L499), [engine.ts:833](../../app/src/main/liveChat/engine.ts#L833) | Erstbau |
| M41 | „Gibt es schon“ mit einem fremden Raum stört die Aufnahme nicht. | [engine.ts:831](../../app/src/main/liveChat/engine.ts#L831) | Erstbau |
| M42 | Erst ein Lebenszeichen nach dem Anlegen zählt als Beweis. | [engine.ts:847](../../app/src/main/liveChat/engine.ts#L847) | Erstbau |
| M43 | Wer dieselbe Notiz neu aufnimmt, beendet erst den alten Chat. | [engine.ts:807](../../app/src/main/liveChat/engine.ts#L807) | Erstbau |
| M44 | Titel und, wenn reserviert, der Kalendertermin gehen an den Server. Auch bei einem privaten Meeting mit Code. | [engine.ts:811](../../app/src/main/liveChat/engine.ts#L811), [engine.ts:812](../../app/src/main/liveChat/engine.ts#L812) | Erstbau |

### 3.4 Regeln: die Minute und der Stop

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M45 | Ohne Antwort pausiert die eigene Aufnahme nach einer Minute. Gelesenes verschwindet. | [engine.ts:565](../../app/src/main/liveChat/engine.ts#L565), [engine.ts:570](../../app/src/main/liveChat/engine.ts#L570) | Erstbau |
| M46 | Eine Antwort, die länger als eine Minute brauchte, beweist nichts. | [engine.ts:555](../../app/src/main/liveChat/engine.ts#L555) | Erstbau |
| M47 | Nichts nimmt von selbst wieder auf. Immer: Knopf, Mikrofon, Ja des Servers. | [engine.ts:917](../../app/src/main/liveChat/engine.ts#L917), [engine.ts:883](../../app/src/main/liveChat/engine.ts#L883) | Erstbau |
| M48 | Eine Pause, die nicht gelingt, wird ein Stop. | [engine.ts:323](../../app/src/main/liveChat/engine.ts#L323) | Erstbau |
| M49 | „Nicht der Host“ hält das Mikrofon sofort an. Dann wird geklärt, wer es ist. | [engine.ts:308](../../app/src/main/liveChat/engine.ts#L308), [engine.ts:399](../../app/src/main/liveChat/engine.ts#L399) | Erstbau |
| M50 | Hat jemand anderes übernommen oder ist der Raum weg, wird die Aufnahme gespeichert. | [engine.ts:371](../../app/src/main/liveChat/engine.ts#L371) | Erstbau |
| M51 | Ist noch niemand da, wartet die Aufnahme auf den Knopf. | [engine.ts:349](../../app/src/main/liveChat/engine.ts#L349), [engine.ts:375](../../app/src/main/liveChat/engine.ts#L375) | Erstbau |
| M52 | Stop nach verlorener Rolle nennt die letzte eigene Runde. | [engine.ts:326](../../app/src/main/liveChat/engine.ts#L326), [engine.ts:1192](../../app/src/main/liveChat/engine.ts#L1192) | Erstbau |
| M53 | Nach Abmelden oder Abschalten läuft die Aufnahme weiter, sobald der Server den Raum beendet hat. | [engine.ts:267](../../app/src/main/liveChat/engine.ts#L267), [engine.ts:277](../../app/src/main/liveChat/engine.ts#L277) | Erstbau |
| M54 | Sagt das niemand, endet sie nach der Minute: pausiert beim Abmelden, gespeichert beim Abschalten. | [engine.ts:268](../../app/src/main/liveChat/engine.ts#L268), [engine.ts:271](../../app/src/main/liveChat/engine.ts#L271) | Erstbau |

### 3.5 Regeln: welcher Antwort der Mac glaubt

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M55 | Eine Ablehnung zählt nur mit Wortlaut und Status, die der Server wirklich hat. | [client.ts:48](../../app/src/main/liveChat/client.ts#L48), [client.ts:65](../../app/src/main/liveChat/client.ts#L65) | F3 |
| M56 | Nur `404 not_found` heißt „Raum weg“. | [engine.ts:99](../../app/src/main/liveChat/engine.ts#L99), [engine.ts:402](../../app/src/main/liveChat/engine.ts#L402) | F3 |
| M57 | Ein Ja auf Stop braucht `ok: true`. | [client.ts:104](../../app/src/main/liveChat/client.ts#L104), [client.ts:107](../../app/src/main/liveChat/client.ts#L107) | F2 |
| M58 | Ein Ja auf das Lebenszeichen braucht `ok`, `rev` und die eigene Runde, wenn eine genannt ist. | [client.ts:114](../../app/src/main/liveChat/client.ts#L114), [client.ts:117](../../app/src/main/liveChat/client.ts#L117) | Erstbau |
| M59 | Ein Ja auf Anlegen und Übernehmen muss diesen Mac als Gastgeber nennen. | [client.ts:78](../../app/src/main/liveChat/client.ts#L78), [client.ts:81](../../app/src/main/liveChat/client.ts#L81) | Erstbau |
| M60 | Eine Anfrage, die nie hinausging, kann auch nichts bewirkt haben. | [engine.ts:103](../../app/src/main/liveChat/engine.ts#L103), [client.ts:68](../../app/src/main/liveChat/client.ts#L68) | F3 |
| M61 | Jedes echte „nicht angemeldet“ meldet den Chat ab und hält die Aufnahme an. | [engine.ts:395](../../app/src/main/liveChat/engine.ts#L395), [engine.ts:297](../../app/src/main/liveChat/engine.ts#L297) | Erstbau |
| M62 | Eine Antwort mit genau dem Wortlaut des Servers ist nicht erkennbar fremd. Daher kommen die Funde [B1]. | [engine.ts:99](../../app/src/main/liveChat/engine.ts#L99), [engine.ts:234](../../app/src/main/liveChat/engine.ts#L234), [client.ts:107](../../app/src/main/liveChat/client.ts#L107) | F3, F2 |

### 3.6 Regeln: eigener alter Raum

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M63 | Stürzte die App als Gastgeber ab, beendet eine neue Aufnahme desselben Termins den alten Raum. | [engine.ts:337](../../app/src/main/liveChat/engine.ts#L337) | Erstbau |
| M64 | Nur mit einer Runde, die der Server diesem Mac sicher gegeben hat. | [engine.ts:342](../../app/src/main/liveChat/engine.ts#L342), [engine.ts:359](../../app/src/main/liveChat/engine.ts#L359) | F5, F4 |
| M65 | Eine Ablehnung ist endgültig. Es gibt keinen zweiten Stop mit einer neueren Runde. Daher kommt [B2]. | [engine.ts:343](../../app/src/main/liveChat/engine.ts#L343), [engine.ts:345](../../app/src/main/liveChat/engine.ts#L345) | F5 |
| M66 | Räume anderer Geräte derselben Person bleiben unberührt. | [engine.ts:341](../../app/src/main/liveChat/engine.ts#L341) | F4 |
| M67 | Ist der Mac Gastgeber ohne Aufnahme, verlässt er den Raum und schweigt, bis der Server andere fragt. | [engine.ts:352](../../app/src/main/liveChat/engine.ts#L352), [engine.ts:369](../../app/src/main/liveChat/engine.ts#L369) | F4 |

### 3.7 Regeln: Bildschirmschutz und Anzeige

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M68 | Inhalte sind nur sichtbar, wenn drei frische Prüfungen alle „nein“ sagen. | [presentation.ts:25](../../app/src/main/liveChat/presentation.ts#L25), [presentation.ts:28](../../app/src/main/liveChat/presentation.ts#L28) | Erstbau |
| M69 | Sonst schließt das Chatfenster, gewählte Dateien und der Code verschwinden. | [engine.ts:200](../../app/src/main/liveChat/engine.ts#L200) | Erstbau |
| M70 | Chatfenster und Hauptfenster bitten das System, sie aus Aufnahmen herauszulassen. | [window.ts:22](../../app/src/main/liveChat/window.ts#L22), [engine.ts:187](../../app/src/main/liveChat/engine.ts#L187) | Erstbau |
| M71 | Ein Chat, der von selbst aufging, bekommt keinen Inhalt und schützt das Hauptfenster nicht. | [engine.ts:1378](../../app/src/main/liveChat/engine.ts#L1378) | Erstbau |
| M72 | Hinweise nennen nie Text, Namen oder Titel. Erwähnungen werden nur bei freiem Bildschirm gemeldet. | [engine.ts:166](../../app/src/main/liveChat/engine.ts#L166), [engine.ts:723](../../app/src/main/liveChat/engine.ts#L723) | Erstbau |
| M73 | Als gelesen gilt nur, was im aktiven Fenster stand. | [engine.ts:192](../../app/src/main/liveChat/engine.ts#L192), [engine.ts:671](../../app/src/main/liveChat/engine.ts#L671) | Erstbau |
| M74 | Verlässt ein Teilnehmer den Call des Gastgebers, endet sein Chat. Er muss vorher mit ihm gesehen worden sein. | [attendance.ts:50](../../app/src/main/liveChat/attendance.ts#L50), [engine.ts:1182](../../app/src/main/liveChat/engine.ts#L1182) | Erstbau |
| M75 | Geprüft wird bei jedem Aufruf aus einem Fenster, ob es das eigene ist und ob die Angaben stimmen. | [ipc.ts:8](../../app/src/main/liveChat/ipc.ts#L8), [ipc.ts:32](../../app/src/main/liveChat/ipc.ts#L32) | Erstbau |
| M76 | Ein QR-Code gilt nur für diesen Server und dieses Team. | [client.ts:154](../../app/src/main/liveChat/client.ts#L154) | Erstbau |
| M77 | Ein Bild aus dem Chat wird beim Sichern als geladen markiert. Ohne Markierung wird es nicht gespeichert. | [save.ts:16](../../app/src/main/liveChat/save.ts#L16) | Erstbau |
| M78 | Während eine Aufnahme für den Chat wartet, geht „Weiter“ nur über den Chat. | [index.ts:772](../../app/src/main/index.ts#L772), [engine.ts:1180](../../app/src/main/liveChat/engine.ts#L1180) | Erstbau |

### 3.8 Die Team-Sitzung, die der Chat mitbenutzt

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M79 | Jedes `401`, egal von wem, gilt als „nicht angemeldet“. Daher kommen die Funde [R4]. | [teamSync/engine.ts:44](../../app/src/main/teamSync/engine.ts#L44) | b7fe2c3 |
| M80 | Beim Abruf und beim Senden hält das den Abgleich an. | [teamSync/engine.ts:713](../../app/src/main/teamSync/engine.ts#L713), [teamSync/engine.ts:518](../../app/src/main/teamSync/engine.ts#L518) | b7fe2c3 |
| M81 | Beim Ereignisstrom und bei einem Seitenaufruf ebenso. | [teamSync/engine.ts:763](../../app/src/main/teamSync/engine.ts#L763), [teamSync/engine.ts:932](../../app/src/main/teamSync/engine.ts#L932) | b7fe2c3 |
| M82 | Ohne Sitzung ist auch der Chat abgemeldet. | [teamSync/engine.ts:952](../../app/src/main/teamSync/engine.ts#L952) | Erstbau |
| M83 | Der Ereignisstrom verbindet nach 1 s neu, dann doppelt so spät, höchstens alle 30 s. | [teamSync/engine.ts:749](../../app/src/main/teamSync/engine.ts#L749), [teamSync/engine.ts:770](../../app/src/main/teamSync/engine.ts#L770) | b7fe2c3 |

### 3.9 Weitere Regeln

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| M84 | Nennt der Server eine andere Chat-Version als 1, ist der Chat „nicht möglich“. | [engine.ts:429](../../app/src/main/liveChat/engine.ts#L429) | Erstbau |
| M85 | Schaltet der Server den Chat ab, wird er „nicht möglich“. Die Aufnahme läuft weiter. | [engine.ts:396](../../app/src/main/liveChat/engine.ts#L396), [engine.ts:300](../../app/src/main/liveChat/engine.ts#L300) | Erstbau |
| M86 | Verlangt der Server den Code, gilt die Person als entfernt. Ist sie nicht mehr im Raum, ist der Zugang verloren. | [engine.ts:398](../../app/src/main/liveChat/engine.ts#L398), [engine.ts:400](../../app/src/main/liveChat/engine.ts#L400) | Erstbau |
| M87 | Solange eine Aufnahme angehalten ist, fragt der Mac alle 15 s nach dem Stand. | [engine.ts:380](../../app/src/main/liveChat/engine.ts#L380) | Erstbau |
| M88 | Jede neue Verbindung löst alle offenen Stops und Abschiede sofort noch einmal aus. | [engine.ts:684](../../app/src/main/liveChat/engine.ts#L684) | Erstbau |
| M89 | Der Mac gleicht seine Uhr mit der des Servers ab, damit Angebote richtig ablaufen. | [engine.ts:452](../../app/src/main/liveChat/engine.ts#L452) | Erstbau |

## 4. iPhone

### 4.1 Zustände

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I1 | Verfügbarkeit: aus, abgemeldet, prüft, nicht möglich, bereit. | [LiveChatRoom.swift:113](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatRoom.swift#L113) | Erstbau |
| I2 | Verbindung: keine, verbindet, online, verbindet neu mit Endzeit. | [LiveChatRoom.swift:124](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatRoom.swift#L124) | Erstbau |
| I3 | Chat geschlossen, sieben Gründe. Anders als am Mac auch: Aufnahme gescheitert, jemand hat übernommen. | [LiveChatRoom.swift:132](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatRoom.swift#L132) | Erstbau |
| I4 | Angebot, vier Arten: Gastgeber weg, Übergabe, eingefroren, eigene Pause. | [LiveChatRoom.swift:157](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatRoom.swift#L157) | Erstbau |
| I5 | Angehaltene Aufnahme, vier Gründe: keine Verbindung, abgemeldet, bereit, niemand nimmt auf. | [LiveChatRoom.swift:177](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatRoom.swift#L177), [LiveChat+Hosting.swift:34](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L34) | Erstbau |
| I6 | `hosting`: Dieses iPhone ist Gastgeber. `orphan`: war es, der Server kann es gerade nicht sagen. | [LiveChat.swift:32](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L32), [LiveChat.swift:35](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L35) | Erstbau |
| I7 | `recovery`: Rolle verloren, noch niemand hat übernommen. | [LiveChat.swift:33](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L33), [LiveChat.swift:55](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L55) | Erstbau |
| I8 | `held`: Die Aufnahme ist angehalten, nur ein Tipp geht weiter. | [LiveChat.swift:37](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L37) | Erstbau |
| I9 | `asked`: Ein Raum wurde gewünscht. `unheard` heißt: ohne klare Antwort. | [LiveChat.swift:46](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L46), [LiveChat.swift:88](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L88) | Erstbau |
| I10 | `neverSent`: Die Anfrage ging sicher nie hinaus. | [LiveChat.swift:90](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L90) | Erstbau |
| I11 | `parting`: Der Chat ist weg, die Aufnahme läuft den Rest der Minute weiter. | [LiveChat.swift:86](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L86) | Erstbau |
| I12 | `taking`, `claiming`, `reclaiming`: Übernahme oder Rückholen läuft gerade. | [LiveChat.swift:99](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L99), [LiveChat.swift:101](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L101), [LiveChat.swift:103](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L103) | F6 |
| I13 | Gespeichert über einen Neustart: offene Stops und eigene Runden. | [LiveChat+Hosting.swift:5](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L5), [LiveChat+Hosting.swift:717](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L717), [LiveChat+Hosting.swift:746](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L746) | F6 |

### 4.2 Fristen

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I14 | Lebenszeichen alle 15 s, im Fehlerfall alle 5 s. | [LiveChat+Connection.swift:155](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L155) | Erstbau |
| I15 | Die Minute steht in `trustedUntil` und wird höchstens alle 5 s nachgemessen. | [LiveChat.swift:82](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L82), [LiveChat+Hosting.swift:361](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L361) | Erstbau |
| I16 | Die Uhr läuft im Schlaf weiter und hängt nicht an der eingestellten Zeit. | [LiveChat.swift:63](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L63), [LiveChat.swift:129](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L129) | Erstbau |
| I17 | Ereignisstrom: neu nach 1 s, dann doppelt so spät, höchstens 15 s. | [LiveChat+Connection.swift:32](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L32), [LiveChat+Connection.swift:70](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L70) | Erstbau |
| I18 | Ereignisstrom: 60 s ohne Daten heißt tot. Nach 24 h neu. Eine Zeile höchstens 1 MiB. | [ServerEventStream.swift:74](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/ServerEventStream.swift#L74), [ServerEventStream.swift:75](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/ServerEventStream.swift#L75), [ServerEventStream.swift:15](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/ServerEventStream.swift#L15) | Erstbau |
| I19 | Raum mit unklarer Antwort: Nachfrage nach 5 s, dann doppelt so spät, höchstens 30 s. | [LiveChat+Hosting.swift:218](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L218), [LiveChat+Hosting.swift:223](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L223) | Erstbau |
| I20 | Stop: Pausen von 5, 10, 15, 30, 60, 120 und 240 s, dazu bei jeder neuen Verbindung, 24 h lang. | [LiveChat+Hosting.swift:801](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L801), [LiveChat+Hosting.swift:816](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L816) | Erstbau |
| I21 | Übernehmen mit verlorener Antwort: Blick in den Raum sofort, nach 1 s und nach 3 s. | [LiveChat+Hosting.swift:542](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L542) | Erstbau |
| I22 | Gehen: drei Versuche, nach 1 s und 3 s. | [LiveChat.swift:292](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L292) | Erstbau |
| I23 | Senden: bis zu drei Versuche, nach 1 s und 2 s. Zu schnell: Wartezeit vom Server, höchstens 10 s. | [LiveChat+Messages.swift:96](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Messages.swift#L96), [LiveChat+Messages.swift:98](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Messages.swift#L98) | Erstbau |
| I24 | Kalender: ab 10 Minuten vor Beginn. Ohne Ende gilt ein Termin als 30 Minuten lang. | [LiveChatOccasion.swift:19](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatOccasion.swift#L19), [LiveChatOccasion.swift:21](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatOccasion.swift#L21) | Erstbau |
| I25 | Höchstens 500 Räume zu eigenen Notizen werden gemerkt. | [LiveChat+Messages.swift:256](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Messages.swift#L256) | Erstbau |
| I26 | Eine eigene Runde wird 24 h behalten, wenn sie zu einem anderen Server oder Team gehört. | [LiveChat+Hosting.swift:768](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L768) | F6 |

### 4.3 Regeln: Raum anlegen

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I27 | Der Raum öffnet von selbst nur bei einem geteilten Meeting mit eingeladenen Teammitgliedern. | [LiveChat+Hosting.swift:89](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L89), [LiveChat+Hosting.swift:94](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L94) | Erstbau |
| I28 | Ein privater Gedanke öffnet nie einen Chat. | [LiveChat+Hosting.swift:19](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L19), [LiveChatPorts.swift:9](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatPorts.swift#L9) | Erstbau |
| I29 | Laufen zwei verschiedene Termine zugleich, wird keiner gewählt. | [LiveChatOccasion.swift:27](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatOccasion.swift#L27), [LiveChatOccasion.swift:41](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatOccasion.swift#L41) | Erstbau |
| I30 | Das iPhone nennt dem Server keinen Kalendertermin. | [LiveChat+Hosting.swift:140](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L140) | Erstbau |
| I31 | Ab der ersten Anfrage läuft die Minute. Bleibt es unklar, pausiert die Aufnahme. | [LiveChat+Hosting.swift:134](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L134), [LiveChat+Hosting.swift:374](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L374) | Erstbau |
| I32 | Dieselbe Anfrage wird einmal sofort wiederholt und dann weiter nachgefragt. | [LiveChat+Hosting.swift:137](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L137), [LiveChat+Hosting.swift:215](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L215) | Erstbau |
| I33 | Ein schon vorhandener Raum muss sich erst durch ein Lebenszeichen beweisen. | [LiveChat+Hosting.swift:150](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L150), [LiveChat+Hosting.swift:340](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L340) | Erstbau |
| I34 | Nur ein Nein vom Chat selbst beweist, dass es keinen Raum gibt. | [LiveChat.swift:375](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L375), [LiveChat+Hosting.swift:171](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L171) | Erstbau |
| I35 | Der Titel geht an den Server, auch bei einem Chat nur mit Code. | [LiveChat+Hosting.swift:115](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L115), [LiveChat+Hosting.swift:140](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L140) | Erstbau |

### 4.4 Regeln: die Minute und der Stop

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I36 | Ohne Antwort pausiert die Aufnahme nach einer Minute, und der Chat schließt. | [LiveChat+Hosting.swift:367](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L367), [LiveChat+Hosting.swift:409](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L409) | Erstbau |
| I37 | Nichts nimmt von selbst wieder auf. Immer: Tipp, Mikrofon, Ja des Servers nach dem Tipp. | [LiveChat+Hosting.swift:603](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L603), [LiveChat+Hosting.swift:652](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L652) | Erstbau |
| I38 | Rolle weg heißt: Mikrofon aus, dann fragen, wer sie hat. | [LiveChat+Hosting.swift:472](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L472), [LiveChat+Hosting.swift:485](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L485) | Erstbau |
| I39 | Hat jemand übernommen oder ist der Raum weg, wird die Aufnahme gespeichert. | [LiveChat+Hosting.swift:451](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L451), [LiveChat+Hosting.swift:496](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L496) | Erstbau |
| I40 | Nach Abschalten oder Abmelden gibt es einen einzigen Stop. Danach entscheidet die Minute. | [LiveChat.swift:210](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L210), [LiveChat+Hosting.swift:387](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L387) | Erstbau |
| I41 | Nach dem Ende durch den Server läuft die Aufnahme weiter. | [LiveChat+Hosting.swift:397](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L397) | Erstbau |
| I42 | Lehnt der Server den Stop ab, wird die Aufnahme sofort gespeichert. | [LiveChat+Hosting.swift:391](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L391), [LiveChat+Hosting.swift:397](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L397) | Erstbau |
| I43 | Ein Stop überlebt den Neustart der App. Beim Abmelden wird er gelöscht. | [LiveChat+Hosting.swift:735](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L735), [LiveChat.swift:207](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L207) | F6 |
| I44 | Nennt die Ablehnung eine neuere Runde derselben Person, folgt ein zweiter Stop damit. | [LiveChat+Hosting.swift:834](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L834) | Erstbau |
| I45 | Geht der Aufnehmer kaputt und sind andere da, schweigt das iPhone. Allein wird der Raum beendet. | [LiveChat+Hosting.swift:74](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L74) | Erstbau |
| I46 | Meldet sich dieselbe Person binnen der Minute wieder an, läuft alles weiter. | [LiveChat.swift:150](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L150) | Erstbau |
| I47 | Kennt der Server den Chat nicht mehr, läuft die Minute weiter und es wird nachgefragt. | [LiveChat+Connection.swift:52](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L52) | Erstbau |

### 4.5 Regeln: welcher Antwort das iPhone glaubt

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I48 | Jedes `401`, egal mit welchem Wortlaut, beendet die Sitzung. | [LiveChat.swift:332](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L332), [LiveChat.swift:400](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L400) | Erstbau |
| I49 | „Raum weg“ braucht `404` und `not_found`. | [LiveChatClient.swift:14](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatClient.swift#L14), [LiveChat+Connection.swift:204](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L204) | Erstbau |
| I50 | Jede Stelle prüft Status und Wortlaut für sich. Eine gemeinsame Liste wie am Mac gibt es nicht. | [LiveChat.swift:331](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L331), [LiveChat.swift:368](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L368), [LiveChat.swift:375](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L375) | Erstbau |
| I51 | Ein Ja auf Stop braucht `ok: true`. | [LiveChatClient.swift:129](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatClient.swift#L129) | Erstbau |
| I52 | Ein Ja auf das Lebenszeichen braucht `rev` und `hostEpoch`. Nur die eigene Runde verlängert die Minute. | [LiveChatClient.swift:32](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatClient.swift#L32), [LiveChat+Connection.swift:177](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L177) | Erstbau |

### 4.6 Regeln: eigener alter Raum

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I53 | Eine neue, nicht private Aufnahme beendet den alten Raum dieses iPhones. Der Termin wird nicht verglichen. | [LiveChat+Hosting.swift:782](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L782), [LiveChat+Hosting.swift:783](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L783) | F6 |
| I54 | Nur mit einer Runde, in der dieses iPhone wirklich aufgenommen hat. | [LiveChat+Hosting.swift:749](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L749), [LiveChat+Hosting.swift:760](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L760) | F6 |
| I55 | Eine Übernahme, bei der das Mikrofon nicht startete, zählt nicht. Der alte Raum bleibt für andere. | [LiveChat+Hosting.swift:681](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L681), [LiveChat+Hosting.swift:333](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L333) | F7 |
| I56 | Solche Stops werden nie mit einer neueren Runde wiederholt. | [LiveChat+Hosting.swift:726](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L726), [LiveChat+Hosting.swift:821](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L821) | F6 |
| I57 | Nennt der Server dieses iPhone als Gastgeber, und es nimmt nichts auf, schweigt es. | [LiveChat+Connection.swift:170](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L170) | Erstbau |

### 4.7 Regeln: Schutz und Anzeige

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I58 | Inhalte sind verborgen, solange iOS eine Aufnahme meldet oder die App nicht vorn ist. | [LiveChatEntry.swift:78](../../ios/YogurtKit/Sources/YogurtKit/LiveChatUI/LiveChatEntry.swift#L78), [LiveChatEntry.swift:84](../../ios/YogurtKit/Sources/YogurtKit/LiveChatUI/LiveChatEntry.swift#L84) | Erstbau |
| I59 | Auf der Aufnahmeseite gilt das nur für eine Aufnahme mit Chat. | [RecordView.swift:111](../../ios/Yogurt/Recording/RecordView.swift#L111), [LiveChat+Hosting.swift:47](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Hosting.swift#L47) | 9c660c6 |
| I60 | Stop, Pause und die Mikrofonfrage bleiben immer erreichbar. | [RecordView.swift:260](../../ios/Yogurt/Recording/RecordView.swift#L260), [LiveChatEntry.swift:334](../../ios/YogurtKit/Sources/YogurtKit/LiveChatUI/LiveChatEntry.swift#L334) | Erstbau |
| I61 | Verbunden ist der Chat im Vordergrund. Im Hintergrund nur mit offenem Raum. | [LiveChat+Connection.swift:13](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L13) | Erstbau |
| I62 | Zurück in der App: Ist das iPhone nicht Gastgeber, wird neu verbunden. | [LiveChat.swift:169](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L169) | Erstbau |
| I63 | Abschalten als Gastgeber fragt vorher nach. | [LiveChatEntry.swift:91](../../ios/YogurtKit/Sources/YogurtKit/LiveChatUI/LiveChatEntry.swift#L91), [LiveChatEntry.swift:105](../../ios/YogurtKit/Sources/YogurtKit/LiveChatUI/LiveChatEntry.swift#L105) | Erstbau |
| I64 | Dateien liegen in einem eigenen Ordner und verschwinden mit dem Chat. | [LiveChat.swift:113](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L113), [LiveChat.swift:422](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L422), [LiveChat+Messages.swift:171](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Messages.swift#L171) | Erstbau |
| I65 | Hinweise gibt es nur, wenn die App nicht vorn ist. Ohne gesetzten Text nennen sie Titel und Name. | [LiveChat.swift:456](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L456), [LiveChat.swift:458](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat.swift#L458) | Erstbau |
| I66 | Das iPhone hält als Gastgeber die Reservierung des Termins, den der Raum mitbringt. | [LiveChat+Connection.swift:190](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChat+Connection.swift#L190) | Erstbau |

### 4.8 Weitere Regeln

| Nr. | Was gilt | Fundstelle | Herkunft |
|---|---|---|---|
| I67 | Nennt der Server eine andere Chat-Version als 1, ist der Chat „nicht möglich“. | [LiveChatClient.swift:41](../../ios/YogurtKit/Sources/YogurtKit/LiveChat/LiveChatClient.swift#L41) | Erstbau |

## 5. Doppelte Logik

| Nr. | Was doppelt ist | Wo | Unterschied |
|---|---|---|---|
| D1 | Die Minute des Gastgebers | S14, M18, I15 | Keiner. Das ist Absicht: Ohne Verbindung muss jede Seite allein richtig handeln |
| D2 | Verlorene Antwort beim Anlegen | M10, M37 bis M41 und I9, I31 bis I34 | Beide merken sich Ähnliches unter anderen Namen |
| D3 | Verlorene Antwort beim Übernehmen | M11, M23 und I12, I21 | Mac: dreimal alle 2 s. iPhone: sofort, nach 1 s, nach 3 s |
| D4 | Eigener alter Raum | M63 bis M67 und I53 bis I57 | Mac vergleicht den Termin, das iPhone nicht |
| D5 | Stop wiederholen | M20 bis M22 und I20, I43 | Mac: 10 Minuten im Speicher, nach dem Abmelden nur 1 Minute. iPhone: 24 Stunden, auch nach Neustart |
| D6 | Welcher Ablehnung man glaubt | M55, M56 und I48 bis I50 | Mac hat eine Liste, das iPhone prüft an jeder Stelle einzeln |
| D7 | Wer was sehen darf | S56, in TypeScript und in der Datenbank | Keiner. Das ist Absicht: Die Datenbank ist das zweite Schloss |
| D8 | Zwei Wartephasen für dieselbe Frage | S2 und S3, M6, I4 | Erst nacheinander fragen, dann alle |
| D9 | Zweiter Stop nach neuerer Runde | nur I44 | Der Mac hat ihn nicht. Das ist der Fund [B2] |

## 6. Bekannte Grenzen

**Verbindung und Hinweise**

1. Es gibt keine Push-Nachrichten. Ist die App zu oder schläft sie, kommt nichts an.
2. Ein iPhone im Hintergrund, das nicht aufnimmt, schläft meist bald ein. Nach 60 Sekunden ist die Person draußen.
3. Am Mac wird eine Erwähnung während einer Bildschirmaufnahme nicht gemeldet.
4. Ist der Server länger als 60 Sekunden weg, pausiert jede Aufnahme mit Chat.
5. Ein Hinweis am iPhone kann Titel und Name zeigen, bis der Startbildschirm das erste Mal erschienen ist.

**Bildschirmschutz am Mac**

6. Der Mac kann eine Freigabe übersehen. Die Prüfung nutzt eine nicht öffentliche Funktion von macOS und lief nie mit einem echten Anruf.
7. Die Fenstertitel sind nur für einige Dienste und Sprachen bekannt. Der deutsche Titel von Teams ist geraten.
8. Bis der Chat verschwindet, können etwa 1,5 Sekunden vergehen.
9. Ohne die Berechtigung „Bedienungshilfen“ bleibt der Chat verborgen, sobald eine Anruf-App oder ein Browser läuft.
10. War der Chat im Hauptfenster offen, kann das Hauptfenster bis zum Neustart aus Freigaben fehlen.
11. Unter Windows und Linux gibt es keine Erkennung, also auch keinen Chat.

**Aufnahmen und Räume**

12. Nach einer Übergabe können beide kurz aufnehmen: meist bis zum nächsten Lebenszeichen, ohne Verbindung bis zu 60 Sekunden.
13. Das iPhone nennt dem Server keinen Termin. Nehmen Mac und iPhone denselben Termin auf, gibt es zwei Räume und zwei Aufnahmen.
14. Stürzt das iPhone als Gastgeber ab, beendet die nächste nicht private Aufnahme den alten Chat. Das gilt auch, wenn sie innerhalb von etwa 8 Minuten zu einem anderen Meeting gehört.
15. Startet nach einer Annahme das Mikrofon nicht, bleibt der alte Chat für die nächste Person offen. Dann sind zwei Aufnahmen möglich.
16. Zwei Aufnahmen sind auch möglich, wenn das iPhone nach dem Absturz den Server nicht erreicht, abgemeldet ist, den Chat ausgeschaltet hat oder nie erfuhr, dass es Gastgeber wurde.
17. Nach einer Annahme ohne Aufnahme beginnt die Wartezeit von vorn. Der Raum kann so immer wieder länger offen bleiben. Das behebt Teil 3-13.
18. Kommt ein Stop nie an, bleibt der Raum bis zu etwa 8 Minuten offen, und jemand kann gefragt werden.
19. Der Mac merkt sich offene Stops nur, solange die App läuft. Nach dem Beenden gibt es keinen weiteren Versuch.
20. Der Mac beendet einen alten Raum nur, wenn die neue Aufnahme denselben reservierten Termin hat. Ohne Termin bleibt er offen.

**Fremde Antworten** (ein Proxy oder eine andere App antwortet an Stelle des Servers)

21. Eine Antwort mit genau dem Wortlaut des Servers wird geglaubt. Das sind die Funde [B1].
22. Jedes `401`, egal von wem, meldet die Team-Sitzung am Mac ab. Das sind die Funde [R4].
23. Auch das iPhone meldet den Chat bei jedem `401` ab, sogar bei einer fremden Anmeldeseite. Dafür gibt es noch keinen Test. Das gehört zu 2-11.
24. Auch das iPhone glaubt beim Stop einem fremden Ja oder „Raum weg“. Das gehört zu 2-10.

**Inhalte**

25. Nach einer verlorenen Antwort kann dieselbe Notiz oder Aufgabe zweimal entstehen.
26. Wird etwas Gesichertes nach dem Meeting geändert, sehen es Personen nicht mehr, die früher gegangen waren. Ein Häkchen ändert daran nichts.
27. Der Chat ist auf dem Server verschlüsselt, aber nicht Ende-zu-Ende. Wer den Server und `MB_CHAT_KEYS` hat, kann mitlesen.
28. **Widerspruch zum PRD:** Ein privater Chat soll ohne Titel und ohne Kalenderkennung laufen. Heute geht der Titel immer mit, am Mac auch der Termin (M44, I35).

Die Liste in [live-team-chat.md](../live-team-chat.md#known-limits) bleibt bis Teil 2-05 die Fassung für Nutzer.
Neu gegenüber dort sind die Punkte 11, 19, 20, 22, 23, 24 und 28.

## 7. Gegenprüfung

Ein frischer Lauf hat am 2027-01-02 elf Regeln selbst ausgesucht und mit dem Code verglichen.

| Urteil | Regeln |
|---|---|
| Richtig | S17, S41, M2, M30, I40, I44, I48 |
| Ungenau, danach berichtigt | S27, S45, I20 |
| Zum Teil falsch, danach berichtigt | M21 (der letzte Stop nach dem Abmelden hat nur 12 Versuche, siehe M20) |

Dabei fehlende Regeln stehen jetzt in 2.7, 3.9 und 4.8. Auch S14 und I43 sind ergänzt.
