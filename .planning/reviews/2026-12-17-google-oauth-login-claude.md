# Review-Gate: Google OAuth, Coral-Login-Website, ALLOWED_EMAILS/ALLOWED_DOMAINS, iOS PKCE

- Repo: /Users/nico/yogurt, Branch meeting-buddy-v2, HEAD 19abc605, uncommitteter Diff (12 geaenderte und 3 neue Dateien)
- Reviewer: Claude Opus 5.5 (frischer Kontext, nur lesen)
- Datum: 2026-12-17
- Plan-Grundlage: In `.planning/` liegt kein Plan zu diesem Feature (nur iOS-Handoffs und fruehere Reviews). Teil (1) wird deshalb an den drei Punkten aus dem Auftrag gemessen.

## Urteil: NO-GO

Grund: Ein einziger blockierender Befund (B1). Die Allowlist ist die Sicherheitszusage dieses Features, und jeder, der den Server erreicht, kann sie umgehen. Alles andere ist sauber umgesetzt oder nur ein Nit. Ist B1 behoben (siehe Fix-Vorschlag), sehe ich GO.

## Gates (selbst ausgefuehrt)

| Check | Ergebnis | Ausgabe |
|---|---|---|
| `npx vitest run` (server, voll, memory und postgres) | 12 Dateien, 144 Tests bestanden | /tmp/review-oauth-vitest-full.txt |
| `npx tsc --noEmit -p .` (server) | exit 0, keine Fehler | /tmp/review-oauth-tsc.txt |
| `swift test` (YogurtKit, voll) | 354 Tests in 56 Suites bestanden | /tmp/review-oauth-swifttest-full.txt |
| `xcodebuild` Yogurt, iOS Simulator, Swift 6, `SWIFT_STRICT_CONCURRENCY = complete` | BUILD SUCCEEDED, keine Warnung in SettingsView.swift | /tmp/review-oauth-xcodebuild.txt |
| Repro-Skript (B1, R2, R3) gegen echten Code | siehe unten | /tmp/review-oauth-repro.txt |
| Echte Oberflaeche (Browser 375px/Desktop, iPhone-Simulator mit Google) | **nicht ausgefuehrt** | |

## Teil (1): Plan-Treue

| Punkt | Stand | Beleg |
|---|---|---|
| ALLOWED_EMAILS / ALLOWED_DOMAINS: Parsing, exakter Match, keine Subdomains | umgesetzt, getestet | server/src/config.ts:88-99, server/test/access-control.test.ts |
| Durchsetzung bei Sign-up, Sign-in, Magic Link, OAuth-Neuanlage, bestehenden Sessions | umgesetzt, aber umgehbar (B1) | server/src/auth.ts:124-161, :202 |
| Coral-Login-Website unter `/` und `/login`, Account- und Team-Status wenn angemeldet | umgesetzt, getestet (CSP, Nonce, Escaping) | server/src/routes/pages.ts:12-23, server/test/pages.test.ts |
| PKCE: `yogurt://auth-callback` neben `meetingbuddy://auth-callback`, exakter Match, Code an redirect_uri gebunden | umgesetzt, getestet inkl. Cross-App-Redeem | server/src/routes/pkce.ts:11-13, :56-98, server/test/pkce.test.ts:330-379 |
| iOS ASWebAuthenticationSession, ephemeral, Continue with Google, Sign in in browser | umgesetzt, kompiliert, Logik in YogurtKit getestet; UI nicht live geprueft | ios/Yogurt/Views/SettingsView.swift:333-353, :443-462, :532-566; ios/YogurtKit/Sources/YogurtKit/Sync/ServerAccount.swift:95-178 |
| Lokalisierung der 4 neuen Strings | alle 32 Sprachen, Status translated, keine bestehenden Keys veraendert | ios/Yogurt/Localizable.xcstrings |

## Teil (2): Befunde

### B1 (blocker, reproduziert): Allowlist per unverifizierter E-Mail-Registrierung umgehbar

- Ort: server/src/auth.ts:134 `emailAndPassword: { enabled: true }` ohne `requireEmailVerification`; die Allowlist prueft nur die behauptete Adresse (server/src/auth.ts:153, :202).
- Voraussetzung: Angreifer erreicht den Server (LAN oder PUBLIC_URL). Kein Zugriff auf das Postfach noetig.
- Repro (/tmp/review-oauth-repro.txt, Config `ALLOWED_DOMAINS=acme.com`, `ALLOWED_EMAILS=owner@gmail.com`):
  - `POST /api/auth/sign-up/email {email:"ceo@acme.com"}` -> 200, `emailVerified=false`, `resolveSession` liefert `ceo@acme.com`
  - `POST /api/auth/sign-up/email {email:"owner@gmail.com"}` -> 200, `emailVerified=false`, Session gilt
  - Der bestehende Test server/test/access-control.test.ts ("allows sign-up for a listed domain and resolves its session") belegt dasselbe, nur als erwuenschtes Verhalten.
