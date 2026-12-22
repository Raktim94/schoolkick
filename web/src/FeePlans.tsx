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
    act.run(async () => { await api('POST', '/fees/structures', { name: val(e, 'name'), kind: val(e, 'kind'), instalments: [{ label: val(e, 'label'), amountMinor: toMinor(val(e, 'amount')), dueDate: val(e, 'due') }] }); f.reset(); structs.reload(); return 'Fee plan saved. Add more instalments by saving again under the same name (new version).'; });
  };
  const issue = (s: Structure, classId: string) => act.run(async () => {
    const pv = await api<{ summary: { learners: number; invoices: number; totalMinor: number } }>('POST', `/fees/structures/${s.id}/preview`, { classId });
    if (!confirm(`Issue ${s.name} v${s.version}? ${JSON.stringify(pv.summary)}`)) return;
    await api('POST', `/fees/structures/${s.id}/issue`, { classId }); return 'Issued. Repeating this only creates anything missing.';
  });
  const concede = (e: FormEvent) => {
    e.preventDefault(); const f = e.currentTarget as HTMLFormElement; const pct = val(e, 'percent');
    act.run(async () => { await api('POST', '/fees/concessions', { learnerId: val(e, 'learnerId'), kind: val(e, 'kind'), reason: val(e, 'reason'), effectiveFrom: val(e, 'from'), ...(pct ? { percentBp: Math.round(Number(pct) * 100) } : { amountMinor: toMinor(val(e, 'amount')) }) }); f.reset(); cons.reload(); return 'Concession requested. An administrator must approve it.'; });
  };
  return (
    <>
      <PageHead title="Fee plans" sub="Plans, concessions and the accounting export. Nothing here edits an invoice that was already issued.">{canEdit && <a className="btn secondary" href="/api/v1/fees/export.csv" download>Download accounting CSV</a>}</PageHead>
      {!canEdit && <p className="muted">You can see the fee plans. The owner and the finance team create and issue them.</p>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {canEdit && <form className="row" onSubmit={create}>
        <label>Plan name<input name="name" required maxLength={80} placeholder="Class 5 tuition" /></label>
        <label>Kind<select name="kind" defaultValue="tuition"><option value="tuition">Tuition</option><option value="admission">Admission</option><option value="transport">Transport</option><option value="other">Other</option></select></label>
        <label>Instalment<input name="label" required maxLength={60} placeholder="Term 1" /></label>
        <label>Amount ({currency})<input name="amount" type="number" min="0.01" step="any" required /></label>
        <label>Due<input name="due" type="date" required /></label><button className="btn">Save plan</button>
      </form>}
      {structs.loading && !structs.data ? <Loading /> : !structs.data?.structures.length ? <Empty title="No fee plans yet" /> : (
        <ul className="cards wide">{structs.data.structures.map((s) => (
          <li key={s.id} className="card static"><b>{s.name} <span className="muted">v{s.version} · {s.kind}</span></b>
            <ul className="plain">{s.instalments.map((i) => <li key={i.label}>{i.label}: {money(i.amountMinor, s.currency)} due {i.dueDate}</li>)}</ul>
            {canEdit && <label>Issue to class<select defaultValue="" onChange={(e) => { if (e.target.value) { issue(s, e.target.value); e.target.value = ''; } }}><option value="">Choose a class…</option>{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}</li>))}</ul>
      )}
      {canEdit && <><h2>Concessions</h2>
      <form className="row" onSubmit={concede}>
        <label>Learner<select name="learnerId" required defaultValue=""><option value="" disabled>Choose…</option>{learners.data?.learners.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label>Kind<select name="kind"><option value="scholarship">Scholarship</option><option value="waiver">Waiver</option></select></label>
        <label>Percent off<input name="percent" type="number" min="0.01" max="100" step="any" /></label><label>or amount ({currency})<input name="amount" type="number" min="0.01" step="any" /></label>
        <label>From<input name="from" type="date" required /></label><label>Reason<input name="reason" required minLength={3} maxLength={200} /></label><button className="btn secondary">Request</button>
      </form>
      {!cons.data?.concessions.length ? <Empty title="No concessions" /> : <table className="table"><thead><tr><th>Learner</th><th>Type</th><th>Amount</th><th>From</th><th>Reason</th><th>State</th></tr></thead><tbody>{cons.data.concessions.map((c) => (
        <tr key={c.id}><td>{c.learner}</td><td>{c.kind}</td><td>{c.percentBp ? `${c.percentBp / 100}%` : money(c.amountMinor ?? 0, currency)}</td><td>{c.effectiveFrom}</td><td>{c.reason}</td>
          <td>{c.approved ? 'Approved' : canApprove ? <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { await api('POST', `/fees/concessions/${c.id}/approve`); cons.reload(); return 'Approved.'; })}>Approve</button> : 'Waiting for approval'}</td></tr>))}</tbody></table>}</>}
    </>
  );
}