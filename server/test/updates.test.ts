import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { harness, type Harness } from './harness.js';

const SHA = 'a'.repeat(64);

describe('self-hosted app update feed', () => {
  let h: Harness;
  let root: string;
  let dir: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'mb-releases-'));
    dir = join(root, 'releases');
    mkdirSync(dir);
    // A file next to the releases dir that traversal must never reach.
    writeFileSync(join(root, 'secret.dmg'), 'top secret');
    h = await harness('memory', { env: { MB_RELEASES_DIR: dir, PUBLIC_URL: 'https://mb.example.com/' } });
  });
  afterEach(async () => {
    await h.close();
    rmSync(root, { recursive: true, force: true });
  });

  const manifest = (over: Record<string, unknown> = {}) =>
    writeFileSync(
      join(dir, 'latest.json'),
      JSON.stringify({ version: '2.1.0', fileName: 'MeetingBuddy-2.1.0.dmg', sha256: SHA, releaseNotes: 'Ideation notes', publishedAt: '2026-12-18T09:00:00Z', ...over }),
    );

  it('reports no update when latest.json is missing', async () => {
    const r = await h.call('GET', '/v1/app/update');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ available: false });
  });

  it('returns the manifest with a download URL on the public URL, without auth', async () => {
    manifest();
    const r = await h.call('GET', '/v1/app/update');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({
      available: true,
      version: '2.1.0',
      dmgUrl: 'https://mb.example.com/v1/app/update/MeetingBuddy-2.1.0.dmg',
      sha256: SHA,
      releaseNotes: 'Ideation notes',
      publishedAt: '2026-12-18T09:00:00Z',
    });
  });

  it('streams the build as octet-stream with Content-Length', async () => {
    const bytes = Buffer.from(Array.from({ length: 70_000 }, (_, i) => i % 256));
    writeFileSync(join(dir, 'MeetingBuddy-2.1.0.dmg'), bytes);
    const res = await h.app.request('/v1/app/update/MeetingBuddy-2.1.0.dmg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-length')).toBe(String(bytes.length));
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
  });

  it('serves .zip builds too, and 404s a missing build', async () => {
    writeFileSync(join(dir, 'MeetingBuddy-2.1.0.zip'), 'zip');
    expect((await h.app.request('/v1/app/update/MeetingBuddy-2.1.0.zip')).status).toBe(200);
    expect((await h.app.request('/v1/app/update/Nope-1.0.dmg')).status).toBe(404);
  });

  it.each([
    '..%2Fsecret.dmg',
    '%2e%2e%2fsecret.dmg',
    '..%5Csecret.dmg',
    '%2Fetc%2Fpasswd.dmg',
    'latest.json',
    'build.exe',
    '.hidden.dmg',
  ])('rejects %s with 400', async (name) => {
    const res = await h.app.request(`/v1/app/update/${name}`);
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain('top secret');
  });

  it('never serves a file outside the directory via a literal ../ path', async () => {
    const res = await h.app.request('/v1/app/update/../secret.dmg');
    expect([400, 404]).toContain(res.status);
    expect(await res.text()).not.toContain('top secret');
  });
});
