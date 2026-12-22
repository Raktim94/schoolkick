import { useState } from 'react';
import { ConsentRequests } from './LearnerConsents';
import { StatusMark, STATUS, fmtDay } from './charts';
import type { Status as St } from './charts';
import { t } from './i18n';
import { Empty, greeting, Loading, PageHead, Status, useApi } from './ui';
import { Worklist } from './Worklist';

type Learner = { id: string; name: string; today: { class: string; status: St; corrected: boolean }[]; recent: { day: string; status: St }[] };
const KEY = 'schoolkick:child';

/** Parent home: pick a child, see what needs you today for them, then today's attendance. */
export function Guardian() {
  const { data, loading, error } = useApi<{ day: string; learners: Learner[] }>('/guardian/learners');
  const [pick, setPick] = useState(() => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } });
  if (loading && !data) return <Loading />;
  if (error && !data) return <Status kind="error">{error}</Status>;
  if (!data?.learners.length) return <Empty title={t('No learners are linked to your account yet')} hint={t('Ask the school office to link your email address to your child’s record.')} />;
  const kid = data.learners.find((l) => l.id === pick) ?? data.learners[0]!;
  const choose = (id: string) => { setPick(id); try { localStorage.setItem(KEY, id); } catch { /* ignore */ } };
  return (
    <>
      <PageHead title={greeting()} sub={fmtDay(data.day, { weekday: 'long', month: 'long', day: 'numeric' })} />
      <ConsentRequests />
      {data.learners.length > 1 && (
        <div className="child-switch" role="group" aria-label={t('Child')}>
          {data.learners.map((l) => <button key={l.id} type="button" className={`chip${l.id === kid.id ? ' on' : ''}`} aria-pressed={l.id === kid.id} onClick={() => choose(l.id)}>{l.name}</button>)}
        </div>)}
      <Worklist role="guardian" learnerId={kid.id} />
      <section className="panel" aria-labelledby={`k-${kid.id}`}>
        <h2 id={`k-${kid.id}`}>{kid.name}</h2>
        {kid.today.length === 0 ? <p className="muted">{t('The school has not recorded attendance for today yet.')}</p> : (
          <ul className="rows plain-rows">{kid.today.map((x) => <li key={x.class}><span>{x.class}</span><StatusMark status={x.status} corrected={x.corrected} /></li>)}</ul>
        )}
        {kid.recent.length > 0 && (
          <>
            <h3>{t('Last two weeks')}</h3>
            <ul className="strip" aria-label={t('Attendance for {name}, last two weeks', { name: kid.name })}>
              {kid.recent.map((r) => <li key={r.day} className={`mark ${r.status}`} title={`${fmtDay(r.day, { weekday: 'long', month: 'long', day: 'numeric' })}: ${STATUS[r.status].label}`}><small>{fmtDay(r.day, { weekday: 'narrow' })}</small><i aria-hidden="true">{STATUS[r.status].glyph}</i><span className="sr">{fmtDay(r.day)}: {STATUS[r.status].label}</span></li>)}
            </ul>
            <p className="muted small-print">{t('✓ present   ○ absent   L late   E excused. Days with no mark are not shown.')}</p>
          </>
        )}
      </section>
    </>
  );
}