- Folgen:
  - Volle Session auf dem Server (Sync, Orgs anlegen) fuer jede Adresse der erlaubten Domain, und fuer die ALLOWED_EMAILS-Adresse, solange der echte Besitzer noch kein Konto hat. Bei `ALLOWED_DOMAINS` ist die Zusage damit faktisch wertlos.
  - (nur Code gelesen) Squatting: Meldet sich der echte Besitzer danach mit Google an, endet das in `account not linked`, weil better-auth standardmaessig `requireLocalEmailVerified` verlangt (node_modules/better-auth/dist/oauth2/link-account.mjs:171-177). Der echte Nutzer ist ausgesperrt.
  - (nur Code gelesen) Ein Admin, der diese Adresse per `POST /v1/folders/:id/members` hinzufuegt, fuegt den Squatter hinzu (server/src/routes/orgs.ts:81-85, `getUserByEmail`).
- Fix-Vorschlag (eine Option waehlen):
  1. Bei aktiver Allowlist nur verifizierte E-Mails zulassen: im Session-Hook und in `resolveSession` zusaetzlich `user.emailVerified` verlangen, wenn `allowedEmails`/`allowedDomains` nicht leer sind. Magic Link und Google setzen `emailVerified=true`, Passwort-Sign-up braucht dann Verifikation (`emailVerification.sendVerificationEmail`, ohne SMTP ins Log wie beim Magic Link).
  2. Bei aktiver Allowlist Passwort-Sign-up abschalten (`emailAndPassword.disableSignUp`), Konten entstehen nur per Magic Link oder Google; Sign-up-Button auf der Seite und in iOS ausblenden.
  - In beiden Faellen einen Test ergaenzen: Sign-up mit erlaubter, aber unverifizierter Adresse fuehrt zu keiner gueltigen Session.

### B2 (minor, nur Code gelesen): iOS Browser-Sign-in waehlt bei mehreren Teams stillschweigend das erste

- ios/Yogurt/Views/SettingsView.swift:458 `if let first = grant.orgs.first` setzt `orgId` auch bei 2+ Teams. Der Passwort-Weg waehlt nur bei genau einem Team automatisch (:467 `if found.count == 1`). Folge: Sync laeuft ohne Rueckfrage gegen ein beliebiges Team (Reihenfolge von `listOrgsForUser`). Fix: dieselbe Regel wie :467.

### B3 (minor, nur Code gelesen): Google-Button erscheint beim Ersteinrichten erst nach "Server pruefen"

- ios/Yogurt/Views/SettingsView.swift:323-329: `info` wird nur beim Erscheinen der View geladen (wenn schon eine Adresse gespeichert ist) und bei jeder Adressaenderung auf `nil` gesetzt. Wer die Adresse frisch eintippt, sieht nur "Sign in in browser" (`info?.auth.pkce != false` ist bei `nil` wahr), der Google-Button (:334, `== true`) fehlt bis "Check server" oder bis ein Browser-Sign-in `info` laedt. Funktional kein Fehler (der Browser zeigt Google ebenfalls), aber der Plan-Punkt "Continue with Google" ist im haeufigsten Erstlauf nicht sichtbar. Zusaetzlich kann ein noch laufender Fetch aus `.task` nach einer Adressaenderung veraltete `info` zurueckschreiben (kosmetisch, Buttons nur).

### B4 (nit, nur Code gelesen): `WebSignIn.start` ist nicht reentrant

- ios/Yogurt/Views/SettingsView.swift:539-541: Ein zweiter Aufruf bricht die alte Session ab und ueberschreibt `waiting`, ohne die alte Continuation zu beenden (Continuation-Leak, erster Task haengt). Heute nicht erreichbar: `run` setzt `busy = true` vor dem Start (:414-421) und alle Sign-in-Buttons haengen an `.disabled(busy)`. Latent, kein Blocker. Fix bei Gelegenheit: alte Continuation vor dem Ueberschreiben mit `CancellationError` beenden.

### B5 (nit, nur Code gelesen): `scenes[0]` in `presentationAnchor`

- ios/Yogurt/Views/SettingsView.swift:563: stuerzt ab, falls keine `UIWindowScene` verbunden ist. Praktisch unmoeglich, weil der Aufruf von einem Button-Tap kommt; der Kommentar :562 nennt die Annahme. Kein Handlungsbedarf.

### B6 (nit, nur Code gelesen): Allowlist-Mitgliedschaft ist abfragbar

- `POST /sign-up/email` und `/sign-in/magic-link` antworten 403 `EMAIL_NOT_ALLOWED` fuer nicht gelistete Adressen (server/src/auth.ts:126, :146, :153). Wer den Server erreicht, kann pruefen, welche Adressen oder Domains erlaubt sind. Bei einer Allowlist meist akzeptabel; dokumentieren oder bewusst hinnehmen.

