# Die 57 Prüffälle

Gehört zu [PLAN.md](../../PLAN.md), Teile 2-01 und 2-02. Dazu: [Bestand](bestand.md) und [Vorschlag](vereinfachung.md).

**Diese Fälle sind neu gebaut.** Die früheren Dateien lagen außerhalb des Repos und waren auf diesem Rechner nicht da.
Grundlage waren die Gruppen und Zahlen aus PLAN.md, Abschnitt 7.1. Wie sich die 25 Chat-Kontrollen auf die Gruppen verteilen, stand nirgends. Diese Aufteilung ist neu.

- Ein **Fund** sagt, wie es sein soll. Heute ist er rot, weil der Fehler noch da ist.
- Eine **Kontrolle** sagt, was heute stimmt und so bleiben muss. Sie ist grün.
- Die Fälle liegen in `app/test/chatCases/`. Im normalen Testlauf laufen sie nicht mit. Das ändern die Teile 2-03 und 2-04.
- Die Nummer ist die Reihenfolge in der Datei: S in `session.cases.ts`, C in `chat.cases.ts`.
- Die Chat-Fälle laufen gegen den echten Servercode, mit einer Ersatzdatenbank im Speicher.
- Das iPhone decken sie nicht ab. Dafür sind 2-10 und 2-11 da.

```
pnpm -C app exec vitest run --config test/chatCases/vitest.config.ts
```

Soll heute: 24 rot, 33 grün. Jeder rote Fall meldet `CLAIM`. Fehlt dieses Wort, ist der Aufbau kaputt und nicht der Fund gezeigt.

| Gruppe | Fälle | Funde | Kontrollen | Zuordnung der Funde |
|---|---|---|---|---|
| [R4] | 16 | 8 | 8 | 2-08 |
| [B1-1] | 16 | 8 | 8 | 2-07 |
| [B1-2] | 9 | 3 | 6 | 2-07 |
| [B1-3] | 6 | 2 | 4 | 2-07 |
| [B1-4] | 4 | 1 | 3 | 2-07 |
| [B2] | 6 | 2 | 4 | 2-09 |
| **Summe** | **57** | **24** | **33** | 0 entfallen, 24 werden behoben |

2-07, 2-08 und 2-09 brauchen vorher die Kennzeichnung der Antworten am Server (2-06).

## Gegenprüfung

Ein frischer Lauf, nicht der Autor, hat am 2027-01-02 alle 57 Fälle gegen ihre Beschreibung geprüft.

- **Alle 24 Funde scheitern genau an ihrer Behauptung.** Bei S-Funden, C-01 bis C-04, C-09 bis C-12, C-17 bis C-19, C-26 und C-27 wurde das auch ausprobiert: Kommt statt der fremden Antwort gar keine brauchbare, stimmt die Behauptung. Bei C-36 und C-37 wurde es am Code gezeigt.
- **Acht Funde** (C-01 bis C-04, C-09 bis C-12) wären nach dem Beheben rot geblieben, weil der Aufbau genau einen Stop verlangte. Berichtigt.
- **C-23, C-40 und C-41** waren aus dem falschen Grund grün. Sie sind jetzt so gebaut, dass nur die genannte Ursache zählt.
- **C-32** wiederholt jetzt die ganze Antwort samt Kopfzeilen und prüft jeden Zeitpunkt, an dem Max gefragt ist.
- **S-04, S-08, S-12 und S-16** fragen nach der Störung denselben Weg noch einmal.
- Die geänderten Fälle hat derselbe Lauf noch einmal geprüft. Zwei kleine Nachbesserungen daraus (C-32 und S-16) hat danach nur der Autor laufen lassen.

## Je Fall eine Zeile

### [R4] fremdes „nicht angemeldet“

