import { ApiError, mustExist } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { uuid } from '../validate.ts';
import { APAAR_PURPOSE } from './india.ts';

/** The columns a history entry keeps, per kind of profile. Only these are ever written back by a restore. */
const PROFILES = {
  learner: { table: 'learner_profiles', key: 'learner_id', cols: ['dob', 'gender', 'address', 'previous_school', 'medical_alert', 'pen', 'apaar_id'], access: ['owner', 'registrar'] },
  staff: { table: 'staff_profiles', key: 'user_id', cols: ['employee_no', 'designation', 'department', 'phone', 'joined_on'], access: ['owner', 'registrar'] },
} as const;
export type ProfileKind = keyof typeof PROFILES;

const current = async (x: Ctx, kind: ProfileKind, id: string): Promise<Record<string, unknown>> => {
  const p = PROFILES[kind];
  const row = (await x.q.query(`select to_jsonb(t) as row from ${p.table} t where ${p.key} = $1 and tenant_id = $2`, [id, x.p.tenantId])).rows[0]?.row ?? {};
  return Object.fromEntries(p.cols.map((c) => [c, row[c] ?? null]));
};

/** Call before changing a profile: it returns a function that stores the old values, but only if something really changed. */
export async function keepHistory(x: Ctx, kind: ProfileKind, id: string) {
  const before = await current(x, kind, id);
  return async () => {
    if (JSON.stringify(before) === JSON.stringify(await current(x, kind, id))) return;
    await x.q.query('insert into profile_history (tenant_id, subject_kind, subject_id, previous, changed_by) values ($1,$2,$3,$4,$5)', [x.p.tenantId, kind, id, before, x.p.userId]);
  };
}

export function historyModule(k: Kernel) {
  for (const kind of ['learner', 'staff'] as const) {
    const base = kind === 'learner' ? '/learners' : '/staff', p = PROFILES[kind];
    k.secure('get', `${base}/:id/profile/history`, [...p.access], `Earlier values of a ${kind} profile`, async (x) => {
      const id = uuid(x.param('id'), 'id');
      await mustExist(x, kind === 'learner' ? 'learners' : 'users', id, kind === 'learner' ? 'Learner' : 'Staff member');
      const entries = (await x.q.query(
        `select h.id::int as id, h.previous, h.changed_at as "changedAt", u.name as "changedBy" from profile_history h join users u on u.id = h.changed_by
          where h.tenant_id = $1 and h.subject_kind = $2 and h.subject_id = $3 order by h.id desc limit 100`, [x.p.tenantId, kind, id])).rows;
      await x.audit(`${kind}.profile.history.view`, kind, id);
      return { entries };
    });
    k.secure('post', `${base}/:id/profile/history/:entry/restore`, [...p.access], `Put an earlier ${kind} profile back (the current values go into the history first)`, async (x) => {
      const id = uuid(x.param('id'), 'id');
      const e = (await x.q.query('select previous from profile_history where id::text = $1 and tenant_id = $2 and subject_kind = $3 and subject_id = $4', [x.param('entry'), x.p.tenantId, kind, id])).rows[0];
      if (!e) throw new ApiError(404, 'not_found', 'No such history entry');
      const save = await keepHistory(x, kind, id);
      // Putting an old profile back must not bring back an APAAR ID whose consent has since been refused or withdrawn.
      const previous = { ...e.previous };
      if (kind === 'learner' && previous.apaar_id && (await x.q.query(`select granted from consents where learner_id = $1 and purpose = $2 order by id desc limit 1`, [id, APAAR_PURPOSE])).rows[0]?.granted === false) previous.apaar_id = null;
      // Column names come from the fixed list above, never from the stored JSON.
      await x.q.query(`update ${p.table} set ${p.cols.map((c) => `${c} = r.${c}`).join(', ')}, updated_at = now() from jsonb_populate_record(null::${p.table}, $3::jsonb) r where ${p.table}.${p.key} = $1 and ${p.table}.tenant_id = $2`,
        [id, x.p.tenantId, JSON.stringify(previous)]);
      await save();
      await x.audit(`${kind}.profile.restore`, kind, id, { entry: Number(x.param('entry')) });
      return { ok: true };
    });
  }
}

/**
 * Two people editing one record: a screen sends back the `updatedAt` it loaded (null if there was no record yet), and a save made on top of
 * someone else's newer one is refused instead of silently replacing it. Callers that send nothing (the API, imports) are not checked.
 */
export async function refuseStale(x: Ctx, table: 'learner_profiles' | 'staff_profiles', key: 'learner_id' | 'user_id', id: string, expected: unknown) {
  if (expected === undefined) return;
  // Two first saves have no row to lock, so the lock is on the record's id.
  await x.q.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`${table}:${id}`]);
  const now = (await x.q.query(`select updated_at::text as at from ${table} where ${key} = $1 and tenant_id = $2`, [id, x.p.tenantId])).rows[0]?.at ?? null;
  if (now !== expected) throw new ApiError(409, 'stale', 'Someone else saved this while you were editing. Reload the page to see their changes, then make yours again.');
}
