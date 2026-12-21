// Fails when a page title or subtitle written as a literal in the web app is missing from any of the 10 dictionaries.
// It covers PageHead and RecordsScreen headings, the strings every screen shows first. Run: node scripts/i18n-check.mjs
import { readFileSync, readdirSync } from 'node:fs';
const dir = new URL('../web/src/', import.meta.url);
const LANGS = ['hi', 'zh', 'es', 'fr', 'ar', 'bn', 'pt', 'ru', 'ur', 'id'];
const dicts = LANGS.map((l) => [l, readFileSync(new URL(`i18n/${l}.ts`, dir), 'utf8')]);
const has = (d, s) => d.includes(`'${s.replace(/'/g, "\\'")}'`) || d.includes(`"${s}"`);
const missing = [];
for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx'))) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(/<(?:PageHead|RecordsScreen)\b[^>]*?\btitle=(?:"([^"]+)"|'([^']+)')(?:[^>]*?\bsub=(?:"([^"]+)"|'([^']+)'))?/g)) {
    for (const s of [m[1] ?? m[2], m[3] ?? m[4]]) if (s) for (const [l, d] of dicts) if (!has(d, s)) missing.push(`${l} ${f}: ${s}`);
  }
}
// The setup, import and connect screens translate their whole body, so every literal passed to t() or pl() must exist too.
const lit = String.raw`'((?:[^'\\]|\\.)*)'`;
for (const f of ['Setup.tsx', 'ImportBox.tsx', 'Connect.tsx', 'ImportCentre.tsx', 'LearnerConsents.tsx', 'Worklist.tsx', 'Modules.tsx', 'NextStep.tsx', 'Guardian.tsx', 'Marks.tsx', 'Attendance.tsx', 'App.tsx', 'Recycle.tsx', 'toast.tsx', 'DataRights.tsx']) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(new RegExp(String.raw`\b(?:t|pl)\(\s*${lit}(?:\s*,\s*${lit})?`, 'g')))
    for (const raw of [m[1], m[2]]) { if (!raw) continue; const s = raw.replace(/\\'/g, "'"); for (const [l, d] of dicts) if (!has(d, s)) missing.push(`${l} ${f}: ${s}`); }
}
// Screens whose words live in data tables (menu, modules, playbook steps, next-step cards): every label, line, hint and button must exist too.
const prop = new RegExp(String.raw`\b(?:label|sub|title|when|hint|count|happened|next|go):\s*${lit}`, 'g');
for (const f of ['nav.ts', 'Playbooks.tsx', 'NextStep.tsx']) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(prop)) { const s = m[1].replace(/\\'/g, "'"); for (const [l, d] of dicts) if (!has(d, s)) missing.push(`${l} ${f}: ${s}`); }
}
if (missing.length) { console.error(`Missing translations (${missing.length}):\n${missing.join('\n')}`); process.exit(1); }
console.log('i18n ok: every literal page title, subtitle and setup/import/connect string has an entry in all 10 languages');
