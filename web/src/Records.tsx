import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

export type Field = { name: string; label: string; type?: 'text' | 'number' | 'date' | 'datetime-local' | 'textarea' | 'select' | 'checkbox'; options?: [string, string][]; optionsFrom?: { path: string; key: string; value: string; label: string }; required?: boolean; asList?: string };
export type Col = { key: string; label: string; kind?: 'time' | 'bool' | 'money' };
export type RowAction = { label: string; path: (row: any) => string; method?: 'POST' | 'PUT' | 'DELETE'; body?: (row: any) => unknown; when?: (row: any) => boolean };
export type Section = { id: string; label: string; hint?: string; list: string; listKey: string; create?: { path: string; fields: Field[]; button?: string; reveal?: (res: any) => string; map?: (b: any) => unknown }; cols: Col[]; actions?: RowAction[] };

const show = (v: unknown, kind?: Col['kind']) => {
  if (v == null || v === '') return '—';
  if (kind === 'time') return fmtTime(String(v));
  if (kind === 'bool') return v ? 'Yes' : 'No';
  if (kind === 'money') return (Number(v) / 100).toFixed(2);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

function Select({ f }: { f: Field }) {
  const src = useApi<any>(f.optionsFrom?.path ?? null);
  const opts: [string, string][] = f.options ?? (src.data?.[f.optionsFrom!.key] ?? []).map((r: any) => [r[f.optionsFrom!.value], r[f.optionsFrom!.label]]);
  return <label>{f.label}<select name={f.name} required={f.required !== false}><option value="">Choose…</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
}

function SectionView({ s, quiet }: { s: Section; quiet?: boolean }) {
  const data = useApi<any>(s.list);
  const act = useAction();
  const rows: any[] = data.data?.[s.listKey] ?? [];
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, body: Record<string, unknown> = {};
    for (const f of s.create!.fields) {
      const el = form.elements.namedItem(f.name) as HTMLInputElement;
      if (f.type === 'checkbox') body[f.name] = el.checked;
      else if (f.asList) { if (el.value) body[f.asList] = [el.value]; }
      else if (el.value !== '') body[f.name] = f.type === 'number' ? Number(el.value) : f.type === 'datetime-local' ? new Date(el.value).toISOString() : el.value;
    }
    act.run(async () => { const res = await api('POST', s.create!.path, s.create!.map ? s.create!.map(body) : body); form.reset(); data.reload(); return s.create!.reveal ? s.create!.reveal(res) : 'Saved.'; });
  };
  return (
    <section aria-labelledby={`h-${s.id}`}>
      <h2 id={`h-${s.id}`} className={quiet ? 'sr' : undefined}>{s.label}</h2>
      {s.hint && <p className="muted">{s.hint}</p>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {s.create && (
        <form className="row" onSubmit={submit}>
          {s.create.fields.map((f) => f.type === 'select' ? <Select key={f.name} f={f} />
            : f.type === 'textarea' ? <label key={f.name}>{f.label}<textarea name={f.name} required={f.required !== false} /></label>
            : f.type === 'checkbox' ? <label key={f.name} className="check"><input name={f.name} type="checkbox" /> {f.label}</label>
            : <label key={f.name}>{f.label}<input name={f.name} type={f.type ?? 'text'} required={f.required !== false} /></label>)}
          <button className="btn" disabled={act.busy}>{s.create.button ?? 'Add'}</button>
        </form>)}
      {data.loading && !data.data ? <Loading /> : data.error ? <Status kind="error">{data.error}</Status> : !rows.length ? <Empty title="Nothing here yet" /> : (
        <div className="scroll" tabIndex={0}><table className="table"><thead><tr>{s.cols.map((c) => <th key={c.key}>{c.label}</th>)}{s.actions && <th><span className="sr">Actions</span></th>}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{s.cols.map((c) => <td key={c.key}>{show(r[c.key], c.kind)}</td>)}
            {s.actions && <td>{s.actions.filter((a) => !a.when || a.when(r)).map((a) => <button key={a.label} className="btn secondary" disabled={act.busy}
              onClick={() => act.run(async () => { await api(a.method ?? 'POST', a.path(r), a.body?.(r) ?? {}); data.reload(); return 'Done.'; })}>{a.label}</button>)}</td>}</tr>)}</tbody></table></div>)}
    </section>
  );
}

/** A screen made of tabs, each a form plus a table. Server enforces who may do what. */
export function RecordsScreen({ title, sub, sections, head = true }: { title: string; sub: string; sections: Section[]; head?: boolean }) {
  const [tab, setTab] = useState(sections[0].id);
  const cur = sections.find((s) => s.id === tab) ?? sections[0];
  return (
    <>
      {head && <PageHead title={title} sub={sub} />}
      {sections.length > 1 && <div className="tabs" role="tablist">{sections.map((s) => <button key={s.id} role="tab" aria-selected={s.id === tab} className={s.id === tab ? 'on' : ''} onClick={() => setTab(s.id)}>{s.label}</button>)}</div>}
      <SectionView key={cur.id} s={cur} quiet={sections.length > 1} />
    </>
  );
}
