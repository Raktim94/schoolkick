import test from 'node:test';
import assert from 'node:assert/strict';
import { client, freshApp } from './helpers.ts';

test('ops log: owner records runs, overdue flags follow the last good run, history is append-only', async () => {
  const t = await freshApp();
  try {
    const o = client(t.app);
    await o.post('/api/v1/tenants', { institution: 'Ops School', name: 'Olly Owner', email: 'o@ops.test', password: 'long-enough-pass-1', timezone: 'Asia/Kolkata' });
    let r = await o.get('/api/v1/ops/runs');
    assert.equal(r.status, 200);
    assert.equal(r.data.backup.overdue, true, 'no backup yet means overdue');
    assert.equal((await o.post('/api/v1/ops/runs', { kind: 'backup', outcome: 'failed', note: 'disk full' })).status, 201);
    assert.equal((await o.get('/api/v1/ops/runs')).data.backup.overdue, true, 'a failed run does not count');
    assert.equal((await o.post('/api/v1/ops/runs', { kind: 'backup', outcome: 'ok', durationSeconds: 42 })).status, 201);
    assert.equal((await o.post('/api/v1/ops/runs', { kind: 'restore_drill', outcome: 'ok', durationSeconds: 300 })).status, 201);
    r = await o.get('/api/v1/ops/runs');
    assert.equal(r.data.backup.overdue, false);
    assert.equal(r.data.restoreDrill.overdue, false);
    assert.equal(r.data.runs.length, 3);
    assert.equal((await o.post('/api/v1/ops/runs', { kind: 'nonsense', outcome: 'ok' })).status, 400);
    await assert.rejects(t.db.query('update ops_runs set outcome = $1', ['ok']), /append-only|permission denied/i);
  } finally { await t.close(); }
});
