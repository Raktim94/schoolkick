import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { t } from './i18n';
import { cacheRoster, cachedRoster, useOnline } from './offline';
import { TeacherDay } from './Dashboard';
import { Worklist } from './Worklist';
import { Link } from './router';
import { Empty, fmtTime, greeting, Loading, Meter, PageHead, Status, useAction, useApi } from './ui';

const STATUSES = ['present', 'absent', 'late', 'excused'] as const;
type St = (typeof STATUSES)[number];
type Row = { learnerId: string; name: string; status: St | null; reason: string | null; corrected: boolean };
type Roster = { class: string; day: string; roster: Row[] };
type Mark = { status: St; reason: string };

const draftKey = (c: string, d: string) => `schoolkick:draft:${c}:${d}`;
const readDraft = (k: string): Record<string, Mark> => { try { return JSON.parse(localStorage.getItem(k) ?? '{}'); } catch { return {}; } };
const writeDraft = (k: string, v: Record<string, Mark>) => { try { Object.keys(v).length ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch { /* storage unavailable */ } };

export function Attendance({ classId, back }: { classId: string; back: string }) {
  const [day, setDay] = useState('');
  const live = useApi<Roster>(`/classes/${classId}/attendance${day ? `?day=${day}` : ''}`);
  const { error, loading, reload } = live;
  const online = useOnline();
  // Offline: fall back to the last roster seen on this device for the same day.
  const cached = !live.data && live.error ? cachedRoster<Roster>(classId, day || new Date().toLocaleDateString('en-CA')) : null;
  const data = live.data ?? cached ?? undefined;
  useEffect(() => { if (live.data) cacheRoster(classId, live.data.day, live.data); }, [classId, live.data]);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [showHistory, setShowHistory] = useState(false);
  const act = useAction();
  const key = data ? draftKey(classId, data.day) : '';

  // Restore an unsent draft for this class and day after load (survives reloads and lost connections).
  // Only once per class+day: refetches after a save must not overwrite what the teacher is editing.
  const restored = useRef('');
  useEffect(() => { if (key && restored.current !== key) { restored.current = key; setMarks(readDraft(key)); } }, [key]);
  useEffect(() => { if (key && restored.current === key) writeDraft(key, marks); }, [key, marks]);

  // When queued marks were sent in the background, show the server's version and drop the local draft.
  useEffect(() => { const f = () => { if (key) { setMarks(readDraft(key)); reload(); } }; addEventListener('sk:flushed', f); return () => removeEventListener('sk:flushed', f); }, [key, reload]);
  const rows = data?.roster ?? [];
  const changes = useMemo(() => rows.filter((r) => marks[r.learnerId] && marks[r.learnerId].status !== r.status), [rows, marks]);
  const needReason = changes.filter((r) => r.status && !(marks[r.learnerId].reason.trim().length >= 3));
  const set = (id: string, status: St) => setMarks((m) => ({ ...m, [id]: { status, reason: m[id]?.reason ?? '' } }));

  const keyRef = useRef(key);
  keyRef.current = key;
  const save = () => act.run(async () => {
    if (!navigator.onLine) return 'Offline: your marks are kept on this device and will be sent when you reconnect.';
    // Snapshot exactly what is being sent. Edits made while the request is pending are not in it and must survive.
    const sent = changes.map((r) => ({ id: r.learnerId, status: marks[r.learnerId].status, reason: marks[r.learnerId].reason }));
    const sentKey = key;
    const res = await api<{ created: number; corrected: number }>('PUT', `/classes/${classId}/attendance`, {
      day: data!.day,
      marks: changes.map((r) => ({ learnerId: r.learnerId, status: marks[r.learnerId].status, reason: r.status ? marks[r.learnerId].reason.trim() : undefined })),
    });
    // Remove only acknowledged entries, and only if the teacher has not changed them since.
    const unsent = (m: Record<string, Mark>) => {
      const n = { ...m };
      for (const s of sent) if (n[s.id] && n[s.id].status === s.status && n[s.id].reason === s.reason) delete n[s.id];
      return n;
    };
    if (keyRef.current === sentKey) setMarks(unsent);
    else writeDraft(sentKey, unsent(readDraft(sentKey)));
    if (keyRef.current === sentKey) reload();
    const n = res.created + res.corrected;
    return `Attendance saved for ${n} learner${n === 1 ? '' : 's'}${res.corrected ? ` (${res.corrected} correction${res.corrected === 1 ? '' : 's'} recorded)` : ''}.`;
  });

  const dateInput = (value: string) => (
    <label className="inline">Date
      <input type="date" value={value} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDay(e.target.value)} />
    </label>
  );
  if (!data) {
    return (
      <section aria-labelledby="att-h">
        <Link className="link" to={back}>Back to classes</Link>
        {day && <div className="page-actions">{dateInput(day)}</div>}
        {error ? <Status kind="error">{error}</Status> : <Loading />}
      </section>
    );
  }
  const unmarked = rows.filter((r) => !r.status && !marks[r.learnerId]).length;

  return (
    <section aria-labelledby="att-h">
      <Link className="link" to={back}>Back to classes</Link>
      <PageHead title={data.class} sub={`${rows.length - unmarked} of ${rows.length} marked`}>
        {dateInput(data.day)}
      </PageHead>
      {cached && <Status kind="info">You are offline. This is the roster as last seen on this device. Marks you save are kept here and sent when you reconnect.</Status>}
      {error && !cached && <Status kind="error">{`Could not refresh this class: ${error}. The roster below may be out of date.`}</Status>}
      {!online && !cached && <Status kind="info">You are offline. Marks you save are kept on this device and sent when you reconnect.</Status>}
      {rows.length === 0 ? <Empty title="No learners in this class yet" hint="Ask an administrator to enrol learners." /> : (
        <>
          <div className="toolbar">
            <button className="btn secondary" disabled={!unmarked} onClick={() => setMarks((m) => { const n = { ...m }; for (const r of rows) if (!r.status && !n[r.learnerId]) n[r.learnerId] = { status: 'present', reason: '' }; return n; })}>
              {unmarked === rows.length ? t('Mark all present') : t('Mark {n} unmarked as present', { n: unmarked })}
            </button>
            <Meter value={rows.length - unmarked} max={rows.length} label="Learners marked" />
          </div>
          <ul className="roster">
            {rows.map((r) => {
              const cur = marks[r.learnerId]?.status ?? r.status;
              const editing = marks[r.learnerId] && marks[r.learnerId].status !== r.status && r.status;
              return (
                <li key={r.learnerId}>
                  <fieldset>
                    <legend>
                      {r.name}
                      {r.corrected && <span className="tag">Corrected</span>}
                    </legend>
                    <div className="choice">
                      {STATUSES.map((s) => (
                        <label key={s} className={cur === s ? 'on' : ''}>
                          <input type="radio" name={r.learnerId} checked={cur === s} onChange={() => set(r.learnerId, s)} />
                          {s[0].toUpperCase() + s.slice(1)}
                        </label>
                      ))}
                    </div>
                    {editing && (
                      <label className="reason">Reason for correcting {r.status} to {marks[r.learnerId].status}
                        <input value={marks[r.learnerId].reason} onChange={(e) => setMarks((m) => ({ ...m, [r.learnerId]: { ...m[r.learnerId], reason: e.target.value } }))} placeholder="For example: marked the wrong learner" maxLength={300} />
                      </label>
                    )}
                  </fieldset>
                </li>
              );
            })}
          </ul>
          <div className="sticky-bar">
            <button className="btn" disabled={!changes.length || needReason.length > 0 || act.busy || loading} onClick={save}>
              {act.busy ? 'Saving…' : changes.length ? `Save ${changes.length} change${changes.length === 1 ? '' : 's'}` : 'No changes to save'}
            </button>
            {needReason.length > 0 && <span className="muted">Add a reason for {needReason.length} correction{needReason.length === 1 ? '' : 's'}.</span>}
          </div>
        </>
      )}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <button className="link" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}>{showHistory ? 'Hide' : 'Show'} history for this day</button>
      {showHistory && <History key={rows.map((r) => r.status).join()} classId={classId} day={data.day} />}
    </section>
  );
}

