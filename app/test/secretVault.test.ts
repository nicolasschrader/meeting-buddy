import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VAULT_PREFIX, createSecretVault, stableSignature, type SafeStorageLike } from '../src/main/secretVault'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const keyFile = () => { const d = mkdtempSync(join(tmpdir(), 'mb-vault-')); dirs.push(d); return join(d, 'local-vault.key') }

/** a safeStorage stand-in that counts every call, so a local vault provably never touches it */
function fakeSafeStorage(o: { available?: boolean; backend?: string } = {}) {
  const calls: string[] = []
  const s: SafeStorageLike = {
    isEncryptionAvailable: () => { calls.push('available'); return o.available ?? true },
    encryptString: (p) => { calls.push('encrypt'); return Buffer.from(`kc(${p})`) },
    decryptString: (b) => { calls.push('decrypt'); return b.toString().slice(3, -1) },
    getSelectedStorageBackend: () => { calls.push('backend'); return o.backend ?? 'keychain' },
  }
  return { s, calls }
}

describe('local vault (ad-hoc, unsigned or dev Mac copy)', () => {
  it('round-trips with AES-256-GCM under a v1: prefix, a fresh IV each time, and never calls safeStorage', () => {
    const { s, calls } = fakeSafeStorage()
    const vault = createSecretVault({ keyFile: keyFile(), keychain: false, safeStorage: s })
    expect(vault.mode).toBe('local')
    const token = 'session-token-ünïcødé-' + 'x'.repeat(5000)
    const a = vault.seal(token), b = vault.seal(token)
    expect(a.startsWith(VAULT_PREFIX)).toBe(true)
    expect(a).not.toBe(b)
    expect(a).not.toContain('session-token')
    expect(vault.open(a)).toBe(token)
    expect(vault.open(b)).toBe(token)
    expect(vault.open(vault.seal(''))).toBe('')
    expect(calls).toEqual([])
  })

  it('makes a 32-byte key with mode 600, keeps it, and a second copy (the next update) reads the same secrets', () => {
    const file = keyFile()
    const sealed = createSecretVault({ keyFile: file, keychain: false, safeStorage: fakeSafeStorage().s }).seal('google-refresh')
    const key = readFileSync(file)
    expect(key.length).toBe(32)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const next = createSecretVault({ keyFile: file, keychain: false, safeStorage: fakeSafeStorage().s })
    expect(next.open(sealed)).toBe('google-refresh')
    expect(readFileSync(file).equals(key)).toBe(true)
  })

  it('tightens a key file left readable by others back to 600', () => {
    const file = keyFile()
    const v = createSecretVault({ keyFile: file, keychain: false, safeStorage: fakeSafeStorage().s })
    const sealed = v.seal('x')
    chmodSync(file, 0o644)
    expect(createSecretVault({ keyFile: file, keychain: false, safeStorage: fakeSafeStorage().s }).open(sealed)).toBe('x')
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('detects tampering: a changed byte, a cut blob, another key', () => {
    const file = keyFile()
    const vault = createSecretVault({ keyFile: file, keychain: false, safeStorage: fakeSafeStorage().s })
    const sealed = vault.seal('team-session')
    const raw = Buffer.from(sealed.slice(VAULT_PREFIX.length), 'base64')
    for (const i of [0, 12, 28, raw.length - 1]) {
      const bad = Buffer.from(raw); bad[i] ^= 0x01
      expect(() => vault.open(VAULT_PREFIX + bad.toString('base64'))).toThrow()
    }
    expect(() => vault.open(VAULT_PREFIX + raw.subarray(0, 20).toString('base64'))).toThrow()
    expect(() => createSecretVault({ keyFile: keyFile(), keychain: false, safeStorage: fakeSafeStorage().s }).open(sealed)).toThrow()
  })

  it('refuses a damaged key file instead of making a new one over it', () => {
    const file = keyFile()
    writeFileSync(file, Buffer.alloc(7), { mode: 0o600 })
    expect(() => createSecretVault({ keyFile: file, keychain: false, safeStorage: fakeSafeStorage().s }).seal('x')).toThrow(/damaged/)
    expect(readFileSync(file).length).toBe(7)
  })

  it('a bare safeStorage blob from before throws (connect again) without asking the keychain', () => {
    const { s, calls } = fakeSafeStorage()
    const vault = createSecretVault({ keyFile: keyFile(), keychain: false, safeStorage: s })
    expect(() => vault.open(Buffer.from('kc(old)').toString('base64'))).toThrow(/connect again/)
    expect(calls).toEqual([])
  })
})

describe('keychain vault (Developer ID Mac copy, Windows, Linux)', () => {
  it('seals with safeStorage in its old format, so existing sessions keep opening', () => {
    const { s, calls } = fakeSafeStorage()
    const vault = createSecretVault({ keyFile: keyFile(), keychain: true, safeStorage: s, platform: 'darwin' })
    expect(vault.mode).toBe('keychain')
    const sealed = vault.seal('tok')
    expect(sealed).toBe(Buffer.from('kc(tok)').toString('base64'))
    expect(vault.open(sealed)).toBe('tok')
    expect(calls).toContain('encrypt')
    expect(calls).toContain('decrypt')
  })

  it('still opens a v1: blob a local copy sealed (a copy signed later keeps its sessions)', () => {
    const file = keyFile()
    const sealed = createSecretVault({ keyFile: file, keychain: false, safeStorage: fakeSafeStorage().s }).seal('carried')
    const { s, calls } = fakeSafeStorage()
    expect(createSecretVault({ keyFile: file, keychain: true, safeStorage: s }).open(sealed)).toBe('carried')
    expect(calls).toEqual([])
  })

  it('refuses without a keychain, and on Linux\'s plain-text backend', () => {
    expect(() => createSecretVault({ keyFile: keyFile(), keychain: true, safeStorage: fakeSafeStorage({ available: false }).s }).seal('x')).toThrow(/no keychain/)
    const linux = createSecretVault({ keyFile: keyFile(), keychain: true, safeStorage: fakeSafeStorage({ backend: 'basic_text' }).s, platform: 'linux' })
    expect(() => linux.seal('x')).toThrow(/no keychain/)
    expect(() => linux.open('eA==')).toThrow(/no keychain/)
  })
})

describe('which signature counts as stable', () => {
  const run = (out: string) => () => out
  it('Developer ID and Apple Development with a Team ID: keychain', () => {
    expect(stableSignature('/Applications/Meeting Buddy.app/Contents/MacOS/Meeting Buddy', run(
      'Executable=x\nAuthority=Developer ID Application: Nico (ABCDE12345)\nAuthority=Developer ID Certification Authority\nTeamIdentifier=ABCDE12345\n'))).toBe(true)
    expect(stableSignature('/x.app/Contents/MacOS/x', run('Authority=Apple Development: n@x (QQQ)\nTeamIdentifier=ZZZ9\n'))).toBe(true)
  })
  it('ad-hoc, unsigned, a local self-signed identity or a failed check: local', () => {
    expect(stableSignature('/x.app/Contents/MacOS/x', run('Signature=adhoc\nTeamIdentifier=not set\n'))).toBe(false)
    expect(stableSignature('/x.app/Contents/MacOS/x', run('/x.app: code object is not signed at all\n'))).toBe(false)
    expect(stableSignature('/x.app/Contents/MacOS/x', run('Authority=Meeting Buddy Local\nTeamIdentifier=not set\n'))).toBe(false)
    expect(stableSignature('/x.app/Contents/MacOS/x', () => { throw new Error('codesign missing') })).toBe(false)
  })
  it('asks codesign about the bundle, not the executable inside it', () => {
    let asked = ''
    stableSignature('/Applications/Meeting Buddy.app/Contents/MacOS/Meeting Buddy', (b) => { asked = b; return '' })
    expect(asked).toBe('/Applications/Meeting Buddy.app')
  })
})
