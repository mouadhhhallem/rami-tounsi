import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DECK_SIZE,
  FRICH_SECONDS,
  INITIAL_MAN3A,
  JOKER_KAF_POINTS,
  STOCK_SIZE,
  TARGETS,
  buildDeck,
  canOpen,
  cardPoints,
  deal,
  findBestMeldSplit,
  findBestOpening,
  findFarcha,
  hasPureTrise,
  isMatchOver,
  isPureTrise,
  jokerGiftsValid,
  kafPoints,
  matchChampion,
  nextMan3a,
  resolveFrich,
  resolveTarget,
  scoreMeld,
  settlement,
  shuffle,
  xMarks,
} from './rami-engine.js';

const c = (s, r) => ({ s, r, id: `${s}-${r}-${Math.random()}` });
const joker = () => ({ j: 1, d: 0, id: `j-${Math.random()}` });

test('deck: 108 cards = 2 copies of 52 + 4 Jokers, unique ids', () => {
  const deck = buildDeck();
  assert.equal(deck.length, DECK_SIZE);
  assert.equal(deck.length, 108);
  assert.equal(deck.filter((x) => x.j).length, 4);
  assert.equal(new Set(deck.map((x) => x.id)).size, 108);
  for (let s = 0; s < 4; s++) {
    for (let r = 1; r <= 13; r++) {
      assert.equal(deck.filter((x) => !x.j && x.s === s && x.r === r).length, 2);
    }
  }
});

test('shuffle keeps all cards and does not change the input', () => {
  const deck = buildDeck();
  const out = shuffle(deck, () => 0.42);
  assert.equal(out.length, 108);
  assert.equal(new Set(out.map((x) => x.id)).size, 108);
  assert.deepEqual(deck.map((x) => x.id), buildDeck().map((x) => x.id));
});

test('deal: El Jarey takes 3 first, then 2-card batches, 15 / 14 / 14 / 14, el carta 51', () => {
  const deck = buildDeck();
  for (const dealer of [0, 1, 2, 3]) {
    const { hands, stock } = deal(deck, dealer);
    assert.equal(hands[dealer].length, 15);
    for (let i = 0; i < 4; i++) if (i !== dealer) assert.equal(hands[i].length, 14);
    assert.equal(stock.length, STOCK_SIZE);
    assert.equal(hands.flat().length + stock.length, 108);
    assert.deepEqual(hands[dealer].slice(0, 3).map((x) => x.id), [0, 1, 2]);
    assert.equal(new Set(hands.flat().concat(stock).map((x) => x.id)).size, 108);
  }
});

test('deal with dealer 1: exact card order of the 2-card batches', () => {
  const deck = buildDeck();
  const { hands, stock } = deal(deck, 1);
  assert.deepEqual(hands[1].map((x) => x.id), [0, 1, 2, 9, 10, 17, 18, 25, 26, 33, 34, 41, 42, 49, 50]);
  assert.deepEqual(hands[0].map((x) => x.id), [7, 8, 15, 16, 23, 24, 31, 32, 39, 40, 47, 48, 55, 56]);
  assert.equal(stock[0].id, 57);
});

test('card points: A = 10, 2..9 = face, 10/J/Q/K = 10, Kaf Joker = 20', () => {
  assert.equal(cardPoints(1), 10);
  for (let r = 2; r <= 9; r++) assert.equal(cardPoints(r), r);
  for (const r of [10, 11, 12, 13, 14]) assert.equal(cardPoints(r), 10);
  assert.equal(JOKER_KAF_POINTS, 20);
  assert.equal(kafPoints([c(0, 1), c(1, 10), c(2, 13), c(3, 11), joker()]), 10 + 10 + 10 + 10 + 20);
});

test('melds: sets of 3 and 4 natural cards, Jokers allowed, max 4 cards', () => {
  assert.equal(scoreMeld([c(0, 7), c(1, 7), c(2, 7)]), 21);
  assert.equal(scoreMeld([c(0, 13), c(1, 13), c(2, 13), c(3, 13)]), 40);
  assert.equal(scoreMeld([c(0, 1), c(1, 1), c(2, 1)]), 30, 'Ace set = 10 each');
  assert.equal(scoreMeld([c(0, 5), c(0, 5), c(1, 5)]), 0, 'same suit twice is not a set');
  assert.equal(scoreMeld([c(0, 7), c(1, 7)]), 0, '2 cards are not a meld');
  assert.equal(scoreMeld([c(0, 7), c(1, 7), c(2, 7), c(3, 7), c(0, 7)]), 0, '5-card set refused');
  assert.equal(scoreMeld([c(0, 7), c(1, 7), joker()]), 21, '2 natural + Joker as 3-card set');
  assert.equal(scoreMeld([c(0, 7), c(1, 7), c(2, 7), joker()]), 28, '3 natural + Joker as 4-card set');
  assert.equal(scoreMeld([c(0, 7), c(1, 7), joker(), joker()]), 28, '2 natural + 2 Jokers as 4-card set');
  assert.equal(scoreMeld([joker(), joker(), joker()]), 0, 'a meld needs at least one normal card');
});