function History({ classId, day }: { classId: string; day: string }) {
  const { data, loading } = useApi<{ events: { id: number; learner: string; status: string; reason: string | null; actor: string; at: string }[] }>(`/classes/${classId}/attendance/history?day=${day}`);
  if (loading) return <Loading />;
  if (!data?.events.length) return <Empty title="Nothing recorded for this day yet" />;
  return (
    <table className="table">
      <thead><tr><th>When</th><th>Learner</th><th>Status</th><th>By</th><th>Reason</th></tr></thead>
      <tbody>{data.events.map((e) => <tr key={e.id}><td>{fmtTime(e.at)}</td><td>{e.learner}</td><td>{e.status}</td><td>{e.actor}</td><td>{e.reason ?? '—'}</td></tr>)}</tbody>
    </table>
  );
}

export function Today() {
  const { data, loading, error } = useApi<{ classes: { id: string; name: string; learners: number; markedToday: number }[] }>('/classes');
  if (loading && !data) return <Loading />;
  if (error && !data) return <Status kind="error">{error}</Status>;
  return (
    <>
      <PageHead title={greeting()} sub="Your lessons, classes to mark and work to enter." />
      <Worklist role="teacher" />
      <TeacherDay />
      <h2>Your classes</h2>
      {!data?.classes.length ? <Empty title="No classes are assigned to you" hint="An administrator can assign you to a class." /> : (
        <ul className="rows class-rows">
          {data.classes.map((c) => (
            <li key={c.id}>
              <div className="grow"><b>{c.name}</b><span className="muted">{c.markedToday} of {c.learners} marked</span></div>
              <Meter value={c.markedToday} max={c.learners} label={`${c.name} attendance progress`} />
              <Link className={`btn${c.markedToday >= c.learners && c.learners > 0 ? ' secondary' : ''}`} to={`/classes/${c.id}`}>{c.markedToday === 0 ? 'Take attendance' : c.markedToday < c.learners ? 'Continue' : 'Review'}</Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
