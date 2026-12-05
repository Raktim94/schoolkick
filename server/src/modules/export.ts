import type { Kernel } from '../kernel.ts';

/**
 * Machine-readable, tenant-scoped export. Row-level security restricts every query to the caller's institution.
 * Password hashes, sessions and server secrets are never exported. Schema is documented in docs/wiki/10-security-privacy-operations.md.
 */
export const EXPORT_SCHEMA_VERSION = 1;
export const EXPORT_TABLES = [
  'learners', 'classes', 'class_teachers', 'enrollments', 'guardianship_grants', 'guardianship_history', 'emergency_contacts', 'attendance_events',
  'invoices', 'invoice_voids', 'payments', 'payment_events', 'receipts', 'refund_requests', 'refund_decisions', 'refunds',
  'periods', 'rooms', 'timetable_slots', 'substitutions', 'session_attendance', 'admission_programs', 'admission_requirements', 'applications', 'application_events', 'application_documents', 'exams', 'exam_registrations', 'exam_decisions', 'audit_events',
] as const;

export function exportModule(k: Kernel) {
  k.secure('get', '/export', ['owner'], 'Download every record of this institution as JSON (owner only, audited)', async ({ q, p, audit, c }) => {
    const data: Record<string, unknown[]> = {};
    for (const t of EXPORT_TABLES) data[t] = (await q.query(`select * from ${t}`)).rows;
    data.users = (await q.query('select id, email, name, roles, active, created_at from users')).rows;
    const tenant = (await q.query('select id, name, timezone, country, currency, created_at from tenants where id = $1', [p.tenantId])).rows[0];
    const counts = Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, rows.length]));
    await audit('export.download', 'tenant', p.tenantId, { counts });
    c.header('Content-Disposition', `attachment; filename="schoolkick-export-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json({ schemaVersion: EXPORT_SCHEMA_VERSION, exportedAt: new Date().toISOString(), tenant, counts, data });
  });
}
