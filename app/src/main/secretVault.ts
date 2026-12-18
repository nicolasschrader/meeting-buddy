import { spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, statSync, writeFileSync } from 'node:fs'

/**
 * Where tokens (team server session, Google Calendar) are sealed. The macOS Keychain lets a copy read its "Safe Storage"
 * item silently only while its code signature matches: a Developer ID / Apple Development copy keeps its Team ID across
 * updates, an ad-hoc one (codesign --sign -) gets a new CDHash with every build, so each update asked for the password
 * and lost the sessions. Those copies seal with AES-256-GCM under a random key kept in the profile (mode 600) instead,
 * and never touch safeStorage. Windows and Linux keep safeStorage, Linux's plain-text backend still refused. No Electron here.
 */

/** the part of Electron's safeStorage used here */
export type SafeStorageLike = {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(sealed: Buffer): string
  getSelectedStorageBackend?(): string
}

/** a secret sealed with the keychain by an earlier copy, which a local vault never asks for it: connect (or pair) again */
export class LegacySecretError extends Error { constructor() { super('sealed with the keychain: connect again'); this.name = 'LegacySecret' } }

export type SecretVault = { seal(plain: string): string; open(sealed: string): string; mode: 'keychain' | 'local' }

/** marks a local-key blob, so it never gets handed to safeStorage (its blobs are bare base64) */
export const VAULT_PREFIX = 'v1:'
const KEY_BYTES = 32, IV_BYTES = 12, TAG_BYTES = 16

/** a stable signing identity the Keychain recognises across updates (not ad-hoc, not a local self-signed one) */
export const STABLE_AUTHORITY = /^Authority=(Developer ID Application|Apple Development):/m

/** codesign -dv of the bundle around execPath: it answers on stderr. Asked once; any failure counts as ad-hoc */
export function stableSignature(execPath: string, run = (bundle: string) => {
  const r = spawnSync('codesign', ['-dv', '--verbose=2', bundle], { encoding: 'utf8', timeout: 10_000 })
  return `${r.stdout ?? ''}${r.stderr ?? ''}`
}): boolean {
  try {
    const out = run(execPath.replace(/\/Contents\/MacOS\/[^/]+$/, ''))
    return STABLE_AUTHORITY.test(out) && /^TeamIdentifier=(?!not set)\S+/m.test(out)
  } catch { return false }
}

/** the random key, made once with mode 600 (wx: never overwrites one), then read back; anything but 32 bytes is refused */
function vaultKey(file: string): Buffer {
  try { writeFileSync(file, randomBytes(KEY_BYTES), { flag: 'wx', mode: 0o600 }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
  // umask or an older copy may have left it wider
  if ((statSync(file).mode & 0o777) !== 0o600) chmodSync(file, 0o600)
  const key = readFileSync(file)
  if (key.length !== KEY_BYTES) throw new Error('local vault key is damaged')
  return key
}

/**
 * keychain: this copy has a stable signature (macOS) or is on Windows/Linux, so safeStorage blobs stay as they were.
 * Otherwise local. A v1: blob always opens with the local key, so a copy that gets signed later keeps its sessions;
 * a bare (safeStorage) blob on a local copy throws: reconnecting once seals it locally.
 */
export function createSecretVault(o: { keyFile: string; keychain: boolean; safeStorage: SafeStorageLike; platform?: string }): SecretVault {
  let key: Buffer | undefined
  const local = () => (key ??= vaultKey(o.keyFile))
  const strict = () => o.safeStorage.isEncryptionAvailable() && !((o.platform ?? process.platform) === 'linux' && o.safeStorage.getSelectedStorageBackend?.() === 'basic_text')
  return {
    mode: o.keychain ? 'keychain' : 'local',
    seal(plain) {
      if (o.keychain) {
        if (!strict()) throw new Error('no keychain')
        return o.safeStorage.encryptString(plain).toString('base64')
      }
      const iv = randomBytes(IV_BYTES), cipher = createCipheriv('aes-256-gcm', local(), iv)
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return VAULT_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
    },
    open(sealed) {
      if (sealed.startsWith(VAULT_PREFIX)) {
        const raw = Buffer.from(sealed.slice(VAULT_PREFIX.length), 'base64')
        if (raw.length < IV_BYTES + TAG_BYTES) throw new Error('sealed secret is damaged')
        const decipher = createDecipheriv('aes-256-gcm', local(), raw.subarray(0, IV_BYTES))
        decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
        return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
      }
      if (!o.keychain) throw new LegacySecretError()
      if (!strict()) throw new Error('no keychain')
      return o.safeStorage.decryptString(Buffer.from(sealed, 'base64'))
    },
  }
}
