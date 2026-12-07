import { useState } from 'react';
import { api } from './api';
import { pl, t } from './i18n';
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
    return [pl('Imported {n} record', 'Imported {n} records', r.created), r.newAccounts ? pl('{n} new sign-in', '{n} new sign-ins', r.newAccounts) : '', r.invited ? pl('{n} invitation on the way', '{n} invitations on the way', r.invited) : ''].filter(Boolean).join(', ') + '.';
  });
  const s = prev?.summary;
  const will = s && [s.newClasses && pl('{n} new class', '{n} new classes', s.newClasses), s.newGuardians && pl('{n} new parent account', '{n} new parent accounts', s.newGuardians), s.links && pl('{n} parent link', '{n} parent links', s.links), s.enrolments && pl('{n} class place', '{n} class places', s.enrolments)].filter(Boolean).join(', ');
  return (
    <div className="ibox">
      {help && <p className="muted">{t(help)}</p>}
      <div className="ibox-actions">
        <button type="button" className="btn secondary" onClick={() => download(`schoolkick-${kind}-template.csv`, SAMPLES[kind] ?? `${header}\n`)}>{t('Download example')}</button>
        <label className="file-btn btn secondary">{t('Choose a file')}<input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.text().then((x) => { setText(x); setPrev(null); }); e.target.value = ''; }} /></label>
      </div>
      {header && !lines && <p className="muted small">{t('First row:')} <code>{header}</code>. {t('Only the first columns marked in the example are required.')}</p>}
      <label>{lines ? t('Type one class per line, or paste a file') : t('Or paste the rows here')}
        <textarea value={text} onChange={(e) => { setText(e.target.value); setPrev(null); }} rows={5} spellCheck={false} placeholder={lines ? 'Class 6A\nClass 6B' : (SAMPLES[kind] ?? '').trim()} /></label>
      <p><button className="btn" disabled={act.busy || !text.trim()} onClick={preview}>{t('Check')}</button></p>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {prev && (
        <section aria-live="polite" className="ibox-result">
          {prev.issues.length ? (
            <><Status kind="error">{t('{problems} in {rows}. Nothing has been created. Fix the file and check again.', { problems: pl('{n} problem', '{n} problems', prev.issues.length), rows: pl('{n} row', '{n} rows', prev.rows) })}</Status>
              <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('Row')}</th><th>{t('Column')}</th><th>{t('Problem')}</th></tr></thead><tbody>{prev.issues.slice(0, 100).map((i, n) => <tr key={n}><td>{i.row}</td><td>{i.field}</td><td>{i.message}</td></tr>)}</tbody></table></div></>
          ) : (
            <><Status kind="ok">{pl('{n} row looks good.', '{n} rows look good.', prev.rows)}{will ? ` ${t('This will add {what}.', { what: will })}` : ''}</Status>
              {mailConfigured && !!s?.newGuardians && <label className="check"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> {t('Email new people a link to choose their password')}</label>}
              <p><button className="btn" disabled={act.busy} onClick={apply}>{pl('Import {n} row', 'Import {n} rows', prev.rows)}</button></p></>)}
        </section>)}
    </div>
  );
}
