import { openFromCorner } from './cornerNavigation'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
const helper = join(import.meta.dirname, '../resources/bin/yogurt-mcp')

const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>

/** an AI app: starts yogurt-mcp as Claude would and talks MCP to it, one JSON message a line */
function aiApp(userData: string) {
  const child: ChildProcessWithoutNullStreams = spawn(helper, [], { env: { ...process.env, YOGURT_USER_DATA: userData, YOGURT_MCP_NO_LAUNCH: '1' } })
  const replies = new Map<number, unknown>()
  let buf = '', next = 1
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (d: string) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); replies.set(m.id, m); buf = buf.slice(i + 1) } })
  const ask = async (method: string, params?: unknown) => {
    const id = next++
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    await expect.poll(() => replies.has(id)).toBe(true)
    return replies.get(id) as { result: { content?: Array<{ text: string }>; isError?: boolean; serverInfo?: { name: string } } }
  }
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await ask('tools/call', { name, arguments: args })
    return { text: r.result.content!.map((c) => c.text).join('\n'), isError: !!r.result.isError }
  }
  return { ask, tool, close: () => child.stdin.end() }
}

test('an AI app on this Mac reads meetings through yogurt-mcp only once Settings allows it, and Settings shows it connected', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-mcp-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const page = await app.firstWindow()
  const ai = aiApp(userData)
  try {
    await expect(page.getByTestId('home')).toBeVisible()
    await fake(app, 'manyMeetings', { n: 2, clean: true })
    const hello = await ai.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Test client', version: '1' } })
    expect(hello.result.serverInfo!.name).toBe('yogurt')
    // off by default: nothing is read
    const off = await ai.tool('list_meetings')
    expect(off.isError).toBe(true)
    expect(off.text).toContain('Settings')

    await openFromCorner(page, 'settings-open', 'ai')
    const toggle = page.getByTestId('ai-apps-toggle')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('ai-apps-clients')).toHaveText('Connected apps · Test client')
    await expect(page.getByTestId('ai-apps-command')).toHaveValue(/yogurt-mcp$/)
    await expect(page.getByTestId('ai-apps-claude')).toHaveCount(0)
    await expect(page.getByTestId('ai-apps')).toContainText('Copy this command and add it as a local MCP server in your AI app.')
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async (text: string) => {
        document.documentElement.dataset.copiedMcp = text
      } })
    })
    await page.getByTestId('ai-apps-copy').click()
    await expect(page.getByTestId('ai-apps-copy')).toHaveText('Copied')
    expect(await page.locator('html').getAttribute('data-copied-mcp')).toBe(await page.getByTestId('ai-apps-command').inputValue())

    const meetings = JSON.parse((await ai.tool('list_meetings')).text) as Array<{ id: string; title: string }>
    expect(meetings).toHaveLength(2)
    const transcript = await ai.tool('get_transcript', { id: meetings[0].id })
    expect(transcript.isError).toBe(false)
    expect(transcript.text).toMatch(/^\[\d\d:\d\d\] /)

    // Block the temporary write in this disposable profile while leaving the saved permission readable.
    const tempSettings = join(userData, 'settings.json.tmp')
    mkdirSync(tempSettings)
    try {
      await toggle.click()
      const toast = page.getByTestId('ai-apps-retry-error')
      await expect(toast).toHaveClass(/app-toast/)
      await toast.getByRole('button', { name: 'Close' }).click()
      await expect(toast).toHaveCount(0)
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await toggle.click()
      await expect(page.getByTestId('ai-apps-retry')).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      expect((await ai.tool('list_meetings')).isError).toBe(false)
    } finally { rmdirSync(tempSettings) }
    await page.getByTestId('settings-back').click()
    await expect(page.getByTestId('home')).toBeVisible()
    await openFromCorner(page, 'settings-open', 'ai')
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('ai-apps-retry').click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(toggle).toBeEnabled()
    expect((await ai.tool('list_meetings')).isError).toBe(true)
    ai.close()
    await toggle.click()
    await expect(page.getByTestId('ai-apps-clients')).toHaveCount(0)
  } finally { ai.close(); await app.close() }
})

test('an AI app adds a task for today, reads the day and ticks it through yogurt-mcp, only once Settings allows changes', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-mcp-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  const page = await app.firstWindow()
  const ai = aiApp(userData)
  try {
    await expect(page.getByTestId('home')).toBeVisible()
    await ai.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Test client', version: '1' } })
    await openFromCorner(page, 'settings-open', 'ai')
    await page.getByTestId('ai-apps-toggle').click()
    await expect(page.getByTestId('ai-apps-toggle')).toHaveAttribute('aria-checked', 'true')
    const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    // reading is allowed, changing is not yet
    expect((await ai.tool('get_day', { date: today })).isError).toBe(false)
    const refused = await ai.tool('create_task', { text: 'Send the agenda', due: today })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('Settings')

    await page.getByTestId('ai-apps-changes-toggle').click()
    await expect(page.getByTestId('ai-apps-changes-toggle')).toHaveAttribute('aria-checked', 'true')
    const made = await ai.tool('create_task', { text: 'Send the agenda', due: today })
    expect(made.isError).toBe(false)
    const { id } = JSON.parse(made.text) as { id: string }
    const day = await ai.tool('get_day', { date: today })
    expect(day.text).toContain('Send the agenda')
    expect(day.text).not.toMatch(/\^t/)
    expect((await ai.tool('complete_task', { id })).isError).toBe(false)
    await expect.poll(async () => (await page.evaluate(() => window.yogurt.tasks.list({ done: true }))).map(t => t.text)).toEqual(['Send the agenda'])

    // My notes written while the note is open and being typed in: the editor takes them, its next save keeps them
    await page.getByTestId('settings-back').click()
    const note = JSON.parse((await ai.tool('create_note', { title: 'Plan', markdown: 'First thought' })).text) as { id: string }
    await page.evaluate((id) => window.yogurt.nav.go(`/note/${id}`), note.id)
    const editor = page.getByTestId('note-mine')
    await expect(editor).toContainText('First thought')
    await editor.click()
    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+ArrowDown`)
    await page.keyboard.type(' typed here')
    expect((await ai.tool('set_my_notes', { id: note.id, markdown: 'Added by the app', mode: 'append' })).isError).toBe(false)
    await expect(editor).toContainText('Added by the app')
    await page.keyboard.type(' and more')
    const mine = async () => (await page.evaluate((id) => window.yogurt.notes.get(id), note.id))?.mine ?? ''
    await expect.poll(async () => { const m = await mine(); return ['First thought', 'typed here', 'Added by the app', 'and more'].every((w) => m.includes(w)) }, { timeout: 10_000 }).toBe(true)
    expect((await ai.tool('set_my_notes', { id: note.id, markdown: 'Replaced by the app' })).isError).toBe(false)
    await expect(editor).toHaveText('Replaced by the app')
    await page.keyboard.type(' still typing')
    await expect.poll(async () => { const m = await mine(); return m.includes('Replaced by the app') && m.includes('still typing') && !m.includes('First thought') }, { timeout: 10_000 }).toBe(true)
  } finally { ai.close(); await app.close() }
})
