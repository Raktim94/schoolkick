import { t } from './i18n';
import { useState } from 'react';
import { Cell, Column, Row, Table, TableBody, TableHeader } from 'react-aria-components';
import type { SortDescriptor } from 'react-aria-components';
import type { FormEvent } from 'react';
import { api } from './api';
import { ifSafe } from './router';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

export type Field = { name: string; label: string; type?: 'text' | 'number' | 'date' | 'datetime-local' | 'textarea' | 'select' | 'checkbox'; options?: [string, string][]; optionsFrom?: { path: string; key: string; value: string; label: string }; required?: boolean; asList?: string };
export type Col = { key: string; label: string; kind?: 'time' | 'bool' | 'money' };
export type RowAction = { label: string; path: (row: any) => string; method?: 'POST' | 'PUT' | 'DELETE'; body?: (row: any) => unknown; when?: (row: any) => boolean };
export type Section = { id: string; label: string; hint?: string; list: string; listKey: string; create?: { path: string; fields: Field[]; button?: string; reveal?: (res: any) => string; map?: (b: any) => unknown }; cols: Col[]; actions?: RowAction[] };

const show = (v: unknown, kind?: Col['kind']) => {
  if (v == null || v === '') return '—';
  if (kind === 'time') return fmtTime(String(v));
  if (kind === 'bool') return v ? t('Yes') : t('No');
  if (kind === 'money') return (Number(v) / 100).toFixed(2);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

/** Numbers by value, text the way the reader's language sorts it ("Room 2" before "Room 10"), blanks last in either direction. */
export function sortRows<T extends Record<string, any>>(rows: T[], sort: SortDescriptor | undefined): T[] {
  if (!sort) return rows;
  const key = String(sort.column), way = sort.direction === 'descending' ? -1 : 1, blank = (v: unknown) => v == null || v === '';
  return [...rows].sort((a, b) => blank(a[key]) || blank(b[key]) ? Number(blank(a[key])) - Number(blank(b[key]))
    : way * (typeof a[key] === 'number' && typeof b[key] === 'number' ? a[key] - b[key] : String(a[key]).localeCompare(String(b[key]), undefined, { numeric: true, sensitivity: 'base' })));
}

function Select({ f }: { f: Field }) {
  const src = useApi<any>(f.optionsFrom?.path ?? null);
  const opts: [string, string][] = f.options ?? (src.data?.[f.optionsFrom!.key] ?? []).map((r: any) => [r[f.optionsFrom!.value], r[f.optionsFrom!.label]]);
  return <label>{t(f.label)}<select name={f.name} required={f.required !== false}><option value="">{t('Choose…')}</option>{opts.map(([v, l]) => <option key={v} value={v}>{f.options ? t(l) : l}</option>)}</select></label>;
}

function SectionView({ s, quiet }: { s: Section; quiet?: boolean }) {
  const data = useApi<any>(s.list);
  const act = useAction();
  const [sort, setSort] = useState<SortDescriptor>();
  const rows: any[] = sortRows(data.data?.[s.listKey] ?? [], sort);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, body: Record<string, unknown> = {};
    for (const f of s.create!.fields) {
      const el = form.elements.namedItem(f.name) as HTMLInputElement;
      if (f.type === 'checkbox') body[f.name] = el.checked;
      else if (f.asList) { if (el.value) body[f.asList] = [el.value]; }
      else if (el.value !== '') body[f.name] = f.type === 'number' ? Number(el.value) : f.type === 'datetime-local' ? new Date(el.value).toISOString() : el.value;
    }
    act.run(async () => { const res = await api('POST', s.create!.path, s.create!.map ? s.create!.map(body) : body); form.reset(); data.reload(); return s.create!.reveal ? s.create!.reveal(res) : t('Saved.'); });
  };
  return (
    <section aria-labelledby={`h-${s.id}`}>
      <h2 id={`h-${s.id}`} className={quiet ? 'sr' : undefined}>{t(s.label)}</h2>
      {s.hint && <p className="muted">{t(s.hint)}</p>}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {s.create && (
        <form className="row" onSubmit={submit}>
          {s.create.fields.map((f) => f.type === 'select' ? <Select key={f.name} f={f} />
            : f.type === 'textarea' ? <label key={f.name}>{t(f.label)}<textarea name={f.name} required={f.required !== false} /></label>
            : f.type === 'checkbox' ? <label key={f.name} className="check"><input name={f.name} type="checkbox" /> {t(f.label)}</label>
            : <label key={f.name}>{t(f.label)}<input name={f.name} type={f.type ?? 'text'} required={f.required !== false} /></label>)}
          <button className="btn" disabled={act.busy}>{t(s.create.button ?? 'Add')}</button>
        </form>)}
      {data.loading && !data.data ? <Loading /> : data.error ? <Status kind="error">{data.error}</Status> : !rows.length ? <Empty title={t('Nothing here yet')} /> : (
        <div className="scroll"><Table aria-label={t(s.label)} className="table" sortDescriptor={sort} onSortChange={setSort}>
          <TableHeader>
            {s.cols.map((c, n) => <Column key={c.key} id={c.key} isRowHeader={n === 0} allowsSorting>{({ sortDirection }) => <>{t(c.label)}<span aria-hidden="true">{sortDirection === 'ascending' ? ' ▲' : sortDirection === 'descending' ? ' ▼' : ' ↕'}</span></>}</Column>)}
            {s.actions && <Column id="_actions"><span className="sr">{t('Actions')}</span></Column>}
          </TableHeader>
          <TableBody>{rows.map((r, i) => <Row key={r.id ?? i} id={r.id ?? i}>
            {s.cols.map((c) => <Cell key={c.key}>{show(r[c.key], c.kind)}</Cell>)}
            {s.actions && <Cell>{s.actions.filter((a) => !a.when || a.when(r)).map((a) => <button key={a.label} className="btn secondary" disabled={act.busy}
              onClick={() => act.run(async () => { await api(a.method ?? 'POST', a.path(r), a.body?.(r) ?? {}); data.reload(); return t('Done.'); })}>{t(a.label)}</button>)}</Cell>}
          </Row>)}</TableBody>
        </Table></div>)}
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
      {sections.length > 1 && <div className="tabs" role="tablist">{sections.map((s) => <button key={s.id} role="tab" aria-selected={s.id === tab} className={s.id === tab ? 'on' : ''} onClick={() => { if (s.id !== tab) ifSafe(() => setTab(s.id)); }}>{t(s.label)}</button>)}</div>}
      <SectionView key={cur.id} s={cur} quiet={sections.length > 1} />
    </>
  );
}
