import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cellText, parseCell, planPaste } from '../../web/src/marksGrid.ts';

describe('mark grid: typing', () => {
  it('reads numbers, the A/E/M shortcuts, and refuses anything else with a reason', () => {
    assert.deepEqual(parseCell('42', 50), { kind: 'ok', status: 'scored', score: 42 });
    assert.deepEqual(parseCell(' 42.5 ', 50), { kind: 'ok', status: 'scored', score: 42.5 });
    assert.deepEqual(parseCell('42,5', 50), { kind: 'ok', status: 'scored', score: 42.5 }, 'a decimal comma is accepted');
    assert.deepEqual(parseCell('0', 50), { kind: 'ok', status: 'scored', score: 0 });
    assert.deepEqual(parseCell('50', 50), { kind: 'ok', status: 'scored', score: 50 });
    assert.deepEqual(parseCell('51', 50), { kind: 'error', why: 'over' });
    assert.deepEqual(parseCell('-1', 50), { kind: 'error', why: 'bad' });
    assert.deepEqual(parseCell('4x', 50), { kind: 'error', why: 'bad' });
    assert.deepEqual(parseCell('12.345', 50), { kind: 'error', why: 'bad' }, 'two decimals at most');
    assert.deepEqual(parseCell('', 50), { kind: 'empty' });
    assert.deepEqual(parseCell('a', 50), { kind: 'ok', status: 'absent', score: null });
    assert.deepEqual(parseCell('AB', 50), { kind: 'ok', status: 'absent', score: null });
    assert.deepEqual(parseCell('Absent', 50), { kind: 'ok', status: 'absent', score: null });
    assert.deepEqual(parseCell('e', 50), { kind: 'ok', status: 'exempt', score: null });
    assert.deepEqual(parseCell('M', 50), { kind: 'ok', status: 'missing', score: null });
  });
  it('shows an existing entry the way it is typed', () => {
    assert.equal(cellText('scored', 42), '42'); assert.equal(cellText('scored', 42.5), '42.5'); assert.equal(cellText('absent', null), 'A');
    assert.equal(cellText('exempt', null), 'E'); assert.equal(cellText('missing', null), 'M'); assert.equal(cellText(null, null), '');
  });
});

const ROWS = [{ id: 'a', name: 'Asha Demo', studentId: 'S1' }, { id: 'b', name: 'Ben Demo', studentId: 'S2' }, { id: 'c', name: 'Chitra Demo', studentId: 'S3' }, { id: 'd', name: 'Dev Demo', studentId: 'S4' }];
describe('mark grid: pasting a column', () => {
  it('fills down from the focused row, trimming the trailing blank line a spreadsheet adds', () => {
    const p = planPaste('30\n31\r\n32\n', ROWS, 1);
    assert.deepEqual(p.assignments, [{ id: 'b', text: '30' }, { id: 'c', text: '31' }, { id: 'd', text: '32' }]);
    assert.equal(p.ignored, 0); assert.equal(p.byName, false);
  });
  it('ignores values that do not fit and says how many', () => {
    const p = planPaste('1\n2\n3\n4\n5', ROWS, 2);
    assert.deepEqual(p.assignments.map((x) => x.id), ['c', 'd']); assert.equal(p.ignored, 3);
  });
  it('matches by name or student ID when the paste has a label column, in any order', () => {
    const p = planPaste('Ben Demo\t44\nS1\t41\nNobody\t9\nChitra Demo\tA', ROWS, 3);
    assert.equal(p.byName, true);
    assert.deepEqual(p.assignments, [{ id: 'b', text: '44' }, { id: 'a', text: '41' }, { id: 'c', text: 'A' }]);
    assert.equal(p.ignored, 1, 'the unknown name is reported, not guessed');
  });
  it('skips a header row, takes the last column of a table, and leaves a single value alone', () => {
    assert.deepEqual(planPaste('Marks\n10\n20', ROWS, 0).assignments, [{ id: 'a', text: '10' }, { id: 'b', text: '20' }]);
    assert.deepEqual(planPaste('x\t10\ny\t20', ROWS, 0).assignments, [{ id: 'a', text: '10' }, { id: 'b', text: '20' }], 'labels that match nobody: positional, last column');
    assert.equal(planPaste('42', ROWS, 0).single, true, 'one value is an ordinary paste');
    assert.equal(planPaste('', ROWS, 0).assignments.length, 0);
  });
});
