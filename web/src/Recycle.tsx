import { useState } from 'react';
import { api } from './api';
import { t } from './i18n';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

type Item = { id: string; kind: string; label: string; deletedBy: string; deletedAt: string; purgeAfter: string };
const KIND: Record<string, string> = { event: 'Event', saved_report: 'Saved report', exam_session: 'Exam session', grade_scale: 'Grading scale', enrollments: 'Class places' };

/** The owner's recycle bin: what was removed in the last 30 days, put back exactly as it was, or deleted for good by typing its name. */
export function RecycleScreen() {
  const { data, loading, error, reload } = useApi<{ items: Item[] }>('/recycle');
  const act = useAction();
  const [purging, setPurging] = useState<string | null>(null), [typed, setTyped] = useState('');
  if (loading && !data) return <Loading />;
  const items = data?.items ?? [];
  return (
    <>
      <PageHead title="Recycle bin" sub="Things removed in the last 30 days. Put them back exactly as they were, or delete them for good." />
      {error && <Status kind="error">{error}</Status>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!items.length ? <Empty title={t('Nothing in the recycle bin')} hint={t('Removed events, saved reports, exam sessions, replaced grading scales and class places after a transfer are kept here for 30 days.')} /> : (
        <ul className="rows recycle">
          {items.map((i) => (
            <li key={i.id}>
              <div className="grow"><b>{i.label}</b><span className="muted">{t(KIND[i.kind] ?? i.kind)} · {t('removed by {name}', { name: i.deletedBy })} · {fmtTime(i.deletedAt)}</span></div>
              <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { await api('POST', `/recycle/${i.id}/restore`); reload(); return t('Put back.'); })}>{t('Put back')}</button>
              <button className="btn secondary" disabled={act.busy} onClick={() => { setPurging(purging === i.id ? null : i.id); setTyped(''); }} aria-expanded={purging === i.id}>{t('Delete for good')}</button>
              {purging === i.id && (
                <form className="purge" onSubmit={(e) => { e.preventDefault(); act.run(async () => { await api('POST', `/recycle/${i.id}/purge`, { confirm: typed }); setPurging(null); reload(); return t('Deleted for good.'); }); }}>
                  <label>{t('Type “{name}” to delete it for good. This cannot be undone.', { name: i.label })}<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
                  <button className="btn" disabled={typed !== i.label || act.busy}>{t('Delete {name} for good', { name: i.label })}</button>
                </form>)}
            </li>))}
        </ul>)}
    </>
  );
}
