// Interface language. English text is the key: t('Fees') returns the Hindi string when Hindi is chosen and the same English
// text when no translation exists, so an untranslated screen degrades to English instead of breaking.
// The Hindi dictionary is a draft: it has NOT been reviewed by a native speaker yet (see issue #53).
import { useSyncExternalStore } from 'react';
import { hi } from './hi';

export type Locale = 'en' | 'hi';
export const LOCALES: { id: Locale; label: string; dir: 'ltr' | 'rtl' }[] = [{ id: 'en', label: 'English', dir: 'ltr' }, { id: 'hi', label: 'हिन्दी', dir: 'ltr' }];
const KEY = 'sk.lang';
const DICT: Record<Locale, Record<string, string>> = { en: {}, hi };
const fromBrowser = (): Locale => (navigator.language?.toLowerCase().startsWith('hi') ? 'hi' : 'en');
const read = (): Locale => { try { const v = localStorage.getItem(KEY); if (v === 'en' || v === 'hi') return v; } catch { /* storage blocked */ } return fromBrowser(); };

let current: Locale = read();
const subs = new Set<() => void>();
const apply = () => { const l = LOCALES.find((x) => x.id === current)!; document.documentElement.lang = l.id; document.documentElement.dir = l.dir; };
apply();

export const locale = () => current;
export function setLocale(l: Locale) { current = l; try { localStorage.setItem(KEY, l); } catch { /* ignore */ } apply(); subs.forEach((f) => f()); }
/** Subscribe a component so it re-renders when the language changes. */
export const useLocale = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => current);

/** Translate an English string. `vars` replaces {name} placeholders. */
export function t(s: string, vars?: Record<string, string | number>): string {
  const out = DICT[current][s] ?? s;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : out;
}

const tag = () => (current === 'hi' ? 'hi-IN' : undefined);
export const fmtDateLocale = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(tag(), o);
export const fmtNumber = (n: number, o?: Intl.NumberFormatOptions) => new Intl.NumberFormat(tag(), o).format(n);
export const localeTag = tag;
