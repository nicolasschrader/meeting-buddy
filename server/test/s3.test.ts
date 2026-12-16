import { describe, expect, it } from 'vitest';
import { audioObjectKey, presignS3, uriEncode } from '../src/audio/s3.js';
import { harness, REPO_KINDS, S3_ENV, uid } from './harness.js';

describe('SigV4 presigner', () => {
  it('matches the AWS documented presigned-URL example', () => {
    // docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html — "An example".
    const url = presignS3(
      {
        endpoint: 'https://s3.amazonaws.com',
        region: 'us-east-1',
        bucket: 'examplebucket',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        forcePathStyle: false,
      },
      { method: 'GET', key: 'test.txt', expiresIn: 86400, now: new Date('2013-05-24T00:00:00Z') },
    );
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt' +
        '?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('builds path-style URLs for R2/MinIO and encodes keys per RFC 3986', () => {
    const url = new URL(
      presignS3(
        { endpoint: 'https://acct.r2.cloudflarestorage.com', region: 'auto', bucket: 'mb-audio', accessKeyId: 'k', secretAccessKey: 's', forcePathStyle: true },
        { method: 'PUT', key: 'audio/30d/org 1/a+b.m4a', expiresIn: 900, now: new Date('2026-12-16T10:00:00Z') },
      ),
    );
    expect(url.host).toBe('acct.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/mb-audio/audio/30d/org%201/a%2Bb.m4a');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('k/20261216/auto/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(uriEncode('a/b~c d', true)).toBe('a/b~c%20d');
    expect(uriEncode('a/b')).toBe('a%2Fb');
    expect(() => presignS3({ endpoint: 'https://x', region: 'r', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's', forcePathStyle: true }, { method: 'GET', key: 'k', expiresIn: 0 })).toThrow();
  });

  it('puts the retention in the key prefix for lifecycle rules', () => {
    expect(audioObjectKey({ retentionDays: 30, orgId: 'o', meetingId: 'm', fileId: 'f', ext: 'm4a' })).toBe('audio/30d/o/m/f.m4a');
  });
});

describe.each(REPO_KINDS)('audio routes [%s]', (kind) => {
  it('presigns uploads only for editors in audio-enabled folders, and downloads for readers', async () => {
    const h = await harness(kind, { env: S3_ENV });
    const ana = await h.user('Ana');
    const ben = await h.user('Ben');
    const org = await h.team(ana, [[ben, 'editor']]);
    const folder = uid('f');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'folder', id: folder, data: { name: 'Calls' } }]);
    await h.call('POST', `/v1/folders/${folder}/members`, { as: ana, org, body: { email: ben.email, role: 'viewer' } });
    const m = uid('m');
    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'meeting', id: m, baseVersion: null, data: { title: 'Call', visibility: 'shared', folderId: folder } }]);

    const off = await h.call('POST', '/v1/audio/presign-upload', { as: ana, org, body: { meetingId: m } });
    expect(off.status).toBe(403);
    expect(off.json.error).toBe('audio_sync_disabled_for_folder');
    expect((await h.call('GET', `/v1/audio/${m}/presign-download`, { as: ana, org })).json.error).toBe('no_audio');

    await h.push(ana, org, [{ mutationId: uid('mu'), type: 'folder', id: folder, data: { audioSyncEnabled: true } }]);
    const up = await h.call('POST', '/v1/audio/presign-upload', { as: ana, org, body: { meetingId: m } });
    expect(up.status).toBe(200);
    expect(up.json.method).toBe('PUT');
    expect(up.json.objectKey).toMatch(new RegExp(`^audio/30d/${org}/${m}/[0-9a-f-]{36}\\.m4a$`));
    expect(up.json.url).toContain('X-Amz-Expires=900');
    expect(up.json.meetingVersion).toBe(2);

    // Ben is a folder viewer: may download, may not upload.
    expect((await h.call('POST', '/v1/audio/presign-upload', { as: ben, org, body: { meetingId: m } })).status).toBe(403);
    const down = await h.call('GET', `/v1/audio/${m}/presign-download`, { as: ben, org });
    expect(down.status).toBe(200);
    expect(new URL(down.json.url).pathname).toBe(`/mb-audio/${up.json.objectKey}`);
    await h.close();
  });

  it('returns 501 when no bucket is configured', async () => {
    const h = await harness(kind);
    const ana = await h.user('Ana');
    const org = await h.team(ana);
    expect((await h.call('POST', '/v1/audio/presign-upload', { as: ana, org, body: { meetingId: 'x' } })).status).toBe(501);
    await h.close();
  });
});
