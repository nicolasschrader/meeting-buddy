// Probe for issue 16: what an own Meet window can do. Product code stays untouched and nothing here ships.
// Run: see docs/meet-window.md. Nothing changes how the window names itself, types on a Google page or reads a cookie.
const { app, BrowserWindow, session, systemPreferences } = require('electron')
const { execFile, spawn } = require('node:child_process')
const { createServer } = require('node:http')
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const part = process.argv[2], helpers = process.env.PROBE_HELPERS, out = process.env.PROBE_OUT
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (what, v) => console.log(JSON.stringify({ part, what, ...v }))
const run = (file, args) => new Promise((y, n) => execFile(file, args, { timeout: 10_000 }, (e, o) => (e ? n(e) : y(o))))
app.setPath('userData', join(out, 'profile'))
// A made-up camera and microphone, only for the local test page: no Mac prompt, nobody is recorded
if (part === 'permissions') app.commandLine.appendSwitch('use-fake-device-for-media-stream')

async function testPage(partition) {
  const server = createServer((_, r) => r.setHeader('content-type', 'text/html').end(readFileSync(join(__dirname, 'page.html'))))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://localhost:${server.address().port}/`
  const open = async (o = {}) => {
    const w = new BrowserWindow({ width: 480, height: 320, show: false, ...o, webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } })
    await w.loadURL(url); w.showInactive()
    return w
  }
  return { open, origin: new URL(url).origin }
}
// only for the local test page: true counts as a click. On a Google page that would fake a person, so those are read without it
const js = (w, code) => w.webContents.executeJavaScript(code, true)
const read = (w, code) => w.webContents.executeJavaScript(code, false)

