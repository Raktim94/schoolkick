import { t } from './i18n';
import { useState } from 'react';
import { Link } from './router';
import { money } from './money';
import { Empty, fmtTime, Loading, PageHead, Status, useApi } from './ui';

type Slip = { learnerId: string; name: string; studentId: string | null; invoices: { number: string; description: string; currency: string; dueDate: string; dueMinor: number }[] };

/** One paper slip per student with unpaid amounts, for families who do not use email or a smartphone. */
export function FeeSlips({ institution }: { institution: string }) {
  const [classId, setClassId] = useState('');
  const classes = useApi<{ classes: { id: string; name: string }[] }>('/fees/classes');
  const d = useApi<{ slips: Slip[] }>(`/fees/slips${classId ? `?classId=${classId}` : ''}`);
  return (
    <>
      <PageHead title="Fee slips" sub="What is still unpaid, one slip per student."><Link className="btn secondary" to="/fees">{t('Back')}</Link><button className="btn" disabled={!d.data?.slips.length} onClick={() => window.print()}>{t('Print')}</button></PageHead>
      {classes.data && <label className="page-actions">{t('Class')}<select value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">{t('All classes')}</option>{classes.data.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      {d.loading && !d.data ? <Loading /> : d.error ? <Status kind="error">{d.error}</Status> : !d.data?.slips.length ? <Empty title={t('Nothing is unpaid')} /> : d.data.slips.map((s) => (
        <article key={s.learnerId} className="paper slip"><p><b>{institution}</b></p><h2>{s.name}{s.studentId ? ` (${s.studentId})` : ''}</h2>
          <table className="table"><thead><tr><th>{t('Invoice')}</th><th>{t('For')}</th><th>{t('Due by')}</th><th>{t('Unpaid')}</th></tr></thead>
            <tbody>{s.invoices.map((i) => <tr key={i.number}><td>{i.number}</td><td>{i.description}</td><td>{i.dueDate}</td><td>{money(i.dueMinor, i.currency)}</td></tr>)}</tbody></table>
          <p>{t('Please pay at the school office and keep the receipt.')}</p></article>))}
    </>
  );
}

export function NoticePaper({ id, guardian, institution }: { id: string; guardian: boolean; institution: string }) {
  const d = useApi<{ announcements: { id: string; title: string; body: string; publishedAt: string | null }[] }>(guardian ? '/guardian/announcements' : '/announcements');
  if (d.loading && !d.data) return <Loading />;
  const a = d.data?.announcements.find((x) => x.id === id);
  if (!a) return <Status kind="error">{d.error ?? t('Notice not found.')}</Status>;
  return (
    <>
      <div className="page-actions"><Link className="btn secondary" to="/notices">{t('Back')}</Link><button className="btn" onClick={() => window.print()}>{t('Print')}</button></div>
      <article className="paper"><p><b>{institution}</b></p><h1>{a.title}</h1><p>{a.publishedAt ? fmtTime(a.publishedAt) : t('Draft')}</p><p className="pre">{a.body}</p></article>
    </>
  );
}
