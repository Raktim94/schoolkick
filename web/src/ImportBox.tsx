import { useState } from 'react';
import { api } from './api';
import { Status, useAction } from './ui';

type Issue = { row: number; field: string; message: string };
type Summary = { newClasses: number; newGuardians: number; links: number; enrolments: number };
type Preview = { batchId: string; kind: string; rows: number; issues: Issue[]; summary: Summary; canApply: boolean };

/** Example files people can download, open in a spreadsheet and overwrite. */
export const SAMPLES: Record<string, string> = {
  classes: 'name\nClass 6A\nClass 6B\n',
  staff: 'name,email,role,employee_no,designation,classes\nTara Teacher,tara@example.com,teacher,T-01,Class teacher,Class 6A;Class 6B\n',
  learners: 'name,external_id,class,guardian_name,guardian_email\nAsha Rao,S-001,Class 6A,Meera Rao,meera@example.com\nBen Roy,S-002,Class 6A,Ravi Roy,ravi@example.com\n',
  guardians: 'name,email,student_id\nMeera Rao,meera@example.com,S-001\n',
  links: 'student_id,guardian_email,guardian_name\nS-001,meera@example.com,Meera Rao\nS-001,grandpa@example.com,Grandpa Rao\n',
  enrolments: 'student_id,class\nS-001,Class 6B\n',
  fees: 'external_id,kind,description,amount_minor,due_date\nS-001,tuition,Term 1,500000,2027-01-10\n',
};
export const download = (name: string, text: string) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

/** Check a CSV, say in plain words what it will do, then import it. Used by the setup guide and the import centre. */
export function ImportBox({ kind, help, header, mailConfigured, onDone, lines }: { kind: string; help?: string; header?: string; mailConfigured?: boolean; onDone?: () => void; lines?: boolean }) {
  const [text, setText] = useState('');
  const [prev, setPrev] = useState<Preview | null>(null);
  const [invite, setInvite] = useState(true);
  const act = useAction();
  const body = () => (lines && text.trim() && !/^name\s*(,|$)/i.test(text.trim()) ? `name\n${text.trim()}` : text);   // one class per line is fine
  const preview = () => act.run(async () => { setPrev(await api<Preview>('POST', `/imports/preview?kind=${kind}`, body(), 'text/csv')); });
  const apply = () => act.run(async () => {
    const r = await api<{ created: number; newAccounts: number; invited: number }>('POST', `/imports/${prev!.batchId}/apply${invite && mailConfigured ? '?invite=1' : ''}`);
    setPrev(null); setText(''); onDone?.();
    return `Imported ${r.created} records${r.newAccounts ? `, ${r.newAccounts} new sign-in${r.newAccounts === 1 ? '' : 's'}` : ''}${r.invited ? `, ${r.invited} invitation${r.invited === 1 ? '' : 's'} on the way` : ''}.`;
  });
  const s = prev?.summary;
  const will = s && [s.newClasses && `${s.newClasses} new class${s.newClasses === 1 ? '' : 'es'}`, s.newGuardians && `${s.newGuardians} new parent account${s.newGuardians === 1 ? '' : 's'}`, s.links && `${s.links} parent link${s.links === 1 ? '' : 's'}`, s.enrolments && `${s.enrolments} class place${s.enrolments === 1 ? '' : 's'}`].filter(Boolean).join(', ');
  return (
    <div className="ibox">
      {help && <p className="muted">{help}</p>}
      <div className="ibox-actions">
        <button type="button" className="btn secondary" onClick={() => download(`schoolkick-${kind}-template.csv`, SAMPLES[kind] ?? `${header}\n`)}>Download example</button>
        <label className="file-btn btn secondary">Choose a file<input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.text().then((x) => { setText(x); setPrev(null); }); e.target.value = ''; }} /></label>
      </div>
      {header && !lines && <p className="muted small">First row: <code>{header}</code>. Only the first columns marked in the example are required.</p>}
      <label>{lines ? 'Type one class per line, or paste a file' : 'Or paste the rows here'}
        <textarea value={text} onChange={(e) => { setText(e.target.value); setPrev(null); }} rows={5} spellCheck={false} placeholder={lines ? 'Class 6A\nClass 6B' : (SAMPLES[kind] ?? '').trim()} /></label>
      <p><button className="btn" disabled={act.busy || !text.trim()} onClick={preview}>Check</button></p>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {prev && (
        <section aria-live="polite" className="ibox-result">
          {prev.issues.length ? (
            <><Status kind="error">{prev.issues.length} problem{prev.issues.length === 1 ? '' : 's'} in {prev.rows} rows. Nothing has been created. Fix the file and check again.</Status>
              <div className="scroll"><table className="table"><thead><tr><th>Row</th><th>Column</th><th>Problem</th></tr></thead><tbody>{prev.issues.slice(0, 100).map((i, n) => <tr key={n}><td>{i.row}</td><td>{i.field}</td><td>{i.message}</td></tr>)}</tbody></table></div></>
          ) : (
            <><Status kind="ok">{prev.rows} row{prev.rows === 1 ? ' looks' : 's look'} good.{will ? ` This will add ${will}.` : ''}</Status>
              {mailConfigured && !!s?.newGuardians && <label className="check"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> Email new people a link to choose their password</label>}
              <p><button className="btn" disabled={act.busy} onClick={apply}>Import {prev.rows} row{prev.rows === 1 ? '' : 's'}</button></p></>)}
        </section>)}
    </div>
  );
}
