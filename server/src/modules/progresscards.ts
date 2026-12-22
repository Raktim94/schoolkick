import { ApiError } from '../kernel.ts';
import type { Ctx, Kernel } from '../kernel.ts';
import { bad, str, uuid } from '../validate.ts';

/**
 * Competency-based progress card (issue #78). The shape follows the PARAKH Holistic Progress Card (middle stage card, parakh.ncert.gov.in/hpc):
 * about the child, then per curricular area the goals, competencies and activity, three abilities rated at three levels, and self, peer and teacher
 * feedback. It is a school's own card in that shape, not an NCERT or board certified document, and boards may require a different format.
 */
export const STAGES = ['foundational', 'preparatory', 'middle', 'secondary'] as const;
export const ABILITIES = ['awareness', 'sensitivity', 'creativity'] as const;
export const LEVELS = ['beginner', 'proficient', 'advanced'] as const;
const EDIT = ['owner', 'registrar', 'teacher'] as const;

const opt = (v: unknown, f: string, max = 600) => (v === undefined || v === null || String(v).trim() === '' ? '' : str(v, f, 1, max));
function content(b: any) {
  if (!Array.isArray(b.areas) || b.areas.length > 15) throw bad('areas must be a list of at most 15 curricular areas');
  return {
    aboutMe: opt(b.aboutMe, 'aboutMe'), ambition: opt(b.ambition, 'ambition'), parentNote: opt(b.parentNote, 'parentNote'),
    areas: b.areas.map((a: any, i: number) => {
      const levels: Record<string, string> = {};
      for (const ab of ABILITIES) { const v = a?.levels?.[ab] ?? ''; if (v && !LEVELS.includes(v)) throw bad(`Area ${i + 1}: ${ab} must be ${LEVELS.join(', ')} or empty`); levels[ab] = v; }
      return { area: str(a?.area, `area ${i + 1} name`, 1, 80), goals: opt(a.goals, 'goals'), competencies: opt(a.competencies, 'competencies'), activity: opt(a.activity, 'activity'), levels,
        self: opt(a.self, 'self'), peer: opt(a.peer, 'peer'), strengths: opt(a.strengths, 'strengths'), barriers: opt(a.barriers, 'barriers'), help: opt(a.help, 'help') };
    }),
  };
}

const SELECT = `select g.id, g.learner_id as "learnerId", l.name as learner, l.external_id as "studentId", g.period, g.stage, g.content, g.published_at as "publishedAt", g.updated_at as "updatedAt", u.name as "updatedBy"
  from progress_cards g join learners l on l.id = g.learner_id join users u on u.id = g.updated_by`;

export function progressCardsModule(k: Kernel) {
  /** Staff see every learner; a teacher only learners in a class they are assigned to. */
  const mine = async (x: Ctx, learnerId: string) => {
    const ok = await x.q.query(`select 1 from learners l where l.id = $1 and l.tenant_id = $2 and (not l.archived or l.left_on is not null) and ($3 or exists (select 1 from enrollments e join class_teachers ct on ct.class_id = e.class_id where e.learner_id = l.id and ct.user_id = $4))`,
      [learnerId, x.p.tenantId, x.staff, x.p.userId]);
    if (!ok.rowCount) throw new ApiError(404, 'not_found', 'Learner not found, or not in a class you teach');
  };
  const one = async (x: Ctx, id: string) => {
    const g = (await x.q.query(`${SELECT} where g.id = $1 and g.tenant_id = $2`, [uuid(id, 'id'), x.p.tenantId])).rows[0];
    if (!g) throw new ApiError(404, 'not_found', 'Progress card not found');
    return g;
  };

  k.secure('get', '/learners/:id/progress-cards', [...EDIT], 'Progress cards of one student', async (x) => {
    const id = uuid(x.param('id'), 'id'); await mine(x, id);
    return { cards: (await x.q.query(`${SELECT} where g.learner_id = $1 and g.tenant_id = $2 order by g.updated_at desc`, [id, x.p.tenantId])).rows };
  });
  k.secure('put', '/learners/:id/progress-cards', [...EDIT], 'Save the card for one period (a published card must be reopened first)', async (x) => {
    const id = uuid(x.param('id'), 'id'), b = await x.body(); await mine(x, id);
    if (!STAGES.includes(b.stage as never)) throw bad(`stage must be one of ${STAGES.join(', ')}`);
    const period = str(b.period, 'period', 1, 60), body = content(b);
    // Saving over an existing card must name the version it was edited from, so one person cannot silently wipe another's work.
    const old = (await x.q.query('select updated_at as at, published_at from progress_cards where tenant_id = $1 and learner_id = $2 and period = $3 for update', [x.p.tenantId, id, period])).rows[0];
    if (old && !old.published_at && b.updatedAt !== old.at.toISOString())
      throw new ApiError(409, 'changed', b.updatedAt ? 'Someone else saved this card while you were editing. Reload it, then add your changes again.' : 'A card for this period already exists. Choose it from the list to change it.');
    const r = await x.q.query(`insert into progress_cards (tenant_id, learner_id, period, stage, content, updated_by) values ($1,$2,$3,$4,$5,$6)
      on conflict (tenant_id, learner_id, period) do update set stage = $4, content = $5, updated_by = $6, updated_at = now() where progress_cards.published_at is null returning id`,
      [x.p.tenantId, id, period, b.stage, JSON.stringify(body), x.p.userId]);
    if (!r.rowCount) throw new ApiError(409, 'published', 'This card is already with the family. Reopen it before changing it.');
    await x.audit('progress_card.save', 'progress_card', r.rows[0].id, { period });
    return { id: r.rows[0].id };
  });
  k.secure('get', '/progress-cards/:id', ['owner', 'registrar', 'teacher', 'guardian'], 'One progress card (families: published cards of their own children)', async (x) => {
    const g = await one(x, x.param('id'));
    if (x.staff || x.p.roles.includes('teacher')) { try { await mine(x, g.learnerId); return g; } catch (e) { if (!x.p.roles.includes('guardian')) throw e; } }
    if (!g.publishedAt || !(await x.q.query('select 1 from guardianships where user_id = $1 and learner_id = $2', [x.p.userId, g.learnerId])).rowCount) throw new ApiError(404, 'not_found', 'Progress card not found');
    return g;
  });
  for (const [action, value, summary] of [['publish', 'now()', 'Share a card with the family'], ['reopen', 'null', 'Take a card back from the family to change it']] as const) {
    k.secure('post', `/progress-cards/:id/${action}`, ['owner', 'registrar'], summary, async (x) => {
      const g = await one(x, x.param('id'));
      await x.q.query(`update progress_cards set published_at = ${value}, updated_by = $2, updated_at = now() where id = $1`, [g.id, x.p.userId]);
      await x.audit(`progress_card.${action}`, 'progress_card', g.id);
      return { ok: true };
    });
  }
  k.secure('get', '/guardian/progress-cards', ['guardian'], 'Published progress cards of my children', async ({ q, p }) => ({
    cards: (await q.query(`${SELECT} where g.tenant_id = $1 and g.published_at is not null and exists (select 1 from guardianships s where s.learner_id = g.learner_id and s.user_id = $2) order by g.published_at desc`, [p.tenantId, p.userId])).rows,
  }));
}
