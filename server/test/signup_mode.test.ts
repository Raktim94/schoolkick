import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';
import { client, freshApp } from './helpers.ts';

const PW = 'correct horse battery';
const body = (n: string) => ({ institution: `School ${n}`, name: 'Owner Person', email: `o@${n}.test`, password: PW });
let env: Awaited<ReturnType<typeof freshApp>>;
before(async () => { env = await freshApp(); });
after(async () => { await env.close(); });

describe('who may create a school', () => {
  it('a new school is in US dollars unless it says otherwise', async () => {
    const db2 = await freshApp();
    try {
      const app = buildApp(db2.db, { signup: 'first' });
      assert.equal((await client(app).post('/api/v1/tenants', body('usd'))).status, 201);
      assert.equal((await db2.db.query('select currency from tenants')).rows[0].currency, 'USD');
    } finally { await db2.close(); }
  });

  it('first (the default for installs): only the very first school, then strangers are refused', async () => {
    const app = buildApp(env.db, { signup: 'first' });
    const stranger = client(app);
    assert.deepEqual((await stranger.get('/api/v1/auth/signup')).data, { open: true });
    assert.equal((await stranger.post('/api/v1/tenants', body('one'))).status, 201);
    const outsider = client(app);
    assert.deepEqual((await outsider.get('/api/v1/auth/signup')).data, { open: false });
    const r = await outsider.post('/api/v1/tenants', body('two'));
    assert.equal(r.status, 403);
    assert.equal(r.data.error.code, 'signup_disabled');
    assert.equal((await env.db.query(`select count(*)::int n from tenants where name = 'School two'`)).rows[0].n, 0);
  });

  it('first: two simultaneous first sign-ups create one school', async () => {
    const db2 = await freshApp();
    try {
      const app = buildApp(db2.db, { signup: 'first' });
      const rs = await Promise.all([client(app).post('/api/v1/tenants', body('a')), client(app).post('/api/v1/tenants', body('b'))]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [201, 403]);
      assert.equal((await db2.db.query('select count(*)::int n from tenants')).rows[0].n, 1);
    } finally { await db2.close(); }
  });

  it('closed: nobody, even on an empty install', async () => {
    const db2 = await freshApp();
    try {
      const app = buildApp(db2.db, { signup: 'closed' });
      assert.deepEqual((await client(app).get('/api/v1/auth/signup')).data, { open: false });
      assert.equal((await client(app).post('/api/v1/tenants', body('c'))).status, 403);
    } finally { await db2.close(); }
  });

  it('open (public demo only): anyone, repeatedly', async () => {
    const app = buildApp(env.db, { signup: 'open' });
    assert.deepEqual((await client(app).get('/api/v1/auth/signup')).data, { open: true });
    assert.equal((await client(app).post('/api/v1/tenants', body('d'))).status, 201);
    assert.equal((await client(app).post('/api/v1/tenants', body('e'))).status, 201);
  });
});
