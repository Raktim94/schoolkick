// Interface language. English text is the key: t('Fees') returns the Hindi string when Hindi is chosen and the same English
// text when no translation exists, so an untranslated screen degrades to English instead of breaking.
// Every non-English dictionary is a draft that has NOT been reviewed by a native speaker yet (see issue #53).
import { useSyncExternalStore } from 'react';

export type Locale = 'en' | 'hi' | 'zh' | 'es' | 'fr' | 'ar' | 'bn' | 'pt' | 'ru' | 'ur' | 'id';
/** The ten most spoken languages besides English (Mandarin, Hindi, Spanish, French, Arabic, Bengali, Portuguese, Russian, Urdu, Indonesian), each named in its own script. */
export const LOCALES: { id: Locale; label: string; dir: 'ltr' | 'rtl'; tag: string }[] = [
  { id: 'en', label: 'English', dir: 'ltr', tag: 'en' }, { id: 'zh', label: '中文（简体）', dir: 'ltr', tag: 'zh-CN' }, { id: 'hi', label: 'हिन्दी', dir: 'ltr', tag: 'hi-IN' },
  { id: 'es', label: 'Español', dir: 'ltr', tag: 'es' }, { id: 'fr', label: 'Français', dir: 'ltr', tag: 'fr' }, { id: 'ar', label: 'العربية', dir: 'rtl', tag: 'ar' },
  { id: 'bn', label: 'বাংলা', dir: 'ltr', tag: 'bn-BD' }, { id: 'pt', label: 'Português', dir: 'ltr', tag: 'pt' }, { id: 'ru', label: 'Русский', dir: 'ltr', tag: 'ru' },
  { id: 'ur', label: 'اردو', dir: 'rtl', tag: 'ur' }, { id: 'id', label: 'Bahasa Indonesia', dir: 'ltr', tag: 'id' },
];
const KEY = 'sk.lang';
// Each dictionary is its own chunk, fetched only when that language is chosen. Until it arrives the screen shows English.
const LOADERS: Record<Exclude<Locale, 'en'>, () => Promise<Record<string, string>>> = {
  hi: () => import('./hi').then((m) => m.hi), zh: () => import('./zh').then((m) => m.zh), es: () => import('./es').then((m) => m.es), fr: () => import('./fr').then((m) => m.fr),
  ar: () => import('./ar').then((m) => m.ar), bn: () => import('./bn').then((m) => m.bn), pt: () => import('./pt').then((m) => m.pt), ru: () => import('./ru').then((m) => m.ru),
  ur: () => import('./ur').then((m) => m.ur), id: () => import('./id').then((m) => m.id),
};
const DICT: Partial<Record<Locale, Record<string, string>>> = {};
const known = (v: string | null): v is Locale => LOCALES.some((l) => l.id === v);
const fromBrowser = (): Locale => { for (const raw of navigator.languages ?? [navigator.language]) { const base = raw?.toLowerCase().split('-')[0]; if (known(base)) return base; } return 'en'; };
const read = (): Locale => { try { const v = localStorage.getItem(KEY); if (known(v)) return v; } catch { /* storage blocked */ } return fromBrowser(); };

let current: Locale = read();
const subs = new Set<() => void>();
const apply = () => { const l = LOCALES.find((x) => x.id === current)!; document.documentElement.lang = l.id; document.documentElement.dir = l.dir; };
const load = (l: Locale) => { if (l === 'en' || DICT[l]) return; LOADERS[l]().then((d) => { DICT[l] = d; if (current === l) subs.forEach((f) => f()); }, () => { /* offline: stay in English */ }); };
apply(); load(current);

export const locale = () => current;
export function setLocale(l: Locale) { current = l; try { localStorage.setItem(KEY, l); } catch { /* ignore */ } apply(); load(l); subs.forEach((f) => f()); }
/** Subscribe a component so it re-renders when the language changes. */
export const useLocale = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => current);

/** Translate an English string. `vars` replaces {name} placeholders. */
export function t(s: string, vars?: Record<string, string | number | null | undefined>): string {
  const out = DICT[current]?.[s] ?? s;
  return vars ? out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m)) : out;
}

const tag = () => (current === 'en' ? undefined : LOCALES.find((x) => x.id === current)!.tag);
export const fmtDateLocale = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleDateString(tag(), o);
export const fmtNumber = (n: number, o?: Intl.NumberFormatOptions) => new Intl.NumberFormat(tag(), o).format(n);
export const localeTag = tag;

/** Pick the singular or plural English text by count, then translate it. Both texts carry {n}; languages without plurals can use the same string for both. */
export const pl = (one: string, other: string, n: number) => t(n === 1 ? one : other, { n });
