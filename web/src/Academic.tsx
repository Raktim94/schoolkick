import { t } from './i18n';
import { confirmDialog } from './dialogs';
import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

type Term = { id: string; name: string; startsOn: string; endsOn: string };
type Holiday = { id: string; day: string; name: string };
type Year = { id: string; name: string; startsOn: string; endsOn: string; status: 'planned' | 'active' | 'archived'; current: boolean; terms: Term[]; holidays: Holiday[] };
type Cls = { id: string; name: string; yearId: string | null; learners: number };
type Plan = { classes: { fromClassId: string; fromName: string; toName: string | null; learners: { promote: number; retain: number; graduate: number } }[]; totals: { promote: number; retain: number; graduate: number; skipped: number }; problems: string[]; canCommit: boolean };

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
const STATUS_TEXT = { planned: 'Planned', active: 'Active', archived: 'Archived (read-only)' } as const;

/** Academic years, terms, holidays and the rollover wizard. Owners activate/archive and commit; registrars plan. */
export function AcademicYears({ canDecide }: { canDecide: boolean }) {
  const years = useApi<{ today: string; years: Year[] }>('/academic/years');
  const classes = useApi<{ classes: Cls[] }>('/classes');
  const act = useAction();
  const [wizard, setWizard] = useState(false);
  const submit = (path: string, fields: string[], done: string) => (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', path, Object.fromEntries(fields.map((n) => [n, val(e, n)]))); f.reset(); years.reload(); return done; });
  };
  const drop = async (path: string, ask: string) => { if (await confirmDialog(ask, 'Remove', true)) act.run(async () => { await api('POST', `/academic/${path}/delete`); years.reload(); return t('Removed.'); }); };
  const setStatus = (id: string, status: 'active' | 'archived') => act.run(async () => { await api('POST', `/academic/years/${id}/status`, { status }); years.reload(); return status === 'active' ? t('Year activated.') : t('Year archived.'); });
  return (
    <>
      <PageHead title="Academic years" sub="Years, terms and holidays. Archived years are read-only; roll classes forward when a year ends.">
        <button className="btn secondary" onClick={() => setWizard((w) => !w)} aria-expanded={wizard}>{wizard ? t('Close rollover') : t('Roll over to next year')}</button>
      </PageHead>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <form className="row" onSubmit={submit('/academic/years', ['name', 'startsOn', 'endsOn'], 'Year planned.')}>
        <label>{t('Year name')}<input name="name" required maxLength={60} placeholder="2027-28" /></label>
        <label>{t('Starts')}<input name="startsOn" type="date" required /></label>
        <label>{t('Ends')}<input name="endsOn" type="date" required /></label>
        <button className="btn" disabled={act.busy}>{t('Plan year')}</button>
      </form>
      {wizard && <Rollover years={years.data?.years ?? []} classes={classes.data?.classes ?? []} canCommit={canDecide} onDone={() => { years.reload(); classes.reload(); }} />}
      {years.loading ? <Loading /> : years.error && !years.data ? <Status kind="error">{years.error}</Status> : !years.data?.years.length ? <Empty title={t('No academic year yet')} hint={t('Plan your first year above, then add its terms.')} /> : (
        <ul className="cards wide">
          {years.data.years.map((y) => (
            <li key={y.id} className="card static">
              <b>{y.name}</b>
              <span className="muted">{t('{startsOn} to {endsOn}.', { startsOn: y.startsOn, endsOn: y.endsOn })}{' '}<b>{STATUS_TEXT[y.status]}</b>{y.current ? t(' (in session today)') : ''}</span>
              {y.terms.length > 0 && <table className="table"><caption>{t('Terms')}</caption><thead><tr><th>{t('Term')}</th><th>{t('From')}</th><th>{t('To')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead><tbody>{y.terms.map((tm) => <tr key={tm.id}><td>{tm.name}</td><td className="nw">{tm.startsOn}</td><td className="nw">{tm.endsOn}</td><td>{y.status !== 'archived' && <button className="link" aria-label={t('Remove {name}', { name: tm.name })} onClick={() => drop(`terms/${tm.id}`, `Remove ${tm.name}?`)}>{t('Remove')}</button>}</td></tr>)}</tbody></table>}
              {y.holidays.length > 0 && <table className="table"><caption>{t('Holidays')}</caption><thead><tr><th>{t('Day')}</th><th>{t('Name')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead><tbody>{y.holidays.map((h) => <tr key={h.id}><td className="nw">{h.day}</td><td>{h.name}</td><td>{y.status !== 'archived' && <button className="link" aria-label={t('Remove {name}', { name: h.name })} onClick={() => drop(`holidays/${h.id}`, `Remove ${h.name}?`)}>{t('Remove')}</button>}</td></tr>)}</tbody></table>}
              {y.status !== 'archived' && <>
                <form className="row" onSubmit={submit(`/academic/years/${y.id}/terms`, ['name', 'startsOn', 'endsOn'], 'Term added.')}>
                  <label>{t('Term')}<input name="name" required maxLength={60} placeholder={t('Term 1')} /></label>
                  <label>{t('From')}<input name="startsOn" type="date" required min={y.startsOn} max={y.endsOn} /></label>
                  <label>{t('To')}<input name="endsOn" type="date" required min={y.startsOn} max={y.endsOn} /></label>
                  <button className="btn secondary">{t('Add term')}</button>
                </form>
                <form className="row" onSubmit={submit(`/academic/years/${y.id}/holidays`, ['day', 'name'], 'Holiday added.')}>
                  <label>{t('Holiday')}<input name="name" required maxLength={120} placeholder={t('Diwali')} /></label>
                  <label>{t('Day')}<input name="day" type="date" required min={y.startsOn} max={y.endsOn} /></label>
                  <button className="btn secondary">{t('Add holiday')}</button>
                </form>
              </>}
              {canDecide && y.status === 'planned' && <button className="btn secondary" disabled={act.busy} onClick={() => setStatus(y.id, 'active')}>{t('Make this the active year')}</button>}
              {canDecide && y.status === 'active' && <button className="btn secondary" disabled={act.busy} onClick={async () => { if (await confirmDialog(`Archive ${y.name}? It becomes read-only and cannot be reopened.`, 'Archive year', true)) setStatus(y.id, 'archived'); }}>{t('Archive year')}</button>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Three steps: choose years, map each class (or mark graduating), preview, then commit. Preview changes nothing. */
function Rollover({ years, classes, canCommit, onDone }: { years: Year[]; classes: Cls[]; canCommit: boolean; onDone: () => void }) {
  const open = years.filter((y) => y.status !== 'archived');
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [map, setMap] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<Plan | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const act = useAction();
  const fromClasses = useMemo(() => classes.filter((c) => c.yearId === from), [classes, from]);
  const toClasses = useMemo(() => classes.filter((c) => c.yearId === to), [classes, to]);
  const payload = () => ({ fromYearId: from, toYearId: to, mappings: fromClasses.filter((c) => map[c.id]).map((c) => ({ fromClassId: c.id, toClassId: map[c.id] === '__grad' ? null : map[c.id] })), idempotencyKey: key });
  const preview = () => act.run(async () => { setPlan(await api<Plan>('POST', '/academic/rollover/preview', payload())); });
  const commit = () => act.run(async () => { await api('POST', '/academic/rollover/commit', payload()); setPlan(null); onDone(); return t('Rollover done. Now archive the old year and make the new one active.'); });
  const fill = (yearId: string, body: object) => act.run(async () => { await api('POST', `/academic/years/${yearId}/classes`, body); setPlan(null); onDone(); return t('Classes added.'); });
  const loose = classes.filter((c) => !c.yearId).length;
  const toName = years.find((y) => y.id === to)?.name ?? '';
  return (
    <section className="card static" aria-labelledby="ro-h">
      <h2 id="ro-h">{t('Rollover wizard')}</h2>
      <ol className="steps"><li>{t('Choose the two years')}</li><li>{t('Map each class')}</li><li>{t('Preview, then commit')}</li></ol>
      <div className="row">
        <label>{t('From')}<select value={from} onChange={(e) => { setFrom(e.target.value); setPlan(null); setMap({}); }}><option value="">{t('Choose…')}</option>{open.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
        <label>{t('To')}<select value={to} onChange={(e) => { setTo(e.target.value); setPlan(null); }}><option value="">{t('Choose…')}</option>{open.filter((y) => y.id !== from).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
      </div>
      {from && loose > 0 && <p className="row tight"><span>{t('{n} classes are not in any year.', { n: loose })}</span><button type="button" className="btn secondary" disabled={act.busy} onClick={() => fill(from, {})}>{t('Put them in the old year')}</button></p>}
      {from && to && fromClasses.length > 0 && toClasses.length === 0 && <p className="row tight"><span>{t('{year} has no classes yet.', { year: toName })}</span><button type="button" className="btn" disabled={act.busy} onClick={() => fill(to, { copyFrom: from })}>{t('Make the same classes in it')}</button></p>}
      {from && to && (fromClasses.length === 0 ? <Empty title={t('No classes in the from-year')} hint={t('Classes join the year that is active when they are made.')} /> : (
        <table className="table"><caption>{t('Where each class goes')}</caption><thead><tr><th>{t('Class')}</th><th>{t('Learners')}</th><th>{t('Next year')}</th></tr></thead><tbody>
          {fromClasses.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.learners}</td><td>
            <select aria-label={t('Destination for {name}', { name: c.name })} value={map[c.id] ?? ''} onChange={(e) => { setMap({ ...map, [c.id]: e.target.value }); setPlan(null); }}>
              <option value="">{t('Not chosen yet')}</option><option value="__grad">{t('Graduating (leaves)')}</option>{toClasses.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></td></tr>)}
        </tbody></table>))}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <div className="row"><button className="btn secondary" disabled={!from || !to || act.busy} onClick={preview}>{t('Preview (changes nothing)')}</button></div>
      {plan && <div role="region" aria-label={t('Rollover preview')}>
        <p><b>{plan.totals.promote}</b>{' '}{t('promoted,')}{' '}<b>{plan.totals.retain}</b>{' '}{t('retained,')}{' '}<b>{plan.totals.graduate}</b>{' '}{t('graduating')}{plan.totals.skipped ? t(', {skipped} skipped', { skipped: plan.totals.skipped }) : ''}.</p>
        {plan.classes.length > 0 && <table className="table"><thead><tr><th>{t('From')}</th><th>{t('To')}</th><th>{t('Promote')}</th><th>{t('Graduate')}</th></tr></thead><tbody>{plan.classes.map((c) => <tr key={c.fromClassId}><td>{c.fromName}</td><td>{c.toName ?? t('Graduating')}</td><td>{c.learners.promote}</td><td>{c.learners.graduate}</td></tr>)}</tbody></table>}
        {plan.problems.length > 0 && <Status kind="error">{t('Fix first:')}{' '}{plan.problems.slice(0, 5).join('; ')}</Status>}
        {canCommit ? <button className="btn" disabled={!plan.canCommit || act.busy} onClick={commit}>{t('Commit rollover')}</button> : <p className="muted">{t('Only an administrator can commit. Ask them to open this page.')}</p>}
      </div>}
    </section>
  );
}
