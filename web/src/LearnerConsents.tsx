import { api } from './api';
import { pl, t } from './i18n';
import { Empty, fmtTime, Status, useAction, useApi } from './ui';

type Request = { id: string; status: 'pending' | 'approved' | 'declined'; email: string; requestedAt: string; learner: string; studentId: string | null; parentEmailedAt: string | null; parentRemindedAt: string | null; notifyError: string | null };

/** A parent sees the sign-in requests the school made for their own children, and answers them here. Nothing is created until a parent allows it. */
export function ConsentRequests() {
  const list = useApi<{ requests: Request[] }>('/learner-consents');
  const act = useAction();
  const open = (list.data?.requests ?? []).filter((r) => r.status === 'pending');
  if (!open.length && !act.msg) return null;
  const answer = (r: Request, yes: boolean) => act.run(async () => {
    const res = await api<{ invited?: boolean }>('POST', `/learner-consents/${r.id}/${yes ? 'approve' : 'decline'}`);
    list.reload();
    return yes ? (res.invited ? t('Sign-in created. {learner} has been emailed a link to choose a password.', { learner: r.learner }) : t('Sign-in created for {learner}.', { learner: r.learner })) : t('Request declined. Nothing was created.');
  });
  return (
    <section className="panel consent" aria-labelledby="consent-h">
      <h2 id="consent-h">{t('Sign-in requests for your children')}</h2>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <ul className="rows">{open.map((r) => (
        <li key={r.id}>
          <div><b>{r.learner}</b><p className="muted">{t('The school asked to give {learner} their own sign-in with the email address {email}. They would choose their own password and see only their own timetable, homework and results, never fees. You can switch it off at any time.', { learner: r.learner, email: r.email })}</p></div>
          <div className="row tight"><button className="btn" disabled={act.busy} onClick={() => answer(r, true)}>{t('Allow')}</button><button className="btn secondary" disabled={act.busy} onClick={() => answer(r, false)}>{t('Decline')}</button></div>
        </li>))}</ul>
    </section>
  );
}

/** For staff: who is still waiting on a parent. */
export function WaitingForParents() {
  const list = useApi<{ requests: Request[] }>('/learner-consents');
  const act = useAction();
  const rows = list.data?.requests ?? [];
  const cancel = (r: Request) => act.run(async () => { await api('POST', `/learner-consents/${r.id}/decline`); list.reload(); return t('Request cancelled. Nothing was created.'); });
  const mailed = (r: Request) => r.status !== 'pending' ? '' : r.notifyError ? t('Not emailed: {why}', { why: r.notifyError }) : r.parentRemindedAt ? t('Reminder emailed {when}', { when: fmtTime(r.parentRemindedAt) }) : r.parentEmailedAt ? t('Parent emailed {when}', { when: fmtTime(r.parentEmailedAt) }) : t('Parent not emailed yet');
  const label = (s: Request['status']) => (s === 'pending' ? t('Waiting') : s === 'approved' ? t('Allowed') : t('Declined'));
  return (
    <section aria-labelledby="wfp-h">
      <h2 id="wfp-h">{t('Waiting for a parent')}</h2>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!rows.length ? <Empty title={t('No student sign-in requests')} /> : (
        <>
          <p className="muted">{pl('{n} student is waiting for a parent to consent.', '{n} students are waiting for a parent to consent.', rows.filter((r) => r.status === 'pending').length)}</p>
          <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('Student')}</th><th>{t('Email')}</th><th>{t('Status')}</th><th>{t('Asked on')}</th><th>{t('Parent email')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id}><td>{r.learner}{r.studentId ? ` (${r.studentId})` : ''}</td><td>{r.email}</td><td>{label(r.status)}</td><td>{fmtTime(r.requestedAt)}</td><td>{mailed(r)}</td>
              <td>{r.status === 'pending' && <button className="btn secondary" disabled={act.busy} onClick={() => cancel(r)}>{t('Cancel request')}</button>}</td></tr>)}</tbody></table></div>
        </>)}
    </section>
  );
}
