import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { limiter } from '../src/auth.ts';
import { freshApp } from './helpers.ts';

describe('shared rate limits', () => {
  let env: Awaited<ReturnType<typeof freshApp>>;
  before(async () => { env = await freshApp(); });
  after(async () => { await env.close(); });

  it('counts in the database, so a second process (or a restart) sees the same hits', async () => {
    const a = limiter(env.db, 't', 3, 60_000), b = limiter(env.db, 't', 3, 60_000);   // two limiter objects stand in for two server processes
    assert.equal(await a('x'), true); assert.equal(await b('x'), true); assert.equal(await a('x'), true);
    assert.equal(await b('x'), false, 'the fourth hit is refused whichever process sees it');
    assert.equal(await a('y'), true, 'other keys are separate');
    assert.equal(await limiter(env.db, 'other', 3, 60_000)('x'), true, 'other limiters are separate');
    const stored = (await env.db.query('select key from rate_limits')).rows.map((r) => r.key as string);
    assert.ok(stored.every((k) => /^[0-9a-f]{64}$/.test(k)), 'keys are hashed, not stored as emails or addresses');
  });

  it('starts a new window once the old one ends', async () => {
    const l = limiter(env.db, 'w', 1, 60_000);
    assert.equal(await l('z'), true); assert.equal(await l('z'), false);
    await env.db.query(`update rate_limits set reset_at = now() - interval '1 second'`);
    assert.equal(await l('z'), true);
  });
});
