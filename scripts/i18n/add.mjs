// Adds interface strings to every dictionary in one step. Usage: node scripts/i18n/add.mjs strings.json
// strings.json = { "English text": { "hi": "...", "zh": "...", "es": "...", "fr": "...", "ar": "...", "bn": "...", "pt": "...", "ru": "...", "ur": "...", "id": "..." } }
// Appends to keys.json and each scripts/i18n/<lang>.txt, appends to web/src/i18n/hi.ts (Hindi has no .txt), then rebuilds the dictionaries.
// All translations added this way are drafts without native-speaker review. A string already present is skipped.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const here = new URL('./', import.meta.url), web = new URL('../../web/src/i18n/', import.meta.url);
const LANGS = ['hi', 'zh', 'es', 'fr', 'ar', 'bn', 'pt', 'ru', 'ur', 'id'];
const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const keys = JSON.parse(readFileSync(new URL('keys.json', here), 'utf8'));
const hiSrc = readFileSync(new URL('hi.ts', web), 'utf8');
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
let added = 0, hiAdd = '';
for (const [en, tr] of Object.entries(input)) {
  const miss = LANGS.filter((l) => !tr[l]); if (miss.length) throw new Error(`"${en}" lacks ${miss.join(',')}`);
  if (keys.includes(en)) continue;
  keys.push(en); added++;
  for (const l of LANGS.filter((x) => x !== 'hi')) { const f = new URL(`${l}.txt`, here); writeFileSync(f, readFileSync(f, 'utf8').replace(/\n?$/, '\n') + `${keys.length}|${tr[l]}\n`); }
  if (!hiSrc.includes(`${q(en)}:`)) hiAdd += `  ${q(en)}: ${q(tr.hi)},\n`;
}
writeFileSync(new URL('keys.json', here), '[\n' + keys.map((k) => JSON.stringify(k)).join(',\n') + '\n]\n');
if (hiAdd) writeFileSync(new URL('hi.ts', web), hiSrc.replace(/\n};\s*$/, `\n${hiAdd}};\n`));
execFileSync('node', [new URL('build.mjs', here).pathname], { stdio: 'inherit' });
console.log(`added ${added} strings (drafts, no native-speaker review)`);
