import test from 'node:test';
import assert from 'node:assert/strict';
import { cardFaceSvg, isFaceArt } from './cardface.js';

test('number faces have the correct number of central poker pips', () => {
  for (let suit = 0; suit < 4; suit++) {
    for (let rank = 1; rank <= 10; rank++) {
      const svg = cardFaceSvg({ s: suit, r: rank });
      assert.equal((svg.match(/data-pip="center"/g) || []).length, rank);
    }
  }
});

test('Jokers and court cards use the original artwork', () => {
  assert.equal(isFaceArt({ j: true }), true);
  assert.equal(isFaceArt({ s: 0, r: 12 }), true);
  assert.equal(isFaceArt({ s: 0, r: 5 }), false);
});
