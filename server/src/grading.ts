export type Band = { min: number; grade: string };
export type Entry = { status: 'scored' | 'absent' | 'exempt' | 'missing'; score: number | null };
/** Round half up to dp decimals without binary-float surprises (2.675 -> 2.68). */
export const roundHalfUp = (n: number, dp = 1) => { const f = 10 ** dp; return Math.round((n + 1e-9) * f) / f; };
export const gradeFor = (pct: number, bands: Band[]) => [...bands].sort((a, b) => b.min - a.min).find((b) => pct >= b.min)?.grade ?? bands.at(-1)?.grade ?? '';
/**
 * Weighted percentage for one subject. `scored` counts at score/max; `missing` counts as 0 (the work was due and not handed in);
 * `absent` and `exempt` leave the assessment out and the remaining weights are re-based. Returns null when nothing counts.
 */
export function subjectPercent(items: { entry: Entry; max: number; weight: number }[]): number | null {
  let num = 0, den = 0;
  for (const i of items) {
    if (i.entry.status === 'absent' || i.entry.status === 'exempt') continue;
    const pct = i.entry.status === 'scored' ? (i.entry.score! / i.max) * 100 : 0;
    num += pct * i.weight; den += i.weight;
  }
  return den ? roundHalfUp(num / den, 1) : null;
}
