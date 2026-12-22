import { EditBox } from './Corrections';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { t } from './i18n';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const val = (f: FormEvent, n: string) => ((f.currentTarget as HTMLFormElement).elements.namedItem(n) as HTMLInputElement).value;
const when = (a: string, b: string) => (a === b ? a : `${a} to ${b}`);

type Ev = { id: string; title: string; details: string | null; location: string | null; startsOn: string; endsOn: string; link?: string | null };

/** Events calendar. Staff add events; families answer yes, no or maybe. */
export function EventsScreen({ guardian, canRoutes = false }: { guardian: boolean; canRoutes?: boolean }) {
  const list = useApi<{ events: (Ev & { myResponse?: string | null; yes?: number; no?: number; maybe?: number })[] }>(guardian ? '/guardian/events' : '/events');
  const classes = useApi<{ classes: { id: string; name: string }[] }>(guardian ? null : '/classes');
  const progs = useApi<{ programmes: { id: string; name: string }[] }>(guardian ? null : '/college/programmes');
  const routes = useApi<{ routes: { id: string; name: string }[] }>(!guardian && canRoutes ? '/transport/routes' : null);
  const act = useAction();
  const add = (e: FormEvent) => {
    e.preventDefault(); const form = e.currentTarget as HTMLFormElement, [kind, tid] = val(e, 'classId').split(':');
    act.run(async () => { await api('POST', '/events', { title: val(e, 'title'), details: val(e, 'details') || undefined, location: val(e, 'location') || undefined, link: val(e, 'link') || undefined, startsOn: val(e, 'startsOn'), endsOn: val(e, 'endsOn') || undefined, audience: kind === 'class' ? { kind: 'class', classIds: [tid] } : kind === 'programme' ? { kind, programmeId: tid } : kind === 'route' ? { kind, routeId: tid } : { kind: 'all' } }); form.reset(); list.reload(); return 'Event added.'; });
  };
  const rsvp = (id: string, response: string) => act.run(async () => { await api('POST', `/guardian/events/${id}/rsvp`, { response }); list.reload(); return 'Your answer is saved.'; });
  const remove = (id: string) => act.run(async () => { await api('POST', `/events/${id}/remove`); list.reload(); return 'Event removed.'; });
  return (
    <>
      <PageHead title="Events" sub={guardian ? 'What is coming up at school. Tell the school if you will come.' : 'School events and who is coming.'} />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {!guardian && (
        <form className="row" onSubmit={add}>
          <label>Title<input name="title" required maxLength={150} /></label><label>Where<input name="location" maxLength={150} /></label>
          <label>Starts<input name="startsOn" type="date" required /></label><label>Ends (optional)<input name="endsOn" type="date" /></label>
          <label>For<select name="classId" defaultValue=""><option value="">Everyone</option><optgroup label="Classes">{classes.data?.classes.map((c) => <option key={c.id} value={`class:${c.id}`}>{c.name}</option>)}</optgroup>{!!progs.data?.programmes?.length && <optgroup label="Programmes">{progs.data.programmes.map((p) => <option key={p.id} value={`programme:${p.id}`}>{p.name}</option>)}</optgroup>}{!!routes.data?.routes?.length && <optgroup label="Bus routes">{routes.data.routes.map((r) => <option key={r.id} value={`route:${r.id}`}>{r.name}</option>)}</optgroup>}</select></label>
          <label>Details<input name="details" maxLength={2000} /></label><label>Link (https)<input name="link" type="url" pattern="https://.*" maxLength={500} /></label><button className="btn" disabled={act.busy}>Add event</button>
        </form>
      )}
      {list.loading && !list.data ? <Loading /> : !list.data?.events.length ? <Empty title="No events coming up" /> : (
        <ul className="cards wide">{list.data.events.map((ev) => (
          <li key={ev.id} className="card static"><b>{ev.title}</b><span className="muted">{when(ev.startsOn, ev.endsOn)}{ev.location ? ` · ${ev.location}` : ''}</span>{ev.details && <span>{ev.details}</span>}{ev.link && <a href={ev.link} target="_blank" rel="noreferrer noopener">Open attached link</a>}
            {guardian ? (
              <div className="seg-ctl" role="group" aria-label={`Will you come to ${ev.title}?`}>{(['yes', 'maybe', 'no'] as const).map((r) => <button key={r} aria-pressed={ev.myResponse === r} className={ev.myResponse === r ? 'on' : ''} onClick={() => rsvp(ev.id, r)}>{{ yes: 'Coming', maybe: 'Maybe', no: 'Not coming' }[r]}</button>)}</div>
            ) : (<><span>{ev.yes} coming, {ev.maybe} maybe, {ev.no} not coming</span><button className="btn secondary" onClick={() => act.run(async () => { const r = await api<{ recipients: { status: string }[] }>('GET', `/events/${ev.id}/delivery`); const n = (st: string) => r.recipients.filter((x) => x.status === st).length; return `Notified ${r.recipients.length} families: ${n('sent')} sent, ${n('pending')} waiting, ${n('dead') + n('skipped')} not delivered.`; })}>Delivery</button><button className="btn secondary" onClick={() => remove(ev.id)}>Remove</button>
              <EditBox title={ev.title} path={`/events/${ev.id}/update`} done={list.reload} fields={[
                { name: 'title', label: 'Title', value: ev.title, required: true, max: 150 }, { name: 'location', label: 'Where', value: ev.location, max: 150 },
                { name: 'startsOn', label: 'Starts', value: ev.startsOn, type: 'date', required: true }, { name: 'endsOn', label: 'Ends (optional)', value: ev.endsOn, type: 'date' },
                { name: 'details', label: 'Details', value: ev.details ?? null, type: 'textarea', max: 2000 }, { name: 'link', label: 'Link (https)', value: ev.link ?? null, type: 'url', max: 500 }]} /></>)}
          </li>))}</ul>
      )}
    </>
  );
}

