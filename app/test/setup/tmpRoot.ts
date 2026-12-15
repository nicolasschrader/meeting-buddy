import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Every temporary folder of the run goes under one root, removed when the run ends: a test that forgets its own cleanup
// (or fails before it) no longer leaves gigabytes in $TMPDIR. Set before the workers start, so they and anything they
// launch inherit it. Short: sockets are made under it, and macOS allows 104 bytes for a socket's path.
export default function setup() {
  const was = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP }
  const root = mkdtempSync(join(tmpdir(), 'y'))
  process.env.TMPDIR = process.env.TMP = process.env.TEMP = root
  return () => {
    for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
