# Probe: Google Meet im eigenen Fenster

Stand 2.1.2027, Issue #16, `PLAN.md` 4-01. Gemessen auf dem Mac mini, macOS 27.2, mit Electron 44.9.1 (die Version der App). Am Produkt wurde nichts geändert.

## Kurz gesagt

| Frage | Ergebnis |
|---|---|
| Wie klappt die Google-Anmeldung? | **Offen.** Google zeigt dem unveränderten Fenster die Anmeldeseite. Ob Google die Anmeldung danach annimmt, zeigt nur ein Mensch mit Testkonto. Googles Regeln sprechen dagegen. |
| Nimmt der vorhandene Aufnahmeweg die Gegenseite auf? | **Nein, so wie er ist.** Er lässt den Ton der eigenen App absichtlich weg, und das Meet-Fenster gehört dazu. Zwei saubere Wege stehen unten. |
| Lassen sich Mikrofon, Kamera und Bildschirm einzeln freigeben? | **Ja**, auf einer Testseite mit erfundener Kamera und erfundenem Mikrofon gemessen. |
| Bleibt der Schutz des Chats bei Bildschirmfreigabe? | **Teilweise belegt.** Die Erkennung bemerkt eine Fensteraufnahme. Eine Freigabe aus dem eigenen Fenster ist nicht gelaufen. Ob der Chat im geteilten Bild fehlt, ist nicht gelaufen: Der Mac war gesperrt. |

## 1. Anmeldung

**Gemessen:** Das Fenster nennt sich gegenüber Google ehrlich `meet-window-probe/… Chrome/… Electron/44.9.1`. Google liefert die normale Anmeldeseite. Weiter ging die Probe nicht: Google verbietet automatisches Tippen auf dieser Seite. Ohne Anmeldung leitet `meet.google.com` auf eine Werbeseite um.

