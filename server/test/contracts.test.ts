import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { harness, S3_ENV, type Harness } from './harness.js';

const example = (name: string) => JSON.parse(readFileSync(new URL(`../../docs/contracts/examples/${name}`, import.meta.url), 'utf8'));
const at = (value: unknown, path: string) => path.split('.').reduce<any>((v, key) => v?.[key], value);
const jsonType = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

/**
 * What installed apps read without asking, by type. Written out here on purpose, not taken from the list it guards:
 * an installed app stays as it is. Add what a newly shipped app needs; never take a line away.
 */
const INSTALLED = {
  always: {
    app: 'string', version: 'string', mode: 'string',
    'features.teamFolders': 'boolean', 'features.googleCalendar': 'boolean', 'features.recordingLeases': 'boolean',
    'features.audioStorage': 'boolean', 'features.agentApi': 'boolean',
    'auth.pkce': 'boolean', 'auth.providers': 'array',
  },
  withLiveChat: {
    'liveChat.apiVersion': 'number', 'liveChat.timing.heartbeatMs': 'number', 'liveChat.timing.disconnectGraceMs': 'number',
    'liveChat.limits.maxTextLength': 'number', 'liveChat.limits.maxFileBytes': 'number',
    'liveChat.limits.maxFilesPerMessage': 'number', 'liveChat.limits.maxTitleLength': 'number',
  },
};

/** docs/contracts/server-info.md. The iPhone reads the same two files in ServerContractTests.swift. */
describe('contract: GET /v1/server/info', () => {
  const required: { always: string[]; withLiveChat: string[] } = example('server-info.required.json');
  let h: Harness;
  afterEach(() => h?.close());

  const everythingOn = { ...S3_ENV, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's', APPLE_CLIENT_ID: 'a', APPLE_CLIENT_SECRET: 's', MB_LIVE_CHAT: 'true', MB_CHAT_KEYS: `k1:${randomBytes(32).toString('base64')}` };

  it('answers what the example file shows, field by field', async () => {
    h = await harness('postgres', { env: everythingOn });
    const r = await h.call('GET', '/v1/server/info');
    expect(r.status).toBe(200);
    expect(r.json).toEqual(example('server-info.json'));
  });

  it.each([
    ['with everything on', everythingOn, true],
    ['with nothing set up', {}, false],
  ])('has every field that shipped apps need, %s', async (_name, env, liveChat) => {
    h = await harness('postgres', { env });
    const { json } = await h.call('GET', '/v1/server/info');
    const types = (source: unknown, paths: string[]) => Object.fromEntries(paths.map((p) => [p, jsonType(at(source, p))]));
    const paths = [...required.always, ...(liveChat ? required.withLiveChat : [])];
    const installed = { ...INSTALLED.always, ...(liveChat ? INSTALLED.withLiveChat : {}) };
    expect(paths, 'the list got shorter').toEqual(expect.arrayContaining(Object.keys(installed)));
    const needed = types(example('server-info.json'), paths);
    expect(Object.values(needed), 'the example lost a field of the list').not.toContain('undefined');
    expect(types(json, paths)).toEqual(needed);
    expect(types(json, Object.keys(installed)), 'installed apps refuse this answer').toEqual(installed);
    // Off is null, never a part of it: an app from before 9c660c65 refuses the whole answer otherwise.
    if (!liveChat) expect(json.liveChat).toBeNull();
  });
});
