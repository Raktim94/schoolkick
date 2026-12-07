import { useState } from 'react';
import { api } from './api';
import { t } from './i18n';
import { Status, useAction } from './ui';

const WEBSITE_SCOPES = ['people:read', 'people:write', 'imports:write', 'attendance:read', 'auth:login', 'sso:issue', 'enquiries:write'];
const Copy = ({ text, label }: { text: string; label: string }) => {
  const [done, setDone] = useState(false);
  return <button type="button" className="btn secondary small" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }); }}>{done ? t('Copied') : label}</button>;
};
const Code = ({ text, label }: { text: string; label: string }) => <div className="code-block"><pre tabIndex={0} aria-label={label}>{text}</pre><Copy text={text} label={t('Copy')} /></div>;

/** Two guided connections: a school website (sign-in and enrolment) and an AI assistant (MCP). Each creates a key and shows ready-to-paste settings once. */
export function ConnectPanel({ onCreated }: { onCreated: () => void }) {
  const site = useAction(), agent = useAction();
  const [siteKey, setSiteKey] = useState(''), [agentKey, setAgentKey] = useState('');
  const origin = location.origin;
  const make = async (name: string, scopes: string[]) => { const r = await api<{ secret: string }>('POST', '/api-keys', { name, scopes }); onCreated(); return r.secret; };
  const loginCode = (k: string) => `// ${t('On YOUR web server (never in the browser): check a teacher, student or parent and send them into the app.')}
const r = await fetch('${origin}/api/v1/public/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ${k}' },
  body: JSON.stringify({ email, password }),     // ${t('add code: \'123456\' when the person uses two-step sign-in')}
});
const { ok, user, appUrl } = await r.json();       // ${t('user.roles tells you teacher, guardian, learner, owner...')}
// ${t('Redirect the visitor to appUrl. It opens a page with a Continue button; pressing it signs them in once, and the link expires in 5 minutes.')}

// ${t('Already signed them in yourself? Skip the password and vouch for them:')}
// POST ${origin}/api/v1/public/sso/link   { "email": "...", "next": "/fees" }   (${t('teachers, parents and learners only')})`;
  const enrolCode = (k: string) => `# ${t('Add a student with their class and parent in one call')}
curl -X POST ${origin}/api/v1/public/learners \\
  -H "Authorization: Bearer ${k}" -H "content-type: application/json" \\
  -d '{"name":"Asha Rao","externalId":"S-001","classes":["Class 6A"],"guardians":[{"email":"meera@example.com","name":"Meera Rao"}]}'

# ${t('Or upload a whole CSV (add &dryRun=1 to only check it)')}
curl -X POST "${origin}/api/v1/public/imports?kind=learners" -H "Authorization: Bearer ${k}" --data-binary @students.csv`;
  const mcpJson = (k: string) => JSON.stringify({ mcpServers: { schoolkick: { type: 'http', url: `${origin}/mcp`, headers: { Authorization: `Bearer ${k}` } } } }, null, 2);
  const cli = (k: string) => `claude mcp add --transport http schoolkick ${origin}/mcp --header "Authorization: Bearer ${k}"`;
  return (
    <div className="connect">
      <section className="card connect-card" aria-labelledby="c-site">
        <h2 id="c-site">{t('Connect your school website')}</h2>
        <p className="muted">{t('Let teachers, students, parents and administrators sign in from your website, and add students and parents from it. Your website talks to SchoolKick with a key; people never see the key.')}</p>
        <p><button className="btn" disabled={site.busy} onClick={() => site.run(async () => { setSiteKey(await make('Website', WEBSITE_SCOPES)); })}>{t('Create a website key')}</button></p>
        {site.msg && <Status kind={site.msg.kind}>{site.msg.text}</Status>}
        {siteKey && <><Status kind="info">{t('Copy this now. It is shown once, and it belongs on your web server only.')}</Status>
          <p><code className="secret">{siteKey}</code> <Copy text={siteKey} label={t('Copy key')} /></p>
          <h3>{t('Sign-in')}</h3><Code label={t('Sign-in example')} text={loginCode(siteKey)} />
          <h3>{t('Enrolment')}</h3><Code label={t('Enrolment example')} text={enrolCode(siteKey)} /></>}
        <p className="muted small">{t('To open an administrator’s account from your site, check the password with {path}; links without a password are refused for staff unless the key has the admin scope.', { path: '/public/auth/login' })}</p>
      </section>
      <section className="card connect-card" aria-labelledby="c-ai">
        <h2 id="c-ai">{t('Run the school with an AI assistant')}</h2>
        <p className="muted">{t('Connect Claude, Cursor or any MCP-compatible assistant. It can add classes, teachers, students and parents, read attendance and use every part of the app, as you. Every change is in the audit log. Revoke the key to cut it off.')}</p>
        <p><button className="btn" disabled={agent.busy} onClick={() => agent.run(async () => { setAgentKey(await make('AI assistant', ['admin'])); })}>{t('Create an assistant key')}</button></p>
        {agent.msg && <Status kind={agent.msg.kind}>{agent.msg.text}</Status>}
        {agentKey && <><Status kind="info">{t('This key has full control of your school. Copy it now; it is shown once.')}</Status>
          <h3>Claude Code</h3><Code label={t('Claude Code command')} text={cli(agentKey)} />
          <h3>{t('Other assistants (settings file)')}</h3><Code label={t('MCP settings')} text={mcpJson(agentKey)} />
          <p className="muted small">{t('Assistants that only start local programs can use {file} from the SchoolKick repository with {url} and {key} set.', { file: 'mcp/schoolkick-mcp.mjs', url: `SCHOOLKICK_URL=${origin}`, key: 'SCHOOLKICK_API_KEY' })}</p></>}
      </section>
    </div>
  );
}