test('melds: runs, Ace low and high, J/Q/K count 10', () => {
  assert.equal(scoreMeld([c(0, 5), c(0, 6), c(0, 7)]), 18);
  assert.equal(scoreMeld([c(0, 1), c(0, 2), c(0, 3)]), 6, 'A-2-3 = 1+2+3');
  assert.equal(scoreMeld([c(0, 12), c(0, 13), c(0, 1)]), 30, 'Q-K-A = 10+10+10');
  assert.equal(scoreMeld([c(0, 10), c(0, 11), c(0, 12), c(0, 13), c(0, 1)]), 50, '10-J-Q-K-A = 50');
  assert.equal(scoreMeld([c(0, 11), c(0, 12), c(0, 13)]), 30);
  const long = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((r) => c(1, r));
  assert.equal(scoreMeld(long), 94, 'A-2-...-K counts best with the Ace high (2..K-A): 94');
  const lowOnly = [c(1, 1), c(1, 2), c(1, 3), c(1, 4), c(1, 5), c(1, 6), c(1, 7), c(1, 8)];
  assert.equal(scoreMeld(lowOnly), 36, 'A low run 1..8 = 1+2+...+8');
});

test('melds: invalid runs', () => {
  assert.equal(scoreMeld([c(0, 5), c(0, 6), c(0, 8)]), 0, 'gap without Joker');
  assert.equal(scoreMeld([c(0, 5), c(0, 6), c(1, 7)]), 0, 'mixed suits');
  assert.equal(scoreMeld([c(0, 5), c(0, 5), c(0, 6)]), 0, 'duplicate rank');
  assert.equal(scoreMeld([c(0, 13), c(0, 1), c(0, 2)]), 0, 'K-A-2 is not a run');
});

test('melds: several Jokers in a run, never two next to each other', () => {
  assert.equal(scoreMeld([c(0, 5), c(0, 6), c(0, 8), joker()]), 26, '5-6-J-8: Joker counts 7');
  assert.equal(scoreMeld([c(0, 10), c(0, 11), c(0, 12), c(0, 13), joker()]), 50, 'Joker at the end counts the Ace high = 10');
  assert.equal(scoreMeld([c(0, 1), c(0, 2), joker(), c(0, 4), joker(), c(0, 6)]), 21, 'two separated Jokers: 1+2+3+4+5+6');
  assert.equal(scoreMeld([c(0, 1), c(0, 2), joker(), joker(), c(0, 5), c(0, 6)]), 0, '1-2-J-J-5-6 refused');
  assert.equal(scoreMeld([c(0, 5), joker(), joker(), c(0, 8)]), 0, 'two Jokers next to each other refused');
  assert.equal(scoreMeld([joker(), c(0, 2), c(0, 3)]), 9, 'Joker at the end counts 4: 2+3+4');
});

test('pure tierce: a run without any Joker', () => {
  assert.equal(isPureTrise([c(0, 5), c(0, 6), c(0, 7)]), true);
  assert.equal(isPureTrise([c(0, 12), c(0, 13), c(0, 1)]), true, 'Q-K-A is a pure tierce');
  assert.equal(isPureTrise([c(0, 5), c(0, 6), c(0, 7), joker()]), false, 'run with a Joker is not pure');
  assert.equal(isPureTrise([c(0, 12), c(0, 13), c(0, 1), joker()]), false);
  assert.equal(isPureTrise([c(0, 7), c(1, 7), c(2, 7)]), false, 'a set is not a tierce');
  assert.equal(hasPureTrise([[c(0, 7), c(1, 7), c(2, 7)], [c(0, 5), c(0, 6), c(0, 7)]]), true);
  assert.equal(hasPureTrise([[c(0, 7), c(1, 7), c(2, 7)]]), false);
});

