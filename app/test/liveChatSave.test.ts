import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { saveReceived } from '../src/main/liveChat/save'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'yogurt-chat-save-')) })
afterEach(() => { chmodSync(dir, 0o700); rmSync(dir, { recursive: true, force: true }) })

it.runIf(process.platform === 'darwin')('a colleague’s file is marked as downloaded, also over one that was there', async () => {
  const path = join(dir, 'Angebot ä.command')
  writeFileSync(path, 'old')
  await saveReceived(path, Buffer.from('new'))
  expect(readFileSync(path, 'utf8')).toBe('new')
  expect(execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path], { encoding: 'utf8' })).toMatch(/^0081;[0-9a-f]{8};Meeting Buddy;[0-9A-F-]{36}\n$/)
  expect(readdirSync(dir)).toHaveLength(1)
})
it.runIf(process.platform !== 'win32')('one that can’t be saved leaves nothing half done', async () => {
  const path = join(dir, 'a.txt')
  writeFileSync(path, 'old')
  chmodSync(dir, 0o500)
  await expect(saveReceived(path, Buffer.from('new'))).rejects.toThrow()
  expect(readdirSync(dir)).toEqual(['a.txt'])
  expect(readFileSync(path, 'utf8')).toBe('old')
})
