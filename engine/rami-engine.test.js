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
  dealSequence,
  orderMeldCards,
  layOffCards,
  canExtendMeld,
  CENTER_PLACEMENT_PENALTY,
} from './rami-engine.js';
import {
  SEATS,
  createMatch,
  beginRound,
  finishDealing,
  frichVote,
  nextRound,
  draw,
  evaluateTakeDiscard,
  takeDiscard,
  evaluateStage,
  stageMeld,
  addToMeld,
  centerPenalty,
  throwCard,
  passTurn,
  giftJoker,
  autoGiftJoker,
  botFarcha,
  botLay,
  botDiscard,
  autoPlay,
  ser9aStealDeck,
  ser9aStealPile,
  ser9aStealNeighbor,
  ser9aGiveCard,
  ser9aGiveAll,
  ser9aThrow,
} from './rami-table.js';

const c = (s, r) => ({ s, r, id: `${s}-${r}-${Math.random()}` });
// 13 marriable cards: hearts 4-7, diamonds 2-4, clubs 5-7, spades 8-10.
const farchaMeld13Fixture = () => [
  c(0, 4), c(0, 5), c(0, 6), c(0, 7),
  c(1, 2), c(1, 3), c(1, 4),
  c(2, 5), c(2, 6), c(2, 7),
  c(3, 8), c(3, 9), c(3, 10),
];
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
  assert.equal(scoreMeld([c(0, 7), c(1, 7), joker(), joker()]), 0, 'two Jokers never share a meld');
  assert.equal(scoreMeld([c(0, 5), joker(), joker()]), 0, 'one Joker per meld in a run too');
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

test('melds: one Joker per run, two Jokers refused', () => {
  assert.equal(scoreMeld([c(0, 5), c(0, 6), c(0, 8), joker()]), 26, '5-6-J-8: Joker counts 7');
  assert.equal(scoreMeld([c(0, 10), c(0, 11), c(0, 12), c(0, 13), joker()]), 50, 'Joker at the end counts the Ace high = 10');
  assert.equal(scoreMeld([c(0, 1), c(0, 2), joker(), c(0, 4), joker(), c(0, 6)]), 0, 'two Jokers in one run refused');
  assert.equal(scoreMeld([c(0, 1), c(0, 2), joker(), joker(), c(0, 5), c(0, 6)]), 0, '1-2-J-J-5-6 refused');
  assert.equal(scoreMeld([c(0, 5), joker(), joker(), c(0, 8)]), 0, 'two Jokers next to each other refused');
  assert.equal(scoreMeld([joker(), c(0, 2), c(0, 3)]), 9, 'Joker at the end counts 4: 2+3+4');
});

