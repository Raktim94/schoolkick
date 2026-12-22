import { useState } from 'react';
import { api } from './api';
import { confirmDialog } from './dialogs';
import { ImportBox } from './ImportBox';
import { WaitingForParents } from './LearnerConsents';
import { pl, t } from './i18n';
import { Empty, fmtTime, Loading, PageHead, Status, useAction, useApi } from './ui';

const KINDS: [string, string][] = [['learners', 'Students (with class and parents)'], ['guardians', 'Parents'], ['staff', 'Teachers and staff'], ['classes', 'Classes'], ['links', 'Link students to parents'], ['enrolments', 'Put students in classes'], ['fees', 'Fees'], ['learner_accounts', 'Student sign-ins']];
const LABEL: Record<string, string> = Object.fromEntries(KINDS);

/** Choose what to import, see what it will do, then apply. Applied batches can be undone while untouched. */
export function ImportCentreScreen({ owner = true }: { owner?: boolean }) {
  const [kind, setKind] = useState('learners');
  const [tick, setTick] = useState(0);                     // refreshes the list of students waiting for a parent after an import
  const tpl = useApi<{ templates: Record<string, string>; help: Record<string, string> }>('/imports/templates');
  const hist = useApi<{ batches: { id: string; kind: string; status: string; rows: number; issueCount: number; by: string; createdAt: string }[] }>('/imports');
  const act = useAction();
  const rollback = (id: string) => act.run(async () => { const r = await api<{ removed: number }>('POST', `/imports/${id}/rollback`); hist.reload(); return pl('Undone: {n} record removed.', 'Undone: {n} records removed.', r.removed); });
  const kinds = owner ? KINDS : KINDS.filter(([k]) => k !== 'staff' && k !== 'fees');
  return (
    <>
      <PageHead title="Import centre" sub="Bring in students, parents, teachers, classes and fees from a spreadsheet saved as CSV. New to this? The Set up page walks you through it." />
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      <label>{t('What are you importing?')}<select value={kind} onChange={(e) => setKind(e.target.value)}>{kinds.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></label>
      <ImportBox key={kind} kind={kind} help={tpl.data?.help[kind]} header={tpl.data?.templates[kind]} onDone={() => { hist.reload(); setTick((n) => n + 1); }} />
      {kind === 'learner_accounts' && <WaitingForParents key={tick} />}
      <h2>{t('Past imports')}</h2>
      {hist.loading && !hist.data ? <Loading /> : !hist.data?.batches.length ? <Empty title={t('No imports yet')} /> : (
        <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('When')}</th><th>{t('Kind')}</th><th>{t('Rows')}</th><th>{t('Status')}</th><th>{t('By')}</th><th><span className="sr">{t('Actions')}</span></th></tr></thead>
          <tbody>{hist.data.batches.map((b) => <tr key={b.id}><td>{fmtTime(b.createdAt)}</td><td>{t(LABEL[b.kind] ?? b.kind)}</td><td>{b.rows}</td><td>{t(b.status === 'applied' ? 'Imported' : b.status === 'rolled_back' ? 'Undone' : b.status === 'previewed' ? 'Checked only' : b.status.replace('_', ' '))}</td><td>{b.by}</td>
            <td>{b.status === 'applied' && <button className="btn secondary" disabled={act.busy} onClick={async () => { if (await confirmDialog('Undo this import? This only works while none of its records have been used.', 'Undo', true)) rollback(b.id); }}>{t('Undo')}</button>}</td></tr>)}</tbody></table></div>)}
    </>
  );
}
