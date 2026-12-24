import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

/**
 * A file from another person, where the save dialog said. On a Mac it is marked as downloaded before it has its name, as a
 * browser's download is, so macOS checks it before it opens. If it can't be marked it isn't saved, and what was there stays.
 */
export async function saveReceived(path: string, bytes: Uint8Array, os: string = process.platform): Promise<void> {
  const part = join(dirname(path), `.${basename(path).slice(0, 100)}.${randomUUID().slice(0, 8)}.part`)
  try {
    await writeFile(part, bytes, { flag: 'wx' })
    // LaunchServices' own form: flags (downloaded), when, by whom, an id
    if (os === 'darwin') await promisify(execFile)('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Meeting Buddy;${randomUUID().toUpperCase()}`, part])
    await rename(part, path)
  } finally { await rm(part, { force: true }) }
}
