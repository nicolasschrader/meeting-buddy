import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LiveChatRoom, LiveChatState } from '../src/shared/liveChat'
import { openFromCorner } from './cornerNavigation'

test('team chat stays opt-in, joins explicitly and forgets private UI across capture and disconnect', async ({}, info) => {
  test.skip(process.platform !== 'darwin', 'Mac capture protection')
  const out = process.env.MB_CHAT_TEST_BUILD ?? join(import.meta.dirname, '../out')
  const app = await electron.launch({ args: [join(out, 'main/index.js')], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'chat-')) } })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(5000)
    const panel = page.getByTestId('live-panel')
    const shot = (name: string) => page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
    await expect(page.getByTestId('home')).toBeVisible()
    const LIVE_CHAT_OFF = await page.evaluate(() => window.yogurt.liveChat.state())
    await expect(page.getByTestId('live-nav')).toHaveCount(0)
    await openFromCorner(page, 'settings-open', 'beta')
    const toggle = page.getByTestId('settings-beta-live-chat-toggle')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByText(/No push notifications when the app is closed/)).toBeVisible()
    await shot('beta-off')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await page.getByTestId('live-toolbar').click()
    await expect(panel).toContainText('Connect to your team server.')
    await panel.getByLabel('Close').click()
    const host = { id: 'alice', name: 'Alice Becker', host: true, me: false, online: true }
    const me = { id: 'ben', name: 'Ben Park', host: false, me: true, online: true }
    const room: LiveChatRoom = { roomId: 'demo', title: 'Release planning', phase: 'recording', hostName: host.name, host: false, hostElsewhere: false, hostRequest: null, meetingId: null,
      frozenUntil: null, offeredTo: null, invite: null, invited: [], participants: [host, me], hasOlder: false, unread: 2, mentions: 1, saved: [],
      messages: ['The revised agenda is ready. Can we start with the rollout?', 'Yes, I have the notes from Monday.', '@Ben Park Could you share the timeline?'].map((text, i) => ({
        id: 'm' + i, text, author: i === 1 ? me : host, mine: i === 1, sentAt: Date.now() - 60000 * (3 - i), replyTo: null, mentions: [], mentionsMe: i === 2, pinned: false, state: 'sent',
        files: [], reactions: i ? [] : [{ emoji: '👍', count: 1, mine: true, names: [me.name] }]
      })) }
    const eventId = await page.evaluate(async () => (await window.yogurt.calendar.day(Date.now())).events.find(event => event.title === 'Team standup')?.id ?? null)
    const ready: LiveChatState = { ...LIVE_CHAT_OFF, inMain: true, mainProtected: true, enabled: true, availability: 'ready', shield: 'clear', shieldReason: null, liveMeetings: [{ roomId: room.roomId, title: room.title, hostName: host.name, participants: 2, startedAt: Date.now(), phase: 'recording', eventId }] }
    const joined: LiveChatState = { ...ready, room, liveMeetings: [], connection: 'online' }
    const hosting: LiveChatState = { ...joined, room: { ...room, host: true, hostName: me.name, meetingId: 'local',
      participants: [{ ...me, host: true }, { ...host, host: false }], invite: { code: '123456', qr: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="180" height="180"%3E%3C/svg%3E' } } }
    // Real preload and BrowserWindows. Replace server-dependent calls in this process only.
    await app.evaluate(({ ipcMain, BrowserWindow }, { ready, joined, hosting, out }) => {
      const main = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('index.html'))!
      const calls: string[] = []
      let floating: Electron.BrowserWindow | undefined
      const publish = (state: LiveChatState) => main.webContents.send('liveChat:changed', state)
      Object.assign(globalThis, { chatTest: { calls, publish } })
      for (const method of ['state','update-saved','set-sidebar-open','join','send','accept-takeover','decline-takeover','delete-message','detach','attach','add-file','drop-file','react','pin','add-task','set-saved-open','saved-meetings','show-code','team-members','invite','rename','remove-participant','transfer-host','image','save-file','add-note']) {
        const channel = 'liveChat:' + method
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, (_event, input, byPerson) => {
          calls.push(method + JSON.stringify(input) + (method === 'set-sidebar-open' ? ':' + byPerson : ''))
          if (method === 'update-saved') {
            calls.push('patch:' + JSON.stringify(byPerson))
            return { ok: false, error: 'conflict' }
          }
          if (method === 'state') return { ...joined, detached: true }
          if (method === 'join') {
            if (input.code) return { ok: false, error: 'other_server' }
            publish(joined)
          }
          if (method === 'show-code') { publish(hosting); return { ok: true, value: hosting.room!.invite } }
          if (method === 'team-members') return { ok: true, value: [{ id: 'liz', name: 'Liz Kim' }] }
          if (method === 'add-file') return { ok: true, value: { token: input.name, name: input.name, size: 2, mime: input.mime } }
          if (method === 'detach') {
            publish({ ...joined, detached: true })
            floating = new BrowserWindow({ show: false, frame: false, width: 300, height: 420, webPreferences: { preload: out + '/preload/index.cjs', sandbox: false } })
            void floating.loadFile(out + '/renderer/index.html', { hash: 'team-chat' })
          }
          if (method === 'attach') { publish(joined); floating?.close() }
          if (method === 'accept-takeover') return { ok: false, error: ['microphone', 'taken', 'network'][calls.filter(c => c.startsWith('accept-takeover')).length - 1] ?? 'microphone' }
          if (method === 'saved-meetings' && (globalThis as Fixture).chatTest.revoked) return { ok: true, value: [] }
          if (method === 'saved-meetings') return { ok: true, value: [{ roomId: 'old', title: 'Private archive', startedAt: Date.now(), items: [{ id: 'keep', version: calls.filter(c => c.startsWith('saved-meetings')).length, text: 'Original', kind: 'note', mine: true, files: [] }] }] }
          return { ok: true, value: true }
        })
      }
      publish(ready)
    }, { ready, joined, hosting, out })
    type Fixture = typeof globalThis & { chatTest: { revoked?: boolean; publish(s: LiveChatState): void; calls: string[] } }
    const publish = (state: LiveChatState) => app.evaluate((_, data) => (globalThis as Fixture).chatTest.publish(data), state)
    const calls = () => app.evaluate(() => (globalThis as Fixture).chatTest.calls)
    const unopened = { ...joined, mainProtected: false, inMain: false }
    await publish(unopened)
    await expect(page.getByTestId('live-nav')).toContainText('@2')
    await expect(panel).toHaveCount(0)
    const takeover = { kind: 'transfer' as const, roomId: room.roomId, hostName: host.name, title: room.title, expiresAt: Date.now() + 30000 }
    const hidden = { ...unopened, shield: 'presenting' as const, shieldReason: 'capture' as const, takeover }
    await publish(hidden)
    await expect(panel).toContainText('Hidden for privacy')
    await expect(panel).not.toContainText(/Alice|Release planning|agenda/)
    await expect(panel.locator('textarea,input,img')).toHaveCount(0)
    await expect(panel.locator('bdi')).toHaveText(/0:\d\d/)
    expect(await calls()).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot('takeover-' + colorScheme)
    }
    await panel.getByText('Reject').click()
    await expect.poll(calls).toContain('decline-takeoverundefined')
    const heldRecording = { meetingId: 'local', reason: 'still_host' as const }
    await publish({ ...hidden, availability: 'connecting', heldRecording, takeover: { ...takeover, kind: 'resume', expiresAt: null } })
    await expect(panel.getByText('Stop recording')).toBeVisible()
    await expect(panel.getByText('Reject')).toHaveCount(0)
    await panel.getByText(/Resume recording/).click()
    await expect(panel.getByRole('alert')).toContainText('microphone')
    await shot('resume')
    await publish({ ...hidden, heldRecording, takeover: { ...takeover, kind: 'own', expiresAt: null } })
    await expect(panel.getByText('Reject')).toHaveCount(0)
    await expect(panel.locator('bdi')).toHaveCount(0)
    await panel.getByText(/Resume recording/).click()
    await expect(panel.getByRole('alert')).toContainText('Recording unavailable')
    await panel.getByText(/Resume recording/).click()
    await expect(panel.getByRole('alert')).toContainText('Check your internet connection')
    await publish({ ...unopened, takeover })
    await expect(panel.getByText('Reject')).toBeVisible()
    await expect(panel).not.toContainText(/Alice|Release planning|agenda/)
    await panel.locator('header').getByLabel('Close').click()
    await publish({ ...ready, mainProtected: false, inMain: false })
    await page.getByTestId('live-nav').click()
    await expect(panel).toContainText('until you restart the app')
    await shot('warning')
    expect((await calls()).filter(c => c.startsWith('set-'))).toEqual([])
    await panel.getByText('Open in main window').click()
    await expect.poll(calls).toContain('set-sidebar-opentrue:true')
    await expect(panel.getByLabel('Code')).toHaveCount(0)
    await publish({ ...ready, mainProtected: false })
    await expect(panel.getByLabel('Code')).toBeVisible()
    await panel.getByRole('button', { name: 'Saved' }).click()
    await expect(panel).toContainText('until you restart the app')
    expect((await calls()).filter(c => c.startsWith('set-saved-open') || c.startsWith('saved-meetings'))).toEqual([])
    await panel.getByText('Open in main window').click()
    await expect(panel).toContainText('Private archive')
    expect(await calls()).toContain('set-saved-opentrue')
    await panel.locator('header').getByLabel('Close').click()
    await publish(ready)
    if (eventId) {
      await page.getByTestId('nav-today').click()
      await expect(page.getByTestId('today-meeting').getByText('Join meeting', { exact: true })).toHaveCount(1)
      await page.evaluate(() => window.yogurt.nav.go('/upcoming'))
      await page.getByTestId('upcoming-days').getByText('Join meeting', { exact: true }).click()
      await expect(panel.getByText(room.title)).toBeVisible()
      await panel.getByLabel('Close').click()
      await page.getByTestId('nav-home').click()
    }
    await page.getByTestId('live-nav').click()
    await expect(panel.getByText(room.title)).toBeVisible()
    expect((await calls()).some(c => c.startsWith('join'))).toBe(false)
    await panel.getByLabel('Code').fill('other-server')
    await panel.getByLabel('Code').press('Enter')
    await expect(panel.getByRole('alert')).toContainText('Different server')
    await expect(panel.getByLabel('Code')).toHaveValue('')
    await panel.getByRole('button', { name: 'Join meeting' }).first().click()
    const draft = panel.getByRole('textbox', { name: 'Message' })
    await expect(draft).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot(colorScheme)
    }
    await panel.getByLabel('More').first().click()
    await panel.getByText('Reply').click()
    await panel.getByLabel('@ Participants').click()
    await panel.getByRole('button', { name: '@Alice Becker' }).click()
    await draft.press('Enter')
    await expect.poll(calls).toContainEqual(expect.stringContaining('"replyTo":"m0","mentions":["alice"]'))
    await panel.getByLabel('More').first().click()
    await panel.getByRole('button', { name: '🎉' }).click()
    await panel.getByLabel('More').first().click()
    await panel.getByText('Pin', { exact: true }).click()
    await panel.getByRole('button', { name: 'Saved' }).click()
    await panel.getByText('Add task').click()
    await panel.getByRole('textbox', { name: 'Task' }).fill('Prepare handoff')
    await panel.getByRole('combobox').selectOption('alice')
    await panel.getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(calls).toContainEqual(expect.stringContaining('add-task{"text":"Prepare handoff","assigneeId":"alice"'))
    expect(await calls()).toEqual(expect.arrayContaining(['react"m0"', 'pin"m0"']))
    const task = { id: 'todo', kind: 'task' as const, text: 'Prepare handoff', version: 7, assignee: host, dueAt: Date.now(),
      done: false, mine: false, authorName: host.name, createdAt: Date.now(), files: [], messageId: null }
    await publish({ ...joined, room: { ...room, saved: [task] } })
    await panel.getByText('Edit', { exact: true }).click()
    const save = panel.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeDisabled()
    const taskText = panel.getByRole('textbox', { name: 'Task' })
    await taskText.fill('Prepare handoff for Friday')
    await publish({ ...joined, room: { ...room, saved: [{ ...task, version: 8, text: 'Prepare release notes', assignee: me, dueAt: null }] } })
    await expect(taskText).toHaveValue('Prepare handoff for Friday')
    await expect(panel.getByRole('combobox')).toHaveValue('alice')
    await expect(panel).toContainText('Prepare release notes')
    await expect(save).toBeDisabled()
    const patches = async () => (await calls()).filter(c => c.startsWith('patch:')).map(c => JSON.parse(c.slice(6)))
    expect(await patches()).toEqual([])
    await expect(panel.getByRole('alert')).toContainText('Someone else made a change')
    await expect(taskText).toHaveValue('Prepare handoff for Friday')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot('conflict-' + colorScheme)
    }
    await panel.getByText('Edit latest version').click()
    await expect(taskText).toHaveValue('Prepare release notes')
    await expect(panel.getByRole('combobox')).toHaveValue('ben')
    await expect(panel.getByLabel('Due date')).toHaveValue('')
    await expect(panel).toContainText('Prepare handoff for Friday')
    await expect(save).toBeDisabled()
    await taskText.fill('Prepare release notes for Friday')
    await save.click()
    await expect.poll(patches).toEqual([{ baseVersion: 8, text: 'Prepare release notes for Friday' }])
    await expect(save).toBeDisabled()
    await publish(joined)
    await expect(taskText).toHaveCount(0)
    await publish({ ...joined, room: { ...room, saved: [task] } })
    await expect(panel.getByText('Edit', { exact: true })).toBeVisible()
    await panel.getByRole('button', { name: 'Team chat' }).click()
    await panel.getByLabel('More').nth(1).click()
    await panel.getByText('Delete').click()
    await expect(panel.getByRole('alert')).toContainText('Notes, tasks and their files')
    expect((await calls()).some(c => c.startsWith('delete-message'))).toBe(false)
    await panel.getByText('Cancel').click()
    await draft.fill('private draft')
    await draft.evaluate(el => {
      const data = new DataTransfer()
      data.items.add(new File(['ok'], 'private.png', { type: 'image/png' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await expect(panel.getByText('private.png')).toBeVisible()
    await draft.evaluate(el => {
      const data = new DataTransfer()
      data.items.add(new File(['ok'], 'dropped.txt', { type: 'text/plain' }))
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
    })
    await expect(panel.getByText('dropped.txt')).toBeVisible()
    await panel.getByLabel('More').first().click()
    await publish({ ...joined, shield: 'presenting', shieldReason: 'capture' })
    await expect(panel).toContainText('Hidden for privacy')
    await expect(panel).not.toContainText('Alice')
    await expect(panel.locator('textarea,img,blockquote,.lc-actions')).toHaveCount(0)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await shot('shield-' + colorScheme)
    }
    await publish(joined)
    await expect(draft).toHaveValue('')
    await expect(panel.getByText('private.png')).toHaveCount(0)
    const opened = app.waitForEvent('window')
    await panel.getByLabel('Detach').click()
    const floating = await opened
    await expect(floating.getByTestId('live-panel')).toContainText(room.title)
    await expect(floating.getByTestId('workspace')).toHaveCount(0)
    await floating.screenshot({ path: info.outputPath('compact-detached.png') })
    await floating.getByText('Open in main window').click()
    await expect(draft).toBeVisible()
    await draft.fill('another draft')
    await publish({ ...joined, connection: 'reconnecting', heldRecording: { meetingId: 'held', reason: 'offline' } })
    await expect(panel.getByText('Stop recording')).toBeVisible()
    await expect(draft).toHaveCount(0)
    await publish({ ...joined, room: { ...room, phase: 'frozen', frozenUntil: Date.now() + 60000 }, takeover: { roomId: room.roomId, title: room.title, hostName: host.name, kind: 'open', expiresAt: null } })
    await expect(panel).toContainText('Read only')
    expect((await calls()).filter(c => c.startsWith('accept-takeover'))).toHaveLength(3)
    await panel.getByText(/Take over recording/).click()
    await expect(panel.getByRole('alert')).toContainText('microphone')
    await publish({ ...ready, canHost: true })
    await expect(panel).toContainText('Inviting or showing a code shares')
    expect((await calls()).filter(c => /^(invite|show-code)/.test(c))).toEqual([])
    await panel.getByText('Code · QR').click()
    await expect(panel.getByAltText('QR')).toBeVisible()
    await expect(panel).toContainText('123456')
    await panel.getByLabel('Rename').fill('Revised title')
    await panel.getByRole('button', { name: 'Rename' }).click()
    await panel.getByText('Invite', { exact: true }).click()
    await panel.getByLabel('Liz Kim').check()
    await panel.getByText('Invite · 1').click()
    await panel.getByText('Transfer recording').click()
    await panel.getByText('Remove', { exact: true }).click()
    await expect.poll(calls).toEqual(expect.arrayContaining(['rename"Revised title"', 'invite["liz"]', 'transfer-host"alice"', 'remove-participant"alice"']))
    await publish({ ...hosting, shield: 'uncertain', shieldReason: 'mirrored' })
    await expect(panel.locator('img')).toHaveCount(0)
    await publish(hosting)
    await panel.getByRole('button', { name: 'Participants', exact: true }).click()
    await expect(panel).not.toContainText('123456')
    await publish(ready)
    await panel.getByRole('button', { name: 'Saved' }).click()
    await expect(panel).toContainText('Private archive')
    await panel.getByText(/Private archive/).click()
    await panel.getByText('Edit', { exact: true }).click()
    const loads = (await calls()).filter(c => c.startsWith('saved-meetings')).length
    await publish({ ...ready, savedVersion: 1 })
    await expect(panel.getByRole('alert')).toContainText('Someone else made a change')
    await panel.getByRole('textbox').fill('Edited draft')
    await publish({ ...ready, savedVersion: 2 })
    await expect.poll(async () => (await calls()).filter(c => c.startsWith('saved-meetings')).length).toBeGreaterThan(loads + 1)
    await expect(panel.getByRole('textbox')).toHaveValue('Edited draft')
    await expect(save).toBeDisabled()
    await panel.getByText('Edit latest version').click()
    await expect(panel.getByRole('textbox')).toHaveValue('Original')
    await expect(panel).toContainText('Edited draft')
    await panel.getByRole('textbox').fill('Edited draft')
    await save.click()
    await expect.poll(async () => (await patches()).at(-1)).toEqual({ baseVersion: loads + 2, text: 'Edited draft' })
    await expect(save).toBeDisabled()
    await expect(panel.getByRole('textbox')).toHaveValue('Edited draft')
    await publish({ ...ready, shield: 'presenting', shieldReason: 'capture' })
    await expect(panel).not.toContainText('Private archive')
    await publish(ready)
    await expect(panel).toContainText('Private archive')
    await expect(panel.locator('textarea')).toHaveCount(0)
    await panel.getByText(/Private archive/).click()
    await panel.getByText('Edit', { exact: true }).click()
    await panel.getByRole('textbox').fill('Private draft')
    await app.evaluate(() => { (globalThis as Fixture).chatTest.revoked = true })
    await publish({ ...ready, savedVersion: 3 })
    await expect(panel).toContainText('Nothing found')
    await app.evaluate(() => { (globalThis as Fixture).chatTest.revoked = false })
    await publish({ ...ready, savedVersion: 4 })
    await expect(panel).toContainText('Private archive')
    await expect(panel.locator('textarea')).toHaveCount(0)
    await publish({ ...ready, availability: 'signed-out', heldRecording: { meetingId: 'local', reason: 'offline' } })
    await expect(panel).toContainText('Sign in again to resume recording.')
    await expect(panel.getByText('Stop recording')).toBeVisible()
    await expect(panel.getByText('Resume recording', { exact: true })).toHaveCount(0)
    await publish({ ...hosting, connection: 'reconnecting', reconnectUntil: Date.now() + 60000 })
    await openFromCorner(page, 'settings-open', 'beta')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByText(/If you turn this off while disconnected/)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await publish(hosting)
    await toggle.click()
    await expect(page.getByText('This may stop and save your recording.')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await publish({ ...ready, room: null, heldRecording: { meetingId: 'offline', reason: 'offline' } })
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('liveChat:set-enabled')
      ipcMain.handle('liveChat:set-enabled', () => new Promise((_resolve, reject) => {
        Object.assign(globalThis, { failDisable: () => reject(new Error('offline')) })
      }))
    })
    await toggle.click()
    const proceed = page.getByRole('button', { name: 'Continue', exact: true })
    await proceed.click()
    await expect(proceed).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
    await app.evaluate(() => (globalThis as typeof globalThis & { failDisable(): void }).failDisable())
    await expect(page.getByTestId('beta-live-chat-retry-error')).toContainText("Couldn't save your changes")
    await page.getByTestId('beta-live-chat-retry-error').getByLabel('Close').click()
    await expect(proceed).toBeEnabled()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await publish(hosting)
    await page.getByTestId('settings-nav-connections').click()
    await app.evaluate(({ BrowserWindow, ipcMain }) => {
      const status = { connected: true, orgId: 'a', pending: 0, orgs: [{ id: 'a', name: 'Atlas' }, { id: 'b', name: 'Borealis' }] }
      for (const method of ['select-org', 'create-org']) {
        ipcMain.removeHandler('team:' + method)
        ipcMain.handle('team:' + method, async (_, input) => {
          ;(globalThis as Fixture).chatTest.calls.push('org:' + JSON.stringify(input))
          await new Promise(resolve => setTimeout(resolve, 150))
          return status
        })
      }
      BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('index.html'))!.webContents.send('team:changed',
        { type: 'status', status })
    })
    await page.getByTestId('connection-account').click()
    const team = page.getByRole('dialog', { name: 'Team Server' })
    await team.getByText('Disconnect', { exact: true }).click()
    await expect(team.getByRole('alert')).toContainText('This may stop and save your recording.')
    await team.getByText('Cancel', { exact: true }).click()
    await expect(team.getByText('Disconnect', { exact: true })).toBeVisible()
    const requests = async () => (await calls()).filter(c => c.startsWith('org:'))
    const expected: string[] = []
    for (const locale of ['en', 'de'] as const) {
      await page.evaluate(lang => window.yogurt.settings.setLanguage(lang), locale)
      const cancel = locale === 'de' ? 'Abbrechen' : 'Cancel'
      const create = locale === 'de' ? 'Team erstellen' : 'Create team'
      const select = locale === 'de' ? 'Team wechseln' : 'Switch team'
      const dialog = page.locator('[role="dialog"]:has(.team-card)')
      for (const mode of ['select', 'create']) {
        await publish(mode === 'select' ? hosting : { ...ready, heldRecording: { meetingId: 'held', reason: 'offline' } })
        const start = async () => {
          if (mode === 'select') await dialog.getByRole('combobox').selectOption('b')
          else {
            if (!(await dialog.getByPlaceholder('my-team').isVisible())) await dialog.locator('summary').first().click()
            await dialog.getByLabel('Organization name').fill('Cobalt')
            await dialog.getByPlaceholder('my-team').fill('cobalt')
            await dialog.getByRole('button', { name: create }).click()
          }
        }
        const alert = dialog.getByRole('alert')
        await start()
        await expect(alert).toContainText(mode === 'select' ? 'Borealis' : 'Cobalt')
        await expect(alert).toContainText(locale === 'de' ? 'für alle' : 'for everyone')
        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme })
          await shot([locale, mode, colorScheme].join('-'))
        }
        await alert.getByText(cancel).click()
        await expect(dialog.getByRole('combobox')).toHaveValue('a')
        expect(await requests()).toEqual(expected)
        await shot(locale + '-' + mode + '-cancel')
        await start()
        await alert.getByRole('button', { name: mode === 'select' ? select : create }).dblclick()
        expected.push('org:' + JSON.stringify(mode === 'select' ? 'b' : { name: 'Cobalt', slug: 'cobalt' }))
        await expect(dialog.getByRole('combobox')).toBeEnabled()
        expect(await requests()).toEqual(expected)
        await shot(locale + '-' + mode + '-confirmed')
      }
    }
    await page.evaluate(() => window.yogurt.settings.setLanguage('en'))
    await publish(ready)
    await team.getByRole('combobox').selectOption('b')
    await expect.poll(requests).toEqual([...expected, 'org:"b"'])
    await expect(team.getByRole('combobox')).toBeEnabled()
    await team.getByLabel('Close').click()
    await page.keyboard.press('Escape')
    await publish({ ...ready, availability: 'unsupported', shieldReason: 'unsupported', canHost: true })
    await page.getByTestId('live-toolbar').click()
    await expect(panel).toContainText('Team chat unavailable')
    await expect(panel.getByText(/Invite|QR/)).toHaveCount(0)
    await publish(LIVE_CHAT_OFF)
    await expect(panel).toHaveCount(0)
    await expect(page.getByTestId('live-toolbar')).toHaveCount(0)
  } finally { await app.close() }
})
