import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createWebhooks } from '../src/main/webhooks'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

it('a workspace webhook delivery leaves the global webhook status alone', async () => {
  dir = mkdtempSync(join(tmpdir(), 'mb-hook-'))
  const fetch = (async (url: string) => new Response(null, { status: String(url).includes('global') ? 200 : 500 })) as unknown as typeof globalThis.fetch
  const hooks = createWebhooks({ file: join(dir, 'settings.json'), seal: p => p, open: s => s, fetch })
  hooks.set({ url: 'https://global.example/hook' })
  await hooks.dispatch('summary.ready', {}, ['https://workspace.example/hook'])
  expect(hooks.settings().lastDelivery).toMatchObject({ ok: true, url: 'https://global.example/hook' })
  expect((await hooks.send('https://workspace.example/hook', 'task.dispatched', {})).ok).toBe(false)
  expect(hooks.settings().lastDelivery).toMatchObject({ ok: true, url: 'https://global.example/hook' })
})
