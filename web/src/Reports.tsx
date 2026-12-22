import { t } from './i18n';
import { useState } from 'react';
import { api } from './api';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

type Table = { columns: string[]; rows: (string | number | null)[][] };
const KINDS: Record<string, { label: string; roles: string[]; params: { name: string; label: string; type: string; def?: string }[] }> = {
  defaulters: { label: 'Fee defaulters', roles: ['owner', 'finance'], params: [{ name: 'minDays', label: 'Overdue by at least (days)', type: 'number', def: '1' }] },
  attendance: { label: 'Attendance by learner', roles: ['owner', 'registrar'], params: [{ name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }, { name: 'thresholdPercent', label: 'Flag below (%)', type: 'number', def: '90' }] },
  enrolment: { label: 'Enrolment by class', roles: ['owner', 'registrar'], params: [] },
};

/** Run an allow-listed report, download it as CSV, or save its settings to run again. */
export function ReportsScreen({ role }: { role: string }) {
  const kinds = Object.entries(KINDS).filter(([, d]) => d.roles.includes(role));
  const [kind, setKind] = useState(kinds[0]?.[0] ?? '');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [table, setTable] = useState<Table | null>(null);
  const saved = useApi<{ reports: { id: string; name: string; kind: string; params: Record<string, string>; schedule: string }[] }>('/reports/saved');
  const act = useAction();
  const query = (k: string, p: Record<string, string>, extra = '') => `/reports/run/${k}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)), ...(extra ? { format: extra } : {}) })}`;
  const def = KINDS[kind];
  const run = () => act.run(async () => { setTable(await api<Table>('GET', query(kind, vals))); });
  return (
    <>
      <PageHead title="Reports" sub="Run a report, download it as CSV, or save it to run again. Downloads are recorded in the audit log." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <div className="row">
        <label>{t('Report')}<select value={kind} onChange={(e) => { setKind(e.target.value); setVals({}); setTable(null); }}>{kinds.map(([k, d]) => <option key={k} value={k}>{t(d.label)}</option>)}</select></label>
        {def?.params.map((p) => <label key={p.name}>{t(p.label)}<input type={p.type} value={vals[p.name] ?? p.def ?? ''} onChange={(e) => setVals({ ...vals, [p.name]: e.target.value })} /></label>)}
        <button className="btn" disabled={act.busy} onClick={run}>{t('Run')}</button>
        <a className="btn secondary" href={`/api/v1${query(kind, vals, 'csv')}`} download>{t('Download CSV')}</a>
        {role !== 'finance' && <a className="btn secondary" href="/api/v1/reports/learner-register.csv" download>{t('Learner register (CSV)')}</a>}
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget as HTMLFormElement; const name = (f.elements.namedItem('name') as HTMLInputElement).value; act.run(async () => { await api('POST', '/reports/saved', { name, kind, params: Object.fromEntries(Object.entries({ ...Object.fromEntries((def?.params ?? []).map((p) => [p.name, p.def ?? ''])), ...vals }).filter(([, v]) => v)) }); f.reset(); saved.reload(); return t('Report saved.'); }); }}>
        <label>{t('Save these settings as')}<input name="name" required maxLength={80} /></label><button className="btn secondary">{t('Save')}</button></form>
      {table && (table.rows.length ? <div className="scroll" tabIndex={0}><table className="table"><thead><tr>{table.columns.map((c) => <th key={c}>{c.replace(/_/g, ' ')}</th>)}</tr></thead><tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v ?? ''}</td>)}</tr>)}</tbody></table></div> : <Empty title={t('Nothing to report')} hint={t('No rows match these settings.')} />)}
      <h2>{t('Saved reports')}</h2>
      {saved.loading && !saved.data ? <Loading /> : !saved.data?.reports.length ? <Empty title={t('No saved reports')} /> : <ul className="plain">{saved.data.reports.map((r) => (
        <li key={r.id}><b>{r.name}</b> <span className="muted">{t(KINDS[r.kind]?.label ?? '')}</span> <button className="btn secondary" onClick={() => act.run(async () => { setTable(await api<Table>('GET', `/reports/saved/${r.id}/run`)); })}>{t('Run')}</button> <label className="inline">{t('Remind me')}<select aria-label={t('Reminder for {name}', { name: r.name })} defaultValue={r.schedule} onChange={(e) => act.run(async () => { await api('POST', `/reports/saved/${r.id}/schedule`, { schedule: e.target.value }); return e.target.value === 'off' ? t('Reminder off.') : t('You will get a {value} email saying this report is ready. The data is not emailed.', { value: e.target.value }); })}><option value="off">{t('Off')}</option><option value="weekly">{t('Weekly')}</option><option value="monthly">{t('Monthly')}</option></select></label> <a className="link" href={`/api/v1/reports/saved/${r.id}/run?format=csv`} download>{t('CSV')}</a> <button className="link" onClick={() => act.run(async () => { await api('POST', `/reports/saved/${r.id}/delete`); saved.reload(); return t('Deleted.'); })}>{t('Delete')}</button></li>))}</ul>}
    </>
  );
}
