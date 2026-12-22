import type { FormEvent } from 'react';
import { api } from './api';
import { Link } from './router';
import { Empty, Loading, PageHead, Status, useAction, useApi } from './ui';

type Report = { udiseCode: string | null; total: number; complete: number; missing: Record<string, number>; learners: { id: string; name: string; class: string; pen: string | null; apaarId: string | null; consent: string; missing: string[] }[] };
const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;

/** PEN, APAAR ID and UDISE code: what is recorded, what is missing, and a list to work from. */
export function IndiaScreen({ owner }: { owner: boolean }) {
  const d = useApi<Report>('/compliance/india/report');
  const act = useAction();
  if (d.loading && !d.data) return <Loading />;
  const r = d.data;
  return (
    <>
      <PageHead title="India records" sub="UDISE code, PEN and APAAR ID for each student, with parental consent.">
        <a className="btn secondary" href="/api/v1/compliance/india/export">Download CSV</a>
      </PageHead>
      <p className="muted">SchoolKick keeps these records; it does not create IDs or upload to UDISE+, and the CSV is a working list, not an official upload format. Aadhaar numbers are not stored.</p>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!r ? <Status kind="error">{d.error ?? 'Not loaded.'}</Status> : <>
        {owner && <form className="row" key={r.udiseCode ?? ''} onSubmit={(e) => { e.preventDefault(); const udiseCode = val(e, 'udise'); act.run(async () => { const x = await api<{ warnings: string[] }>('PUT', '/compliance/india/school', { udiseCode }); d.reload(); return ['UDISE code saved.', ...x.warnings].join(' '); }); }}>
          <label>School UDISE code<input name="udise" inputMode="numeric" defaultValue={r.udiseCode ?? ''} /></label><button className="btn secondary" disabled={act.busy}>Save</button></form>}
        <p><b>{r.complete} of {r.total}</b> student records are complete.{Object.keys(r.missing).length > 0 && ` Missing: ${Object.entries(r.missing).map(([k, n]) => `${k} (${n})`).join(', ')}.`}</p>
        {!r.learners.length ? <Empty title="No learners yet" /> : (
          <div className="scroll" tabIndex={0}><table className="table nowrap"><thead><tr><th>Student</th><th>Class</th><th>PEN</th><th>APAAR ID</th><th>Consent</th><th>Missing</th></tr></thead>
            <tbody>{r.learners.map((l) => <tr key={l.id}><td><Link to={`/learners/${l.id}`}>{l.name}</Link></td><td>{l.class || '—'}</td><td>{l.pen ?? '—'}</td><td>{l.apaarId ?? '—'}</td><td>{l.consent}</td><td>{l.missing.join(', ') || 'Complete'}</td></tr>)}</tbody></table></div>)}
      </>}
    </>
  );
}

/** On a student's page: consent first, then the identifiers. */
export function IndiaDetails({ id }: { id: string }) {
  const d = useApi<{ pen: string | null; apaarId: string | null; consent: string; consentBy: string | null }>(`/learners/${id}/india`);
  const act = useAction();
  const v = d.data;
  return (
    <details className="import"><summary>PEN and APAAR ID (India)</summary>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!v ? <Loading /> : <>
        <p>APAAR consent: <b>{v.consent}</b>{v.consentBy ? `, by ${v.consentBy}` : ''}.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const granted = val(e, 'granted') === 'yes', givenBy = val(e, 'by'), f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', `/learners/${id}/apaar-consent`, { granted, givenBy }); f.reset(); d.reload(); return 'Consent recorded.'; }); }}>
          <label>Parent’s answer<select name="granted"><option value="yes">Gave consent</option><option value="no">Refused or withdrew</option></select></label>
          <label>Parent or guardian name<input name="by" required minLength={2} maxLength={120} /></label><button className="btn secondary" disabled={act.busy}>Record answer</button></form>
        <form className="row" key={`${v.pen}${v.apaarId}`} onSubmit={(e) => { e.preventDefault(); const pen = val(e, 'pen'), apaarId = val(e, 'apaar'); act.run(async () => { const x = await api<{ warnings: string[] }>('PUT', `/learners/${id}/india`, { pen, apaarId }); d.reload(); return ['Saved.', ...x.warnings].join(' '); }); }}>
          <label>PEN<input name="pen" inputMode="numeric" defaultValue={v.pen ?? ''} /></label>
          <label>APAAR ID (12 digits)<input name="apaar" inputMode="numeric" defaultValue={v.apaarId ?? ''} /></label><button className="btn secondary" disabled={act.busy}>Save IDs</button></form>
      </>}
    </details>
  );
}