const parts = {
  // What an unchanged window tells Google, and what Google answers before anybody signs in
  async google() {
    const s = session.fromPartition('probe-google'), seen = new Set()
    s.setPermissionRequestHandler((_w, _p, cb) => cb(false)); s.setPermissionCheckHandler(() => false)
    s.webRequest.onSendHeaders(({ url, requestHeaders: h, resourceType }) => {
      const host = new URL(url).host
      if (resourceType !== 'mainFrame' || seen.has(host)) return
      seen.add(host); say('sent', { host, userAgent: h['User-Agent'], brands: h['sec-ch-ua'] ?? null })
    })
    const w = new BrowserWindow({ width: 1000, height: 760, show: false, webPreferences: { session: s, sandbox: true } })
    for (const [name, url] of [['meet', 'https://meet.google.com/'], ['sign-in', 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com%2F&hl=de']]) {
      await w.loadURL(url).catch((e) => say('load', { name, error: e.code })); w.showInactive(); await wait(4000)
      const u = new URL(w.webContents.getURL())
      say('answer', { name, at: u.origin + u.pathname, title: w.webContents.getTitle(), text: (await read(w, 'document.body.innerText')).replace(/\s+/g, ' ').slice(0, 300), webdriver: await read(w, 'navigator.webdriver') })
      writeFileSync(join(out, `google-${name}.png`), (await w.webContents.capturePage()).toPNG())
    }
  },
  // Default no; then each right alone. mediaTypes tells microphone and camera apart
  async permissions() {
    const s = session.fromPartition('probe-permissions'), { open, origin } = await testPage('probe-permissions')
    let granted = new Set(), from = origin
    // a screen request arrives as 'media' without a type
    const may = (p, o, types) => o === from && p === 'media' && (types.length ? types.every((t) => granted.has(t)) : granted.has('screen'))
    s.setPermissionRequestHandler((_w, p, cb, d) => { const ok = may(p, new URL(d.requestingUrl).origin, d.mediaTypes ?? []); say('asked', { permission: p, types: d.mediaTypes, ok }); cb(ok) })
    s.setPermissionCheckHandler((_w, p, o, d) => may(p, o.replace(/\/$/, ''), d.mediaType ? [d.mediaType] : []))
    // the page's own picture stands in for a screen: no Mac screen permission needed
    s.setDisplayMediaRequestHandler((r, cb) => { const ok = granted.has('screen') && r.securityOrigin.replace(/\/$/, '') === from; say('asked', { permission: 'screen picker', ok }); cb(ok ? { video: r.frame } : {}) })
    const w = await open()
    for (const g of [[], ['audio'], ['video'], ['screen'], ['audio', 'video', 'screen']]) {
      granted = new Set(g)
      say('result', { granted: g, ...(await js(w, `(async () => { const r = {}; for (const k in asks) r[k] = await asks[k](); return r })()`)) })
    }
    from = 'https://meet.google.com'
    say('result', { granted: 'all, but for another site', ...(await js(w, `(async () => { const r = {}; for (const k of ['mic','camera','screen']) r[k] = await asks[k](); return r })()`)) })
  },
  // Does the recorder hear the window? 440 Hz is the far side in the window, 880 Hz another window of the app, 1320 Hz another program (started by run.sh, so it is no child of the app)
  async audio() {
    const s = session.fromPartition('probe-audio'), { open } = await testPage('probe-audio')
    const meet = await open(), other = await open(), recorder = await open()
    say('call', { state: await js(meet, 'farSide(440)') }); await js(other, 'farSide(880)'); await wait(1500)
    const list = JSON.parse(await run(join(helpers, 'audio-processes'), [String(process.pid)]))
    say('processes', { app: process.pid, playing: list.filter((p) => p.playing && (p.leftOut || p.name === 'afplay')) })
    // way B: the app's own page listens to the Meet window alone
    s.setDisplayMediaRequestHandler((_r, cb) => cb({ video: meet.webContents.mainFrame, audio: meet.webContents.mainFrame, enableLocalEcho: true }))
    const hears = () => js(recorder, `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((s) => hears(s, [440, 880, 1320]))`)
    say('way B hears', { window: 'meet', ...(await hears()) })
    // the same for the other window: shows that its tone was there to be heard
    s.setDisplayMediaRequestHandler((_r, cb) => cb({ video: other.webContents.mainFrame, audio: other.webContents.mainFrame, enableLocalEcho: true }))
    say('way B hears', { window: 'other', ...(await hears()) })
    const rights = JSON.parse(await run(join(helpers, 'yogurt-mac'), ['permissions']))
    say('mac permissions', rights)
    if (rights.systemAudio !== 0) return say('recorder', { result: 'not run: the Mac has not allowed system audio here' })
    const dir = join(out, 'recording'), rec = spawn(join(helpers, 'yogurt-audio'), ['record', '--dir', dir], { stdio: ['pipe', 'ignore', 'inherit'] })
    await wait(6000); rec.stdin.write('stop\n'); await new Promise((r) => rec.on('exit', r)); say('recorder', { result: 'recorded', file: 'recording/them.m4a' })
  },
  // With a person at the Mac and a test account: sign-in, a real call, the recorder and the chat's shield in one sitting.
  // The person types. Of a page the log says only which kind it is: addresses can name an account, a company or a call.
  async hand() {
    // PROBE_MEET_LINK: straight to that call as a guest, in a window that never signed in. Without it: the sign-in page
    const link = process.env.PROBE_MEET_LINK
    if (link && new URL(link).origin !== 'https://meet.google.com') throw new Error('PROBE_MEET_LINK is no Google Meet link')
    const s = session.fromPartition(link ? 'probe-hand-guest' : 'probe-hand')
    const fromMeet = (u) => new URL(u).origin === 'https://meet.google.com'
    const kind = (url) => {
      const u = new URL(url)
      if (u.origin === 'https://accounts.google.com') return u.pathname.includes('/signin/rejected') ? 'Google refused this window' : 'Google sign-in'
      if (fromMeet(url)) return u.pathname === '/' || u.pathname === '/landing' ? 'Meet, signed in' : 'Meet, a call or its lobby'
      return u.origin === 'https://workspace.google.com' ? 'Meet advert, signed out' : 'another site'
    }
    s.setPermissionRequestHandler((_w, p, cb, d) => { const ok = p === 'media' && fromMeet(d.requestingUrl); say('asked', { permission: p, types: d.mediaTypes, ok }); cb(ok) })
    s.setPermissionCheckHandler((_w, p, o) => p === 'media' && !!o && fromMeet(o))
    // the Mac's own picker: the person chooses what is shared, and the app needs no screen permission
    s.setDisplayMediaRequestHandler((_r, cb) => cb({}), { useSystemPicker: true })
    const chat = new BrowserWindow({ width: 300, height: 200, x: 40, y: 60, show: false, alwaysOnTop: true, title: 'Chat-Attrappe' })
    chat.setContentProtection(true); await chat.loadURL('data:text/html,<meta charset=utf-8><body style="background:magenta;font:20px system-ui">Geheim: darf beim Teilen nicht zu sehen sein<p><a href="https://probe.invalid/record">Ton 30 Sekunden aufnehmen</a>'); chat.showInactive()
    let last = ''
    const watch = spawn(join(helpers, 'yogurt-mac'), ['screen-watch'], { stdio: ['pipe', 'pipe', 'ignore'] })
    require('node:readline').createInterface({ input: watch.stdout }).on('line', (l) => { const { watched, sharing } = JSON.parse(l), now = `${watched} ${sharing}`; if (now !== last) { last = now; say('screen watch', { watched, sharing }) } })
    const w = new BrowserWindow({ width: 1200, height: 800, webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false } })
    w.webContents.setWindowOpenHandler(({ url }) => { say('new window refused', { to: kind(url) }); return { action: 'deny' } })
    w.webContents.on('did-navigate', (_e, url) => say('page', { kind: kind(url) }))
    w.webContents.on('did-navigate-in-page', (_e, url, main) => main && say('page', { kind: kind(url) }))
    // The person presses this once somebody in the call speaks. The quiet 1320 Hz tone has to be in the recording too, else the
    // recorder heard nothing at all. Its program outlives the shell, so it is no child of the app and is not left out.
    let recording = false
    chat.webContents.on('will-navigate', async (e) => {
      e.preventDefault()
      if (recording) return
      recording = true; say('recorder', { result: 'started' })
      spawn('/bin/sh', ['-c', 'afplay -v 0.05 "$0" >/dev/null 2>&1 &', join(out, '..', 'control.wav')], { stdio: 'ignore' })
      const rec = spawn(join(helpers, 'yogurt-audio'), ['record', '--dir', join(out, 'recording')], { stdio: ['pipe', 'ignore', 'inherit'] })
      rec.on('exit', (code) => { recording = false; say('recorder', { result: 'ended', code }) })
      await wait(30_000); rec.stdin.write('stop\n')
    })
    await w.loadURL(link || 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com%2F&hl=de').catch((e) => say('load', { error: e.code }))
    await new Promise((r) => w.on('closed', r)); watch.stdin.end()
  },
}
app.whenReady().then(async () => {
  mkdirSync(out, { recursive: true })
  setTimeout(() => { say('stopped', { error: 'took too long' }); app.exit(2) }, part === 'hand' ? 30 * 60_000 : 60_000)
  say('versions', { electron: process.versions.electron, chrome: process.versions.chrome, macScreenPermission: systemPreferences.getMediaAccessStatus('screen') })
  try { await parts[part](); app.exit(0) } catch (e) { say('failed', { error: String(e) }); app.exit(1) }
})
