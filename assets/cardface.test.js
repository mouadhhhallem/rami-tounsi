import test from 'node:test';
import assert from 'node:assert/strict';
import { cardFaceSvg, isFaceArt } from './cardface.js';

test('number faces include corner suits in the total', () => {
  for (let suit = 0; suit < 4; suit++) {
    for (let rank = 1; rank <= 10; rank++) {
      const svg = cardFaceSvg({ s: suit, r: rank });
      assert.equal((svg.match(/href="#p"/g) || []).length, rank);
    }
  }
});

test('joker uses one self-contained face', () => {
  assert.equal(isFaceArt({ j: true }), false);
  const svg = cardFaceSvg({ j: true });
  assert.equal((svg.match(/<svg /g) || []).length, 1);
  assert.match(svg, /JOKER/);
});
