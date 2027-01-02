# Meeting Buddy – Produktbeschreibung

Meeting Buddy nimmt Meetings auf, schreibt sie mit und fasst sie zusammen. Es läuft auf dem Mac und dem iPhone, mit einem eigenen Server für Teams.

## Für wen
Nico selbst, und Kunden wie die CODE, die ihre Meeting-Transkripte selbst hosten wollen.

## Stand heute
Etappe 1 (echte Konten und Abgleich zwischen eigenen Geräten) wird im T3-Thread „Meeting Buddy“ gebaut. Der Live-Chat für Teams ist gebaut, aber überall ausgeschaltet. Die Etappen 2 bis 5 laufen über die Factory als GitHub-Issues.

## Regeln, die überall gelten
- Anmeldung mit Google oder E-Mail. Ein Konto gleicht Mac, MacBook und iPhone ab.
- Private Meetings sind Ende-zu-Ende verschlüsselt. Auch der Server-Betreiber kann sie nicht lesen. Sind alle Geräte weg, stellt die Wiederherstellung per E-Mail sie wieder her.
- Passwörter lassen sich nur per E-Mail zurücksetzen. Der Betreiber kann kein Passwort zurücksetzen und für niemanden zustimmen.
- Ein privater Chat läuft ohne Titel und ohne Kalenderkennung. Man kommt per Code dazu.
- Einladungen gehen nur raus, wenn jemand die Teilnehmenden bewusst ändert.
- Eigene Änderungen, die nicht abgeglichen werden konnten, liegen im privaten Bereich „Nicht synchronisiert“. Nichts daraus wird automatisch gesendet.
- Ordner (D-17): Nur der Eigentümer nimmt sein Meeting aus einem Ordner. Er darf es dort auch ohne Ordnerrolle wieder freigeben. Eingeladene ohne Ordnerrecht ändern nur Inhalte.
- Der Chat bleibt aus, bis die 18 Freigabetests mit Bildschirmfreigabe bestanden sind.
- Nur erfundene Daten in Tests und Bildschirmfotos.

## Etappen 2 bis 5
2. Chat deutlich einfacher.
3. Eigener Server für Kunden, einfache Teams, Admin-Dashboard im Design der App. Admin auf einem neuen Server wird, wer den einmaligen Code aus dem Serverprotokoll eingibt.
4. Google Meet in einem eigenen Fenster in der App, rechts live Transkript und Chat. Das eigene Fenster ist Pflicht, auch wenn es mehr Aufwand ist.
5. iPhone-App fertig, mit Widgets für das nächste Meeting (mittel und groß) und Beitreten direkt aus dem Widget.

Nicht dabei: Deploy oder Veröffentlichung ohne Nicos Ja, Windows/Linux/Web für den privaten Abgleich, Kontolöschung.