type Th = { id: string; subject: string; learner: string; guardian: string; teacher: string; escalatedAt: string | null; unread: number };
type Msg = { id: number; sender: string; mine: boolean; body: string; afterHours: boolean; at: string };

/** Private parent-teacher conversations. The office sees one only after either side escalates it. */
export function ConversationsScreen({ guardian, staff }: { guardian: boolean; staff: boolean }) {
  const threads = useApi<{ threads: Th[] }>('/threads');
  const teachers = useApi<{ teachers: { learnerId: string; learner: string; teacherId: string; teacher: string; class: string }[] }>(guardian ? '/guardian/teachers' : null);
  const [open, setOpen] = useState('');
  const conv = useApi<{ subject: string; learner: string; guardian: string; teacher: string; escalatedAt: string | null; messages: Msg[]; workingHours: string }>(open ? `/threads/${open}` : null);
  const act = useAction();
  const start = (e: FormEvent) => {
    e.preventDefault(); const form = e.currentTarget as HTMLFormElement, [learnerId, teacherId] = val(e, 'who').split('|');
    act.run(async () => { const r = await api<{ id: string }>('POST', '/threads', { learnerId, teacherId, subject: val(e, 'subject'), body: val(e, 'body') }); form.reset(); threads.reload(); setOpen(r.id); return 'Message sent.'; });
  };
  const send = (e: FormEvent) => {
    e.preventDefault(); const form = e.currentTarget as HTMLFormElement;
    act.run(async () => { await api('POST', `/threads/${open}/messages`, { body: val(e, 'body') }); form.reset(); conv.reload(); threads.reload(); return 'Sent.'; });
  };
  const escalate = () => act.run(async () => { await api('POST', `/threads/${open}/escalate`); conv.reload(); threads.reload(); return 'The school office can now read this conversation.'; });
  const mayEscalate = conv.data && !conv.data.escalatedAt && (guardian || !staff);
  return (
    <>
      <PageHead title="Conversations" sub={guardian ? 'Write to your child’s teacher. Messages are private to you and the teacher.' : 'Messages from parents of your classes. The office sees a conversation only if one side asks.'} />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {guardian && (teachers.data?.teachers.length ? (
        <form className="row" onSubmit={start}>
          <label>To<select name="who" required defaultValue=""><option value="" disabled>Choose…</option>{teachers.data.teachers.map((x) => <option key={x.learnerId + x.teacherId} value={`${x.learnerId}|${x.teacherId}`}>{x.teacher} · {x.class} · about {x.learner}</option>)}</select></label>
          <label>Subject<input name="subject" required maxLength={120} /></label><label>Message<textarea name="body" required maxLength={2000} rows={2} /></label><button className="btn" disabled={act.busy}>Send</button>
        </form>
      ) : teachers.data && <p className="muted">{t('No teacher is assigned to your child’s class yet.')}</p>)}
      <div className="split">
        <div>
          {threads.loading && !threads.data ? <Loading /> : !threads.data?.threads.length ? <Empty title="No conversations yet" /> : (
            <ul className="cards">{threads.data.threads.map((th) => (
              <li key={th.id} className="card"><button className="link" aria-current={open === th.id} onClick={() => setOpen(th.id)}><b>{th.subject}</b></button>
                <span className="muted">{guardian ? th.teacher : th.guardian} · {th.learner}</span>
                {th.unread > 0 && <span><b>{th.unread} new</b></span>}{th.escalatedAt && <span className="muted">Shared with the office</span>}</li>))}</ul>
          )}
        </div>
        {open && (
          <section aria-label="Conversation">
            {conv.loading && !conv.data ? <Loading /> : conv.data && (<>
              <h2>{conv.data.subject}</h2><p className="muted">{conv.data.guardian} and {conv.data.teacher}, about {conv.data.learner}. Teachers reply during {conv.data.workingHours}.</p>
              <ol className="plain">{conv.data.messages.map((m) => <li key={m.id}><b>{m.mine ? 'You' : m.sender}</b> <span className="muted">{fmtTime(m.at)}{m.afterHours ? ' · sent outside school hours' : ''}</span><br />{m.body}</li>)}</ol>
              <form className="row" onSubmit={send}><label>Reply<textarea name="body" required maxLength={2000} rows={2} /></label><button className="btn" disabled={act.busy}>Send</button></form>
              {mayEscalate && <button className="btn secondary" onClick={escalate}>Ask the school office to step in</button>}
            </>)}
          </section>
        )}
      </div>
    </>
  );
}
