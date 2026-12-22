import { RiComputerLine, RiExchangeLine, RiLogoutBoxRLine, RiMoonLine, RiSunLine } from '@remixicon/react';
import { CommandPalette, CommandPaletteItem, CommandPaletteSection } from '@/components/base/command-palette/command-palette';
import type { Role } from './api';
import { t } from './i18n';
import { ROLE_LABEL } from './nav';
import { navigate } from './router';
import type { Theme } from './ui';
import type { useRecordSearch } from './useSearch';

type Props = {
  open: boolean; setOpen: (v: boolean) => void; query: string; setQuery: (v: string) => void;
  search: ReturnType<typeof useRecordSearch>; pages: { to: string; label: string }[]; roles: Role[]; active: Role;
  has: (label: string) => boolean; setTheme: (v: Theme) => void; switchRole: (r: Role) => void; out: () => unknown;
};

/** Ctrl K: people, invoices, pages and actions. */
export function Palette({ open, setOpen, query, setQuery, search, pages, roles, active, has, setTheme, switchRole, out }: Props) {
  return (
    <CommandPalette isOpen={open} onOpenChange={setOpen} aria-label={t('Search people, invoices and pages')} placeholder={t(active === 'learner' ? 'Go to a page or run an action…' : 'Search people, invoices, pages and actions…')}
      inputValue={query} onInputChange={setQuery} filter={null}
      emptyState={query.trim().length >= 2 ? (search.state === 'loading' ? t('Searching…') : search.state === 'error' ? t('Search is not available right now.') : t('Nothing found. Try a name, an admission number, a phone number or an invoice number.')) : t('Nothing found.')}
      onAction={(k) => { const id = String(k);
        if (id.startsWith('go:')) navigate(id.slice(3));
        else if (id.startsWith('rec:')) navigate(id.slice(id.indexOf('|') + 1));
        else if (id.startsWith('theme:')) setTheme(id.slice(6) as Theme);
        else if (id.startsWith('role:')) switchRole(id.slice(5) as Role);
        else if (id === 'out') void out(); }}>
      {search.groups.map((g) => (
        <CommandPaletteSection key={g.type} title={t(g.type === 'learner' ? 'Learners' : g.type === 'staff' ? 'Staff' : 'Invoices')}>
          {g.items.map((h) => <CommandPaletteItem key={`${g.type}:${h.id}`} id={`rec:${g.type}:${h.id}|${h.to}`} textValue={h.title}><span className="hit"><b>{h.title}</b><small>{`${t(h.matched)}${h.subtitle ? ` · ${h.subtitle}` : ''}`}</small></span></CommandPaletteItem>)}
        </CommandPaletteSection>))}
      {pages.length > 0 && <CommandPaletteSection title={t('Pages')}>{pages.map((i) => <CommandPaletteItem key={i.to} id={`go:${i.to}`}>{t(i.label)}</CommandPaletteItem>)}</CommandPaletteSection>}
      {roles.length > 1 && has('View as') && <CommandPaletteSection title={t('View as')}>{roles.filter((r) => r !== active).map((r) => <CommandPaletteItem key={r} id={`role:${r}`} icon={RiExchangeLine}>{t(ROLE_LABEL[r])}</CommandPaletteItem>)}</CommandPaletteSection>}
      {(has('Light theme') || has('Dark theme') || has('Match system theme')) && <CommandPaletteSection title={t('Appearance')}>
        {has('Light theme') && <CommandPaletteItem id="theme:light" icon={RiSunLine}>{t('Light theme')}</CommandPaletteItem>}
        {has('Dark theme') && <CommandPaletteItem id="theme:dark" icon={RiMoonLine}>{t('Dark theme')}</CommandPaletteItem>}
        {has('Match system theme') && <CommandPaletteItem id="theme:auto" icon={RiComputerLine}>{t('Match system theme')}</CommandPaletteItem>}
      </CommandPaletteSection>}
      {has('Sign out') && <CommandPaletteSection title={t('Account')}><CommandPaletteItem id="out" icon={RiLogoutBoxRLine}>{t('Sign out')}</CommandPaletteItem></CommandPaletteSection>}
    </CommandPalette>
  );
}
