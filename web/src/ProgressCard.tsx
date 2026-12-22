import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Link, navigate } from './router';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

type Area = { area: string; goals: string; competencies: string; activity: string; levels: Record<string, string>; self: string; peer: string; strengths: string; barriers: string; help: string };
export type Card = { id: string; learnerId: string; learner: string; studentId: string | null; period: string; stage: string; publishedAt: string | null; updatedAt: string; updatedBy: string; content: { aboutMe: string; ambition: string; parentNote: string; areas: Area[] } };
const STAGES: [string, string][] = [['foundational', 'Foundational (Balvatika to Class 2)'], ['preparatory', 'Preparatory (Classes 3 to 5)'], ['middle', 'Middle (Classes 6 to 8)'], ['secondary', 'Secondary (Classes 9 to 12)']];
const ABILITIES = ['awareness', 'sensitivity', 'creativity'];
const LEVELS = ['beginner', 'proficient', 'advanced'];
const TEXT: [keyof Area & string, string][] = [['goals', 'Curricular goals'], ['competencies', 'Competencies'], ['activity', 'Activity'], ['self', 'Student’s own reflection'], ['peer', 'Peer feedback'], ['strengths', 'Areas of strength'], ['barriers', 'Barriers to success'], ['help', 'How I can help']];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const blank = (): Area => ({ area: '', goals: '', competencies: '', activity: '', levels: {}, self: '', peer: '', strengths: '', barriers: '', help: '' });

function Editor({ learnerId, card, onSaved }: { learnerId: string; card?: Card; onSaved: () => void }) {
  const [areas, setAreas] = useState<Area[]>(card?.content.areas.length ? card.content.areas : [blank()]);
  const act = useAction();
  const patch = (i: number, p: Partial<Area>) => setAreas((all) => all.map((a, n) => (n === i ? { ...a, ...p } : a)));
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const g = (n: string) => (e.currentTarget.elements.namedItem(n) as HTMLInputElement).value;
    const body = { period: g('period'), stage: g('stage'), aboutMe: g('aboutMe'), ambition: g('ambition'), parentNote: g('parentNote'), areas: areas.filter((a) => a.area.trim()) };
    act.run(async () => { await api('PUT', `/learners/${learnerId}/progress-cards`, body); onSaved(); return 'Saved. Families see it only after you publish.'; });
  };
  return (
    <form className="stack wide-form" onSubmit={save}>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <div className="row"><label>Period<input name="period" required maxLength={60} defaultValue={card?.period ?? ''} placeholder="Term 1, 2026-27" /></label>
        <label>Stage<select name="stage" defaultValue={card?.stage ?? 'middle'}>{STAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label></div>
      <label>All about me<textarea name="aboutMe" rows={2} maxLength={600} defaultValue={card?.content.aboutMe ?? ''} /></label>
      <label>My ambition<textarea name="ambition" rows={2} maxLength={600} defaultValue={card?.content.ambition ?? ''} /></label>
      {areas.map((a, i) => (
        <fieldset key={i} className="card static"><legend>Curricular area {i + 1}</legend>
          <label>Area<input value={a.area} maxLength={80} onChange={(e) => patch(i, { area: e.target.value })} placeholder="Mathematics" /></label>
          <div className="row">{ABILITIES.map((ab) => <label key={ab}>{cap(ab)}<select value={a.levels[ab] ?? ''} onChange={(e) => patch(i, { levels: { ...a.levels, [ab]: e.target.value } })}><option value="">Not assessed</option>{LEVELS.map((l) => <option key={l} value={l}>{cap(l)}</option>)}</select></label>)}</div>
          {TEXT.map(([k, label]) => <label key={k}>{label}<textarea rows={1} maxLength={600} value={a[k] as string} onChange={(e) => patch(i, { [k]: e.target.value })} /></label>)}
          {areas.length > 1 && <button type="button" className="link" onClick={() => setAreas(areas.filter((_, n) => n !== i))}>Remove this area</button>}
        </fieldset>))}
      <p><button type="button" className="btn secondary" disabled={areas.length >= 15} onClick={() => setAreas([...areas, blank()])}>Add area</button></p>
      <label>Parent’s note (from the parent–teacher meeting)<textarea name="parentNote" rows={2} maxLength={600} defaultValue={card?.content.parentNote ?? ''} /></label>
      <p><button className="btn" disabled={act.busy}>Save card</button></p>
    </form>
  );
}

