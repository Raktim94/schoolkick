import { t } from './i18n';
import { useApi, Empty, fmtTime, Loading, PageHead } from './ui';
import { ResultsTable } from './Marks';
import type { Overall, Subj } from './Marks';

type Me = { learner: { name: string; studentId: string | null }; classes: { id: string; name: string }[]; attendance: { day: string; status: string }[]; reportCards: { id: string; version: number; issuedAt: string; data: { subjects: Subj[]; overall?: Overall } }[] };
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** What a learner sees: their classes, today's lessons, homework, notices, attendance and released results. No fees, ever. */
export function LearnerHome() {
  const me = useApi<Me>('/learner/me');
  const hw = useApi<{ homework: { id: string; title: string; details: string | null; link: string | null; dueOn: string; class: string; subject: string | null; status: string | null }[] }>('/learner/homework');
  const notices = useApi<{ announcements: { id: string; title: string; body: string; publishedAt: string }[] }>('/learner/notices');
  const tt = useApi<{ todayWeekday: number; lessons: { weekday: number; period: string; startsAt: string; subject: string | null; teacher: string; room: string | null }[] }>('/learner/timetable');
  if (me.loading && !me.data) return <Loading />;
  if (!me.data) return <Empty title={t('This account is switched off')} hint={t('Ask a parent or the school office.')} />;
  const m = me.data, counts = m.attendance.reduce<Record<string, number>>((a, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {});
  const today = tt.data?.lessons.filter((l) => l.weekday === tt.data!.todayWeekday) ?? [];
  return (
    <>
      <PageHead title={t('Hello, {name}', { name: m.learner.name.split(' ')[0] })} sub={m.classes.map((c) => c.name).join(', ') || t('No class yet')} />
      <section className="card static" aria-label={t('Today')}><b>{t('Today,')}{' '}{DAYS[(tt.data?.todayWeekday ?? 1) - 1]}</b>
        {today.length ? <ul className="plain">{today.map((l, i) => <li key={i}>{l.startsAt} {l.period}: {l.subject ?? t('Lesson')}{' '}{t('with {teacher}', { teacher: l.teacher })}{l.room ? `, ${l.room}` : ''}</li>)}</ul> : <span>{t('No lessons today.')}</span>}</section>
      <h2>{t('Homework')}</h2>
      {hw.data?.homework.length ? <ul className="cards wide">{hw.data.homework.map((h) => <li key={h.id} className="card static"><b>{h.title}</b><span className="muted">{h.subject ?? h.class}{' '}{t('· due {dueOn}', { dueOn: h.dueOn })}</span>{h.details && <span>{h.details}</span>}{h.link && <a className="link" href={h.link} target="_blank" rel="noopener noreferrer">{t('Open the worksheet')}</a>}<span>{h.status ? { done: 'Handed in', late: 'Handed in late', missing: 'Not handed in' }[h.status] : t('Not marked yet')}</span></li>)}</ul> : <Empty title={t('No homework right now')} />}
      <h2>{t('Notices')}</h2>
      {notices.data?.announcements.length ? <ul className="cards wide">{notices.data.announcements.map((a) => <li key={a.id} className="card static"><b>{a.title}</b><span className="muted">{fmtTime(a.publishedAt)}</span><span>{a.body}</span></li>)}</ul> : <Empty title={t('No notices')} />}
      <h2>{t('My attendance, last 30 days')}</h2>
      <p>{m.attendance.length ? t('{present} present, {late} late, {absent} absent, {excused} excused.', { present: counts.present ?? 0, late: counts.late ?? 0, absent: counts.absent ?? 0, excused: counts.excused ?? 0 }) : t('Nothing recorded yet.')}</p>
      <h2>{t('My results')}</h2>
      {m.reportCards.length ? m.reportCards.map((r) => <ResultsTable key={r.id} caption={t('Report card, version {version}, {date}', { version: r.version, date: fmtTime(r.issuedAt) })} subjects={r.data.subjects} overall={r.data.overall} />) : <Empty title={t('No results released yet')} />}
    </>
  );
}