test('meld extension: one reading per run (Joker seat + ends), Ace only at its natural end', () => {
  const h = (r) => c(0, r);
  const meld56J = [h(5), h(6), joker()];
  assert.equal(canExtendMeld(meld56J, h(4)), true, '4 before the 5');
  assert.equal(canExtendMeld(meld56J, h(7)), true, '7 in the Joker seat');
  assert.equal(canExtendMeld(meld56J, h(8)), true, '8 after the Joker');
  assert.equal(canExtendMeld(meld56J, h(3)), false);
  assert.equal(canExtendMeld(meld56J, h(9)), false);
  assert.equal(canExtendMeld(meld56J, h(5)), false, 'duplicate rank');
  assert.equal(canExtendMeld(meld56J, joker()), false, 'no second Joker');
  // 6-7-J reads as 6-7-8: 5, 8 (Joker seat) and 9 fit; 4 does not.
  const meld67J = [h(6), h(7), joker()];
  assert.equal(canExtendMeld(meld67J, h(5)), true);
  assert.equal(canExtendMeld(meld67J, h(8)), true);
  assert.equal(canExtendMeld(meld67J, h(9)), true);
  assert.equal(canExtendMeld(meld67J, h(4)), false);
  // Q-K-A: only the J before the Q; nothing after the Ace and no Joker after it.
  const qka = [h(12), h(13), h(1)];
  assert.equal(canExtendMeld(qka, h(11)), true);
  assert.equal(canExtendMeld(qka, h(10)), false);
  assert.equal(canExtendMeld(qka, joker()), true, 'a Joker fills the J seat before Q, never after A');
  assert.ok(orderMeldCards([...qka, joker()])[0].j, 'the Joker is shown before the Q, not after the Ace');
  assert.equal(canExtendMeld([h(10), h(11), h(12), h(13)], h(1)), true, '10-J-Q-K + A');
  assert.equal(canExtendMeld([h(11), h(12), h(13)], h(10)), true);
  assert.equal(canExtendMeld([h(1), h(2), h(3)], h(4)), true);
  assert.equal(canExtendMeld([h(1), h(2), h(3)], h(13)), false, 'K-A-2 is refused');
  // sets
  assert.equal(canExtendMeld([c(0, 7), c(1, 7), c(2, 7)], c(3, 7)), true);
  assert.equal(canExtendMeld([c(0, 7), c(1, 7), c(2, 7), c(3, 7)], c(0, 7)), false);
  assert.equal(canExtendMeld([c(0, 7), c(1, 7), c(2, 7)], c(0, 8)), false);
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
  // 15 cards (after drawing) is not a Farcha hand by default...
  assert.equal(findFarcha([c(0, 4), c(0, 5), c(0, 6), c(0, 7), c(0, 8), c(0, 9), c(0, 10), c(0, 11), c(0, 12), c(1, 2), c(1, 3), c(1, 4), c(2, 3), c(2, 4), c(2, 5)]), null);
  // ...but allowExtra accepts a 15-card closing hand (after taking the last thrown card).
  const fifteen = [...farchaMeld13Fixture(), c(3, 2)];
  fifteen.push(c(0, 8));
  assert.ok(findFarcha(fifteen, { allowExtra: true }));
  assert.equal(findFarcha(fifteen), null);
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

// ---------- Adapter: engine/rami-table.js (turn, meld, Farcha and round paths) ----------

// Deterministic cards: id = `t-<suit>-<rank>`, Jokers get an explicit id.
const tcard = (s, r) => ({ s, r, id: `t-${s}-${r}` });
const tjoker = (id) => ({ j: 1, d: 0, id });

// Pure play-phase state built from createMatch (goal 601, dealer 0).
function fakeState(hands, overrides = {}) {
  const base = createMatch({ myVote: 601, otherVotes: [601, 601, 601], rng: () => 0 });
  return {
    ...base,
    round: 2,
    phase: 'play',
    deal: null,
    frich: null,
    hands: [hands[0] || [], hands[1] || [], hands[2] || [], hands[3] || []],
    stock: [],
    pile: [],
    melds: [],
    opened: [false, false, false, false],
    need: INITIAL_MAN3A,
    turn: 0,
    jareyFirst: false,
    drawn: false,
    farchaLaid: false,
    farchaOption: null,
    over: false,
    winner: null,
    jokerPlan: null,
    ...overrides,
  };
}

test('dealSequence: 57 cards in engine deal order, 3 to El Jarey then 2 by 2', () => {
  const deck = buildDeck();
  for (const dealer of [0, 1, 2, 3]) {
    const seq = dealSequence(deck, dealer);
    const plain = deal(deck, dealer);
    assert.equal(seq.sequence.length, 57);
    assert.deepEqual(seq.hands.map((h) => h.map((x) => x.id)), plain.hands.map((h) => h.map((x) => x.id)));
    assert.deepEqual(seq.stock.map((x) => x.id), plain.stock.map((x) => x.id));
    assert.deepEqual(seq.sequence.slice(0, 3).map((x) => x.seat), [dealer, dealer, dealer]);
    assert.deepEqual(seq.sequence.slice(3, 7).map((x) => x.seat), [
      (dealer + 1) % 4,
      (dealer + 1) % 4,
      (dealer + 2) % 4,
      (dealer + 2) % 4,
    ]);
    const counts = [0, 0, 0, 0];
    for (const { seat } of seq.sequence) counts[seat]++;
    assert.deepEqual(counts, [0, 1, 2, 3].map((i) => (i === dealer ? 15 : 14)));
  }
});

test('adapter: beginRound deals through the engine, round 1 votes frich, no-vote starts El Jarey', () => {
  const match = createMatch({ myVote: 1201, otherVotes: [601, 601, 601], rng: () => 0.99 });
  assert.equal(match.goal, 601);
  assert.equal(match.dealer, 3);
  assert.equal(match.phase, 'idle');
  const r = beginRound(match);
  assert.equal(r.ok, true);
  const s = r.state;
  assert.equal(s.round, 1);
  assert.equal(s.phase, 'dealing');
  assert.equal(s.deal.seqs.length, 57);
  assert.equal(s.hands[3].length, 15);
  assert.equal(s.hands[0].length, 14);
  assert.equal(s.stock.length, 51);
  assert.equal(s.turn, 3);
  assert.equal(s.jareyFirst, true);
  assert.equal(s.need, INITIAL_MAN3A);
  assert.equal(match.phase, 'idle', 'input state unchanged');
  assert.deepEqual(match.hands, [[], [], [], []]);
  const f = finishDealing(s);
  assert.equal(f.ok, true);
  assert.equal(f.state.phase, 'frich');
  assert.equal(f.state.frich, true);
  assert.deepEqual(f.state.hands.map((h) => h.length), [14, 14, 14, 15]);
  const v = frichVote(f.state, [false, true, true, true]);
  assert.equal(v.ok, true);
  assert.equal(v.cancelled, false);
  assert.equal(v.state.phase, 'play');
  assert.equal(v.state.turn, 3);
  assert.equal(v.state.jareyFirst, true);
  assert.equal(draw(v.state, 3).error.code, 'jarey_throw_first');
  assert.equal(draw(v.state, 0).error.code, 'not_your_turn');
});

test('adapter: all 4 vote frich -> deal cancelled, next dealer, no second frich vote', () => {
  const match = createMatch({ myVote: 601, otherVotes: [], rng: () => 0 });
  const r1 = beginRound(match, { rng: () => 0.3 });
  const f1 = finishDealing(r1.state);
  const v = frichVote(f1.state, [true, true, true, true], { rng: () => 0.3 });
  assert.equal(v.ok, true);
  assert.equal(v.cancelled, true);
  assert.equal(v.state.round, 1);
  assert.equal(v.state.dealer, 1);
  assert.equal(v.state.phase, 'dealing');
  assert.equal(v.state.frichCancelled, true);
  assert.equal(v.state.deal.seqs.length, 57);
  assert.equal(v.state.hands[1].length, 15);
  const f2 = finishDealing(v.state);
  assert.equal(f2.state.phase, 'play');
  assert.equal(f2.state.frichCancelled, false);
  assert.equal(f2.state.turn, 1);
  assert.equal(f2.state.jareyFirst, true);
});

test('adapter: draw and throw validation (must draw, Joker, El Jarey first)', () => {
  const hand = [tcard(0, 2), tcard(0, 3), tcard(0, 4), tcard(0, 5), tjoker('j1')];
  const s = fakeState([hand], { stock: [tcard(2, 13)] });
  assert.equal(throwCard(s, 0, 't-0-3').error.code, 'must_draw');
  assert.equal(stageMeld(s, 0, ['t-0-2', 't-0-3', 't-0-4']).error.code, 'must_draw');
  const d = draw(s, 0);
  assert.equal(d.ok, true);
  assert.equal(d.card.id, 't-2-13');
  assert.equal(d.state.hands[0].length, 6);
  assert.equal(d.state.drawn, true);
  assert.equal(d.state.stock.length, 0);
  assert.equal(draw(d.state, 0).error.code, 'already_drawn');
  assert.equal(throwCard(d.state, 0, 'j1').error.code, 'joker_cannot_throw');
  const t = throwCard(d.state, 0, 't-0-3');
  assert.equal(t.ok, true);
  assert.equal(t.closed, false);
  assert.equal(t.action, 'throw');
  assert.equal(t.state.pile[0].id, 't-0-3');
  assert.equal(t.state.turn, 1);
  assert.equal(t.state.drawn, false);
  assert.equal(t.state.hands[0].length, 5);
  assert.equal(s.hands[0].length, 5, 'input state unchanged');
  assert.equal(s.pile.length, 0, 'input state unchanged');
});

test('adapter: El Jarey throws first without drawing, then the next seat draws', () => {
  const jarey = Array.from({ length: 15 }, (_, i) => tcard(3, 1 + (i % 13)));
  // two copies of the same suit/rank would share an id; make them unique
  for (const [i, card] of jarey.entries()) card.id = `d${i}`;
  const s = fakeState([jarey, [tcard(0, 2), tcard(0, 4)], [], []], {
    turn: 0,
    jareyFirst: true,
    stock: [tcard(1, 9)],
  });
  assert.equal(draw(s, 0).error.code, 'jarey_throw_first');
  assert.equal(stageMeld(s, 0, ['d0', 'd1', 'd2']).error.code, 'jarey_throw_first');
  const t = throwCard(s, 0, 'd0');
  assert.equal(t.ok, true);
  assert.equal(t.wasJarey, true);
  assert.equal(t.closed, false);
  assert.equal(t.state.jareyFirst, false);
  assert.equal(t.state.hands[0].length, 14);
  assert.equal(t.state.turn, 1);
  const d = draw(t.state, 1);
  assert.equal(d.ok, true);
  assert.equal(d.state.drawn, true);
  assert.equal(t.state.jareyFirst, false, 'throw did not mutate its input');
  const p = passTurn(fakeState([[], [], [], []], { turn: 2 }));
  assert.equal(p.ok, true);
  assert.equal(p.state.turn, 3);
});

const man3aHand = () => [
  tcard(0, 2), tcard(0, 3), tcard(0, 4), // pure hearts run 9
  tcard(1, 5), tcard(1, 6), tcard(1, 7), tcard(1, 8), tcard(1, 9), // diamonds run 35
  tcard(3, 10), tcard(3, 11), tcard(3, 12), tcard(3, 13), // spades run 40
  tcard(2, 1), tcard(2, 6), // leftovers (Ace + 6 of clubs are not a meld)
];

const openIds = [
  't-0-2', 't-0-3', 't-0-4',
  't-1-5', 't-1-6', 't-1-7', 't-1-8', 't-1-9',
  't-3-10', 't-3-11', 't-3-12', 't-3-13',
];

test('adapter: Man3a needs 71 with a pure trise, keeps one card, opening raises need to value + 1', () => {
  const s = fakeState([man3aHand()], { drawn: true });
  const below = stageMeld(s, 0, ['t-0-2', 't-0-3', 't-0-4']);
  assert.equal(below.ok, false);
  assert.equal(below.error.code, 'below_man3a');
  assert.equal(below.error.value, 9);
  assert.equal(below.error.need, 71);
  assert.equal(below.error.toGo, 62);
  assert.equal(s.opened[0], false, 'input state unchanged');
  assert.equal(stageMeld(s, 0, ['t-2-1', 't-2-6']).error.code, 'not_a_meld');
  assert.equal(stageMeld(s, 0, man3aHand().map((x) => x.id)).error.code, 'keep_one_card');
  // sets only cannot open (a pure trise is required)
  const sets = [tcard(0, 13), tcard(1, 13), tcard(2, 13), tcard(0, 10), tcard(1, 10), tcard(2, 10)];
  const sSets = fakeState([[...sets, tcard(3, 2), tcard(3, 4)]], { drawn: true });
  assert.equal(stageMeld(sSets, 0, sets.map((x) => x.id)).error.code, 'not_a_meld');
  // live counter preview
  const ev = evaluateStage(s, 0, openIds);
  assert.equal(ev.valid, true);
  assert.equal(ev.count, 12);
  assert.equal(ev.value, 84);
  assert.equal(ev.raw, kafPoints(man3aHand().filter((x) => openIds.includes(x.id))));
  assert.equal(ev.toGo, 0);
  assert.equal(ev.leavesOne, true);
  assert.equal(ev.ready, true);
  // opening
  const open = stageMeld(s, 0, openIds);
  assert.equal(open.ok, true);
  assert.equal(open.action, 'man3a');
  assert.equal(open.value, 84);
  assert.equal(open.state.opened[0], true);
  assert.equal(open.state.need, 85);
  assert.equal(open.state.melds.length, 3);
  assert.equal(open.state.hands[0].length, 2);
  assert.equal(s.opened[0], false, 'input state unchanged');
  const afterInHand = evaluateStage(open.state, 0, ['t-2-1', 't-2-6']);
  assert.equal(afterInHand.valid, false);
  assert.equal(afterInHand.toGo, 0);
});

test('adapter: evaluateStage groups staged cards into runs and sets, rejects random mixes', () => {
  const hand = [
    tcard(0, 10), tcard(0, 11), tcard(0, 12), // hearts run 10-J-Q (30)
    tcard(1, 8), tcard(2, 8), tcard(3, 8), // set of 8s (24)
    tcard(0, 2), // leftover
  ];
  const s = fakeState([hand], { drawn: true });
  const run = evaluateStage(s, 0, ['t-0-10', 't-0-11', 't-0-12']);
  assert.equal(run.meldValid, true);
  assert.equal(run.valid, true);
  assert.equal(run.meldValue, 30);
  assert.equal(run.value, 30);
  assert.equal(run.groups.length, 1);
  assert.equal(run.groups[0].length, 3);
  const set = evaluateStage(s, 0, ['t-1-8', 't-2-8', 't-3-8']);
  assert.equal(set.meldValid, true, 'a set is a valid meld to stage');
  assert.equal(set.valid, false, 'a set alone cannot open (no pure trise)');
  assert.equal(set.meldValue, 24);
  assert.equal(set.groups.length, 1);
  const both = evaluateStage(s, 0, ['t-0-10', 't-0-11', 't-0-12', 't-1-8', 't-2-8', 't-3-8']);
  assert.equal(both.meldValid, true);
  assert.equal(both.value, 54);
  assert.equal(both.groups.length, 2);
  const junk = evaluateStage(s, 0, ['t-0-10', 't-0-11', 't-0-2']);
  assert.equal(junk.meldValid, false);
  assert.equal(junk.valid, false);
  assert.equal(junk.groups.length, 0);
  const all = evaluateStage(s, 0, hand.map((c) => c.id));
  assert.equal(all.meldValid, false, 'the leftover 2♥ is not part of a meld');
  const six = evaluateStage(s, 0, hand.slice(0, 6).map((c) => c.id));
  assert.equal(six.meldValid, true);
  assert.equal(six.leavesOne, true, 'one card stays in hand to close with');
});

test('adapter: melds after opening need no threshold; cards add to any table meld', () => {
  const hand = [tcard(0, 5), tcard(0, 6), tcard(0, 7), tcard(2, 9), tcard(1, 1), tcard(1, 2)];
  const s = fakeState([hand], {
    drawn: true,
    opened: [true, true, false, false],
    melds: [{ owner: 1, cards: [tcard(2, 5), tcard(2, 6), tcard(2, 7), tcard(2, 8)] }],
  });
  const add = addToMeld(s, 0, 0, ['t-2-9']);
  assert.equal(add.ok, true);
  assert.equal(add.action, 'add');
  assert.equal(add.added.length, 1);
  assert.equal(add.state.hands[0].length, 5);
  assert.equal(add.state.melds[0].cards.length, 5);
  assert.ok(add.state.melds[0].cards.some((x) => x.id === 't-2-9'));
  assert.equal(s.hands[0].length, 6, 'input state unchanged');
  const miss = addToMeld(add.state, 0, 0, ['t-1-1']);
  assert.equal(miss.ok, false);
  assert.equal(miss.error.code, 'card_does_not_fit');
  const s2 = { ...add.state, turn: 2, hands: [[], [], [tcard(0, 4), tcard(1, 4)], []] };
  assert.equal(addToMeld(s2, 2, 0, ['t-0-4']).error.code, 'must_open');
  assert.equal(addToMeld(add.state, 0, 9, ['t-1-1']).error.code, 'no_meld');
  const laid = stageMeld(add.state, 0, ['t-0-5', 't-0-6', 't-0-7']);
  assert.equal(laid.ok, true);
  assert.equal(laid.action, 'melds');
  assert.equal(laid.value, 18);
  assert.equal(laid.state.melds.length, 2);
  assert.equal(laid.state.hands[0].length, 2);
});

// 13 meld cards: hearts 4-7 (22), diamonds 2-4 (9), clubs 5-7 (18), spades 8-10 (27).
const farchaMeld13 = () => [
  tcard(0, 4), tcard(0, 5), tcard(0, 6), tcard(0, 7),
  tcard(1, 2), tcard(1, 3), tcard(1, 4),
  tcard(2, 5), tcard(2, 6), tcard(2, 7),
  tcard(3, 8), tcard(3, 9), tcard(3, 10),
];

// 14-card Farcha hand: 13 meld cards + K of diamonds as the closing card.
const farchaHand = () => [...farchaMeld13(), tcard(1, 13)];

// 14-card Farcha hand with 1 leftover Joker (the full 4-sets cannot take it and
// extending the only pure run would break the pure trise):
// pure hearts run 2-5 (14) + 8 set + J set + Ace of spades closing + 1 Joker.
const farchaJokerHand = () => [
  tcard(0, 2), tcard(0, 3), tcard(0, 4), tcard(0, 5),
  tcard(0, 8), tcard(1, 8), tcard(2, 8), tcard(3, 8),
  tcard(0, 11), tcard(1, 11), tcard(2, 11), tcard(3, 11),
  tcard(3, 1),
  tjoker('j0'),
];

test('adapter: nothing is laid before drawing; Farcha is offered on the 15-card hand and closes on the last card', () => {
  const s0 = fakeState([farchaHand(), [], [], [tcard(2, 2), tcard(2, 4)]], {
    turn: 3,
    drawn: true,
    stock: [tcard(1, 5)],
  });
  const pass = throwCard(s0, 3, 't-2-2');
  assert.equal(pass.ok, true);
  assert.equal(pass.state.turn, 0);
  const s1 = pass.state;
  assert.equal(s1.farchaOption, null, 'a 14-card hand cannot lay anything before drawing');
  assert.equal(throwCard(s1, 0, 't-1-13').error.code, 'must_draw');
  assert.equal(stageMeld(s1, 0, ['t-0-4']).error.code, 'must_draw');
  const d = draw(s1, 0);
  assert.equal(d.ok, true);
  const s15 = d.state;
  assert.equal(s15.hands[0].length, 15);
  assert.ok(s15.farchaOption, 'Farcha is detected on the 15-card hand after drawing');
  assert.equal(s15.farchaOption.seat, 0);
  assert.equal(s15.farchaOption.closingCard.id, 't-1-13');
  assert.equal(s15.farchaOption.leftoverJokers.length, 0);
  const lay = stageMeld(s15, 0, ['t-0-4']);
  assert.equal(lay.ok, true);
  assert.equal(lay.action, 'farcha');
  assert.equal(lay.state.opened[0], true);
  assert.equal(lay.state.melds.length, 4);
  assert.equal(lay.state.hands[0].length, 1);
  assert.equal(lay.state.farchaLaid, true);
  assert.equal(lay.closingCard.id, 't-1-13');
  assert.equal(draw(lay.state, 0).error.code, 'farcha_close');
  assert.equal(stageMeld(lay.state, 0, ['t-1-13']).error.code, 'farcha_close');
  assert.equal(stageMeld(lay.state, 0, []).error.code, 'no_cards');
  assert.equal(addToMeld(lay.state, 0, 0, ['t-1-13']).error.code, 'farcha_close');
  const close = throwCard(lay.state, 0, 't-1-13');
  assert.equal(close.ok, true);
  assert.equal(close.closed, true);
  assert.equal(close.state.winner, 0);
  assert.equal(close.state.phase, 'roundOver');
  assert.equal(close.state.jokerPlan, null);
  assert.deepEqual(close.state.add, [0, 100, 100, 100]);
  assert.deepEqual(close.state.scores, [0, 100, 100, 100]);
  assert.equal(close.state.matchOver, false);
  assert.equal(s1.hands[0].length, 14, 'input state unchanged');
});

test('adapter: closing with a leftover Joker -> gift screen (one seat +100, centre +50 each)', () => {
  // 15-card hand: 13 meld cards + K♦ closing card + 1 Joker left in the Kaf.
  const hand = [...farchaMeld13(), tcard(1, 13), tjoker('j0')];
  const s0 = fakeState([hand, [], [], [tcard(2, 2), tcard(2, 4)]], {
    turn: 0,
    drawn: true,
    opened: [true, false, false, false],
  });
  const meldIds = farchaMeld13().map((x) => x.id);
  const lay = stageMeld(s0, 0, meldIds);
  assert.equal(lay.ok, true);
  assert.equal(lay.action, 'melds');
  assert.equal(lay.state.melds.length, 4);
  assert.equal(lay.state.hands[0].length, 2, 'closing card + 1 Joker');
  assert.equal(throwCard(lay.state, 0, 'j0').error.code, 'joker_cannot_throw');
  const close = throwCard(lay.state, 0, 't-1-13');
  assert.equal(close.closed, true);
  assert.equal(close.state.winner, 0);
  assert.deepEqual(close.state.jokerPlan, { remaining: 1, gifts: {} });
  assert.equal(close.state.phase, 'roundOver');
  assert.equal(close.state.add, null, 'settlement waits for the Joker gift');
  assert.equal(giftJoker(close.state, '0').error.code, 'invalid_gift');
  assert.equal(giftJoker(close.state, 'bogus').error.code, 'invalid_gift');
  // put the Joker in the centre: +50 for each opponent
  const centre = giftJoker(close.state, 'centre');
  assert.equal(centre.ok, true);
  assert.equal(centre.done, true);
  assert.equal(centre.state.jokerPlan, null);
  assert.deepEqual(centre.state.add, [0, 150, 150, 150]);
  assert.equal(giftJoker(centre.state, 'centre').error.code, 'no_joker_plan');
  // give the Joker to seat 2: +100 for seat 2 only
  const seat = giftJoker(close.state, '2');
  assert.equal(seat.ok, true);
  assert.equal(seat.done, true);
  assert.deepEqual(seat.state.add, [0, 100, 200, 100]);
  assert.deepEqual(seat.state.scores, [0, 100, 200, 100]);
});

test('adapter: autoGiftJoker hands a bot winner’s leftover Joker to the lowest-score opponent, even seat 0', () => {
  const base = fakeState([[], [], [], []], {});
  const st = {
    ...base,
    phase: 'roundOver',
    over: true,
    winner: 1,
    hands: [[tcard(1, 9), tcard(1, 11)], [tjoker('j0')], [], []],
    jokerPlan: { remaining: 1, gifts: {} },
  };
  const a1 = autoGiftJoker(st);
  assert.equal(a1.ok, true);
  assert.equal(a1.kind, '0', 'seat 0 is the lowest-score opponent');
  assert.equal(a1.done, true);
  assert.equal(a1.state.jokerPlan, null);
  assert.equal(a1.state.winner, 1);
  assert.deepEqual(a1.state.add, [200, 0, 100, 100]);
  assert.equal(autoGiftJoker(a1.state).error.code, 'no_joker_plan');
  assert.equal(jokerGiftsValid(2, { 0: 1 }, 1), true, 'seat 0 can receive when a bot wins');
  assert.equal(jokerGiftsValid(2, { 0: 1 }), false, 'default winner 0 cannot gift to himself');
  assert.equal(jokerGiftsValid(1, { 1: 1 }, 1), false, 'a winner cannot gift to himself');
});

test('adapter: botLay opens with findBestOpening, botDiscard throws the worst card', () => {
  const openHand = [
    tcard(0, 10), tcard(0, 11), tcard(0, 12), tcard(0, 13), tcard(0, 1), // hearts run 50
    tcard(1, 13), tcard(2, 13), tcard(3, 13), // K set 30
    tcard(1, 2), tcard(2, 3), tcard(1, 5), tcard(3, 7), tcard(1, 9), tcard(2, 9),
    tcard(3, 2), // card drawn this turn
  ];
  const s = fakeState([[], openHand, [], []], { turn: 1, drawn: true });
  const lay = botLay(s, 1);
  assert.equal(lay.ok, true);
  assert.equal(lay.opened, true);
  assert.equal(lay.laid, true);
  assert.equal(lay.value, 80);
  assert.equal(lay.state.opened[1], true);
  assert.equal(lay.state.need, nextMan3a(80));
  assert.equal(lay.state.melds.length, 2);
  assert.equal(s.opened[1], false, 'input state unchanged');
  const pick = botDiscard(lay.state, 1);
  assert.equal(pick.ok, true);
  assert.ok(pick.cardId);
  const t = throwCard(lay.state, 1, pick.cardId);
  assert.equal(t.ok, true);
  assert.equal(t.closed, false);
  assert.equal(t.state.turn, 2);
});

test('adapter: take latest thrown card for Man3a/Farcha only, not for ordinary turns', () => {
  // 14-card hand that only opens once the thrown 9♥ completes the pure 7-8-9 run.
  const needNine = () => [
    tcard(0, 7), tcard(0, 8),
    tcard(1, 13), tcard(2, 13), tcard(3, 13),
    tcard(1, 12), tcard(2, 12), tcard(3, 12),
    tcard(2, 2), tcard(1, 4), tcard(3, 6), tcard(2, 8), tcard(1, 2), tcard(3, 4),
  ];
  const s = fakeState([needNine()], {
    stock: [tcard(1, 9)],
    pile: [tcard(2, 7), tcard(0, 9)],
  });
  assert.equal(findBestOpening(needNine(), INITIAL_MAN3A), null, 'cannot open before taking');
  const preview = evaluateTakeDiscard(s, 0);
  assert.equal(preview.ok, true);
  assert.equal(preview.card.id, 't-0-9');
  assert.equal(preview.canMan3a, true);
  assert.equal(preview.canFarcha, false);
  const take = takeDiscard(s, 0);
  assert.equal(take.ok, true);
  assert.equal(take.action, 'take');
  assert.equal(take.opens, true);
  assert.equal(take.state.hands[0].length, 15);
  assert.equal(take.state.pile.length, 1);
  assert.equal(take.state.pile[0].id, 't-2-7');
  assert.equal(take.state.stock.length, 1, 'el carta is untouched');
  assert.equal(take.state.drawn, true);
  assert.equal(take.state.hands[0].at(-1).id, 't-0-9');
  assert.equal(s.hands[0].length, 14, 'input state unchanged');
  const openIds = ['t-0-7', 't-0-8', 't-0-9', 't-1-13', 't-2-13', 't-3-13', 't-1-12', 't-2-12', 't-3-12'];
  const open = stageMeld(take.state, 0, openIds);
  assert.equal(open.ok, true);
  assert.equal(open.action, 'man3a');
  assert.equal(open.value, 84);
  assert.equal(open.state.need, 85);

  // Ordinary throw-only turns cannot take the thrown card.
  const junk = fakeState([[tcard(0, 2), tcard(1, 5)]], { pile: [tcard(3, 9)] });
  const refused = evaluateTakeDiscard(junk, 0);
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'take_not_useful');
  assert.equal(takeDiscard(junk, 0).error.code, 'take_not_useful');
  assert.equal(takeDiscard(fakeState([[tcard(0, 2)]], { pile: [] }), 0).error.code, 'no_discard');
  assert.equal(takeDiscard(fakeState([[tcard(0, 2)]], { pile: [tcard(3, 9)], jareyFirst: true }), 0).error.code, 'jarey_throw_first');
  assert.equal(takeDiscard(fakeState([[tcard(0, 2)]], { pile: [tcard(3, 9)], drawn: true }), 0).error.code, 'already_drawn');

  // Farcha after taking: 14 cards do not close yet, the thrown 10♠ completes 8-9-10.
  const farchaBefore = () => [
    tcard(0, 3), tcard(0, 4), tcard(0, 5), tcard(0, 6), tcard(0, 7),
    tcard(1, 2), tcard(1, 3), tcard(1, 4),
    tcard(2, 5), tcard(2, 6), tcard(2, 7),
    tcard(3, 8), tcard(3, 9),
    tcard(1, 13),
  ];
  assert.equal(findFarcha(farchaBefore()), null, '14-card hand cannot close yet');
  const fs = fakeState([farchaBefore()], { stock: [tcard(1, 1)], pile: [tcard(3, 10)] });
  const fp = evaluateTakeDiscard(fs, 0);
  assert.equal(fp.ok, true);
  assert.equal(fp.canMan3a, true, 'the 15-card hand can also open with the same melds');
  assert.equal(fp.canFarcha, true);
  const ft = takeDiscard(fs, 0);
  assert.equal(ft.ok, true);
  assert.equal(ft.farcha, true);
  assert.equal(ft.state.hands[0].length, 15);
  assert.ok(ft.state.farchaOption);
  assert.equal(ft.state.farchaOption.viaTake, true);
  assert.equal(ft.state.farchaOption.closingCard.id, 't-1-13');
  const lay = stageMeld(ft.state, 0, ['t-0-3']);
  assert.equal(lay.ok, true);
  assert.equal(lay.action, 'farcha');
  assert.equal(lay.state.melds.length, 4);
  assert.equal(lay.state.hands[0].length, 1);
  assert.equal(lay.state.hands[0][0].id, 't-1-13');
  assert.equal(lay.state.farchaLaid, true);
  const close = throwCard(lay.state, 0, 't-1-13');
  assert.equal(close.ok, true);
  assert.equal(close.closed, true);
  assert.equal(close.state.winner, 0);
  assert.equal(close.state.phase, 'roundOver');
});

test('adapter: el carta empty -> thrown pile is reshuffled into a new el carta on draw', () => {
  const pile = [tcard(0, 4), tcard(0, 5), tcard(1, 9)];
  const s = fakeState([[tcard(0, 2), tcard(1, 3)]], {
    stock: [],
    pile: pile.slice(),
    deuxieme: true,
  });
  const d = draw(s, 0);
  assert.equal(d.ok, true);
  assert.equal(d.reshuffled, true);
  assert.equal(d.state.stock.length, 2, 'the pile became el carta, one card drawn');
  assert.equal(d.state.pile.length, 0);
  assert.equal(d.state.deuxieme, false, 'the old Deuxième lock is cleared by the reshuffle');
  assert.equal(d.state.hands[0].length, 3);
  assert.ok(pile.some((c) => c.id === d.card.id));
  assert.equal(s.stock.length, 0, 'input state unchanged');
  assert.equal(s.pile.length, 3, 'input state unchanged');
  // If a real card is still in el carta, the pile is not touched.
  const normal = draw(fakeState([[tcard(0, 2)]], { stock: [tcard(2, 8)], pile: [tcard(1, 3)] }), 0);
  assert.equal(normal.reshuffled, false);
  assert.equal(normal.state.stock.length, 0);
  assert.equal(normal.state.pile.length, 1);
  // Both empty -> nothing to draw.
  assert.equal(draw(fakeState([[tcard(0, 2)]], { stock: [], pile: [] }), 0).error.code, 'stock_empty');
  // Timeout uses the same reshuffle path.
  const auto = autoPlay(fakeState([[tcard(0, 2), tcard(0, 4)]], { stock: [], pile: [tcard(1, 5)] }), 0, { rng: () => 0 });
  assert.equal(auto.ok, true);
  assert.equal(auto.actions[0].type, 'draw');
  assert.equal(auto.actions[0].reshuffled, true);
  assert.equal(auto.state.pile.length, 1, 'the randomly thrown card lands on the fresh pile');
});

test('adapter: Deuxième locks the thrown card when the thrower keeps the same card', () => {
  const needNine = () => [
    tcard(0, 7), tcard(0, 8),
    tcard(1, 13), tcard(2, 13), tcard(3, 13),
    tcard(1, 12), tcard(2, 12), tcard(3, 12),
    tcard(2, 2), tcard(1, 4), tcard(3, 6), tcard(2, 8), tcard(1, 2), tcard(3, 4),
  ];
  const twin = (id) => ({ s: 0, r: 9, id });
  // Seat 3 throws 9♥ while keeping the other 9♥ -> Deuxième.
  const s = fakeState([needNine(), [], [], [twin('h9a'), twin('h9b'), tcard(1, 4)]], {
    turn: 3,
    drawn: true,
  });
  const th = throwCard(s, 3, 'h9a');
  assert.equal(th.ok, true);
  assert.equal(th.deuxieme, true);
  assert.equal(th.state.deuxieme, true);
  assert.equal(th.state.turn, 0);
  const preview = evaluateTakeDiscard(th.state, 0);
  assert.equal(preview.ok, false);
  assert.equal(preview.error.code, 'deuxieme');
  assert.equal(takeDiscard(th.state, 0).error.code, 'deuxieme');
  // The next player can still draw from el carta and throw normally.
  const drew = draw({ ...th.state, stock: [tcard(2, 10)] }, 0);
  assert.equal(drew.ok, true);
  // Throwing 9♥ without the twin leaves the pile card takeable for Man3a.
  const sNo = fakeState([needNine(), [], [], [twin('h9a'), tcard(1, 9), tcard(1, 4)]], {
    turn: 3,
    drawn: true,
  });
  // 9♦ is not the twin of 9♥.
  const th2 = throwCard(sNo, 3, 'h9a');
  assert.equal(th2.ok, true);
  assert.equal(th2.deuxieme, false);
  assert.equal(th2.state.deuxieme, false);
  const ok = evaluateTakeDiscard(th2.state, 0);
  assert.equal(ok.ok, true);
  assert.equal(ok.card.id, 'h9a');
  const taken = takeDiscard(th2.state, 0);
  assert.equal(taken.ok, true);
  assert.equal(taken.state.deuxieme, false);
  // Passing (only Jokers) keeps the lock on the latest thrown card.
  const passed = passTurn(th.state);
  assert.equal(passed.ok, true);
  assert.equal(passed.state.deuxieme, true);
});

test('adapter: two players can open (Man3a), each keeps their own melds, and one adds to the other', () => {
  const seat1Hand = [
    tcard(0, 10), tcard(0, 11), tcard(0, 12), tcard(0, 13), tcard(0, 1), // hearts 10-A = 50
    tcard(1, 5), tcard(1, 6), tcard(1, 7), tcard(1, 8), tcard(1, 9), // diamonds 5-9 = 35
    tcard(2, 2), tcard(2, 3), tcard(2, 4), // clubs 2-4 = 9 (total 94)
    tcard(3, 1), tcard(3, 5), // leftovers
  ];
  const seat0Hand = [...man3aHand(), tcard(2, 5)];
  const s = fakeState([seat0Hand, seat1Hand, [], []], { drawn: true });
  const open0 = stageMeld(s, 0, openIds);
  assert.equal(open0.ok, true);
  assert.equal(open0.state.need, 85);
  assert.equal(open0.state.melds.length, 3);
  assert.ok(open0.state.melds.every((m) => m.owner === 0));
  const s1 = { ...open0.state, turn: 1, drawn: true };
  const ids1 = seat1Hand.slice(0, 13).map((c) => c.id);
  const open1 = stageMeld(s1, 1, ids1);
  assert.equal(open1.ok, true);
  assert.equal(open1.action, 'man3a');
  assert.equal(open1.value, 94);
  assert.equal(open1.state.need, 95);
  assert.equal(open1.state.opened[1], true);
  assert.equal(open1.state.melds.length, 6);
  assert.equal(open1.state.melds.filter((m) => m.owner === 0).length, 3);
  assert.equal(open1.state.melds.filter((m) => m.owner === 1).length, 3);
  // Seat 0 (already opened) adds 5♣ from hand to seat 1's clubs run 2-3-4.
  const targetMeld = open1.state.melds.findIndex((m) => m.owner === 1 && m.cards.some((c) => c.id === 't-2-4'));
  const s2 = { ...open1.state, turn: 0, drawn: true };
  const add = addToMeld(s2, 0, targetMeld, ['t-2-5']);
  assert.equal(add.ok, true);
  assert.equal(add.state.melds[targetMeld].cards.length, 4);
  assert.equal(add.state.hands[0].length, 2);
  assert.equal(add.state.melds.filter((m) => m.owner === 1).length, 3);
});

test('adapter: autoPlay draws from el carta and throws a random normal card', () => {
  const hand = [tcard(0, 2), tcard(0, 4), tcard(0, 7)];
  const s = fakeState([hand], { stock: [tcard(1, 5)] });
  const res = autoPlay(s, 0, { rng: () => 0.99 });
  assert.equal(res.ok, true);
  assert.equal(res.actions[0].type, 'draw');
  assert.equal(res.actions[0].card.id, 't-1-5');
  assert.equal(res.actions[1].type, 'throw');
  assert.equal(res.actions[1].card.id, 't-1-5', 'random pick can throw the drawn card instead of the worst card');
  assert.notEqual(res.actions[1].card.id, 't-0-2');
  assert.equal(res.state.turn, 1);
  // A Joker is never the random thrown card.
  const withJoker = fakeState([[tcard(0, 9), tjoker('jj'), tcard(2, 3)]], { drawn: true });
  const j = autoPlay(withJoker, 0, { rng: () => 0.99 });
  assert.equal(j.ok, true);
  assert.notEqual(j.actions[0].card.id, 'jj');
  assert.equal(j.actions[0].card.id, 't-2-3');
  // Only Jokers left -> pass.
  const onlyJoker = fakeState([[tjoker('jj')]], { drawn: true });
  const p = autoPlay(onlyJoker, 0, { rng: () => 0 });
  assert.equal(p.ok, true);
  assert.equal(p.passed, true);
});

test('adapter: autoPlay draws when needed, throws a random normal card, timeout close keeps Joker plan', () => {
  const hand = [tcard(0, 2), tcard(0, 4), tcard(0, 7)];
  const s = fakeState([hand], { stock: [tcard(1, 5)] });
  const res = autoPlay(s, 0, { rng: () => 0 });
  assert.equal(res.ok, true);
  assert.equal(res.actions[0].type, 'draw');
  assert.equal(res.actions[1].type, 'throw');
  assert.equal(res.actions[0].card.id, 't-1-5');
  assert.equal(res.actions[1].card.id, 't-0-2');
  assert.equal(res.state.turn, 1);
  assert.equal(res.state.pile.length, 1);
  assert.equal(res.state.hands[0].length, 3);
  assert.equal(s.hands[0].length, 3, 'input state unchanged');
  const s2 = fakeState([[tcard(0, 6), tjoker('jj')], [], [], [tcard(2, 2), tcard(2, 4)]], { drawn: true });
  const close = throwCard(s2, 0, 't-0-6');
  assert.equal(close.closed, true);
  assert.equal(close.state.winner, 0);
  assert.deepEqual(close.state.jokerPlan, { remaining: 1, gifts: {} });
  const auto = autoPlay(s2, 0, { rng: () => 0 });
  assert.equal(auto.ok, true);
  assert.equal(auto.closed, true, 'throwing the last normal card on timeout closes the round');
  assert.equal(auto.state.winner, 0);
  assert.equal(auto.passed, false);
});

test('adapter: match ends at the target (lowest total wins), nextRound rotates the dealer', () => {
  const s = fakeState([[tcard(0, 6)]], { scores: [0, 550, 0, 0], drawn: true });
  const close = throwCard(s, 0, 't-0-6');
  assert.equal(close.closed, true);
  assert.equal(close.state.phase, 'roundOver');
  assert.deepEqual(close.state.add, [0, 100, 100, 100]);
  assert.deepEqual(close.state.scores, [0, 650, 100, 100]);
  assert.equal(close.state.matchOver, true);
  assert.equal(close.state.champion, 0);
  assert.equal(nextRound(close.state).error.code, 'match_over');
  const s2 = fakeState([[tcard(0, 6)], [tcard(1, 2)], [], []], { drawn: true });
  const c2 = throwCard(s2, 0, 't-0-6');
  assert.equal(c2.state.matchOver, false);
  assert.equal(c2.state.phase, 'roundOver');
  assert.equal(nextRound({ ...c2.state, jokerPlan: { remaining: 1, gifts: {} } }).error.code, 'round_not_over');
  const n = nextRound(c2.state, { rng: () => 0.1 });
  assert.equal(n.ok, true);
  assert.equal(n.state.round, 3);
  assert.equal(n.state.dealer, 1);
  assert.equal(n.state.phase, 'dealing');
  assert.equal(n.state.deal.seqs.length, 57);
  assert.equal(n.state.hands[1].length, 15);
  assert.deepEqual(n.state.scores, [0, 100, 100, 100]);
  assert.equal(n.state.opened[0], false);
  assert.equal(n.state.need, INITIAL_MAN3A);
  assert.equal(SEATS, 4);
});

test('orderMeldCards: Joker sits at the missing rank, Ace only first or last, sets by suit', () => {
  const ids = (arr) => arr.map((c) => c.id);
  const ten = tcard(0, 10);
  const jack = tcard(0, 11);
  const queen = tcard(0, 12);
  const king = tcard(0, 13);
  const ace = tcard(0, 1);
  const j = tjoker('j');
  assert.deepEqual(ids(orderMeldCards([queen, j, ten])), ['t-0-10', 'j', 't-0-12']);
  assert.deepEqual(ids(orderMeldCards([ace, jack, queen, king, j])), ['j', 't-0-11', 't-0-12', 't-0-13', 't-0-1']);
  assert.deepEqual(ids(orderMeldCards([king, j, jack, ace])), ['t-0-11', 'j', 't-0-13', 't-0-1']);
  assert.deepEqual(ids(orderMeldCards([queen, jack, ace, ten, king])), ['t-0-10', 't-0-11', 't-0-12', 't-0-13', 't-0-1']);
  assert.deepEqual(ids(orderMeldCards([tcard(0, 3), ace, tcard(0, 2)])), ['t-0-1', 't-0-2', 't-0-3']);
  assert.equal(orderMeldCards([ace, queen, ten, king, j]).at(-1).id, 't-0-1', 'Joker never sits after the Ace');
  const set = [tcard(2, 7), tcard(0, 7), tjoker('js'), tcard(1, 7)];
  assert.deepEqual(ids(orderMeldCards(set)), ['t-0-7', 't-1-7', 't-2-7', 'js']);
  const odd = [tcard(0, 1), tcard(1, 4), tjoker('jx')];
  assert.equal(orderMeldCards(odd).length, 3, 'fallback keeps every card without panicking');
  assert.deepEqual(orderMeldCards([]), []);
});

test('layOffCards / settlement: opened players silently lay off melds and keep at least one card', () => {
  const run = [tcard(0, 10), tcard(0, 11), tcard(0, 12), tcard(0, 13)];
  const hand = [...run, tcard(2, 2)];
  const lay = layOffCards(hand);
  assert.deepEqual(lay.remaining.map((x) => x.id), ['t-2-2']);
  assert.equal(lay.groups.length, 1);
  assert.deepEqual(lay.groups[0].map((x) => x.id), ['t-0-10', 't-0-11', 't-0-12', 't-0-13']);
  assert.equal(hand.length, 5, 'input hand unchanged');
  const twoMeldHand = [...run, tcard(2, 8), tcard(3, 8), tcard(1, 8), tcard(2, 3)];
  const lay2 = layOffCards(twoMeldHand);
  assert.equal(lay2.groups.length, 2);
  assert.deepEqual(lay2.remaining.map((x) => x.id), ['t-2-3']);
  // One card must stay in hand, so a hand made only of one meld lays nothing.
  const onlyMeld = [tcard(0, 5), tcard(0, 6), tcard(0, 7)];
  assert.equal(layOffCards(onlyMeld).remaining.length, 3);
  assert.equal(layOffCards(onlyMeld).groups.length, 0);
  // Settlement uses the laid-off Kaf for an opened player; unopened still 100.
  const add = settlement({
    hands: [[], hand, [tcard(3, 4), tcard(3, 5)], []],
    opened: [false, true, false, false],
    winner: 0,
  });
  assert.deepEqual(add, [0, 2, 100, 100]);
});

test('centerPenalty: +50 immediately, repeatable, keeps turn and drawn state', () => {
  const hand = man3aHand();
  const s = fakeState([hand], { drawn: true, scores: [10, 20, 30, 40] });
  const p1 = centerPenalty(s, 0);
  assert.equal(p1.ok, true);
  assert.equal(p1.action, 'centerPenalty');
  assert.equal(p1.penalty, CENTER_PLACEMENT_PENALTY);
  assert.equal(p1.penalty, 50);
  assert.equal(p1.state.scores[0], 60);
  assert.equal(p1.state.turn, 0);
  assert.equal(p1.state.drawn, true);
  assert.equal(p1.state.hands[0].length, hand.length);
  const p2 = centerPenalty(p1.state, 0);
  assert.equal(p2.ok, true);
  assert.equal(p2.state.scores[0], 110);
  assert.equal(p2.state.scores[1], 20);
  assert.equal(s.scores[0], 10, 'input state unchanged');
  assert.equal(centerPenalty(s, 1).error.code, 'not_your_turn');
  assert.equal(centerPenalty({ ...s, phase: 'roundOver' }, 0).error.code, 'not_playing');
  assert.equal(centerPenalty({ ...s, over: true }, 0).error.code, 'not_playing');
  const t = throwCard(p2.state, 0, 't-2-1');
  assert.equal(t.ok, true);
  assert.equal(t.state.scores[0], 110);
  assert.equal(t.state.turn, 1);
});

test('center placement cannot bypass the draw or the closing throw', () => {
  const s = fakeState([man3aHand()], { drawn: false, stock: [tcard(2, 13)] });
  assert.equal(centerPenalty(s, 0).error.code, 'must_draw');
  assert.equal(centerPenalty({ ...s, jareyFirst: true }, 0).error.code, 'jarey_throw_first');
  assert.equal(centerPenalty({ ...s, drawn: true, farchaLaid: true }, 0).error.code, 'farcha_close');
  assert.equal(s.scores[0], 0);
});

test('adapter: Farcha can lay melds partially, keeps the closing card and needs no Man3a score', () => {
  const s0 = fakeState([farchaHand(), [], [], [tcard(2, 2), tcard(2, 4)]], {
    turn: 3,
    drawn: true,
    stock: [tcard(1, 5)],
  });
  const s1 = throwCard(s0, 3, 't-2-2').state;
  assert.equal(s1.farchaOption, null);
  assert.equal(throwCard(s1, 0, 't-0-4').error.code, 'must_draw');
  const d = draw(s1, 0);
  assert.equal(d.ok, true);
  const s15 = d.state;
  assert.ok(s15.farchaOption);
  const first = stageMeld(s15, 0, ['t-2-5', 't-2-6', 't-2-7']);
  assert.equal(first.ok, true);
  assert.equal(first.action, 'farcha');
  assert.equal(first.complete, false);
  assert.equal(first.laidValue, 18);
  assert.equal(first.state.melds.length, 1);
  assert.equal(first.state.hands[0].length, 12);
  assert.equal(first.state.farchaOption.groups.length, 3);
  assert.equal(first.state.farchaLaid, true);
  assert.equal(first.state.opened[0], true);
  assert.equal(throwCard(first.state, 0, 't-0-4').error.code, 'farcha_unlaid');
  assert.equal(addToMeld(first.state, 0, 0, ['t-0-4']).error.code, 'farcha_close');
  const bad = stageMeld(first.state, 0, ['t-0-4', 't-0-5']);
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'farcha_group');
  const rest = stageMeld(first.state, 0, ['t-0-4']);
  assert.equal(rest.ok, true);
  assert.equal(rest.action, 'farcha');
  assert.equal(rest.complete, true);
  assert.equal(rest.state.melds.length, 4);
  assert.equal(rest.state.farchaOption.groups.length, 0);
  assert.equal(rest.state.hands[0].length, 1);
  assert.equal(rest.state.hands[0][0].id, 't-1-13');
  const close = throwCard(rest.state, 0, 't-1-13');
  assert.equal(close.ok, true);
  assert.equal(close.closed, true);
  assert.equal(close.state.winner, 0);
  assert.equal(close.state.phase, 'roundOver');
  assert.deepEqual(close.state.add, [0, 100, 100, 100]);
  // The Farcha offer alone is not binding: a normal throw stays legal once drawn.
  const normal = throwCard(s15, 0, 't-0-4');
  assert.equal(normal.ok, true);
  assert.equal(normal.closed, false);
  assert.equal(normal.state.farchaOption, null);
  assert.equal(normal.state.turn, 1);
  // Selecting the closing card does not trigger the Farcha intercept.
  const closingOnly = stageMeld(s15, 0, ['t-1-13']);
  assert.equal(closingOnly.ok, false);
});

