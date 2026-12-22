import { useState } from 'react';
import { t } from './i18n';
import type { Role } from './api';
import { HUBS, MODULES } from './nav';
import type { Hub } from './nav';
import { Link } from './router';
import { Empty, PageHead } from './ui';

const ORDER: Hub[] = ['teaching', 'money', 'communicate', 'admin'];

/**
 * Modules: every screen this person may open, grouped by job, with one line each and a search box.
 * With `hub` it is the short page behind one menu entry (Teaching, Money, Communicate, Admin); without it, the full list.
 */
export function Modules({ role, hub }: { role: Role; hub?: Hub }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLocaleLowerCase();
  const mine = MODULES.filter((m) => m.roles.includes(role) && (!hub || m.hub === hub));
  const shown = mine.filter((m) => !needle || `${t(m.label)} ${t(m.sub)}`.toLocaleLowerCase().includes(needle));
  const hubs = hub ? [hub] : ORDER.filter((h) => shown.some((m) => m.hub === h));
  return (
    <>
      {hub ? <PageHead title={HUBS[hub].title} sub={HUBS[hub].sub} /> : <PageHead title="Modules" sub="Every part of SchoolKick that you can use. Search by name." />}
      {mine.length > 6 && <label className="modules-search">{t('Search modules')}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" enterKeyHint="search" /></label>}
      <p className="sr" role="status" aria-live="polite">{t('{n} modules', { n: shown.length })}</p>
      {!shown.length ? (needle ? <Empty title={t('No module matches that')} hint={t('Try a shorter word, such as fees or marks.')} /> : <Empty title={t('Nothing extra here yet')} hint={t('Everything you can use is in the menu.')} />) : hubs.map((h) => (
        <section key={h} className="modules-group" aria-labelledby={`mg-${h}`}>
          {!hub && <h2 id={`mg-${h}`}><Link to={HUBS[h].to}>{t(HUBS[h].title)}</Link></h2>}
          <ul className="modules">{shown.filter((m) => m.hub === h).map((m) => (
            <li key={m.to}><Link to={m.to}><b>{t(m.label)}</b><span>{t(m.sub)}</span></Link></li>))}
          </ul>
        </section>))}
      {hub && <p><Link className="link" to="/modules">{t('All modules')}</Link></p>}
    </>
  );
}
