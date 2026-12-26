import test from 'node:test';
import assert from 'node:assert/strict';
import { turnControlOptions } from './turn-controls.js';

const base = {
  mine: false, ser9a: true, stealAllowed: true, full: false, first: false,
  drawn: false, closing: false, stockCount: 10, pileCount: 1, takeAvailable: false,
};

test('Ser9a exposes pile and deck steals outside the player turn', () => {
  assert.deepEqual(turnControlOptions(base), { stock: true, pile: true });
});

test('Ser9a disables steals once the engine disallows them', () => {
  assert.deepEqual(turnControlOptions({ ...base, stealAllowed: false }), { stock: false, pile: false });
});

test('empty pile cannot be stolen and an empty deck can be refilled from the pile', () => {
  assert.deepEqual(turnControlOptions({ ...base, pileCount: 0 }), { stock: true, pile: false });
  assert.deepEqual(turnControlOptions({ ...base, stockCount: 0 }), { stock: true, pile: true });
  assert.deepEqual(turnControlOptions({ ...base, stockCount: 0, pileCount: 0 }), { stock: false, pile: false });
});

test('classic mode uses the normal draw and take permissions', () => {
  assert.deepEqual(turnControlOptions({ ...base, ser9a: false }), { stock: false, pile: false });
  assert.deepEqual(turnControlOptions({ ...base, ser9a: false, mine: true, takeAvailable: true }), { stock: true, pile: true });
  for (const flag of ['first', 'drawn', 'closing', 'full']) {
    assert.equal(turnControlOptions({ ...base, ser9a: false, mine: true, [flag]: true }).stock, false);
  }
});