test('adapter: drawing into a 15-card hand offers Farcha, and laying a single card completes it', () => {
  // 14-card hand: hearts 4-7, diamonds 2-5, clubs 5-7 (11 meld cards),
  // spades 8 + 9 waiting for the drawn 10, and K♦ as the closing card.
  const base = [
    tcard(0, 4), tcard(0, 5), tcard(0, 6), tcard(0, 7),
    tcard(1, 2), tcard(1, 3), tcard(1, 4), tcard(1, 5),
    tcard(2, 5), tcard(2, 6), tcard(2, 7),
    tcard(3, 8), tcard(3, 9),
    tcard(1, 13),
  ];
  assert.equal(findFarcha(base), null, 'not closable at the start of the turn');
  const s = fakeState([base], { stock: [tcard(3, 10)] });
  const d = draw(s, 0);
  assert.equal(d.ok, true);
  assert.ok(d.state.farchaOption, 'drawing the missing 10♠ offers Farcha');
  assert.equal(d.state.farchaOption.seat, 0);
  assert.equal(d.state.farchaOption.afterDraw, true);
  assert.equal(d.state.farchaOption.viaTake, false);
  assert.equal(d.state.farchaOption.closingCard.id, 't-1-13');
  assert.equal(d.state.farchaOption.groups.flat().length, 14);
  const lay = stageMeld(d.state, 0, ['t-3-8']);
  assert.equal(lay.ok, true);
  assert.equal(lay.action, 'farcha');
  assert.equal(lay.complete, true);
  assert.equal(lay.state.melds.length, 4);
  assert.equal(lay.state.hands[0].length, 1);
  assert.equal(lay.state.hands[0][0].id, 't-1-13');
  assert.equal(lay.state.opened[0], true);
  assert.equal(lay.laidValue > 0, true);
  const close = throwCard(lay.state, 0, 't-1-13');
  assert.equal(close.ok, true);
  assert.equal(close.closed, true);
  assert.equal(close.state.winner, 0);
});

