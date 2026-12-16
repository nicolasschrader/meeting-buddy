import { describe, expect, it } from 'vitest';
import { harness, REPO_KINDS, uid } from './harness.js';

describe.each(REPO_KINDS)('smoke [%s]', (kind) => {
  it('creates an org, pushes a meeting and pulls it back', async () => {
    const h = await harness(kind);
    const a = await h.user('Ana');
    const org = await h.team(a);
    const id = uid('m');
    const [r] = await h.push(a, org, [{ mutationId: uid('mu'), type: 'meeting', id, baseVersion: null, data: { title: 'Kickoff' } }]);
    expect(r.status).toBe('ok');
    const pull = await h.call('GET', '/v1/sync/pull?cursor=0', { as: a, org });
    expect(pull.status).toBe(200);
    expect(pull.json.changes.map((c: any) => c.id)).toEqual([id]);
    await h.close();
  });
});