**Was Google schreibt:**
- „Google Account sign-ins from all embedded frameworks will be blocked“, und der Browser darf sich nicht als ein anderer ausgeben ([Google Developers Blog](https://developers.googleblog.com/en/guidance-to-developers-affected-by-our-effort-to-block-less-secure-browsers-and-applications/)).
- Google kann Anmeldungen stoppen aus Browsern, die „embedded in a different application“ sind ([Google-Hilfe](https://support.google.com/accounts/answer/7675428?hl=en)).
- Eingebettete Fenster dürfen die OAuth-Anmeldung nicht zeigen. Als Grund nennt Google auch den Zugriff auf Sitzungs-Cookies ([OAuth-Regeln](https://developers.google.com/identity/protocols/oauth2/policies)).

| Weg | Sauber? | Ergebnis |
|---|---|---|
| A. Von Hand im eigenen Fenster anmelden, nichts verändert | Ehrlich, aber gegen Googles Linie | Offen, braucht das Testkonto. Auch wenn es heute klappt, kann Google es jederzeit sperren |
| B. System-Anmeldung (ASWebAuthenticationSession) mit Übergabe der Sitzung | Die Anmeldung ja, die Übergabe nein | Die App bekommt am Ende nur die Rücksprung-Adresse ([Apple](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession)), zum Beispiel für ein Zugriffs-Token. Für Meet im Fenster bräuchte sie die Cookies. Einen dokumentierten Weg von Token zu Cookies haben wir nicht gefunden, und Cookies zu kopieren ist ausgeschlossen |
| C. Ohne Konto als Gast beitreten | Ja, von Google vorgesehen | Name eingeben, „Ask to join“, jemand im Meeting lässt einen herein ([Meet-Hilfe](https://support.google.com/meet/answer/9303069?hl=en)). Im eigenen Fenster noch nicht gelaufen: Das braucht ein echtes Meeting |
| D. Browserkennung ändern, Cookies kopieren, Automatik verstecken | Nein | Nicht versucht |

Grenzen von Weg C: Man ist nicht als man selbst im Meeting. Manche Gastgeber lassen keine Gäste zu. Das eigene Meeting startet man so nicht, wenn sonst niemand drin ist, der einen hereinlässt.

## 2. Ton

**Gemessen:** Das Testfenster spielte einen Ton über eine echte WebRTC-Verbindung, wie in einem Anruf.
- Der Ton kommt aus einem Hilfsprozess, der direkt zur App gehört. `yogurtProcesses()` in `app/native/yogurt-audio/main.swift` nimmt genau solche Prozesse aus. Ein fremdes Programm zur Kontrolle wird nicht ausgenommen.
- Zwei Fenster der App teilen sich diesen einen Hilfsprozess. Der Mac kann Meet also nicht von anderen Tönen der App trennen.
- **Nicht gelaufen:** eine echte Aufnahme mit `yogurt-audio`. Dafür muss jemand am Mac „Systemaudio aufnehmen“ erlauben. Das „Nein“ oben folgt aus dem Code und der Prozessliste, nicht aus einer Aufnahmedatei.

| Weg für #18 | Gemessen | Vorteil | Nachteil |
|---|---|---|---|
| **1. Die Ausnahme aufheben**, solange das Meet-Fenster offen ist (empfohlen) | Nein. Nach der Regel im Code reicht es, sie auszuschalten; eine Aufnahme als Beleg fehlt | Kleinste Änderung. Dateien, Transkript und Echo-Filter bleiben, wie sie sind | Andere Töne der App landen mit in der Aufnahme. Sie müssen im Anruf still sein |
| 2. Die App hört nur dem Meet-Fenster zu (`setDisplayMediaRequestHandler` mit dem Ton des Fensters) | Ja: Meet-Ton −59 dB, anderes App-Fenster −141 dB, fremdes Programm −130 dB. Zur Gegenprobe beim anderen Fenster gelauscht: dessen Ton −44 dB, Meet −136 dB | Nur die Gegenseite, ohne Mac-Erlaubnis für Systemaudio | Der Ton kommt in der Oberfläche an und müsste erst in den Aufnahmeweg |

Nicht beides zugleich, sonst steht jeder Satz doppelt.

## 3. Mikrofon, Kamera, Bildschirm

**Gemessen**, jeweils mit eigener Sitzung und Standard „Nein“:

| Erlaubt | Mikrofon | Kamera | Bildschirm | Standort, Mitteilungen, MIDI |
|---|---|---|---|---|
| nichts | nein | nein | nein | nein |
| Mikrofon | **ja** | nein | nein | nein |
| Kamera | nein | **ja** | nein | nein |
| Bildschirm | nein | nein | **ja** | nein |
| alle drei | **ja** | **ja** | **ja** | nein |
| alle drei, aber für eine andere Seite | nein | nein | nein | nicht geprüft |

Für #17 wichtig:
- Fragt die Seite Mikrofon und Kamera zusammen an, gibt es nur beides oder nichts.
- Die Bildschirm-Anfrage kommt als `media` mit **leerer** Liste `mediaTypes`. Eine Regel, die nur auf `display-capture` achtet, lehnt sie immer ab. Danach entscheidet `setDisplayMediaRequestHandler`.
- Eine Freigabe lehnt die App mit `callback(null)` ab. `callback({})` lehnt auch ab, löst aber in der App einen Fehler aus.
- `useSystemPicker: true` zeigt ab macOS 15 die Auswahl des Mac. Dann wird der Handler laut Electron nicht aufgerufen. Electron nennt das noch experimentell, und es ist hier nicht gelaufen.

## 4. Schutz des Chats

- **Gemessen:** `yogurt-mac screen-watch` meldet eine ScreenCaptureKit-Aufnahme eines Testfensters (`watched`) und danach wieder deren Ende.
- **Lücke im Code:** Die zweite Prüfung (`sharing`) sucht Freigabe-Fenster bekannter Anruf-Apps. Meeting Buddy steht nicht in dieser Liste. Startet die Freigabe im eigenen Fenster, bleibt laut Code nur `watched`. Ob es dann anschlägt, ist nicht gemessen.
- **Empfehlung für #17 und #19:** Die App erfährt als Erste, dass Meet den Bildschirm teilen will. Sie blendet den Chat aus, **bevor** sie zustimmt. `screen-watch` und der Fensterschutz bleiben zusätzlich an.
- Der Chat darf nicht in der Meet-Seite liegen. Wird das ganze Meet-Fenster geteilt, ist sonst alles darin sichtbar.
- **Nicht gelaufen:** ein Blick ins geteilte Bild. Die 18 Freigabetests ersetzt diese Probe nicht.

## Empfohlener Weg

Ein eigenes Electron-Fenster mit getrennter Sitzung und unveränderter Browserkennung. Apples eigenes Web-Fenster (WKWebView) spielt den WebRTC-Ton auch ab, und sein Ton wird heute nicht ausgenommen. In Apples Schnittstelle `WKUIDelegate.h` steht aber nur eine Abfrage für Mikrofon und Kamera, keine für die Bildschirmfreigabe. Für Googles Anmeldung ist es genauso eingebettet.

Für die Anmeldung gilt:
1. Nimmt Google das Testkonto im unveränderten Fenster an, ist das der Weg. Der Beitritt als Gast bleibt daneben, falls Google später sperrt.
2. Lehnt Google ab, bleibt von den geprüften Wegen nur der Beitritt als Gast sauber. Er hat die Grenzen oben, und darüber entscheidet Nico. Ob Google die Anmeldung in Apples WKWebView annimmt, haben wir nicht versucht.

| Issue | Braucht |
|---|---|
| #17 | Eigene Sitzung, erlaubt nur `meet.google.com` und `accounts.google.com`. Rechte wie in Abschnitt 3. Dazu die vorbereitete Änderung unten |
| #18 | Ton-Weg 1 und danach eine echte Aufnahme als Beleg |
| #19 | Chat neben der Meet-Seite, nicht darin. Ausblenden vor der Zustimmung zur Freigabe |
| #20 | Testkonto, zweites Gerät, entsperrter Mac |

**Vorbereitete Änderung für Nico (D-8), nicht eingebaut:** Die App sagt heute „doesn't use the camera“.
- `app/build/entitlements.mac.plist`: `com.apple.security.device.camera` auf `true`.
- `app/electron-builder.yml`, `NSCameraUsageDescription`: „Meeting Buddy uses the camera in Google Meet calls you join in the app.“

## Was noch ein Mensch zeigen muss

Eine Sitzung am entsperrten Mac mini, mit Testkonto, zweitem Gerät, angeschlossener Kamera und Mikrofon:
1. Im Testfenster anmelden.
2. Einem Test-Meeting beitreten, Mikrofon und Kamera an, Bildschirm teilen, Ton der Gegenseite aufnehmen. Die Probe nimmt zweimal auf: wie heute, und mit Ton-Weg 1.
3. Auf dem zweiten Gerät schauen, ob die Chat-Attrappe im geteilten Bild fehlt, und es aufschreiben. Das Protokoll hält das nicht fest.
4. Dasselbe Meeting ohne Anmeldung als Gast betreten.

Dafür gibt es den geführten Teil der Probe.

## Wiederholen

Das Protokoll der Messung liegt in `probes/meet-window/results-2027-01-02.jsonl`. `probes/meet-window/run.sh AUSGABE-ORDNER` misst alles ohne Menschen. Mit `hand` dahinter öffnet sich das Testfenster für die Sitzung oben, daneben eine Chat-Attrappe mit zwei Knöpfen: „Ton 1 Minute aufnehmen“ (drücken, sobald die Gegenseite spricht) und „Als Gast öffnen“ mit einem Feld für den Meet-Link. Der Gast-Weg geht damit auch, wenn Google die Anmeldung ablehnt. Die Sitzung endet, wenn die Chat-Attrappe geschlossen wird. In beiden Aufnahmen muss auch ein leiser Kontrollton (1320 Hz) sein, sonst hat der Rekorder gar nichts gehört. Das Protokoll nennt nur die Art der Seite, keine Adressen, Konten oder Cookies. Die Aufnahme daraus enthält echte Stimmen: nur mit Testkonten und erfundenem Inhalt, und sie bleibt außerhalb des Repos.
