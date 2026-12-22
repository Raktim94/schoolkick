import { t } from './i18n';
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
        <a className="btn secondary" href="/api/v1/compliance/india/export">{t('Download CSV')}</a>
      </PageHead>
      <p className="muted">{t('SchoolKick keeps these records; it does not create IDs or upload to UDISE+, and the CSV is a working list, not an official upload format. Aadhaar numbers are not stored.')}</p>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!r ? <Status kind="error">{d.error ?? t('Not loaded.')}</Status> : <>
        {owner && <form className="row" key={r.udiseCode ?? ''} onSubmit={(e) => { e.preventDefault(); const udiseCode = val(e, 'udise'); act.run(async () => { const x = await api<{ warnings: string[] }>('PUT', '/compliance/india/school', { udiseCode }); d.reload(); return [t('UDISE code saved.'), ...x.warnings].join(' '); }); }}>
          <label>{t('School UDISE code')}<input name="udise" inputMode="numeric" defaultValue={r.udiseCode ?? ''} /></label><button className="btn secondary" disabled={act.busy}>{t('Save')}</button></form>}
        <p><b>{t('{n} of {total} student records are complete.', { n: r.complete, total: r.total })}</b>{Object.keys(r.missing).length > 0 && ` ${t('Missing: {list}', { list: Object.entries(r.missing).map(([k, n]) => `${t(k)} (${n})`).join(', ') })}`}</p>
        {!r.learners.length ? <Empty title={t('No learners yet')} /> : (
          <div className="scroll" tabIndex={0}><table className="table nowrap"><thead><tr><th>{t('Student')}</th><th>{t('Class')}</th><th>{t('PEN')}</th><th>{t('APAAR ID')}</th><th>{t('Consent')}</th><th>{t('Missing')}</th></tr></thead>
            <tbody>{r.learners.map((l) => <tr key={l.id}><td><Link to={`/learners/${l.id}`}>{l.name}</Link></td><td>{l.class || '—'}</td><td>{l.pen ?? '—'}</td><td>{l.apaarId ?? '—'}</td><td>{t(l.consent)}</td><td>{l.missing.map((m) => t(m)).join(', ') || t('Complete')}</td></tr>)}</tbody></table></div>)}
      </>}
    </>
  );
}

/** On a student's page: consent first, then the identifiers. */
export function IndiaDetails({ id }: { id: string }) {
  const d = useApi<{ pen: string | null; apaarId: string | null; consent: string; consentBy: string | null; updatedAt: string | null }>(`/learners/${id}/india`);
  const act = useAction();
  const v = d.data;
  return (
    <details className="import"><summary>{t('PEN and APAAR ID (India)')}</summary>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!v ? <Loading /> : <>
        <p>{t('APAAR consent:')} <b>{t(v.consent)}</b>{v.consentBy ? `, ${v.consentBy}` : ''}</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const granted = val(e, 'granted') === 'yes', givenBy = val(e, 'by'), f = e.currentTarget as HTMLFormElement; act.run(async () => { await api('POST', `/learners/${id}/apaar-consent`, { granted, givenBy }); f.reset(); d.reload(); return t('Consent recorded.'); }); }}>
          <label>{t('Parent’s answer')}<select name="granted"><option value="yes">{t('Gave consent')}</option><option value="no">{t('Refused or withdrew')}</option></select></label>
          <label>{t('Parent or guardian name')}<input name="by" required minLength={2} maxLength={120} /></label><button className="btn secondary" disabled={act.busy}>{t('Record answer')}</button></form>
        <form className="row" key={`${v.pen}${v.apaarId}`} onSubmit={(e) => { e.preventDefault(); const pen = val(e, 'pen'), apaarId = val(e, 'apaar'); act.run(async () => { const x = await api<{ warnings: string[] }>('PUT', `/learners/${id}/india`, { pen, apaarId, expectedUpdatedAt: v.updatedAt }); d.reload(); return [t('Saved.'), ...x.warnings].join(' '); }); }}>
          <label>{t('PEN')}<input name="pen" inputMode="numeric" defaultValue={v.pen ?? ''} /></label>
          <label>{t('APAAR ID (12 digits)')}<input name="apaar" inputMode="numeric" defaultValue={v.apaarId ?? ''} /></label><button className="btn secondary" disabled={act.busy}>{t('Save IDs')}</button></form>
      </>}
    </details>
  );
}
