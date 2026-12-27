import test from 'node:test';
import assert from 'node:assert/strict';
import { pointInRects } from './drop-target.js';

test('return drops follow moved hand cards and tolerate touch imprecision', () => {
  const cards = [{ left: 100, right: 170, top: 500, bottom: 620, width: 70, height: 120 }];
  assert.equal(pointInRects(150, 560, cards), true);
  assert.equal(pointInRects(175, 625, cards), true);
  assert.equal(pointInRects(210, 560, cards), false);
  assert.equal(pointInRects(0, 0, [{ width: 0, height: 0 }]), false);
});
