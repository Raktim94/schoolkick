// Fails when a page title or subtitle written as a literal in the web app is missing from any of the 10 dictionaries.
// It covers PageHead and RecordsScreen headings, the strings every screen shows first. Run: node scripts/i18n-check.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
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
// Every file: each literal passed to t(), pl(), confirmDialog() or promptDialog() must exist too, so a new file is covered without being listed here.
const lit = String.raw`'((?:[^'\\]|\\.)*)'`;
const need = (f, raw) => { if (!raw) return; const s = raw.replace(/\\'/g, "'"); for (const [l, d] of dicts) if (!has(d, s)) missing.push(`${l} ${f}: ${s}`); };
const all = readdirSync(dir).filter((n) => /\.tsx?$/.test(n));
for (const f of all) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(new RegExp(String.raw`(?<![.\w])(?:t|pl)\(\s*${lit}(?:\s*,\s*${lit})?`, 'g'))) { need(f, m[1]); need(f, m[2]); }
  // The app's own dialogs translate what they are given.
  for (const m of src.matchAll(new RegExp(String.raw`\bconfirmDialog\(\s*${lit}(?:\s*,\s*${lit})?`, 'g'))) { need(f, m[1]); need(f, m[2]); }
  for (const m of src.matchAll(new RegExp(String.raw`\bpromptDialog\(\s*${lit}\s*,\s*${lit}(?:\s*,\s*${lit})?`, 'g'))) { need(f, m[1]); need(f, m[2]); need(f, m[3]); }
}
// Words kept in tables and translated where they are shown: help steps, progress card headings and profile field names.
const table = (f, from, to) => { const src = readFileSync(new URL(f, dir), 'utf8'); const i = src.indexOf(from), j = src.indexOf(to, i); if (i < 0 || j < 0) { missing.push(`${f}: table "${from}" not found`); return ''; } return src.slice(i, j); };
for (const m of table('help.ts', 'const HELP', '\n};').matchAll(new RegExp(lit, 'g'))) if (/ /.test(m[1]) && !m[1].endsWith('.md')) need('help.ts', m[1]);
for (const m of table('ProgressCard.tsx', 'const STAGES', 'const ABILITIES').matchAll(new RegExp(String.raw`, ${lit}\]`, 'g'))) need('ProgressCard.tsx', m[1]);
for (const m of table('ProgressCard.tsx', 'const TEXT', 'const cap').matchAll(new RegExp(String.raw`, ${lit}\]`, 'g'))) need('ProgressCard.tsx', m[1]);
for (const m of table('ProfileHistory.tsx', 'const LABEL', '\n').matchAll(new RegExp(String.raw`: ${lit}`, 'g'))) need('ProfileHistory.tsx', m[1]);
for (const w of ['Awareness', 'Sensitivity', 'Creativity', 'Beginner', 'Proficient', 'Advanced', 'given', 'refused', 'not asked', 'date of birth', 'gender', 'class', 'APAAR consent']) need('server values', w);
// Screens whose words live in data tables (menu, modules, playbook steps, next-step cards): every label, line, hint and button must exist too.
const prop = new RegExp(String.raw`\b(?:label|sub|title|when|hint|count|happened|next|go):\s*${lit}`, 'g');
for (const f of ['nav.ts', 'Playbooks.tsx', 'NextStep.tsx']) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(prop)) { const s = m[1].replace(/\\'/g, "'"); for (const [l, d] of dicts) if (!has(d, s)) missing.push(`${l} ${f}: ${s}`); }
}

// Words typed straight into a screen (JSX text, placeholders, labels, hints) cannot be translated. Converted files must stay at zero;
// older files are listed with their current count in i18n-baseline.json and may only go down. After converting text, run with --update.
// PageHead and RecordsScreen headings are checked above and translated by the component itself.
const ATTR = new Set(['placeholder', 'aria-label', 'title', 'label', 'hint', 'alt', 'caption']);
const hard = (f) => {
  const src = ts.createSourceFile(f, readFileSync(new URL(f, dir), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [], word = (x) => /[A-Za-z]{2}/.test(x.replace(/&\w+;/g, ''));
  const walk = (n) => {
    if (ts.isJsxText(n) && word(n.text) && n.parent.openingElement?.tagName.getText() !== 'code') found.push(n.text.trim());
    if (ts.isJsxAttribute(n) && ATTR.has(n.name.getText()) && n.initializer && ts.isStringLiteral(n.initializer) && word(n.initializer.text)
      && !/^(PageHead|RecordsScreen)$/.test(n.parent.parent.tagName.getText())) found.push(n.initializer.text);
    ts.forEachChild(n, walk);
  };
  walk(src);
  return found;
};
const baseFile = new URL('./i18n-baseline.json', import.meta.url);
const counts = Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith('.tsx')).sort().map((f) => [f, hard(f)]).filter(([, l]) => l.length).map(([f, l]) => [f, l]));
if (process.argv.includes('--update')) writeFileSync(baseFile, JSON.stringify(Object.fromEntries(Object.entries(counts).map(([f, l]) => [f, l.length])), null, 1) + '\n');
const baseline = JSON.parse(readFileSync(baseFile, 'utf8'));
for (const [f, l] of Object.entries(counts)) if (l.length > (baseline[f] ?? 0)) missing.push(`${f}: ${l.length} hard-coded strings, ${baseline[f] ?? 0} allowed. Wrap new text in t(). Found: ${l.slice(0, 8).join(' | ')}`);
if (missing.length) { const u = [...new Set(missing)]; console.error(`Missing translations (${u.length}):\n${u.join('\n')}`); process.exit(1); }
console.log('i18n ok: every literal page title, subtitle, translated string, dialog and help step has an entry in all 10 languages');
