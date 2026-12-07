import { useState } from 'react';
import { api } from './api';
import { Status, useAction } from './ui';

const WEBSITE_SCOPES = ['people:read', 'people:write', 'imports:write', 'attendance:read', 'auth:login', 'sso:issue', 'enquiries:write'];
const Copy = ({ text, label }: { text: string; label: string }) => {
  const [done, setDone] = useState(false);
  return <button type="button" className="btn secondary small" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }); }}>{done ? 'Copied' : label}</button>;
};
const Code = ({ text, label }: { text: string; label: string }) => <div className="code-block"><pre tabIndex={0} aria-label={label}>{text}</pre><Copy text={text} label="Copy" /></div>;

/** Two guided connections: a school website (sign-in and enrolment) and an AI assistant (MCP). Each creates a key and shows ready-to-paste settings once. */
export function ConnectPanel({ onCreated }: { onCreated: () => void }) {
  const site = useAction(), agent = useAction();
  const [siteKey, setSiteKey] = useState(''), [agentKey, setAgentKey] = useState('');
  const origin = location.origin;
  const make = async (name: string, scopes: string[]) => { const r = await api<{ secret: string }>('POST', '/api-keys', { name, scopes }); onCreated(); return r.secret; };
  const loginCode = (k: string) => `// On YOUR web server (never in the browser): check a teacher, student or parent and send them into the app.
const r = await fetch('${origin}/api/v1/public/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ${k}' },
  body: JSON.stringify({ email, password }),     // add code: '123456' when the person uses two-step sign-in
});
const { ok, user, appUrl } = await r.json();       // user.roles tells you teacher, guardian, learner, owner...
// Redirect the visitor to appUrl. It signs them in once and expires in 5 minutes.

// Already signed them in yourself? Skip the password and vouch for them:
// POST ${origin}/api/v1/public/sso/link   { "email": "...", "next": "/fees" }   (teachers, parents and learners only)`;
  const enrolCode = (k: string) => `# Add a student with their class and parent in one call
curl -X POST ${origin}/api/v1/public/learners \\
  -H "Authorization: Bearer ${k}" -H "content-type: application/json" \\
  -d '{"name":"Asha Rao","externalId":"S-001","classes":["Class 6A"],"guardians":[{"email":"meera@example.com","name":"Meera Rao"}]}'

# Or upload a whole CSV (add &dryRun=1 to only check it)
curl -X POST "${origin}/api/v1/public/imports?kind=learners" -H "Authorization: Bearer ${k}" --data-binary @students.csv`;
  const mcpJson = (k: string) => JSON.stringify({ mcpServers: { schoolkick: { type: 'http', url: `${origin}/mcp`, headers: { Authorization: `Bearer ${k}` } } } }, null, 2);
  const cli = (k: string) => `claude mcp add --transport http schoolkick ${origin}/mcp --header "Authorization: Bearer ${k}"`;
  return (
    <div className="connect">
      <section className="card connect-card" aria-labelledby="c-site">
        <h2 id="c-site">Connect your school website</h2>
        <p className="muted">Let teachers, students, parents and administrators sign in from your website, and add students and parents from it. Your website talks to SchoolKick with a key; people never see the key.</p>
        <p><button className="btn" disabled={site.busy} onClick={() => site.run(async () => { setSiteKey(await make('Website', WEBSITE_SCOPES)); })}>Create a website key</button></p>
        {site.msg && <Status kind={site.msg.kind}>{site.msg.text}</Status>}
        {siteKey && <><Status kind="info">Copy this now. It is shown once, and it belongs on your web server only.</Status>
          <p><code className="secret">{siteKey}</code> <Copy text={siteKey} label="Copy key" /></p>
          <h3>Sign-in</h3><Code label="Sign-in example" text={loginCode(siteKey)} />
          <h3>Enrolment</h3><Code label="Enrolment example" text={enrolCode(siteKey)} /></>}
        <p className="muted small">To open an administrator’s account from your site, check the password with <code>/public/auth/login</code>; links without a password are refused for staff unless the key has the admin scope.</p>
      </section>
      <section className="card connect-card" aria-labelledby="c-ai">
        <h2 id="c-ai">Run the school with an AI assistant</h2>
        <p className="muted">Connect Claude, Cursor or any MCP-compatible assistant. It can add classes, teachers, students and parents, read attendance and use every part of the app, as you. Every change is in the audit log. Revoke the key to cut it off.</p>
        <p><button className="btn" disabled={agent.busy} onClick={() => agent.run(async () => { setAgentKey(await make('AI assistant', ['admin'])); })}>Create an assistant key</button></p>
        {agent.msg && <Status kind={agent.msg.kind}>{agent.msg.text}</Status>}
        {agentKey && <><Status kind="info">This key has full control of your school. Copy it now; it is shown once.</Status>
          <h3>Claude Code</h3><Code label="Claude Code command" text={cli(agentKey)} />
          <h3>Other assistants (settings file)</h3><Code label="MCP settings" text={mcpJson(agentKey)} />
          <p className="muted small">Assistants that only start local programs can use <code>mcp/schoolkick-mcp.mjs</code> from the SchoolKick repository with <code>SCHOOLKICK_URL={origin}</code> and <code>SCHOOLKICK_API_KEY</code> set.</p></>}
      </section>
    </div>
  );
}
