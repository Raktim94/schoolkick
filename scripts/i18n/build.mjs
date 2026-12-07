// Builds web/src/i18n/<lang>.ts from scripts/i18n/<lang>.txt. Line N of each .txt is the translation of key N in keys.json
// ("N|text"). Checks numbering, placeholders and edge spaces so a shifted line can never ship. Run: node scripts/i18n/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('./', import.meta.url), out = new URL('../../web/src/i18n/', import.meta.url);
const keys = JSON.parse(readFileSync(new URL('keys.json', here), 'utf8'));
const LANGS = ['zh', 'es', 'fr', 'ar', 'bn', 'pt', 'ru', 'ur', 'id'];
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
let bad = 0;
for (const l of LANGS) {
  const lines = readFileSync(new URL(`${l}.txt`, here), 'utf8').replace(/\n$/, '').split('\n');
  if (lines.length !== keys.length) { console.error(`${l}: ${lines.length} lines, expected ${keys.length}`); bad++; continue; }
  const rows = [];
  lines.forEach((ln, i) => {
    const m = /^(\d+)\|(.*)$/.exec(ln);
    if (!m || +m[1] !== i + 1) { console.error(`${l}: line ${i + 1} is misnumbered: ${ln.slice(0, 40)}`); bad++; return; }
    let v = m[2]; const k = keys[i];
    if (/^\s/.test(k) && !/^\s/.test(v)) v = ' ' + v;
    if (/\s$/.test(k) && !/\s$/.test(v)) v += ' ';
    if ((k.match(/\{\w+\}/g) ?? []).sort().join() !== (v.match(/\{\w+\}/g) ?? []).sort().join()) { console.error(`${l}: placeholder mismatch on line ${i + 1}`); bad++; }
    if (!v.trim()) { console.error(`${l}: empty line ${i + 1}`); bad++; }
    rows.push(`  ${q(k)}: ${q(v)},`);
  });
  writeFileSync(new URL(`${l}.ts`, out), `// ${l}: machine-assisted draft, NOT reviewed by a native speaker yet (issue #53). Generated from scripts/i18n/${l}.txt by scripts/i18n/build.mjs: edit the .txt and rebuild.\nexport const ${l}: Record<string, string> = {\n${rows.join('\n')}\n};\n`);
}
if (bad) process.exit(1);
console.log(`built ${LANGS.length} dictionaries x ${keys.length} strings`);
