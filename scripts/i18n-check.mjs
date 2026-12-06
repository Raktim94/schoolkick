// Fails when a page title or subtitle written as a literal in the web app has no Hindi entry.
// It covers PageHead and RecordsScreen headings, the strings every screen shows first. Run: node scripts/i18n-check.mjs
import { readFileSync, readdirSync } from 'node:fs';
const dir = new URL('../web/src/', import.meta.url);
const hi = readFileSync(new URL('i18n/hi.ts', dir), 'utf8');
const has = (s) => hi.includes(`'${s.replace(/'/g, "\\'")}'`) || hi.includes(`"${s}"`);
const missing = [];
for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx'))) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(/<(?:PageHead|RecordsScreen)\b[^>]*?\btitle=(?:"([^"]+)"|'([^']+)')(?:[^>]*?\bsub=(?:"([^"]+)"|'([^']+)'))?/g)) {
    for (const s of [m[1] ?? m[2], m[3] ?? m[4]]) if (s && !has(s)) missing.push(`${f}: ${s}`);
  }
}
if (missing.length) { console.error(`Missing Hindi entries (${missing.length}):\n${missing.join('\n')}`); process.exit(1); }
console.log('i18n ok: every literal page title and subtitle has a Hindi entry');
