# Mac signing and auto-updates

Meeting Buddy updates itself the same way Otter's desktop app does: `electron-updater` reads `latest-mac.yml` from the
newest GitHub release, downloads the `.zip` in the background, and installs it on quit (or right away with Settings →
Updates → Restart). macOS only installs an update when it is signed with the same Apple Developer ID as the running copy.
Until a release is signed, Settings says so in plain words. That message comes from `describeError` in
`app/src/main/updates.ts`.

## What is already wired

| Piece | Where |
|---|---|
| Release feed | `app/electron-builder.yml` → `publish: github nicolasschrader/meeting-buddy` (baked into `app-update.yml`) |
| Update check, progress, errors | `app/src/main/updates.ts` (`feedUrl`, `describeError`, `download-progress`) |
| Settings UI | Settings → General → Updates (shows the percentage while downloading and the error in words) |
| Release build | `.github/workflows/release-mac.yml` (a `v*` tag publishes; Run workflow builds, and publishes only with "publish" ticked) |
| Test another feed | `MEETING_BUDDY_UPDATE_REPO=owner/repo` before starting the app |

## One-time setup, after the Apple Developer account exists

1. **Developer ID Application certificate.** In Xcode → Settings → Accounts → Manage Certificates → `+` →
   *Developer ID Application*. Then in Keychain Access, export it **with its private key** as `MeetingBuddy.p12`
   and give it a password.
2. **App-specific password.** At appleid.apple.com → Sign-In and Security → App-Specific Passwords. Create one called
   `meeting-buddy-notarize`.
3. **Team ID.** At developer.apple.com → Account → Membership details (10 characters).
4. **GitHub repository secrets** (`nicolasschrader/meeting-buddy` → Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `CSC_LINK` | `base64 -i MeetingBuddy.p12 \| pbcopy`, then paste |
| `CSC_KEY_PASSWORD` | the password of the `.p12` |
| `APPLE_ID` | the Apple ID email of the developer account |
| `APPLE_APP_SPECIFIC_PASSWORD` | the app-specific password from step 2 |
| `APPLE_TEAM_ID` | the Team ID from step 3 |

`GITHUB_TOKEN` is provided by Actions; nothing to add.

## Release

```sh
cd app && npm version 0.4.0 --no-git-tag-version   # or edit package.json
git commit -am "Meeting Buddy 0.4.0" && git tag v0.4.0 && git push origin main v0.4.0
```

The workflow checks that the tag matches `package.json`, refuses to publish without all five secrets, signs, notarizes
the app and the disk image, and uploads `Meeting-Buddy-mac-arm64.dmg`, `Meeting-Buddy-mac-arm64.zip` and
`latest-mac.yml` to the release `v0.4.0`.

## Things to know

- **The repository must exist and be public.** `electron-updater` downloads `releases/latest/download/latest-mac.yml`
  without a token. A private repository returns 404, and every copy shows "Couldn't check for updates." At the time of
  writing, `gh repo view nicolasschrader/meeting-buddy` couldn't find the repository.
- **The first signed version must be installed by hand.** A copy that is not signed yet can't auto-install a signed
  update, because the signature check compares it with the running app. Download the `.dmg` once; from then on updates
  install on their own.
- **`release.yml` also fires on `v*` tags.** It is the upstream Yogurt workflow: it builds Windows and Linux too,
  expects `Yogurt-*` file names and the `MAC_CERT_P12_BASE64` / `MAC_CERT_PASSWORD` secret names, and creates its own
  release for the same tag. Disable it (Actions → Release → Disable workflow), or remove its `push: tags` trigger, before
  the first tag. Otherwise the two runs race for the same release.
- **Bump the version for every release.** The updater only offers a version newer than the running one.