/** Staff view of one student's cards: pick a period, edit, publish. */
export function ProgressCards({ id, staff }: { id: string; staff: boolean }) {
  const d = useApi<{ cards: Card[] }>(`/learners/${id}/progress-cards`);
  const act = useAction();
  const [sel, setSel] = useState<string>('new');
  if (d.loading && !d.data) return <Loading />;
  const cards = d.data?.cards ?? [], card = cards.find((c) => c.id === sel);
  const move = (action: 'publish' | 'reopen') => act.run(async () => { await api('POST', `/progress-cards/${card!.id}/${action}`); d.reload(); return action === 'publish' ? 'Published to the family.' : 'Reopened. The family no longer sees it.'; });
  return (
    <>
      <PageHead title="Progress card" sub="Competency-based, in the shape of the PARAKH Holistic Progress Card."><Link className="btn secondary" to={`/learners/${id}`}>Back</Link></PageHead>
      <p className="muted">A school’s own card, not an NCERT or board certified document. Check your board’s required format.</p>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <label>Card<select value={sel} onChange={(e) => setSel(e.target.value)}><option value="new">New card</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.period}{c.publishedAt ? ' (published)' : ' (draft)'}</option>)}</select></label>
      {card && <p className="page-actions"><button className="btn secondary" onClick={() => navigate(`/progress-cards/${card.id}`)}>View and print</button>
        {staff && <button className="btn" disabled={act.busy} onClick={() => move(card.publishedAt ? 'reopen' : 'publish')}>{card.publishedAt ? 'Reopen' : 'Publish to family'}</button>}</p>}
      {card?.publishedAt ? <p>Published {fmtTime(card.publishedAt)}. Reopen it to make changes.</p> : <Editor key={sel} learnerId={id} card={card} onSaved={() => d.reload()} />}
    </>
  );
}

export function ProgressCardPaper({ id }: { id: string }) {
  const d = useApi<Card>(`/progress-cards/${id}`);
  if (d.loading && !d.data) return <Loading />;
  const c = d.data;
  if (!c) return <Status kind="error">{d.error ?? 'Not found.'}</Status>;
  return (
    <>
      <div className="page-actions"><button className="btn" onClick={() => window.print()}>Print or save as PDF</button></div>
      <article className="paper">
        <h1>{c.learner}</h1><p>{c.period} · {STAGES.find(([v]) => v === c.stage)?.[1]}{c.studentId ? ` · ${c.studentId}` : ''}{c.publishedAt ? '' : ' · Draft'}</p>
        {c.content.aboutMe && <><h2>All about me</h2><p>{c.content.aboutMe}</p></>}
        {c.content.ambition && <><h2>My ambition</h2><p>{c.content.ambition}</p></>}
        {c.content.areas.map((a, i) => (
          <section key={i}><h2>{a.area}</h2>
            <table className="table"><thead><tr>{ABILITIES.map((ab) => <th key={ab}>{cap(ab)}</th>)}</tr></thead><tbody><tr>{ABILITIES.map((ab) => <td key={ab}>{a.levels[ab] ? cap(a.levels[ab]!) : 'Not assessed'}</td>)}</tr></tbody></table>
            {TEXT.filter(([k]) => a[k]).map(([k, label]) => <p key={k}><b>{label}:</b> {a[k] as string}</p>)}
          </section>))}
        {c.content.parentNote && <><h2>Parent’s note</h2><p>{c.content.parentNote}</p></>}
      </article>
    </>
  );
}

export function FamilyProgressCards() {
  const d = useApi<{ cards: Card[] }>('/guardian/progress-cards');
  if (!d.data?.cards.length) return null;
  return <section className="panel"><h2>Progress cards</h2><ul className="plain">{d.data.cards.map((c) => <li key={c.id}><Link to={`/progress-cards/${c.id}`}>{c.learner}, {c.period}</Link></li>)}</ul></section>;
}
