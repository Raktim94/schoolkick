import { t } from './i18n';
import { useState } from 'react';
import { api } from './api';
import { PageHead, Status, useAction } from './ui';
import { RecordsScreen } from './Records';
import { ConnectPanel } from './Connect';
import type { Section } from './Records';

const SCOPE_OPTS: [string, string][] = [['enquiries:write', 'Receive enquiries'], ['learners:read', 'Read learners'], ['admissions:read', 'Read admission counts'], ['invoices:read', 'Check invoices'], ['people:read', 'Read classes, teachers and parents'], ['people:write', 'Add students, parents and classes'], ['imports:write', 'Upload CSV files'], ['attendance:read', 'Read attendance'], ['auth:login', 'Check passwords for your website'], ['sso:issue', 'Sign people in from your website'], ['learner-accounts:write', 'Give students their own sign-in'], ['admin', 'Everything (AI assistants only)']];

/** Keys, webhooks and the website form. Secrets are shown once, here, and never again. */
export function IntegrationsScreen({ owner }: { owner: boolean }) {
  const act = useAction();
  const [snippet, setSnippet] = useState('');
  const [keysTick, setKeysTick] = useState(0);
  const sections: Section[] = [
    { id: 'enquiries', label: 'Enquiries', list: '/enquiries', listKey: 'enquiries', cols: [{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }, { key: 'message', label: 'Message' }, { key: 'source', label: 'From' }, { key: 'status', label: 'Status' }, { key: 'createdAt', label: 'Received', kind: 'time' }],
      actions: [{ label: 'Contacted', path: (r) => `/enquiries/${r.id}/status`, body: () => ({ status: 'contacted' }), when: (r) => r.status === 'new' }, { label: 'Close', path: (r) => `/enquiries/${r.id}/status`, body: () => ({ status: 'closed' }), when: (r) => r.status !== 'closed' }] },
    ...(owner ? [
      { id: 'keys', label: 'API keys', hint: 'A key can reach only the scopes you give it. Rotating replaces the secret at once.', list: '/api-keys', listKey: 'keys',
        create: { path: '/api-keys', fields: [{ name: 'name', label: 'Name' }, { name: 'scope', label: 'Scope', type: 'select' as const, options: SCOPE_OPTS, asList: 'scopes' }], button: 'Create key', reveal: (r: any) => `Key created. Secret: ${r.secret} — copy it now, it is not shown again.` },
        cols: [{ key: 'name', label: 'Name' }, { key: 'prefix', label: 'Starts with' }, { key: 'scopes', label: 'Scopes' }, { key: 'uses', label: 'Calls' }, { key: 'lastUsedAt', label: 'Last used', kind: 'time' as const }, { key: 'revoked', label: 'Revoked', kind: 'bool' as const }],
        actions: [{ label: 'Revoke', path: (r: any) => `/api-keys/${r.id}/revoke`, when: (r: any) => !r.revoked }] },
      { id: 'hooks', label: 'Webhooks', hint: 'We sign every delivery. Failed ones retry with growing gaps, then wait here.', list: '/webhooks', listKey: 'endpoints',
        create: { path: '/webhooks', fields: [{ name: 'url', label: 'https:// address' }, { name: 'event', label: 'Event', type: 'select' as const, asList: 'events', options: [['enquiry.created', 'Enquiry received'], ['admission.updated', 'Admission changed'], ['payment.settled', 'Payment settled']] }], button: 'Add', reveal: (r: any) => `Endpoint added. Signing secret: ${r.secret} — copy it now, it is not shown again.` },
        cols: [{ key: 'url', label: 'Address' }, { key: 'events', label: 'Events' }, { key: 'delivered', label: 'Delivered' }, { key: 'pending', label: 'Waiting' }, { key: 'dead', label: 'Gave up' }, { key: 'active', label: 'On', kind: 'bool' as const }],
        actions: [{ label: 'Turn off', path: (r: any) => `/webhooks/${r.id}/disable`, when: (r: any) => r.active }] },
      { id: 'dead', label: 'Failed deliveries', list: '/webhooks/dead', listKey: 'deliveries', cols: [{ key: 'event', label: 'Event' }, { key: 'url', label: 'Address' }, { key: 'attempts', label: 'Tries' }, { key: 'lastError', label: 'Last error' }],
        actions: [{ label: 'Try again', path: (r: any) => `/webhooks/deliveries/${r.id}/retry` }] }] as Section[] : []),
  ];
  return (
    <>
      <PageHead title="Website and AI" sub="Connect your website or an AI assistant, see enquiries, manage keys and signed webhooks." />
      {owner && (
        <div className="row">
          <button className="btn secondary" disabled={act.busy} onClick={() => act.run(async () => { const r = await api<{ html: string }>('POST', '/enquiry-form'); setSnippet(r.html); })}>{t('Get the website enquiry form')}</button>
        </div>)}
      {act.msg && <Status kind={act.msg.kind}>{act.msg.text}</Status>}
      {snippet && <><p className="muted">{t('Paste this into your website. Bots that fill the hidden field are ignored.')}</p><pre tabIndex={0}>{snippet}</pre></>}
      {owner && <ConnectPanel onCreated={() => setKeysTick((n) => n + 1)} />}
      <RecordsScreen key={keysTick} head={false} title="Website and AI" sub="" sections={sections} />
    </>
  );
}
