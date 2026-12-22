import { useState } from 'react';
import { api } from './api';
import { pl, t } from './i18n';
import { Status, useAction } from './ui';

type Issue = { row: number; field: string; message: string };
type Summary = { newClasses: number; newGuardians: number; links: number; enrolments: number; newLearnerAccounts?: number; consentRequests?: number };
type Waiting = { row: number; studentId: string; email: string; reason: string };
type Preview = { batchId: string; kind: string; rows: number; issues: Issue[]; summary: Summary; waiting?: Waiting[]; canApply: boolean };

/** Example files people can download, open in a spreadsheet and overwrite. */
export const SAMPLES: Record<string, string> = {
  classes: 'name\nClass 6A\nClass 6B\n',
  staff: 'name,email,role,employee_no,designation,classes\nTara Teacher,tara@example.com,teacher,T-01,Class teacher,Class 6A;Class 6B\n',
  learners: 'name,external_id,class,guardian_name,guardian_email\nAsha Rao,S-001,Class 6A,Meera Rao,meera@example.com\nBen Roy,S-002,Class 6A,Ravi Roy,ravi@example.com\n',
  guardians: 'name,email,student_id\nMeera Rao,meera@example.com,S-001\n',
  links: 'student_id,guardian_email,guardian_name\nS-001,meera@example.com,Meera Rao\nS-001,grandpa@example.com,Grandpa Rao\n',
  enrolments: 'student_id,class\nS-001,Class 6B\n',
  fees: 'external_id,kind,description,amount_minor,due_date\nS-001,tuition,Term 1,500000,2027-01-10\n',
  learner_accounts: 'student_id,email,date_of_birth\nS-001,asha@example.com,2010-04-12\n',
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
  // When the header cannot be understood, the server says which columns it saw and the person says which is which.
  const [cols, setCols] = useState<{ headers: string[]; missing: string[]; fields: string[]; used: Record<string, string> } | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const preview = () => act.run(async () => {
    try { setPrev(await api<Preview>('POST', `/imports/preview?kind=${kind}${Object.keys(map).length ? `&map=${encodeURIComponent(JSON.stringify(map))}` : ''}`, body(), 'text/csv')); setCols(null); }
    catch (e: any) { if (e.details?.columns) { setCols(e.details.columns); setPrev(null); } throw e; }
  });
  const apply = () => act.run(async () => {
    const r = await api<{ created: number; newAccounts: number; invited: number }>('POST', `/imports/${prev!.batchId}/apply${invite && mailConfigured ? '?invite=1' : ''}`);
    setPrev(null); setText(''); onDone?.();
    return [pl('Imported {n} record', 'Imported {n} records', r.created), r.newAccounts ? pl('{n} new sign-in', '{n} new sign-ins', r.newAccounts) : '', r.invited ? pl('{n} invitation on the way', '{n} invitations on the way', r.invited) : ''].filter(Boolean).join(', ') + '.';
  });
  const s = prev?.summary;
  const will = s && [s.newClasses && pl('{n} new class', '{n} new classes', s.newClasses), s.newGuardians && pl('{n} new parent account', '{n} new parent accounts', s.newGuardians), s.links && pl('{n} parent link', '{n} parent links', s.links), s.enrolments && pl('{n} class place', '{n} class places', s.enrolments), s.newLearnerAccounts && pl('{n} new student sign-in', '{n} new student sign-ins', s.newLearnerAccounts), s.consentRequests && pl('{n} request to a parent', '{n} requests to parents', s.consentRequests)].filter(Boolean).join(', ');
  return (
    <div className="ibox">
      {help && <p className="muted">{t(help)}</p>}
      <div className="ibox-actions">
        <button type="button" className="btn secondary" onClick={() => download(`schoolkick-${kind}-template.csv`, SAMPLES[kind] ?? `${header}\n`)}>{t('Download example')}</button>
        <label className="file-btn btn secondary">{t('Choose a file')}<input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.text().then((x) => { setText(x); setPrev(null); setCols(null); setMap({}); }); e.target.value = ''; }} /></label>
      </div>
      {header && !lines && <p className="muted small">{t('First row:')} <code>{header}</code>. {t('Only the first columns marked in the example are required.')}</p>}
      <label>{lines ? t('Type one class per line, or paste a file') : t('Or paste the rows here')}
        <textarea value={text} onChange={(e) => { setText(e.target.value); setPrev(null); setCols(null); setMap({}); }} rows={5} spellCheck={false} placeholder={lines ? 'Class 6A\nClass 6B' : (SAMPLES[kind] ?? '').trim()} /></label>
      <p><button className="btn" disabled={act.busy || !text.trim()} onClick={preview}>{t('Check')}</button></p>
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {cols && <fieldset className="row card static"><legend>{t('Which column is which?')}</legend>
        {cols.fields.map((f) => <label key={f}>{f.replace(/_/g, ' ')}{cols.missing.includes(f) ? ' *' : ''}<select value={map[f] ?? cols.used[f] ?? ''} onChange={(e) => setMap({ ...map, [f]: e.target.value })}><option value="">—</option>{cols.headers.filter(Boolean).map((h) => <option key={h} value={h}>{h}</option>)}</select></label>)}
        <button type="button" className="btn" disabled={act.busy || !Object.keys(map).length} onClick={preview}>{t('Check')}</button></fieldset>}
      {prev && (
        <section aria-live="polite" className="ibox-result">
          {prev.issues.length ? (
            <><Status kind="error">{t('{problems} in {rows}. Nothing has been created. Fix the file and check again.', { problems: pl('{n} problem', '{n} problems', prev.issues.length), rows: pl('{n} row', '{n} rows', prev.rows) })}</Status>
              <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('Row')}</th><th>{t('Column')}</th><th>{t('Problem')}</th></tr></thead><tbody>{prev.issues.slice(0, 100).map((i, n) => <tr key={n}><td>{i.row}</td><td>{i.field}</td><td>{i.message}</td></tr>)}</tbody></table></div></>
          ) : (
            <><Status kind="ok">{pl('{n} row looks good.', '{n} rows look good.', prev.rows)}{will ? ` ${t('This will add {what}.', { what: will })}` : ''}</Status>
              {!!prev.waiting?.length && <><h3>{t('Waiting for a parent')}</h3><p className="muted">{t('These students do not get a sign-in yet. A linked parent is asked to consent on their own screen.')}</p>
                <div className="scroll" tabIndex={0}><table className="table"><thead><tr><th>{t('Row')}</th><th>{t('Student ID')}</th><th>{t('Email')}</th><th>{t('Why')}</th></tr></thead><tbody>{prev.waiting.map((w) => <tr key={w.row}><td>{w.row}</td><td>{w.studentId}</td><td>{w.email}</td><td>{t(w.reason)}</td></tr>)}</tbody></table></div></>}
              {mailConfigured && !!(s?.newGuardians || s?.newLearnerAccounts) && <label className="check"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> {t('Email new people a link to choose their password')}</label>}
              <p><button className="btn" disabled={act.busy} onClick={apply}>{pl('Import {n} row', 'Import {n} rows', prev.rows)}</button></p></>)}
        </section>)}
    </div>
  );
}
