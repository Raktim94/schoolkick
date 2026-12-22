import { t } from './i18n';
import type { FormEvent } from 'react';
import { api } from './api';
import { money } from './money';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

type Structure = { id: string; name: string; version: number; currency: string; kind: string; instalments: { label: string; amountMinor: number; dueDate: string }[] };
type Concession = { id: string; learner: string; kind: string; percentBp: number | null; amountMinor: number | null; effectiveFrom: string; effectiveTo: string | null; reason: string; approved: boolean };
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

/** Fee structures with instalments, concessions needing owner approval, issuing to a class with a preview, and the accounting export. */
export function FeePlansScreen({ currency, canApprove, canEdit }: { currency: string; canApprove: boolean; canEdit: boolean }) {
  const structs = useApi<{ structures: Structure[] }>('/fees/structures');
  const cons = useApi<{ concessions: Concession[] }>(canEdit ? '/fees/concessions' : null);
  const classes = useApi<{ classes: { id: string; name: string }[] }>(canEdit ? '/fees/classes' : null);
  const learners = useApi<{ learners: { id: string; name: string }[] }>(canEdit ? '/learners' : null);
  const act = useAction();
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const toMinor = (t: string) => Math.round(Number(t) * 10 ** digits);
  const create = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', '/fees/structures', { name: val(e, 'name'), kind: val(e, 'kind'), instalments: [{ label: val(e, 'label'), amountMinor: toMinor(val(e, 'amount')), dueDate: val(e, 'due') }] }); f.reset(); structs.reload(); return t('Fee plan saved. Add more instalments by saving again under the same name (new version).'); });
  };
  const issue = (s: Structure, classId: string) => act.run(async () => {
    const pv = await api<{ summary: { learners: number; invoices: number; totalMinor: number } }>('POST', `/fees/structures/${s.id}/preview`, { classId });
    if (!confirm(`Issue ${s.name} v${s.version}? ${JSON.stringify(pv.summary)}`)) return;
    await api('POST', `/fees/structures/${s.id}/issue`, { classId }); return t('Issued. Repeating this only creates anything missing.');
  });
  const concede = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement; const pct = val(e, 'percent');
    act.run(async () => { await api('POST', '/fees/concessions', { learnerId: val(e, 'learnerId'), kind: val(e, 'kind'), reason: val(e, 'reason'), effectiveFrom: val(e, 'from'), ...(pct ? { percentBp: Math.round(Number(pct) * 100) } : { amountMinor: toMinor(val(e, 'amount')) }) }); f.reset(); cons.reload(); return t('Concession requested. An administrator must approve it.'); });
  };
  return (
    <>
      <PageHead title="Fee plans" sub="Plans, concessions and the accounting export. Nothing here edits an invoice that was already issued.">{canEdit && <a className="btn secondary" href="/api/v1/fees/export.csv" download>{t('Download accounting CSV')}</a>}</PageHead>
      {!canEdit && <p className="muted">{t('You can see the fee plans. The owner and the finance team create and issue them.')}</p>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {canEdit && <form className="row" onSubmit={create}>
        <label>{t('Plan name')}<input name="name" required maxLength={80} placeholder={t('Class 5 tuition')} /></label>
        <label>{t('Kind')}<select name="kind" defaultValue="tuition"><option value="tuition">{t('Tuition')}</option><option value="admission">{t('Admission')}</option><option value="transport">{t('Transport')}</option><option value="other">{t('Other')}</option></select></label>
        <label>{t('Instalment')}<input name="label" required maxLength={60} placeholder={t('Term 1')} /></label>
        <label>{t('Amount ({currency})', { currency })}<input name="amount" type="number" min="0.01" step="any" required /></label>
        <label>{t('Due')}<input name="due" type="date" required /></label><button className="btn">{t('Save plan')}</button>
      </form>}
      {structs.loading && !structs.data ? <Loading /> : !structs.data?.structures.length ? <Empty title={t('No fee plans yet')} /> : (
        <ul className="cards wide">{structs.data.structures.map((s) => (
          <li key={s.id} className="card static"><b>{s.name} <span className="muted">v{s.version} · {s.kind}</span></b>
            <ul className="plain">{s.instalments.map((i) => <li key={i.label}>{t('{label}: {amount} due {dueDate}', { label: i.label, amount: money(i.amountMinor, s.currency), dueDate: i.dueDate })}</li>)}</ul>
            {canEdit && <label>{t('Issue to class')}<select defaultValue="" onChange={(e) => { if (e.target.value) { issue(s, e.target.value); e.target.value = ''; } }}><option value="">{t('Choose a class…')}</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}</li>))}</ul>
      )}
      {canEdit && <><h2>{t('Concessions')}</h2>
      <form className="row" onSubmit={concede}>
        <label>{t('Learner')}<select name="learnerId" required defaultValue=""><option value="" disabled>{t('Choose…')}</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label>{t('Kind')}<select name="kind"><option value="scholarship">{t('Scholarship')}</option><option value="waiver">{t('Waiver')}</option></select></label>
        <label>{t('Percent off')}<input name="percent" type="number" min="0.01" max="100" step="any" /></label><label>{t('or amount ({currency})', { currency })}<input name="amount" type="number" min="0.01" step="any" /></label>
        <label>{t('From')}<input name="from" type="date" required /></label><label>{t('Reason')}<input name="reason" required minLength={3} maxLength={200} /></label><button className="btn secondary">{t('Request')}</button>
      </form>
      {!cons.data?.concessions.length ? <Empty title={t('No concessions')} /> : <table className="table"><thead><tr><th>{t('Learner')}</th><th>{t('Type')}</th><th>{t('Amount')}</th><th>{t('From')}</th><th>{t('Reason')}</th><th>{t('State')}</th></tr></thead><tbody>{cons.data.concessions.map((c) => (
        <tr key={c.id}><td>{c.learner}</td><td>{c.kind}</td><td>{c.percentBp ? `${c.percentBp / 100}%` : money(c.amountMinor ?? 0, currency)}</td><td>{c.effectiveFrom}</td><td>{c.reason}</td>
          <td>{c.approved ? t('Approved') : canApprove ? <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { await api('POST', `/fees/concessions/${c.id}/approve`); cons.reload(); return t('Approved.'); })}>{t('Approve')}</button> : t('Waiting for approval')}</td></tr>))}</tbody></table>}</>}
    </>
  );
}