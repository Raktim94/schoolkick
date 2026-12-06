import { useState } from 'react';
import { api } from './api';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

type Issue = { row: number; field: string; message: string };
type Preview = { batchId: string; kind: string; rows: number; issues: Issue[]; canApply: boolean };
const KINDS: [string, string][] = [['learners', 'Learners'], ['guardians', 'Guardians'], ['staff', 'Staff'], ['classes', 'Classes'], ['fees', 'Fees']];

/** Choose what to import, check the file, see every problem, then apply. Applied batches can be undone while untouched. */
export function ImportCentreScreen() {
  const [kind, setKind] = useState('learners');
  const [text, setText] = useState('');
  const [prev, setPrev] = useState<Preview | null>(null);
  const tpl = useApi<{ templates: Record<string, string> }>('/imports/templates');
  const hist = useApi<{ batches: { id: string; kind: string; status: string; rows: number; issueCount: number; by: string; createdAt: string }[] }>('/imports');
  const act = useAction();
  const preview = () => act.run(async () => { setPrev(await api<Preview>('POST', `/imports/preview?kind=${kind}`, text, 'text/csv')); hist.reload(); });
  const apply = () => act.run(async () => { const r = await api<{ created: number }>('POST', `/imports/${prev!.batchId}/apply`); setPrev(null); setText(''); hist.reload(); return `Imported ${r.created} records.`; });
  const rollback = (id: string) => act.run(async () => { const r = await api<{ removed: number }>('POST', `/imports/${id}/rollback`); hist.reload(); return `Undone: ${r.removed} records removed.`; });
  const onFile = (f?: File | null) => { if (f) f.text().then((t) => { setText(t); setPrev(null); }); };
  return (
    <>
      <PageHead title="Import centre" sub="Bring in learners, guardians, staff, classes and fees from a spreadsheet saved as CSV." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <div className="row">
        <label>What are you importing?<select value={kind} onChange={(e) => { setKind(e.target.value); setPrev(null); }}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} /></label>
      </div>
      {tpl.data && <p className="muted">First row must be: <code>{tpl.data.templates[kind]}</code></p>}
      <label>Or paste the rows<textarea value={text} onChange={(e) => { setText(e.target.value); setPrev(null); }} rows={6} spellCheck={false} /></label>
      <p><button className="btn" disabled={act.busy || !text.trim()} onClick={preview}>Check the file</button></p>
      {prev && (
        <section aria-live="polite">
          <h2>{prev.rows} rows checked</h2>
          {prev.issues.length ? (
            <><Status kind="error">{prev.issues.length} problem{prev.issues.length === 1 ? '' : 's'} found. Nothing has been created. Fix the file and check again.</Status>
              <div className="scroll"><table className="table"><thead><tr><th>Row</th><th>Column</th><th>Problem</th></tr></thead><tbody>{prev.issues.slice(0, 200).map((i, n) => <tr key={n}><td>{i.row}</td><td>{i.field}</td><td>{i.message}</td></tr>)}</tbody></table></div></>
          ) : <><Status kind="ok">No problems. Applying creates everything or nothing.</Status><p><button className="btn" disabled={act.busy} onClick={apply}>Import {prev.rows} records</button></p></>}
        </section>)}
      <h2>Past imports</h2>
      {hist.loading && !hist.data ? <Loading /> : !hist.data?.batches.length ? <Empty title="No imports yet" /> : (
        <div className="scroll"><table className="table"><thead><tr><th>When</th><th>Kind</th><th>Rows</th><th>Status</th><th>By</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>{hist.data.batches.map((b) => <tr key={b.id}><td>{fmtTime(b.createdAt)}</td><td>{b.kind}</td><td>{b.rows}</td><td>{b.status.replace('_', ' ')}</td><td>{b.by}</td>
            <td>{b.status === 'applied' && <button className="btn secondary" disabled={act.busy} onClick={() => { if (window.confirm('Undo this import? This only works while none of its records have been used.')) rollback(b.id); }}>Undo</button>}</td></tr>)}</tbody></table></div>)}
    </>
  );
}