test('adapter: frich vote happens every round and the opening score setting is used', () => {
  const match = createMatch({ myVote: 601, otherVotes: [], rng: () => 0, initialNeed: 91 });
  const r1 = beginRound(match, { rng: () => 0.3 });
  assert.equal(r1.state.need, 91, 'the Man3a opening score comes from the setting');
  const f1 = finishDealing(r1.state);
  assert.equal(f1.state.phase, 'frich');
  const v1 = frichVote(f1.state, [false, false, false, false]);
  assert.equal(v1.state.phase, 'play');
  // Next round: the vote is offered again.
  const r2 = beginRound({ ...v1.state, phase: 'roundOver', over: true }, { rng: () => 0.4 });
  assert.equal(r2.state.round, 2);
  assert.equal(r2.state.need, 91, 'the opening score stays for the whole match');
  const f2 = finishDealing(r2.state);
  assert.equal(f2.state.phase, 'frich');
  assert.equal(f2.state.frich, true);
  // A cancelled frich deals again without a second vote.
  const v2 = frichVote(f2.state, [true, true, true, true], { rng: () => 0.5 });
  assert.equal(v2.cancelled, true);
  const f3 = finishDealing(v2.state);
  assert.equal(f3.state.phase, 'play');
  // The setting can turn the frich vote off.
  const quiet = createMatch({ myVote: 601, otherVotes: [], rng: () => 0, frichEveryRound: false });
  const q = beginRound(quiet, { rng: () => 0.3 });
  assert.equal(finishDealing(q.state).state.phase, 'play');
});

