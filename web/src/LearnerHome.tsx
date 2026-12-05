import { useApi, Empty, fmtTime, Loading, PageHead } from './ui';

type Me = { learner: { name: string; studentId: string | null }; classes: { id: string; name: string }[]; attendance: { day: string; status: string }[]; reportCards: { id: string; version: number; issuedAt: string; data: { subjects: { subject: string; percent: number | null; grade: string | null }[] } }[] };
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** What a learner sees: their classes, today's lessons, homework, notices, attendance and released results. No fees, ever. */
export function LearnerHome() {
  const me = useApi<Me>('/learner/me');
  const hw = useApi<{ homework: { id: string; title: string; details: string | null; link: string | null; dueOn: string; class: string; subject: string | null; status: string | null }[] }>('/learner/homework');
  const notices = useApi<{ announcements: { id: string; title: string; body: string; publishedAt: string }[] }>('/learner/notices');
  const tt = useApi<{ todayWeekday: number; lessons: { weekday: number; period: string; startsAt: string; subject: string | null; teacher: string; room: string | null }[] }>('/learner/timetable');
  if (me.loading && !me.data) return <Loading />;
  if (!me.data) return <Empty title="This account is switched off" hint="Ask a parent or the school office." />;
  const m = me.data, counts = m.attendance.reduce<Record<string, number>>((a, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {});
  const today = tt.data?.lessons.filter((l) => l.weekday === tt.data!.todayWeekday) ?? [];
  return (
    <>
      <PageHead title={`Hello, ${m.learner.name.split(' ')[0]}`} sub={m.classes.map((c) => c.name).join(', ') || 'No class yet'} />
      <section className="card static" aria-label="Today"><b>Today, {DAYS[(tt.data?.todayWeekday ?? 1) - 1]}</b>
        {today.length ? <ul className="plain">{today.map((l, i) => <li key={i}>{l.startsAt} {l.period}: {l.subject ?? 'Lesson'} with {l.teacher}{l.room ? `, ${l.room}` : ''}</li>)}</ul> : <span>No lessons today.</span>}</section>
      <h2>Homework</h2>
      {hw.data?.homework.length ? <ul className="cards wide">{hw.data.homework.map((h) => <li key={h.id} className="card static"><b>{h.title}</b><span className="muted">{h.subject ?? h.class} · due {h.dueOn}</span>{h.details && <span>{h.details}</span>}{h.link && <a className="link" href={h.link} target="_blank" rel="noopener noreferrer">Open the worksheet</a>}<span>{h.status ? { done: 'Handed in', late: 'Handed in late', missing: 'Not handed in' }[h.status] : 'Not marked yet'}</span></li>)}</ul> : <Empty title="No homework right now" />}
      <h2>Notices</h2>
      {notices.data?.announcements.length ? <ul className="cards wide">{notices.data.announcements.map((a) => <li key={a.id} className="card static"><b>{a.title}</b><span className="muted">{fmtTime(a.publishedAt)}</span><span>{a.body}</span></li>)}</ul> : <Empty title="No notices" />}
      <h2>My attendance, last 30 days</h2>
      <p>{m.attendance.length ? `${counts.present ?? 0} present, ${counts.late ?? 0} late, ${counts.absent ?? 0} absent, ${counts.excused ?? 0} excused.` : 'Nothing recorded yet.'}</p>
      <h2>My results</h2>
      {m.reportCards.length ? m.reportCards.map((r) => <table key={r.id} className="table"><caption>Report card, version {r.version}, {fmtTime(r.issuedAt)}</caption><thead><tr><th>Subject</th><th>Percent</th><th>Grade</th></tr></thead><tbody>{r.data.subjects.map((s) => <tr key={s.subject}><td>{s.subject}</td><td>{s.percent ?? 'n/a'}</td><td>{s.grade ?? 'n/a'}</td></tr>)}</tbody></table>) : <Empty title="No results released yet" />}
    </>
  );
}
