/*
 * The logic behind the mark sheet's keyboard grid, kept free of React so it can be tested on its own.
 * A cell holds what the teacher typed: a number, or A (absent), E (exempt) or M (missing). Empty means no entry yet.
 */
export type Status = 'scored' | 'absent' | 'exempt' | 'missing';
export type Parsed = { kind: 'empty' } | { kind: 'ok'; status: Status; score: number | null } | { kind: 'error'; why: 'over' | 'bad' };

const WORDS: [RegExp, Status][] = [[/^(a|ab|abs|absent)$/i, 'absent'], [/^(e|ex|exempt)$/i, 'exempt'], [/^(m|miss|missing)$/i, 'missing']];

export function parseCell(raw: string, max: number): Parsed {
  const t = raw.trim();
  if (!t) return { kind: 'empty' };
  for (const [re, status] of WORDS) if (re.test(t)) return { kind: 'ok', status, score: null };
  const n = t.replace(/^(\d+),(\d+)$/, '$1.$2');            // 42,5 is 42.5
  if (!/^\d+(\.\d{1,2})?$/.test(n)) return { kind: 'error', why: 'bad' };
  const score = Number(n);
  return score > max ? { kind: 'error', why: 'over' } : { kind: 'ok', status: 'scored', score };
}

export const cellText = (status: string | null, score: number | null): string =>
  status === 'scored' && score !== null ? String(score) : status === 'absent' ? 'A' : status === 'exempt' ? 'E' : status === 'missing' ? 'M' : '';

export type PasteRow = { id: string; name: string; studentId: string | null };
export type PastePlan = { assignments: { id: string; text: string }[]; ignored: number; byName: boolean; single: boolean };

/**
 * Turn text copied from a spreadsheet into cells. One column fills down from the focused row. Two or more columns whose first column
 * names learners (by name or student ID) are matched by that label, in any order, and unknown labels are reported rather than guessed.
 * One single value is an ordinary paste and is left to the browser.
 */
export function planPaste(text: string, rows: PasteRow[], from: number): PastePlan {
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  if (!lines.length) return { assignments: [], ignored: 0, byName: false, single: false };
  if (lines.length === 1 && !lines[0]!.includes('\t')) return { assignments: [], ignored: 0, byName: false, single: true };
  let table = lines.map((l) => l.split('\t').map((c) => c.trim()));
  const key = (c: string) => c.toLowerCase();
  const find = (label: string) => rows.find((r) => key(r.name) === key(label) || (!!r.studentId && key(r.studentId) === key(label)));
  const labelled = table.filter((c) => c.length > 1 && find(c[0]!)).length;
  if (table.length > 1 && labelled === 0) {                    // a header row such as "Marks" is not a mark
    const first = table[0]!, last = first[first.length - 1]!;
    if (parseCell(last, Infinity).kind === 'error') table = table.slice(1);
  }
  const lastCell = (c: string[]) => c[c.length - 1] ?? '';
  const byName = labelled > 0 && labelled >= Math.ceil(table.length / 2);
  if (byName) {
    const out: { id: string; text: string }[] = []; let ignored = 0;
    for (const c of table) { const r = c.length > 1 ? find(c[0]!) : undefined; if (r) out.push({ id: r.id, text: lastCell(c) }); else ignored++; }
    return { assignments: out, ignored, byName: true, single: false };
  }
  const room = Math.max(0, rows.length - from), take = table.slice(0, room);
  return { assignments: take.map((c, i) => ({ id: rows[from + i]!.id, text: lastCell(c) })), ignored: table.length - take.length, byName: false, single: false };
}
