import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const css = ['../../web/src/styles.css', '../../web/src/styles/app.css'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/:root\{--text-[^}]*\}/, '')).join('\n');

describe('one type and spacing scale', () => {
  it('sizes text from the type tokens', () => {
    const raw = [...css.matchAll(/font-size:\s*(\d*\.?\d+)rem/g)].map((m) => Number(m[1])).filter((v) => v >= 0.7 && v <= 2.2);
    assert.deepEqual(raw, [], 'use var(--text-…)');
  });
  it('spaces boxes from the spacing tokens', () => {
    const raw = [...css.matchAll(/(?<![-\w])(?:gap|row-gap|column-gap|margin|padding)(?:-[a-z-]+)?\s*:([^;{}]*)/g)]
      .flatMap((m) => [...m[1].matchAll(/(?<![\w.-])(\d*\.?\d+)rem/g)].map((n) => Number(n[1]))).filter((v) => v >= 0.2 && v <= 2.1);
    assert.deepEqual(raw, [], 'use var(--space-…)');
  });
});