test('adapter: Ser9a steals once out of turn, once on your own turn as the draw, and never throws out of turn', () => {
  const hand = [tcard(0, 2), tcard(0, 3), tcard(0, 4)];
  const s = fakeState([hand, [tcard(1, 9), tcard(1, 10)], [tcard(2, 11)], [tcard(3, 12)]], {
    ser9a: true,
    turn: 1,
    drawn: false,
    stock: [tcard(2, 5), tcard(2, 6)],
    pile: [tcard(3, 7)],
  });
  // seat 0 steals from el carta out of turn: hand 3 -> 4, turn does not move.
  const sd = ser9aStealDeck(s, 0);
  assert.equal(sd.ok, true);
  assert.equal(sd.card.id, 't-2-6');
  assert.equal(sd.state.hands[0].length, 4);
  assert.equal(sd.state.turn, 1);
  assert.equal(sd.state.ser9aOut[0], 1);
  // Out of turn you get one steal per round only: no more deck, pile or neighbour.
  assert.equal(ser9aStealDeck(sd.state, 0).error.code, 'ser9a_limit');
  assert.equal(ser9aStealPile(sd.state, 0).error.code, 'ser9a_limit');
  assert.equal(ser9aStealNeighbor(sd.state, 0, 1).error.code, 'ser9a_limit');
  // Another seat can still take the latest thrown card, once, out of turn.
  const sp = ser9aStealPile(sd.state, 2);
  assert.equal(sp.ok, true);
  assert.equal(sp.card.id, 't-3-7');
  assert.equal(sp.state.hands[2].length, 2);
  assert.equal(ser9aStealPile(sp.state, 2).error.code, 'ser9a_limit');
  // only a neighbour can be robbed (seats 1 and 3 for seat 0).
  assert.equal(ser9aStealNeighbor(s, 0, 2).error.code, 'not_neighbor');
  const sn = ser9aStealNeighbor(s, 0, 1, { rng: () => 0 });
  assert.equal(sn.ok, true);
  assert.equal(sn.state.hands[0].length, 4);
  assert.equal(sn.state.hands[1].length, 1);
  // throwing out of turn is always refused, even after a steal.
  assert.equal(ser9aThrow(s, 0, 't-0-2').error.code, 'not_your_turn');
  assert.equal(ser9aThrow(sd.state, 0, 't-0-2').error.code, 'not_your_turn');
  assert.equal(throwCard(sd.state, 0, 't-0-2').error.code, 'not_your_turn');
  // On your own turn one steal counts as the draw: a second one is refused.
  const own = fakeState([hand, [tcard(1, 9)], [tcard(2, 11)], [tcard(3, 12)]], {
    ser9a: true,
    turn: 0,
    drawn: false,
    stock: [tcard(2, 5)],
    pile: [tcard(3, 7)],
  });
  const os = ser9aStealDeck(own, 0);
  assert.equal(os.ok, true);
  assert.equal(os.state.drawn, true);
  assert.equal(ser9aStealPile(os.state, 0).error.code, 'already_drew');
  assert.equal(ser9aStealNeighbor(os.state, 0, 1).error.code, 'already_drew');
  // El Jarey throws first: no steal before his first throw.
  const jarey = fakeState([hand, [], [], []], { ser9a: true, turn: 0, jareyFirst: true, stock: [tcard(2, 5)] });
  assert.equal(ser9aStealDeck(jarey, 0).error.code, 'jarey_throw_first');
  // giving a card only to a neighbour.
  assert.equal(ser9aGiveCard(s, 0, 2, 't-0-2').error.code, 'not_neighbor');
  const gv = ser9aGiveCard(s, 0, 3, 't-0-2');
  assert.equal(gv.ok, true);
  assert.equal(gv.state.hands[0].length, 2);
  assert.equal(gv.state.hands[3].length, 2);
  // Give All is neighbour-only too.
  assert.equal(ser9aGiveAll(s, 0, 2, 0, 2).error.code, 'not_neighbor');
  const ga = ser9aGiveAll(s, 0, 3, 0, 2);
  assert.equal(ga.ok, true);
  assert.equal(ga.count, 1);
  assert.equal(ga.state.hands[0].length, 2);
  assert.equal(ga.state.hands[3].length, 2);
  // normal mode refuses every steal.
  const plain = fakeState([hand], {});
  assert.equal(ser9aStealDeck(plain, 0).error.code, 'not_ser9a');
  assert.equal(ser9aStealPile(plain, 0).error.code, 'not_ser9a');
});