### O1 (offen, nicht bestaetigt): Session-Hook ohne `ctx`

- server/src/auth.ts:155-158 prueft nur, wenn `ctx` vorhanden ist. `mintSession` (:204, PKCE-Token) ruft `createSession` ohne Request-Kontext. Unkritisch, weil `authorize` vorher `resolveSession` mit Allowlist-Pruefung verlangt und `resolveSession` (:202) jede spaetere Nutzung abfaengt. Ob better-auth im OAuth-Callback `ctx` an den Hook reicht, habe ich nicht ausgefuehrt; falls nicht, bekommt ein vor der Allowlist angelegter Google-Nutzer ein Cookie, das `resolveSession` dann verwirft (Seite zeigt erneut Sign-in ohne Fehlermeldung statt `EMAIL_NOT_ALLOWED`).

### O2 (offen, nicht bestaetigt): Google ueber LAN-Adresse

- Google akzeptiert als Redirect-URI kein `http://192.168.x.x`. Continue with Google funktioniert damit nur mit HTTPS-`PUBLIC_URL`; stimmt die in der App eingetragene Adresse nicht mit `PUBLIC_URL` ueberein, kann der OAuth-State-Cookie auf dem falschen Host liegen. Nicht getestet; README (server/README.md:31-34) erwaehnt das nicht.

## Geprueft und sauber

- R2 Open-Redirect ueber `errorCallbackURL` (pages.ts:159 nutzt `location.pathname + search`): better-auth lehnt `//evil.example/x`, `/\evil.example` und `https://evil.example/` mit 403 `INVALID_ERROR_CALLBACK_URL` ab (reproduziert, /tmp/review-oauth-repro.txt).
- R3 Routing: `//evil.example/login`, `/login/`, `/LOGIN` liefern 404, die Seite wird also nie mit protokoll-relativem `pathname` ausgeliefert (reproduziert).
- PKCE-Redirect: `c.redirect` nur auf das zod-Enum (pkce.ts:13, :75), kein Open-Redirect; Code einmalig, vor jeder Pruefung verbraucht, an redirect_uri und Challenge gebunden, `timingSafeEqual` (pkce.ts:80-87). Cross-App-Redeem getestet (pkce.test.ts:348-364).
- CSP: `default-src 'none'`, Script und Style nur per Nonce, kein `unsafe-inline` mehr (vorher `style-src 'unsafe-inline'`), `frame-ancestors 'none'`, `form-action 'self'`, `base-uri 'none'`, dazu `no-store`, `no-referrer`, `nosniff` (pages.ts:26-36). Keine `style=`-Attribute im Markup, keine externen Assets.
- XSS: Nutzerdaten auf der Account-Seite gehen durch `escapeHtml` (pages.ts:199-226, Test "escapes user-controlled names"); eingebettetes JSON maskiert `<` (pages.ts:123).
- OAuth-Fehlerweg (nur Code gelesen): `APIError` aus `user.create.before` wird in link-account.mjs:345-346 weitergeworfen und in callback.mjs:164 als `?error=EMAIL_NOT_ALLOWED` an `errorCallbackURL` umgeleitet; der Hook laeuft vor dem Insert, Account-Zeile entsteht danach, also bleibt nichts zurueck. Die Seite zeigt die Meldung und startet Google nicht erneut (pages.ts:178-179). Kein Test deckt diesen Weg ab.
- iOS PKCE: Verifier 32 Zufallsbytes, Challenge gegen RFC-7636-Testvektor geprueft, State wird verglichen, Callback-Host geprueft, Abbruch (`canceledLogin`) still, `start() == false` sauber behandelt, Continuation genau einmal beendet (`finish` setzt `waiting = nil`), Callback hopst auf den MainActor. Swift 6 strict kompiliert ohne Warnung.
- Ephemeral Session plus cookieless Transport: kein Safari-Cookie ueberlebt Disconnect.

## Offene Punkte fuer den Fix-Lauf

1. B1 beheben (Option 1 oder 2) und mit Test absichern. Entscheidung fuer Nico: Passwort-Sign-up bei aktiver Allowlist ganz abschalten oder Verifikation verlangen.
2. B2 angleichen (Auto-Wahl nur bei genau einem Team).
3. B3: `info` nach gueltiger Adresseingabe (entprellt) oder per "Check server" automatisch laden, damit der Google-Button im Erstlauf erscheint.
4. Echte Oberflaeche pruefen: `/login` auf Desktop und 375px, hell/dunkel; iPhone-Simulator: Sign in in browser und Continue with Google gegen einen Server mit HTTPS-`PUBLIC_URL`.
5. Optional Test fuer den OAuth-`EMAIL_NOT_ALLOWED`-Redirect.
