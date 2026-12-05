export type Instalment = { label: string; amountMinor: number; dueDate: string };
export type Concession = { id: string; percentBp: number | null; amountMinor: number | null; effectiveFrom: string; effectiveTo: string | null };

/**
 * Concession per instalment, in minor units, with no rounding drift: a percentage is applied per instalment (half up);
 * a fixed amount is split in proportion to the instalment sizes (largest remainder), and never exceeds what is owed.
 * A concession only applies to instalments due inside its effective dates.
 */
export function concessionShares(list: Instalment[], cs: Concession[]): { concessionMinor: number; concessionId: string | null }[] {
  const out = list.map(() => ({ concessionMinor: 0, concessionId: null as string | null }));
  for (const c of cs) {
    const eligible = list.map((i, n) => (i.dueDate >= c.effectiveFrom && (!c.effectiveTo || i.dueDate <= c.effectiveTo) ? n : -1)).filter((n) => n >= 0);
    if (!eligible.length) continue;
    const take = new Map<number, number>();
    if (c.percentBp) for (const n of eligible) take.set(n, Math.floor((list[n]!.amountMinor * c.percentBp + 5000) / 10000));
    else if (c.amountMinor) {
      const base = eligible.reduce((s, n) => s + list[n]!.amountMinor, 0), total = Math.min(c.amountMinor, base);
      const raw = eligible.map((n) => ({ n, exact: (total * list[n]!.amountMinor) / base }));
      let left = total - raw.reduce((s, r) => s + Math.floor(r.exact), 0);
      for (const r of raw) take.set(r.n, Math.floor(r.exact));
      for (const r of [...raw].sort((a, b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)) || a.n - b.n)) if (left > 0) { take.set(r.n, take.get(r.n)! + 1); left--; }
    }
    for (const [n, v] of take) {
      const room = list[n]!.amountMinor - out[n]!.concessionMinor;
      const add = Math.min(v, room);
      if (add > 0) { out[n]!.concessionMinor += add; out[n]!.concessionId = out[n]!.concessionId ?? c.id; }
    }
  }
  return out;
}