test('meld split: finds the best melds in a hand', () => {
  const hand = [c(0, 5), c(0, 6), c(0, 7), c(1, 2), c(2, 2), c(3, 2), c(1, 9)];
  const best = findBestMeldSplit(hand, { exact: false });
  assert.equal(best.value, 18 + 6);
  assert.equal(best.groups.length, 2);
  assert.equal(best.groups.flat().length, 6);

  const exact = findBestMeldSplit(hand.slice(0, 6), { exact: true });
  assert.equal(exact.value, 24);
  const exactFail = findBestMeldSplit(hand, { exact: true });
  assert.ok(exactFail.value < 0, 'using all cards including the 9 fails');
});

test('Man3a: first opening needs 71 and a pure tierce', () => {
  assert.equal(INITIAL_MAN3A, 71);
  const pureRun = [c(0, 10), c(0, 11), c(0, 12), c(0, 13), c(0, 1)]; // 50
  const kSet = [c(1, 13), c(2, 13), c(3, 13)]; // 30
  assert.equal(canOpen([...pureRun, ...kSet], 71), true);
  assert.equal(canOpen([...pureRun, ...kSet], 81), false);
  // Same value, but the tierce uses a Joker -> refused.
  const jokerRun = [c(0, 10), c(0, 11), joker(), c(0, 13), c(0, 1)];
  assert.equal(scoreMeld(jokerRun), 50);
  assert.equal(canOpen([...jokerRun, ...kSet], 71), false);
  // A hand with only sets cannot open, even with more than 71 points.
  // Ranks 4, 7, 10, K are not consecutive, so there is no run in the hand.
  const setsOnly = [
    c(0, 13), c(1, 13), c(2, 13),
    c(0, 10), c(1, 10), c(2, 10),
    c(0, 7), c(1, 7), c(2, 7),
    c(0, 4), c(1, 4), c(2, 4),
  ];
  assert.equal(scoreMeld(setsOnly.slice(0, 3)) + scoreMeld(setsOnly.slice(3, 6)) + scoreMeld(setsOnly.slice(6, 9)) + scoreMeld(setsOnly.slice(9, 12)), 93);
  assert.equal(findBestMeldSplit(setsOnly, { requirePureTrise: true }).value < 0, true);
  assert.equal(canOpen(setsOnly, 71), false);
});

test('Man3a: next requirement is the value laid + 1', () => {
  assert.equal(nextMan3a(71), 72);
  assert.equal(nextMan3a(85), 86);
});

test('Man3a: best opening from a whole hand keeps one card', () => {
  const hand = [
    c(0, 10), c(0, 11), c(0, 12), c(0, 13), c(0, 1), // hearts run 50
    c(1, 13), c(2, 13), c(3, 13), // K set 30
    c(1, 2), c(2, 3), c(1, 5), c(3, 7), c(1, 9), c(2, 9), // fillers
  ];
  const open = findBestOpening(hand, 71);
  assert.ok(open);
  assert.equal(open.value, 80);
  assert.equal(hasPureTrise(open.groups), true);
  assert.ok(open.groups.flat().length < hand.length, 'at least one card stays in the hand');
  assert.equal(findBestOpening(hand, 81), null);
});

test('Farcha: 13 cards in melds + 1 normal closing card, no minimum, pure tierce needed', () => {
  const hand = [
    c(0, 4), c(0, 5), c(0, 6), c(0, 7), // hearts run 22
    c(1, 2), c(1, 3), c(1, 4), // diamonds run 9
    c(2, 5), c(2, 6), c(2, 7), // clubs run 18
    c(3, 8), c(3, 9), c(3, 10), // spades run 27
    c(1, 13), // closing card
  ];
  const f = findFarcha(hand);
  assert.ok(f, 'a full 14-card hand of melds can farcha');
  assert.equal(f.leftoverJokers.length, 0);
  assert.equal(f.groups.flat().length, 13);
  assert.equal(f.closingCard.j, undefined);
  assert.deepEqual(f.groups.flat().length + 1 + f.leftoverJokers.length, 14);
  assert.equal(hasPureTrise(f.groups), true);
  assert.equal(f.value, 22 + 9 + 18 + 27);
});

test('Farcha: 11 cards + 1 closing card + 2 leftover Jokers', () => {
  const hand = [
    c(0, 4), c(0, 5), c(0, 6), c(0, 7), // 4 cards, 22
    c(1, 2), c(1, 3), c(1, 4), // 3 cards, 9
    c(2, 5), c(2, 6), c(2, 7), c(2, 8), // 4 cards, 26 -> 11 cards in melds
    c(3, 13), // closing card
    joker(), joker(), // 2 leftover Jokers
  ];
  const f = findFarcha(hand);
  assert.ok(f);
  assert.ok(!f.closingCard.j, 'the closing card is a normal card');
  assert.ok(f.leftoverJokers.every((x) => x.j));
  assert.deepEqual(
    [...f.groups.flat(), f.closingCard, ...f.leftoverJokers].map((x) => x.id).sort(),
    hand.map((x) => x.id).sort(),
    'every card is a meld card, the closing card, or a leftover Joker'
  );
  assert.equal(hasPureTrise(f.groups), true);
});