| Fall | Beschreibung | Art | Heute | Zuordnung |
|---|---|---|---|---|
| S-01 | Abruf; fremdes 401, eine Anmeldeseite: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-02 | Abruf; fremdes 401, der Wortlaut des eigenen Servers: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-03 | Abruf; das 401 des eigenen Servers meldet ab | Kontrolle | grün | bleibt |
| S-04 | Abruf; eine fremde 502-Seite meldet nicht ab, und danach geht es weiter | Kontrolle | grün | bleibt |
| S-05 | Senden; fremdes 401, eine Anmeldeseite: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-06 | Senden; fremdes 401, der Wortlaut des eigenen Servers: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-07 | Senden; das 401 des eigenen Servers meldet ab | Kontrolle | grün | bleibt |
| S-08 | Senden; eine fremde 502-Seite meldet nicht ab, und danach geht es weiter | Kontrolle | grün | bleibt |
| S-09 | Ereignisstrom; fremdes 401, eine Anmeldeseite: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-10 | Ereignisstrom; fremdes 401, der Wortlaut des eigenen Servers: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-11 | Ereignisstrom; das 401 des eigenen Servers meldet ab | Kontrolle | grün | bleibt |
| S-12 | Ereignisstrom; eine fremde 502-Seite meldet nicht ab, und danach geht es weiter | Kontrolle | grün | bleibt |
| S-13 | Seitenaufruf; fremdes 401, eine Anmeldeseite: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-14 | Seitenaufruf; fremdes 401, der Wortlaut des eigenen Servers: die Team-Sitzung bleibt | Fund | rot, an der Behauptung | wird behoben in 2-08 |
| S-15 | Seitenaufruf; das 401 des eigenen Servers meldet ab | Kontrolle | grün | bleibt |
| S-16 | Seitenaufruf; eine fremde 502-Seite meldet nicht ab, und danach geht es weiter | Kontrolle | grün | bleibt |

### [B1-1] letzter Stop nach Abmelden oder Abschalten

| Fall | Beschreibung | Art | Heute | Zuordnung |
|---|---|---|---|---|
| C-01 | abgemeldet; fremdes Ja; Max im Raum übernimmt, und nie nehmen beide auf | Fund | rot, an der Behauptung | wird behoben in 2-07; nach V6 heißt das Angebot anders |
| C-02 | abgemeldet; fremdes Ja; allein im Raum läuft das Mikrofon nicht über die Minute, solange der Server den Raum noch hat | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-03 | abgemeldet; fremdes „Raum weg“; Max im Raum übernimmt, und nie nehmen beide auf | Fund | rot, an der Behauptung | wird behoben in 2-07; nach V6 heißt das Angebot anders |
| C-04 | abgemeldet; fremdes „Raum weg“; allein im Raum läuft das Mikrofon nicht über die Minute, solange der Server den Raum noch hat | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-05 | abgemeldet; das Ja des eigenen Servers beendet den Raum, die Aufnahme läuft weiter | Kontrolle | grün | bleibt |
| C-06 | abgemeldet; das Ja ging verloren, das „Raum weg“ des eigenen Servers zählt, die Aufnahme läuft weiter | Kontrolle | grün | bleibt |
| C-07 | abgemeldet; eine fremde Anmeldeseite: das Mikrofon ist aus, bevor jemand gefragt wird | Kontrolle | grün | bleibt |
| C-08 | abgemeldet; gar keine Antwort: das Mikrofon ist aus, bevor jemand gefragt wird | Kontrolle | grün | bleibt |
| C-09 | Chat abgeschaltet; fremdes Ja; Max im Raum übernimmt, und nie nehmen beide auf | Fund | rot, an der Behauptung | wird behoben in 2-07; nach V6 heißt das Angebot anders |
| C-10 | Chat abgeschaltet; fremdes Ja; allein im Raum läuft das Mikrofon nicht über die Minute, solange der Server den Raum noch hat | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-11 | Chat abgeschaltet; fremdes „Raum weg“; Max im Raum übernimmt, und nie nehmen beide auf | Fund | rot, an der Behauptung | wird behoben in 2-07; nach V6 heißt das Angebot anders |
| C-12 | Chat abgeschaltet; fremdes „Raum weg“; allein im Raum läuft das Mikrofon nicht über die Minute, solange der Server den Raum noch hat | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-13 | Chat abgeschaltet; das Ja des eigenen Servers beendet den Raum, die Aufnahme läuft weiter | Kontrolle | grün | bleibt |
| C-14 | Chat abgeschaltet; das Ja ging verloren, das „Raum weg“ des eigenen Servers zählt, die Aufnahme läuft weiter | Kontrolle | grün | bleibt |
| C-15 | Chat abgeschaltet; eine fremde Anmeldeseite: das Mikrofon ist aus, bevor jemand gefragt wird | Kontrolle | grün | bleibt |
| C-16 | Chat abgeschaltet; gar keine Antwort: das Mikrofon ist aus, bevor jemand gefragt wird | Kontrolle | grün | bleibt |

### [B1-2] Lebenszeichen mit Ablehnung

