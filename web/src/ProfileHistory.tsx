import { t } from './i18n';
import { useState } from 'react';
import { api } from './api';
import { confirmDialog } from './dialogs';
import { fmtTime, Loading, Status, useAction, useApi } from './ui';

const LABEL: Record<string, string> = { dob: 'Date of birth', gender: 'Gender', address: 'Address', previous_school: 'Previous school', medical_alert: 'Medical alert', pen: 'PEN', apaar_id: 'APAAR ID', employee_no: 'Employee no.', designation: 'Designation', department: 'Department', phone: 'Phone', joined_on: 'Joined on' };

/** Earlier values of a profile, newest first, with restore. Loaded only when opened, because viewing is audited. */
export function ProfileHistory({ base, onRestored }: { base: string; onRestored: () => void }) {
  const [open, setOpen] = useState(false);
  const d = useApi<{ entries: { id: number; previous: Record<string, string | null>; changedAt: string; changedBy: string }[] }>(open ? `${base}/profile/history` : null);
  const act = useAction();
  return (
    <details className="import" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>{t('Profile history')}</summary>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {d.loading && !d.data ? <Loading /> : !d.data?.entries.length ? <p className="muted">{t('No earlier versions.')}</p> : (
        <ul className="plain">{d.data.entries.map((h) => (
          <li key={h.id} className="card static"><span className="muted">{t('Before the change by {name}, {when}', { name: h.changedBy, when: fmtTime(h.changedAt) })}</span>
            <span>{Object.entries(h.previous).filter(([, v]) => v).map(([k, v]) => `${t(LABEL[k] ?? k)}: ${v}`).join(' · ') || t('Empty profile')}</span>
            <button type="button" className="btn secondary" disabled={act.busy} onClick={async () => { if (await confirmDialog('Put these earlier values back?', 'Restore')) act.run(async () => { await api('POST', `${base}/profile/history/${h.id}/restore`); d.reload(); onRestored(); return t('Restored.'); }); }}>{t('Restore')}</button></li>))}</ul>)}
    </details>
  );
}