test('Farcha: refused with sets only (no pure tierce) and with 15 cards', () => {
  const setsOnly = [
    c(0, 13), c(1, 13), c(2, 13),
    c(0, 10), c(1, 10), c(2, 10),
    c(0, 7), c(1, 7), c(2, 7),
    c(0, 4), c(1, 4), c(2, 4),
    c(3, 9), c(3, 9), // one is the closing card, the other cannot be melded
  ];
  assert.equal(findFarcha(setsOnly), null);
  // A Joker cannot be the closing card, and a Joker in the melds does not replace the pure tierce.
  assert.equal(findFarcha([...setsOnly.slice(0, 12), joker(), c(3, 9)]), null);
  // 15 cards (after drawing) is not a Farcha hand.
  assert.equal(findFarcha([c(0, 4), c(0, 5), c(0, 6), c(0, 7), c(0, 8), c(0, 9), c(0, 10), c(0, 11), c(0, 12), c(1, 2), c(1, 3), c(1, 4), c(2, 3), c(2, 4), c(2, 5)]), null);
});

test('Frich: 45 seconds, round cancelled only if all 4 players vote yes', () => {
  assert.equal(FRICH_SECONDS, 45);
  assert.equal(resolveFrich([true, true, true, true]), true);
  assert.equal(resolveFrich([true, false, true, true]), false);
  assert.equal(resolveFrich([false, false, false, false]), false);
});

test('target vote: most votes wins, tie goes to the local player', () => {
  assert.deepEqual(TARGETS, [601, 1001, 1201, 1501]);
  assert.equal(resolveTarget(1201, [601, 1201, 601]), 1201);
  assert.equal(resolveTarget(601, [1501, 1501, 601]), 601, '2-2 tie -> local vote');
  assert.equal(resolveTarget(1001, [601, 601, 1501]), 601, 'clear majority');
  assert.equal(resolveTarget(1501, [1501, 1501, 1501]), 1501);
});

test('score: winner 0, opened = Kaf sum, not opened = 100', () => {
  const hands = [[joker(), joker()], [c(0, 10), c(1, 1), joker()], [c(1, 11), c(2, 13)], [c(2, 5)]];
  const opened = [true, true, false, true];
  assert.deepEqual(settlement({ hands, opened, winner: 0 }), [0, 40, 100, 5]);
});

test('Joker leftover: +100 per Joker to one player, +50 per Joker in the centre to each opponent', () => {
  const hands = [[joker(), joker()], [c(0, 10), c(1, 5)], [c(2, 1), c(2, 13)], [c(3, 9)]];
  const opened = [true, true, false, true];
  const base = { hands, opened, winner: 0 };
  // (base: seat1 15, seat2 100, seat3 9)
  assert.deepEqual(settlement({ ...base, jokerGifts: { centre: 1, 2: 1 } }), [0, 65, 250, 59]);
  assert.deepEqual(settlement({ ...base, jokerGifts: { 2: 2 } }), [0, 15, 300, 9], 'two Jokers to one player = +200');
  assert.deepEqual(settlement({ ...base, jokerGifts: { centre: 2 } }), [0, 115, 200, 109], 'two Jokers in the centre = +100 each');
  assert.equal(jokerGiftsValid(2, { centre: 1, 2: 1 }), true);
  assert.equal(jokerGiftsValid(2, { 2: 2, centre: 1 }), false);
  assert.equal(jokerGiftsValid(2, { 0: 1 }), false);
});

test('X marks: one X per full 100 points', () => {
  assert.equal(xMarks(0), 0);
  assert.equal(xMarks(99), 0);
  assert.equal(xMarks(100), 1);
  assert.equal(xMarks(250), 2);
  assert.equal(xMarks(601), 6);
});

test('match end: max score reaches the target, lowest score wins', () => {
  assert.equal(isMatchOver([0, 600, 0, 0], 601), false);
  assert.equal(isMatchOver([0, 601, 0, 0], 601), true);
  assert.equal(matchChampion([450, 601, 300, 520]), 2);
  assert.equal(matchChampion([601, 601, 700, 500]), 3);
  assert.equal(matchChampion([200, 200, 400, 400]), 0, 'tie keeps the first seat');
});
