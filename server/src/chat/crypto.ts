import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Encryption at rest for live chat, with node:crypto only. AES-256-GCM; every room has its own random
 * data key, stored wrapped by a master key from MB_CHAT_KEYS that never touches the database.
 * The additional data binds each ciphertext to its room, purpose and row, so rows cannot be swapped.
 */

export interface ChatKey {
  id: string;
  key: Buffer;
}

/** `id:base64(32 bytes)[,id:…]`, active key first. null when missing or when any entry is malformed. */
export function parseChatKeys(raw: string | undefined): ChatKey[] | null {
  if (!raw) return null;
  const keys: ChatKey[] = [];
  for (const part of raw.split(',')) {
    const m = /^([A-Za-z0-9_-]{1,32}):([A-Za-z0-9+/]{43}=)$/.exec(part.trim());
    if (!m || keys.some((k) => k.id === m[1])) return null;
    keys.push({ id: m[1]!, key: Buffer.from(m[2]!, 'base64') });
  }
  return keys;
}

/** The key is not configured, or the data was not written with it. */
export class ChatKeyError extends Error {
  override name = 'ChatKeyError';
}

const FORMAT = 1;

/** format (1) | iv (12) | tag (16) | ciphertext */
export function seal(key: Buffer, aad: string, plain: Buffer | string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plain as Buffer), cipher.final()]);
  return Buffer.concat([Buffer.from([FORMAT]), iv, cipher.getAuthTag(), body]);
}

export function open(key: Buffer, aad: string, sealed: Uint8Array): Buffer {
  const b = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
  try {
    if (b.length < 29 || b[0] !== FORMAT) throw new Error();
    const d = createDecipheriv('aes-256-gcm', key, b.subarray(1, 13), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad, 'utf8'));
    d.setAuthTag(b.subarray(13, 29));
    return Buffer.concat([d.update(b.subarray(29)), d.final()]);
  } catch {
    throw new ChatKeyError('chat data could not be decrypted');
  }
}

export class Keyring {
  constructor(private readonly keys: ChatKey[]) {}

  newRoomKey(roomId: string): { key: Buffer; keyId: string; wrapped: Buffer } {
    const active = this.keys[0]!;
    const key = randomBytes(32);
    return { key, keyId: active.id, wrapped: seal(active.key, `${roomId}|room-key`, key) };
  }

  roomKey(roomId: string, keyId: string, wrapped: Uint8Array): Buffer {
    const k = this.keys.find((x) => x.id === keyId);
    if (!k) throw new ChatKeyError('chat key is not configured');
    return open(k.key, `${roomId}|room-key`, wrapped);
  }

  /** Lookup value for something low-entropy (a six-digit code), one per configured key, active first. */
  lookups(purpose: string, value: string): Buffer[] {
    return this.keys.map((k) => createHmac('sha256', Buffer.from(hkdfSync('sha256', k.key, '', `mb-chat|${purpose}`, 32))).update(value, 'utf8').digest());
  }
}

/** Equality tag inside one room, e.g. "this person already used this emoji". */
export const roomTag = (key: Buffer, value: string): string => createHmac('sha256', key).update(value, 'utf8').digest('hex');
