import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// elsewhere nothing can tell whether the screen is captured, so there is no chat
const mac = process.platform === 'darwin'
test('the live chat is off by default, protects the main window only once content may be on it, and forgets that with the page', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-live-chat-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const guarded = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isContentProtected()).length)
    expect(await page.evaluate(() => window.yogurt.liveChat.state())).toMatchObject({ enabled: false, availability: 'off', room: null })
    await page.evaluate(() => window.yogurt.liveChat.setSidebarOpen(true))
    expect(await guarded()).toBe(0)
    expect(await page.evaluate(() => window.yogurt.liveChat.setEnabled(true))).toMatchObject({ enabled: true, availability: mac ? 'signed-out' : 'unsupported', shield: 'uncertain' })
    await page.evaluate(() => window.yogurt.liveChat.setSidebarOpen(true, true))
    expect(await guarded()).toBe(0)
    await page.evaluate(() => window.yogurt.liveChat.setSavedOpen(true))
    if (process.platform !== 'linux') expect(await guarded()).toBe(1)
    expect(await page.evaluate(() => window.yogurt.liveChat.join({ code: '123456' }))).toEqual({ ok: false, error: 'not_connected' })
    await page.reload()
    await expect(page.getByTestId('home')).toBeVisible()
    // macOS 27.2 keeps a window out of captures once it was (AppKit's sharingType never goes back from none)
    if (process.platform !== 'darwin') await expect.poll(guarded).toBe(0)
    expect(await page.evaluate(() => window.yogurt.liveChat.setEnabled(false))).toMatchObject({ enabled: false, availability: 'off' })
  } finally { await app.close() }
})
