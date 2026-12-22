import type { Kernel } from '../kernel.ts';

/**
 * Machine-readable, tenant-scoped export. Row-level security restricts every query to the caller's institution.
 * Every table that carries an institution id is included, so a new feature cannot be left out by accident; only the sign-in
 * tables below are skipped, and secret columns are removed. Schema is documented in docs/wiki/10-security-privacy-operations.md.
 */
export const EXPORT_SCHEMA_VERSION = 1;
/** Credentials and one-time tokens: of no use in a copy of the school's records, and dangerous in one. `users` is added separately. */
export const EXPORT_SKIP = ['sessions', 'sso_tokens', 'push_subscriptions', 'qr_keys', 'qr_nonces', 'users'];
export const EXPORT_REDACT: Record<string, string[]> = { api_keys: ['secret_hash'], webhook_endpoints: ['secret'], enquiry_form_settings: ['public_token'] };

export function exportModule(k: Kernel) {
  k.secure('get', '/export', ['owner'], 'Download every record of this institution as JSON (owner only, audited)', async ({ q, p, audit, c }) => {
    const tables = (await q.query(
      `select table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'tenant_id' and table_name <> all($1) order by 1`, [EXPORT_SKIP])).rows.map((r) => r.t as string);
    const data: Record<string, unknown[]> = {};
    for (const t of tables) {
      const rows = (await q.query(`select * from "${t}" where tenant_id = $1`, [p.tenantId])).rows;
      for (const col of EXPORT_REDACT[t] ?? []) for (const r of rows) delete r[col];
      data[t] = rows;
    }
    data.users = (await q.query('select id, email, name, roles, active, created_at from users')).rows;
    const tenant = (await q.query('select id, name, timezone, country, currency, created_at from tenants where id = $1', [p.tenantId])).rows[0];
    const counts = Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, rows.length]));
    await audit('export.download', 'tenant', p.tenantId, { counts });
    c.header('Content-Disposition', `attachment; filename="schoolkick-export-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json({ schemaVersion: EXPORT_SCHEMA_VERSION, exportedAt: new Date().toISOString(), tenant, counts, data });
  });
}
