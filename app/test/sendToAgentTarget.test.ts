import { beforeEach, expect, it, vi } from 'vitest'
import { hookBuddy } from '../src/main/buddyIpc'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler) },
  dialog: {}, shell: {},
}))
const send = vi.fn(async (url: string) => ({ ok: true, at: 0, url }))
const task = { id: '11111111-1111-4111-8111-111111111111', meetingId: null, text: 'Ship it', owner: null, email: null, dueDate: null, kind: 'action', done: false, reminderId: null, source: 'manual', createdAt: 0, updatedAt: 0, completedAt: null }
beforeEach(() => {
  handlers.clear(); send.mockClear()
  hookBuddy({ store: { task: () => task, meeting: () => undefined, workspacesOf: () => [] } as never, file: '/nowhere/settings.json',
    webhooks: { send, globalUrl: () => 'https://configured.example/hook' } as never, eventsOn: async () => [], window: () => undefined, changed() {} })
})

it('sends a task only to the configured webhook, never to a URL the window passes', async () => {
  await handlers.get('tasks:send-to-agent')!({}, task.id, 'https://attacker.example/steal')
  expect(send).toHaveBeenCalledExactlyOnceWith('https://configured.example/hook', 'task.dispatched', expect.anything())
})
