import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('overwrites keep a trace of what they replaced', () => {
  it('changing the school UPI id records the previous one, so a redirected payment can be traced', async () => {
    const o = client(env.app);
    await o.post('/api/v1/tenants', { institution: 'Overwrite School', name: 'Owner Person', email: 'o@ow.test', password: PW, timezone: 'Asia/Kolkata' });
    assert.equal((await o.put('/api/v1/fees/settings', { upiId: 'school@okbank', upiName: 'Overwrite School' })).status, 200);
    assert.equal((await o.put('/api/v1/fees/settings', { upiId: 'other@okbank', upiName: 'Overwrite School' })).status, 200);
    const rows = (await env.db.query(`select meta from audit_events where action = 'settings.upi' order by id`)).rows.map((r) => r.meta);
    assert.equal(rows[0].from.upiId, null, 'the first time there was nothing before');
    assert.equal(rows[1].upiId, 'other@okbank'); assert.equal(rows[1].from.upiId, 'school@okbank', 'the second entry names the id it replaced');
  });
});