| Fall | Beschreibung | Art | Heute | Zuordnung |
|---|---|---|---|---|
| C-17 | fremdes „nicht angemeldet“, eine halbe Minute lang: die Aufnahme läuft weiter | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-18 | fremdes „nicht der Host“, eine halbe Minute lang: die Aufnahme läuft weiter | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-19 | fremdes „Raum weg“, eine halbe Minute lang: die Aufnahme läuft weiter | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-20 | eine fremde 404-Seite, eine halbe Minute lang: die Aufnahme läuft weiter | Kontrolle | grün | bleibt |
| C-21 | eine fremde 401-Seite, eine halbe Minute lang: die Aufnahme läuft weiter | Kontrolle | grün | bleibt |
| C-22 | „nicht der Host“ mit Status 503, eine halbe Minute lang: die Aufnahme läuft weiter | Kontrolle | grün | bleibt |
| C-23 | das eigene „nicht der Host“: jemand hat übernommen, das Mikrofon geht aus, das Aufgenommene ist gespeichert | Kontrolle | grün | bleibt |
| C-24 | das eigene „Raum weg“: die Aufnahme ist beendet und gespeichert | Kontrolle | grün | bleibt |
| C-25 | das eigene „nicht angemeldet“: die Aufnahme pausiert, der Chat ist abgemeldet | Kontrolle | grün | bleibt |

### [B1-3] Stop gedrückt

| Fall | Beschreibung | Art | Heute | Zuordnung |
|---|---|---|---|---|
| C-26 | fremdes Ja: sobald der eigene Server wieder antwortet, endet der Raum | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-27 | fremdes „Raum weg“: sobald der eigene Server wieder antwortet, endet der Raum | Fund | rot, an der Behauptung | wird behoben in 2-07 |
| C-28 | das eigene Ja: einmal gesagt, und niemand wird gefragt | Kontrolle | grün | bleibt |
| C-29 | das Ja ging verloren: einmal nachgefragt, dann Ruhe | Kontrolle | grün | bleibt |
| C-30 | eine fremde Anmeldeseite: wiederholt, bis der eigene Server den Raum beendet | Kontrolle | grün | bleibt |
| C-31 | gar keine Antwort: wiederholt, bis der eigene Server den Raum beendet | Kontrolle | grün | bleibt |

### [B1-4] zwischengespeicherte Antwort und toter Strom

| Fall | Beschreibung | Art | Heute | Zuordnung |
|---|---|---|---|---|
| C-32 | ein altes Ja auf jedes Lebenszeichen: das Mikrofon ist aus, bevor Max übernimmt | Fund | rot, an der Behauptung | wird behoben in 2-07; nach V6 heißt das Angebot anders |
| C-33 | toter Strom, aber der eigene Server antwortet: die Aufnahme läuft über die Minute weiter | Kontrolle | grün | bleibt |
| C-34 | toter Strom und ein Ja für eine andere Runde: das Mikrofon ist aus, bevor jemand gefragt wird | Kontrolle | grün | bleibt |
| C-35 | toter Strom und gar keine Antwort: das Mikrofon ist aus, bevor jemand gefragt wird | Kontrolle | grün | bleibt |

### [B2] eigener alter Raum nach verlorener Übernahme

| Fall | Beschreibung | Art | Heute | Zuordnung |
|---|---|---|---|---|
| C-36 | die Übernahme kam an, ihre Runde ist ungehört abgelaufen, in derselben Sitzung der App: die neue Notiz beendet den alten Raum | Fund | rot, an der Behauptung | wird behoben in 2-09; Aufbau: nach V2 „wartend“ statt „eingefroren“, nach V6 heißt das Angebot anders |
| C-37 | die Übernahme kam an, ihre Runde ist ungehört abgelaufen, nach einem Neustart der App: die neue Notiz beendet den alten Raum | Fund | rot, an der Behauptung | wird behoben in 2-09; Aufbau: nach V2 „wartend“ statt „eingefroren“, nach V6 heißt das Angebot anders |
| C-38 | die Übernahme kam nie an: die neue Notiz beendet den alten Raum | Kontrolle | grün | bleibt; Aufbau: nach V2 „wartend“ statt „eingefroren“, nach V6 heißt das Angebot anders |
| C-39 | die Übernahme kam an, und der Mac erfährt es noch rechtzeitig: die neue Notiz beendet den alten Raum | Kontrolle | grün | bleibt; Aufbau: nach V2 „wartend“ statt „eingefroren“, nach V6 heißt das Angebot anders |
| C-40 | Max hat inzwischen übernommen: sein Raum und seine Aufnahme bleiben | Kontrolle | grün | bleibt; Aufbau: nach V2 „wartend“ statt „eingefroren“, nach V6 heißt das Angebot anders |
| C-41 | das eigene iPhone hat inzwischen übernommen: sein Raum bleibt | Kontrolle | grün | bleibt; Aufbau: nach V2 „wartend“ statt „eingefroren“, nach V6 heißt das Angebot anders |
