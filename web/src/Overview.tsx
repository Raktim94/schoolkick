import { useEffect, useState } from 'react';
import { useCountUp } from '@/hooks/use-count-up';
import { Register, SegBar, Trend, fmtDay } from './charts';
import type { Part } from './charts';
import { StaffBrief } from './Dashboard';
import { Link, navigate } from './router';
import { t, useLocale } from './i18n';
import { Empty, fmtTime, greeting, Loading, Meter, PageHead, Status, useApi } from './ui';

type Data = {
  range: { from: string; to: string; days: number };
  today: { expected: number; present: number; absent: number; late: number; excused: number; unmarked: number };
  series: { day: string; marked: number; attended: number }[];
  register: { days: string[]; rows: { classId: string; name: string; learners: number; cells: ({ marked: number; attended: number } | null)[] }[] };
  attention: { unmarkedClasses: { id: string; name: string; learners: number; marked: number }[]; corrections: { at: string; actor: string; learner: string; class: string; from: string; to: string; reason: string }[]; learnersWithoutGuardian: number };
};
const RANGES = [7, 14, 30];

type Setup = { steps: { id: string; done: boolean }[] };
const NEXT: Record<string, string> = { classes: 'Add your classes', teachers: 'Add teachers and give them their classes', students: 'Add students, their class and their parents', parents: 'Link the parents who are still missing', invite: 'Invite everyone' };
/** Shown until the first four setup steps are done; says what to do next and goes straight there. */
function SetupBanner({ data }: { data?: Setup | null }) {
  const core = data?.steps.filter((s) => s.id !== 'invite') ?? [], left = core.filter((s) => !s.done);
  if (!data || !left.length) return null;
  const done = data.steps.filter((s) => s.done).length;
  return (
    <section className="setup-banner" aria-labelledby="sb-h">
      <div><h2 id="sb-h">{t('Finish setting up your school')}</h2><p className="muted">{t('{done} of {n} steps done. Next:', { done, n: data.steps.length })}{' '}<b>{t(NEXT[left[0]!.id] ?? '')}</b></p></div>
      <Link className="btn" to="/setup">{done ? t('Continue setup') : t('Start setup')}</Link>
      <Meter value={done} max={data.steps.length} label={t('Setup progress')} />
    </section>
  );
}

export function Overview({ canAudit = false }: { canAudit?: boolean }) {
  useLocale();
  const [days, setDays] = useState(14);
  const { data, error, loading, reload } = useApi<Data>(`/insights/overview?days=${days}`);
  // Asked for up front: a banner that arrives after the dashboard pushes the whole page down under the reader's finger.
  const setup = useApi<Setup>('/setup/status');
  if (!data || (!setup.data && !setup.error)) return <><PageHead title="Overview" />{error ? <Status kind="error">{error}</Status> : <Loading />}</>;
  const td = data.today, marked = td.expected - td.unmarked, attended = td.present + td.late;
  const parts: Part[] = [
    { key: 'present', label: t('Present'), n: td.present, css: 'c-present' }, { key: 'absent', label: t('Absent'), n: td.absent, css: 'c-absent' },
    { key: 'late', label: t('Late'), n: td.late, css: 'c-late' }, { key: 'excused', label: t('Excused'), n: td.excused, css: 'c-excused', ink: 'dark' },
    { key: 'unmarked', label: t('Not marked yet'), n: td.unmarked, css: 'c-none', ink: 'dark' },
  ];
  const a = data.attention, nothing = !a.unmarkedClasses.length && !a.corrections.length && !a.learnersWithoutGuardian;
  const empty = td.expected === 0;
  void canAudit;

  return (
    <div className={loading ? 'dim' : ''}>
      <PageHead title={greeting()} sub={fmtDay(data.range.to, { weekday: 'long', month: 'long', day: 'numeric' })}>
        <div className="seg-ctl" role="group" aria-label={t('Date range')}>
          {RANGES.map((r) => <button key={r} aria-pressed={days === r} className={days === r ? 'on' : ''} onClick={() => setDays(r)}>{t(`${r} days`)}</button>)}
        </div>
        <button className="btn secondary" onClick={reload}>{t('Refresh')}</button>
      </PageHead>
      <SetupBanner data={setup.data} />

      {empty ? (
        <Empty title={t('Add your classes and students to get started')} hint={t('The setup guide takes you from an empty school to teachers taking attendance in five short steps, each one a spreadsheet.')}>
          <p><Link className="btn" to="/setup">{t('Set up your school')}</Link></p>
        </Empty>
      ) : (
        <div className="dash">
          <div className="dash-main">
            <section className="panel hero-panel" aria-labelledby="today-h">
              <h2 id="today-h">{t('Today')}</h2>
              <div className="hero-fig"><span className={marked ? 'big' : 'big none'}>{marked ? <CountPct value={Math.round((attended / marked) * 100)} /> : '0%'}</span><span className="muted">{marked ? t('present or late, {marked} of {expected} learners marked', { marked, expected: td.expected }) : t('No attendance recorded yet today')}</span></div>
              <SegBar parts={parts} total={td.expected} name="Today’s attendance" />
            </section>
            <section className="panel" aria-labelledby="trend-h"><h2 id="trend-h">{t('Attendance rate')}</h2><Trend series={data.series} /></section>
            <section className="panel" aria-labelledby="reg-h"><h2 id="reg-h">{t('Class register')}</h2>
              <Register days={data.register.days} rows={data.register.rows} today={data.range.to} onOpen={(id) => navigate(`/classes/${id}`)} /></section>
          </div>

          <aside className="dash-aside" aria-labelledby="attn-h">
            <section className="panel"><h2 id="attn-h">{t('Needs attention')}</h2>
              {nothing && <p className="muted">{t('Nothing needs attention right now.')}</p>}
              {a.unmarkedClasses.length > 0 && (<><h3>{t('Attendance not finished today')}</h3>
                <ul className="rows">{a.unmarkedClasses.map((c) => <li key={c.id}><Link to={`/classes/${c.id}`}><b>{c.name}</b><span className="muted">{t('{marked} of {learners} marked', { marked: c.marked, learners: c.learners })}</span></Link></li>)}</ul></>)}
              {a.corrections.length > 0 && (<><h3>{t('Corrections this week')}</h3>
                <ul className="rows">{a.corrections.map((c, i) => <li key={i}><div><b>{c.learner}</b> <span className="muted">{c.class}</span><br />{t('{from} changed to {to}', { from: c.from, to: c.to })}<br /><span className="muted">{c.actor}, {fmtTime(c.at)}. “{c.reason}”</span></div></li>)}</ul></>)}
              {a.learnersWithoutGuardian > 0 && (<><h3>{t('Records to complete')}</h3>
                <ul className="rows"><li><Link to="/people"><b>{t('{learnersWithoutGuardian} learner', { learnersWithoutGuardian: a.learnersWithoutGuardian })}{a.learnersWithoutGuardian === 1 ? '' : 's'}</b><span className="muted">{t('no guardian linked')}</span></Link></li></ul></>)}
            </section>
          </aside>
        </div>
      )}
      <StaffBrief role={canAudit ? 'owner' : 'registrar'} />
    </div>
  );
}

/** Rolls the headline percentage up from 0 on first view; shows the final number at once for reduced-motion users. */
function CountPct({ value }: { value: number }) {
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [target, setTarget] = useState(reduce ? value : 0);
  useEffect(() => { setTarget(value); }, [value]);
  const shown = useCountUp(target, 900);
  return <>{reduce ? value : shown}%</>;
}