test('adapter: Ser9a steals on your own turn count as the draw, so you can throw or Farcha right away', () => {
  const hand = [tcard(0, 2), tcard(0, 3), tcard(0, 4)];
  const s = fakeState([hand, [tcard(1, 9)], [], [tcard(3, 12)]], {
    ser9a: true,
    turn: 0,
    drawn: false,
    stock: [tcard(2, 5)],
    pile: [tcard(3, 7)],
  });
  // 14-card hand? Even a short hand needs the draw; a neighbour steal supplies it.
  const sn = ser9aStealNeighbor(s, 0, 1, { rng: () => 0 });
  assert.equal(sn.ok, true);
  assert.equal(sn.state.drawn, true);
  assert.equal(sn.state.hands[0].length, 4);
  const th = throwCard(sn.state, 0, 't-0-2');
  assert.equal(th.ok, true, 'throwing after a same-turn neighbour steal must be legal');
  assert.equal(th.state.turn, 1);
  assert.equal(th.state.ser9aStole, null, 'a neighbour steal is not a deck-steal license');

  // Same rule for taking the latest thrown card on your own turn.
  const sp = ser9aStealPile(s, 0);
  assert.equal(sp.ok, true);
  assert.equal(sp.state.drawn, true);
  assert.equal(throwCard(sp.state, 0, 't-0-2').ok, true);

  // And for stealing from el carta on your own turn.
  const sd = ser9aStealDeck(s, 0);
  assert.equal(sd.state.drawn, true);
  assert.equal(throwCard(sd.state, 0, 't-0-2').ok, true);

  // Stealing the missing card into a 15-card closing hand offers Farcha.
  const base = [
    tcard(0, 4), tcard(0, 5), tcard(0, 6), tcard(0, 7),
    tcard(1, 2), tcard(1, 3), tcard(1, 4), tcard(1, 5),
    tcard(2, 5), tcard(2, 6), tcard(2, 7),
    tcard(3, 8), tcard(3, 9),
    tcard(1, 13),
  ];
  const fs = fakeState([base, [tcard(3, 10)], [], []], {
    ser9a: true,
    turn: 0,
    drawn: false,
    stock: [tcard(2, 8)],
  });
  const steal = ser9aStealNeighbor(fs, 0, 1, { rng: () => 0 });
  assert.equal(steal.ok, true);
  assert.equal(steal.state.drawn, true);
  assert.ok(steal.state.farchaOption, 'the 15-card hand after the steal offers Farcha');
  assert.equal(steal.state.farchaOption.seat, 0);
  assert.equal(steal.state.farchaOption.closingCard.id, 't-1-13');
  const lay = stageMeld(steal.state, 0, ['t-3-8']);
  assert.equal(lay.ok, true);
  assert.equal(lay.action, 'farcha');
  const close = throwCard(lay.state, 0, 't-1-13');
  assert.equal(close.closed, true);
  assert.equal(close.state.winner, 0);
});
