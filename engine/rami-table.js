// Tunisian Rami - pure round and turn adapter (see RULEBOOK.md and rami-engine.js).
//
// Every rule check, turn transition, meld/Man3a/Farcha validation and round
// settlement comes from rami-engine.js. This module only carries the round
// state and returns structured results:
//
//   { ok: true, state, ...data }        success, `state` is a new state object
//   { ok: false, error: { code, message, ...details } }   invalid action
//
// Nothing here touches the DOM, timers or localStorage. The input state is
// never mutated: every function clones it. `rng` is injectable for tests.
//
// Rule gaps that are filled with the existing game's behaviour are marked
// [Q-n] and point to RULEBOOK.md.

import {
  TARGETS,
  INITIAL_MAN3A,
  HAND_SIZE,
  shuffle,
  buildDeck,
  dealSequence,
  cardPoints,
  kafPoints,
  scoreMeld,
  findBestMeldSplit,
  findBestOpening,
  findFarcha,
  nextMan3a,
  resolveFrich,
  resolveTarget,
  settlement,
  jokerGiftsValid,
  isMatchOver,
  matchChampion,
  orderMeldCards,
  canExtendMeld,
  CENTER_PLACEMENT_PENALTY,
} from './rami-engine.js';

export const SEATS = 4;

const clone = (state) => structuredClone(state);

function fail(code, message, extra = {}) {
  return { ok: false, error: { code, message, ...extra } };
}

function pass(state, extra = {}) {
  return { ok: true, state, ...extra };
}

// ---------- Small pure helpers ----------

// Cards that can still be drawn: the deck, or the thrown pile as a new deck
// when the deck is empty ([Q-3]). Reshuffling the pile clears its Deuxième lock.
function pickDrawCard(s) {
  if (s.stock.length) return s.stock.pop();
  if (s.pile.length) {
    s.stock = shuffle(s.pile);
    s.pile = [];
    s.deuxieme = false;
    return s.stock.pop();
  }
  return null;
}

// Ser9a stealing mode lets hands grow by 4 stolen cards:
//   - normal player: 14 + 4 = 18
//   - El Jarey (dealer / first player): 15 + 4 = 19
export const SER9A_HAND_MAX = 18;
export const SER9A_JAREY_MAX = 19;

export function ser9aHandMax(state, seat) {
  return seat === state.dealer ? SER9A_JAREY_MAX : SER9A_HAND_MAX;
}

function nextActiveSeat(kicked, from) {
  if (!Array.isArray(kicked)) return (from + 1) % SEATS;
  for (let step = 1; step <= SEATS; step++) {
    const s = (from + step) % SEATS;
    if (!kicked[s]) return s;
  }
  return (from + 1) % SEATS;
}

// A normal turn must draw before throwing / laying melds. El Jarey throws first
// without drawing, and a laid Farcha is closed by throwing the last card.
// When the deck and the pile are both empty there is nothing to draw. In Ser9a
// a full hand (18 normal / 19 jarey) cannot draw, so it may play without the draw.
function mustDraw(s) {
  if (s.ser9a && s.hands[s.turn] && s.hands[s.turn].length >= ser9aHandMax(s, s.turn)) return false;
  return !s.jareyFirst && !s.drawn && !s.farchaLaid && (s.stock.length > 0 || s.pile.length > 0);
}

function layGroups(s, seat, groups) {
  for (const group of groups) {
    const ordered = orderMeldCards(group);
    s.melds.push({ owner: seat, cards: ordered });
    const ids = new Set(ordered.map((c) => c.id));
    s.hands[seat] = s.hands[seat].filter((c) => !ids.has(c.id));
  }
}

// Local bot policy (not a table rule): throw the least useful normal card.
function worstCard(hand) {
  const normals = hand.filter((c) => !c.j);
  if (!normals.length) return null;
  const val = (c) =>
    cardPoints(c.r) -
    8 *
      hand.filter(
        (o) =>
          o.id !== c.id &&
          !o.j &&
          ((o.r === c.r && o.s !== c.s) || (o.s === c.s && Math.abs(o.r - c.r) === 1))
      ).length;
  return normals.slice().sort((a, b) => val(a) - val(b) || a.r - b.r)[0];
}

// Local bot policy (not a table rule): add cards of the hand to table melds.
function botAddCards(s, seat) {
  let added = 0;
  let progress = true;
  let guard = 0;
  while (progress && guard++ < 40 && s.hands[seat].length > 1) {
    progress = false;
    const hand = s.hands[seat];
    const candidates = [...hand].sort((a, b) => (a.j ? 99 : cardPoints(a.r)) - (b.j ? 99 : cardPoints(b.r)));
    outer: for (const c of candidates) {
      const leftNormals = hand.filter((x) => x.id !== c.id && !x.j).length;
      if (leftNormals === 0) continue;
      for (const m of s.melds) {
        if (canExtendMeld(m.cards, c)) {
          m.cards = orderMeldCards([...m.cards, c]);
          s.hands[seat] = hand.filter((x) => x.id !== c.id);
          added++;
          progress = true;
          break outer;
        }
      }
    }
  }
  return added;
}

// Start of turn: a player must first take a card from the deck (hand becomes
// 15) before he may lay anything or throw. Nothing is offered from a 14-card
// hand: Farcha, Man3a and melds all happen on the 15-card hand.
function beginTurn(s) {
  s.drawn = false;
  s.farchaLaid = false;
  s.farchaOption = null;
  return s;
}

// Applying the engine's findBestOpening / findBestMeldSplit opening options.
// ---------- Round close and settlement ----------

// Round close: the winner is the player who threw his last normal card (or laid
// a Farcha). Leftover cards of the winner are only Jokers. When Jokers are left,
// the winner (or the bot policy) hands them out before settlement.
function finishRound(s, gifts = {}) {
  s.jokerPlan = null;
  s.gifts = gifts;
  const add = settlement({ hands: s.hands, opened: s.opened, winner: s.winner, jokerGifts: gifts });
  s.add = add;
  s.scores = s.scores.map((v, i) => v + add[i]);
  s.matchOver = isMatchOver(s.scores, s.goal);
  s.champion = s.matchOver ? matchChampion(s.scores) : -1;
  s.phase = 'roundOver';
  s.over = true;
  return s;
}

function closeRound(s, winner) {
  s.over = true;
  s.phase = 'roundOver';
  s.winner = winner;
  s.farchaOption = null;
  s.farchaLaid = false;
  const leftoverJokers = s.hands[winner].filter((c) => c.j);
  s.hands[winner] = leftoverJokers.slice();
  const total = leftoverJokers.length;
  s.jokerPlan = total ? { remaining: total, gifts: {} } : null;
  if (!s.jokerPlan) finishRound(s, {});
  return s;
}

// ---------- Match and deal ----------

export function createMatch({
  myVote,
  otherVotes = [],
  rng = Math.random,
  initialNeed = INITIAL_MAN3A,
  frichEveryRound = true,
  ser9a = false,
} = {}) {
  const goal = resolveTarget(myVote, otherVotes, TARGETS);
  const dealer = Math.min(SEATS - 1, Math.floor(rng() * SEATS));
  const need = Number.isFinite(Number(initialNeed)) ? Math.max(1, Math.round(Number(initialNeed))) : INITIAL_MAN3A;
  return {
    goal,
    scores: [0, 0, 0, 0],
    dealer,
    round: 0,
    phase: 'idle',
    hands: [[], [], [], []],
    stock: [],
    pile: [],
    melds: [],
    opened: [false, false, false, false],
    // Settings chosen before the match (local play). `initialNeed` is the
    // opening Man3a score; `frichEveryRound` asks for the vote every round;
    // `ser9a` turns on the stealing mode.
    initialNeed: need,
    frichEveryRound: frichEveryRound !== false,
    ser9a: !!ser9a,
    ser9aStole: null,
    ser9aCheated: [false, false, false, false],
    ser9aOut: [0, 0, 0, 0],
    kicked: [false, false, false, false],
    need,
    turn: dealer,
    jareyFirst: true,
    drawn: false,
    farchaLaid: false,
    farchaOption: null,
    deuxieme: false,
    frich: null,
    frichCancelled: false,
    jokerPlan: null,
    over: false,
    winner: null,
    gifts: null,
    add: null,
    matchOver: false,
    champion: -1,
    deal: null,
  };
}

// Shuffle, deal through the engine, and return the dealing plan for the UI
// animation: `deal.seqs` = [{ seat, card }] in the exact order of engine deal().
export function beginRound(match, { rng = Math.random } = {}) {
  const s = clone(match);
  s.round += 1;
  const deck = shuffle(buildDeck(), rng);
  const { hands, stock, sequence } = dealSequence(deck, s.dealer);
  s.hands = hands;
  s.stock = stock;
  s.pile = [];
  s.melds = [];
  s.opened = [false, false, false, false];
  s.need = s.initialNeed || INITIAL_MAN3A;
  s.turn = s.dealer;
  s.jareyFirst = true;
  s.ser9aStole = null;
  s.ser9aCheated = [false, false, false, false];
  s.ser9aOut = [0, 0, 0, 0];
  s.kicked = [false, false, false, false];
  s.drawn = false;
  s.farchaLaid = false;
  s.farchaOption = null;
  s.deuxieme = false;
  s.frich = null;
  s.jokerPlan = null;
  s.over = false;
  s.winner = null;
  s.gifts = null;
  s.add = null;
  s.matchOver = false;
  s.champion = -1;
  s.phase = 'dealing';
  s.deal = { seqs: sequence, done: 0 };
  return pass(s);
}

// End of the dealing animation: every round opens the frich vote (owner rule,
// 2026-12-23). A cancelled deal deals again without a second vote; the
// frichEveryRound setting can turn the vote off.
export function finishDealing(state) {
  if (state.phase !== 'dealing') return fail('not_dealing', 'The cards are not being dealt.');
  const s = clone(state);
  s.deal = null;
  if (s.frichEveryRound !== false && !s.frichCancelled) {
    s.phase = 'frich';
    s.frich = true;
    return pass(s);
  }
  s.frichCancelled = false;
  s.frich = null;
  s.phase = 'play';
  beginTurn(s);
  return pass(s);
}

// votes = [seat0, seat1, seat2, seat3] booleans. All true cancels the deal and
// deals again; the dealer moves to the next seat, the round number stays ([Q-6]).
export function frichVote(state, votes, { rng = Math.random } = {}) {
  if (state.phase !== 'frich' || !state.frich) return fail('not_frich', 'There is no frich vote now.');
  if (!Array.isArray(votes) || votes.length !== SEATS) return fail('bad_votes', 'Four votes are needed.');
  if (resolveFrich(votes)) {
    const s = clone(state);
    s.frich = null;
    s.frichCancelled = true;
    s.dealer = (s.dealer + 1) % SEATS;
    s.round -= 1;
    s.phase = 'idle';
    const next = beginRound(s, { rng });
    return pass(next.state, { cancelled: true });
  }
  const s = clone(state);
  s.frich = null;
  s.phase = 'play';
  beginTurn(s);
  return pass(s, { cancelled: false });
}

// Next round: the Jarey moves to the next seat ([X] rotation, direction [Q]).
export function nextRound(state, { rng = Math.random } = {}) {
  if (state.matchOver) return fail('match_over', 'The match is over.');
  if (state.phase !== 'roundOver' || state.jokerPlan) return fail('round_not_over', 'The round is not over.');
  const s = clone(state);
  s.dealer = (s.dealer + 1) % SEATS;
  return beginRound(s, { rng });
}

// ---------- Draw ----------

export function draw(state, seat) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  if (state.jareyFirst) return fail('jarey_throw_first', 'You are El Jarey: throw one card first (no draw).');
  if (state.farchaLaid) return fail('farcha_close', 'Throw your closing card to finish the Farcha.');
  if (state.drawn) return fail('already_drawn', 'You already drew from the deck. Throw one card or lay melds.');
  if (state.ser9a && state.hands[seat].length >= ser9aHandMax(state, seat)) {
    return fail('hand_full', `Your hand is full (${ser9aHandMax(state, seat)} cards). Lay melds or throw.`);
  }
  const s = clone(state);
  const reshuffled = s.stock.length === 0 && s.pile.length > 0;
  const card = pickDrawCard(s);
  if (!card) return fail('stock_empty', 'The deck is empty. Throw a card.');
  s.hands[seat].push(card);
  s.drawn = true;
  // A drawn card can turn the hand into a closable Farcha hand (15 cards =
  // 14 meld cards + closing card). The option is only an offer until the
  // player actually lays a Farcha meld; otherwise a normal throw stays legal.
  const f = findFarcha(s.hands[seat], { allowExtra: true });
  s.farchaOption = f ? { seat, ...f, viaTake: false, afterDraw: true } : null;
  return pass(s, { card, reshuffled });
}

// ---------- Melds, Man3a, Farcha ----------

// Taking the latest thrown card is only allowed when it lets the player open
// (Man3a) or close (Farcha) with the card in hand. Returns the candidate card
// and what it enables; fails with a structured error otherwise.
function takeCheck(state, seat) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  if (state.jareyFirst) return fail('jarey_throw_first', 'You are El Jarey: throw one card first (no draw).');
  if (state.farchaLaid) return fail('farcha_close', 'Throw your closing card to finish the Farcha.');
  if (state.drawn) return fail('already_drawn', 'You already drew this turn. Throw one card or lay melds.');
  if (state.ser9a && state.hands[seat].length >= ser9aHandMax(state, seat)) {
    return fail('hand_full', `Your hand is full (${ser9aHandMax(state, seat)} cards). Lay melds or throw.`);
  }
  const card = state.pile[state.pile.length - 1];
  if (!card) return fail('no_discard', 'There is no thrown card to take.');
  // Deuxième: if the thrower still holds the twin of the card he threw, that
  // card is locked on the pile for this turn (it cannot open Man3a or Farcha).
  if (state.deuxieme) {
    return fail('deuxieme', 'Deuxième: the thrower still holds the twin card, so it cannot be taken.');
  }
  const newHand = [...state.hands[seat], card];
  const opening = !state.opened[seat] ? findBestOpening(newHand, state.need) : null;
  const farcha = findFarcha(newHand, { allowExtra: true });
  if (!opening && !farcha) {
    return fail('take_not_useful', 'Take the last thrown card only when it lets you lay Man3a or declare Farcha.');
  }
  return pass(null, { card, opening, farcha, canMan3a: !!opening, canFarcha: !!farcha });
}

export function evaluateTakeDiscard(state, seat) {
  const r = takeCheck(state, seat);
  return r.ok
    ? { ok: true, card: r.card, canMan3a: r.canMan3a, canFarcha: r.canFarcha, opening: r.opening, farcha: r.farcha }
    : { ok: false, error: r.error };
}

// Take the latest thrown card from the pile instead of drawing from the deck.
// Allowed only for Man3a or Farcha; the hand grows to 15 cards and `drawn`
// becomes true, so the player must lay melds and/or throw one card.
export function takeDiscard(state, seat) {
  const r = takeCheck(state, seat);
  if (!r.ok) return r;
  const s = clone(state);
  const card = s.pile.pop();
  s.hands[seat].push(card);
  s.drawn = true;
  s.deuxieme = false;
  s.farchaOption = r.farcha ? { seat, ...r.farcha, viaTake: true } : null;
  return pass(s, { action: 'take', card, opens: r.canMan3a, farcha: r.canFarcha });
}

// Read-only preview of staged cards for the UI counter and the group display.
// `meldValid` / `meldValue` / `groups`: every card splits into valid melds
// (runs / sets). The UI uses this to block random mixtures before they reach
// the Tapis and to show groups like Run 10-J-Q or Set 8s.
// `valid` / `value` / `ready`: opening preview (needs a pure trise before Man3a).
// `raw` uses kafPoints (Joker = 20).
export function evaluateStage(state, seat, cardIds = []) {
  const ids = new Set(cardIds);
  const hand = state.hands[seat] || [];
  const cards = hand.filter((c) => ids.has(c.id));
  const opened = !!state.opened[seat];
  const need = state.need;
  const raw = kafPoints(cards);
  const info = {
    cards,
    count: cards.length,
    raw,
    need,
    opened,
    valid: false,
    value: 0,
    toGo: opened ? 0 : need,
    leavesOne: cards.length > 0 && cards.length < hand.length,
    ready: false,
    meldValid: false,
    meldValue: 0,
    groups: [],
  };
  if (!cards.length) return info;
  const split = findBestMeldSplit(cards, { exact: true });
  if (split.value > 0) {
    info.meldValid = true;
    info.meldValue = split.value;
    info.groups = split.groups;
  }
  const r = findBestMeldSplit(cards, { exact: true, requirePureTrise: !opened });
  if (r.value <= 0) return info;
  info.valid = true;
  info.value = r.value;
  if (!opened) info.toGo = Math.max(0, need - r.value);
  info.ready = info.leavesOne && (opened || r.value >= need);
  return info;
}

// Lay the staged cards on the Tapis.
// - Before drawing with a 14-card Farcha hand: lays the Farcha melds (any card
//   dragged to the Tapis starts the Farcha).
// - Opening (Man3a): value >= state.need, at least one pure trise, keep one card.
// - Already opened: any exact split into valid melds, keep one card.
export function stageMeld(state, seat, cardIds = []) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');

  // Farcha: no Man3a minimum is needed. The hand may close from 14 cards at
  // the start of the turn, or from 15 cards after a draw or a take. Melds can
  // be laid partially, one complete meld at a time, while the closing card
  // (and any leftover Jokers) stay in hand.
  if (state.farchaOption && state.farchaOption.seat === seat) {
    const f = state.farchaOption;
    const hand = state.hands[seat];
    const ids = new Set(cardIds);
    const cards = hand.filter((c) => ids.has(c.id));
    if (!cards.length) return fail('no_cards', 'No cards selected.');
    const planIds = new Set(f.groups.flat().map((c) => c.id));
    const closingId = f.closingCard.id;
    // Only intercept selections drawn entirely from the Farcha meld plan.
    // Anything else (e.g. a different Man3a opening or a normal meld using
    // the closing card) falls through to the regular staging rules.
    const onlyPlan = !ids.has(closingId) && [...ids].every((id) => planIds.has(id));
    if (onlyPlan) {
      const laidGroups = [];
      const restGroups = [];
      let partial = false;
      for (const group of f.groups) {
        const picked = group.filter((c) => ids.has(c.id)).length;
        if (picked === 0) restGroups.push(group);
        else if (picked === group.length) laidGroups.push(group);
        else partial = true;
      }
      // Dragging a single card to the Tapis keeps the quick old behaviour:
      // lay the whole remaining Farcha plan. Selecting whole meld(s) lays
      // only those melds (partial Farcha lay-down).
      let groupsToLay = laidGroups;
      let remaining = restGroups;
      if (partial && cards.length > 1) {
        return fail('farcha_group', 'Lay a complete meld from the Farcha hand.', { count: cards.length });
      }
      if (partial && !laidGroups.length && cards.length === 1) {
        groupsToLay = f.groups.slice();
        remaining = [];
      }
      if (groupsToLay.length) {
        const s = clone(state);
        layGroups(s, seat, groupsToLay);
        s.opened[seat] = true;
        s.farchaLaid = true;
        const opt = s.farchaOption;
        opt.groups = remaining;
        const complete = remaining.length === 0;
        return pass(s, {
          action: 'farcha',
          value: f.value,
          laidValue: groupsToLay.reduce((sum, g) => sum + scoreMeld(g), 0),
          groups: groupsToLay,
          closingCard: f.closingCard,
          leftoverJokers: f.leftoverJokers,
          remainingGroups: remaining,
          complete,
        });
      }
    }
  }

  if (state.turn === seat && state.jareyFirst) return fail('jarey_throw_first', 'You are El Jarey: throw one card first.');
  if (state.turn === seat && state.farchaLaid) return fail('farcha_close', 'Throw your closing card to finish the Farcha.');
  if (state.turn === seat && mustDraw(state)) return fail('must_draw', 'Draw from the deck first: drag its top card into your hand.');

  const s = clone(state);
  const hand = s.hands[seat];
  const ids = new Set(cardIds);
  const cards = hand.filter((c) => ids.has(c.id));
  if (!cards.length) return fail('no_cards', 'No cards selected.');
  if (cards.length >= hand.length) return fail('keep_one_card', 'Keep at least one card in hand to close.');

  const opened = s.opened[seat];
  const r = findBestMeldSplit(cards, { exact: true, requirePureTrise: !opened });
  if (r.value <= 0) {
    return fail('not_a_meld', 'No valid meld yet.', { value: 0, count: cards.length, raw: kafPoints(cards) });
  }
  if (!opened) {
    if (r.value < s.need) {
      return fail('below_man3a', `Staged ${r.value} pts. You need ${s.need - r.value} more to open (Man3a ${s.need}, pure trise).`, {
        value: r.value,
        need: s.need,
        toGo: s.need - r.value,
        count: cards.length,
        raw: kafPoints(cards),
      });
    }
    layGroups(s, seat, r.groups);
    s.opened[seat] = true;
    s.need = nextMan3a(r.value);
    return pass(s, { action: 'man3a', value: r.value, groups: r.groups, need: s.need });
  }
  layGroups(s, seat, r.groups);
  return pass(s, { action: 'melds', value: r.value, groups: r.groups });
}

// Add cards to an existing table meld. Each card must fit the meld (scoreMeld)
// and the player keeps at least one card. Cards that do not fit are rejected.
export function addToMeld(state, seat, meldIndex, cardIds = []) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  if (state.farchaLaid) return fail('farcha_close', 'Throw your closing card to finish the Farcha.');
  if (mustDraw(state)) return fail('must_draw', 'Draw from the deck first.');
  if (!state.opened[seat]) return fail('must_open', 'Do Man3a first. Then you can add cards to any meld on the Tapis.');
  const s = clone(state);
  const meld = s.melds[meldIndex];
  if (!meld) return fail('no_meld', 'No meld there.');
  const ids = new Set(cardIds);
  const cards = s.hands[seat].filter((c) => ids.has(c.id));
  const added = [];
  const rejected = [];
  for (const card of cards) {
    if (s.hands[seat].length < 2) {
      rejected.push(card);
      continue;
    }
    if (!canExtendMeld(meld.cards, card)) {
      rejected.push(card);
      continue;
    }
    meld.cards = orderMeldCards([...meld.cards, card]);
    s.hands[seat] = s.hands[seat].filter((c) => c.id !== card.id);
    added.push(card);
  }
  if (!added.length) return fail('card_does_not_fit', 'That card does not fit this meld.', { rejected });
  return pass(s, { action: 'add', added, rejected, meldIndex });
}

// A placement attempted in the centre of the table (instead of on a meld):
// the cards are refused and returned; the seat takes an immediate repeatable
// +50 score penalty and must still throw a card to end the turn.
export function centerPenalty(state, seat) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  if (state.jokerPlan) return fail('not_playing', 'The round is not in play.');
  if (state.jareyFirst) return fail('jarey_throw_first', 'You are El Jarey: throw one card first.');
  if (state.farchaLaid) return fail('farcha_close', 'Throw your closing card to finish the Farcha.');
  if (mustDraw(state)) return fail('must_draw', 'Draw from the deck first.');
  const s = clone(state);
  s.scores[seat] += CENTER_PLACEMENT_PENALTY;
  return pass(s, {
    action: 'centerPenalty',
    penalty: CENTER_PLACEMENT_PENALTY,
    score: s.scores[seat],
  });
}

// ---------- Throw, pass, close ----------

// Throw one normal card to the pile. El Jarey throws first without drawing.
// If only Jokers are left in the hand the throw closes the round (Farcha; [Q-2b]
// keeps the existing behaviour for a player who already opened).
export function throwCard(state, seat, cardId) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  const card = state.hands[seat].find((c) => c.id === cardId);
  if (!card) return fail('not_in_hand', 'That card is not in your hand.');
  if (card.j) return fail('joker_cannot_throw', 'A Joker cannot be thrown. Close with a normal card.');
  // Once Farcha melds have started, finish laying them and close with the
  // planned closing card. Before that point the Farcha option is only an
  // offer, so a normal throw remains legal after drawing.
  if (state.turn === seat && state.farchaLaid && state.farchaOption && state.farchaOption.seat === seat) {
    const f = state.farchaOption;
    if (f.groups && f.groups.length) {
      return fail('farcha_unlaid', 'Lay the remaining Farcha melds first.');
    }
    if (f.closingCard && cardId !== f.closingCard.id) {
      return fail('farcha_closing', 'Farcha: throw the closing card to close the round.');
    }
  }
  const ownTurn = state.turn === seat;
  if (ownTurn && mustDraw(state)) return fail('must_draw', 'Draw from the deck first: drag its top card into your hand.');
  const s = clone(state);
  const wasJarey = ownTurn && s.jareyFirst;
  s.hands[seat] = s.hands[seat].filter((c) => c.id !== cardId);
  s.pile.push(card);
  const rest = s.hands[seat];
  // Deuxième: the thrower kept the identical twin (same rank and suit) in hand.
  // The next player may not take this thrown card for Man3a or Farcha.
  s.deuxieme = !card.j && rest.some((c) => !c.j && c.s === card.s && c.r === card.r);
  if (ownTurn) {
    s.drawn = false;
    s.farchaLaid = false;
    s.farchaOption = null;
  }
  if (ownTurn && s.jareyFirst) s.jareyFirst = false;
  if (!rest.some((c) => !c.j)) {
    closeRound(s, seat);
    return pass(s, { action: 'throw_close', card, wasJarey, closed: true, winner: seat, deuxieme: s.deuxieme });
  }
  if (ownTurn) {
    s.turn = nextActiveSeat(s.kicked, s.turn);
    beginTurn(s);
  }
  return pass(s, { action: 'throw', card, wasJarey, closed: false, deuxieme: s.deuxieme });
}

// Pass without throwing (existing behaviour when a player holds only Jokers; [Q-5]).
export function passTurn(state, seat) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.turn === undefined) return fail('bad_state', 'No turn to pass.');
  if (seat !== undefined) {
    if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
    if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  }
  const s = clone(state);
  s.turn = nextActiveSeat(s.kicked, s.turn);
  beginTurn(s);
  return pass(s);
}

// ---------- Ser9a mode (stealing mode, local play) ----------
//
// Ser9a turns the table into a stealing table with clear limits:
//   - on your own turn you may steal the deck, the thrown pile or a neighbour
//     card INSTEAD of your normal draw (once per turn, never before El Jarey
//     throws first, never after Farcha melds are laid),
//   - out of turn you may steal at most ONE card per round (the deck, the pile
//     or a neighbour); `ser9aOut[seat]` counts it,
//   - a steal never lets you throw out of turn: throwing is only on your turn,
//   - neighbours may hand cards to each other at any time (hand caps apply).
// The normal turn order keeps running; steals never move the turn.

function handFull(seatState, seat) {
  return seatState.hands[seat].length >= ser9aHandMax(seatState, seat);
}

function markCheated(s, seat) {
  if (!Array.isArray(s.ser9aCheated)) s.ser9aCheated = [false, false, false, false];
  s.ser9aCheated[seat] = true;
}

// One steal per opportunity: your own turn counts as your draw (once), and out
// of turn you get one steal per round.
function ser9aStealBlock(state, seat) {
  if (state.turn === seat) {
    if (state.jareyFirst) return fail('jarey_throw_first', 'El Jarey throws first.');
    if (state.farchaLaid) return fail('farcha_close', 'Throw your closing card to finish the Farcha.');
    if (state.drawn) return fail('already_drew', 'You already drew or stole this turn.');
    return null;
  }
  if ((state.ser9aOut?.[seat] || 0) >= 1) {
    return fail('ser9a_limit', 'You can steal only once out of turn each round.');
  }
  return null;
}

function noteSteal(s, seat) {
  if (s.turn !== seat) {
    if (!Array.isArray(s.ser9aOut)) s.ser9aOut = [0, 0, 0, 0];
    s.ser9aOut[seat] = (s.ser9aOut[seat] || 0) + 1;
  }
}

export function isPlayerCheating(state, seat) {
  if (state.ser9aCheated?.[seat]) return true;
  if (!state.ser9a) return false;
  const base = seat === state.dealer ? HAND_SIZE.dealer : HAND_SIZE.other;
  const legal = state.turn === seat && state.drawn ? base + 1 : base;
  return (state.hands[seat] || []).length > legal;
}

function neighbour(a, b) {
  return (a + 1) % SEATS === b || (a + SEATS - 1) % SEATS === b;
}

// Any steal made on the thief's own turn counts as that turn's draw, so the
// thief may lay melds, throw, or close a Farcha from the stolen card. Without
// this, taking from a neighbour on your turn left you stuck behind mustDraw.
function applySer9aTurnSteal(s, seat) {
  if (s.turn !== seat || s.jareyFirst || s.farchaLaid) return;
  s.drawn = true;
  const f = findFarcha(s.hands[seat], { allowExtra: true });
  s.farchaOption = f ? { seat, ...f, viaTake: false, afterDraw: true } : null;
}

// Steal the top card of the deck at any time (up to 18 normal / 19 jarey).
export function ser9aStealDeck(state, seat) {
  if (!state.ser9a) return fail('not_ser9a', 'Stealing is only allowed in Ser9a mode.');
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (!Number.isInteger(seat) || seat < 0 || seat >= SEATS) return fail('bad_seat', 'No such seat.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  const block = ser9aStealBlock(state, seat);
  if (block) return block;
  if (handFull(state, seat)) return fail('hand_full', `That hand is full (${ser9aHandMax(state, seat)} cards).`);
  const s = clone(state);
  const reshuffled = s.stock.length === 0 && s.pile.length > 0;
  const card = pickDrawCard(s);
  if (!card) return fail('stock_empty', 'The deck is empty.');
  s.hands[seat].push(card);
  s.ser9aStole = seat;
  markCheated(s, seat);
  noteSteal(s, seat);
  applySer9aTurnSteal(s, seat);
  return pass(s, { action: 'ser9a-steal-deck', card, seat, reshuffled });
}

// Take the latest thrown card at any time (not only the previous thrower).
export function ser9aStealPile(state, seat) {
  if (!state.ser9a) return fail('not_ser9a', 'Stealing is only allowed in Ser9a mode.');
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (!Number.isInteger(seat) || seat < 0 || seat >= SEATS) return fail('bad_seat', 'No such seat.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  const block = ser9aStealBlock(state, seat);
  if (block) return block;
  if (handFull(state, seat)) return fail('hand_full', `That hand is full (${ser9aHandMax(state, seat)} cards).`);
  const card = state.pile[state.pile.length - 1];
  if (!card) return fail('no_discard', 'There is no thrown card to take.');
  const s = clone(state);
  s.pile.pop();
  s.hands[seat].push(card);
  s.deuxieme = false;
  markCheated(s, seat);
  noteSteal(s, seat);
  applySer9aTurnSteal(s, seat);
  return pass(s, { action: 'ser9a-steal-pile', card, seat });
}

// Take a random card from the player on your right or left. On your own turn
// the steal counts as the turn's draw so you can throw or lay right away.
export function ser9aStealNeighbor(state, thief, victim, { rng = Math.random } = {}) {
  if (!state.ser9a) return fail('not_ser9a', 'Stealing is only allowed in Ser9a mode.');
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[thief]) return fail('kicked', 'You have been kicked from this round.');
  if (state.kicked?.[victim]) return fail('kicked', 'That player has been kicked.');
  if (thief === victim || !neighbour(thief, victim)) {
    return fail('not_neighbor', 'You can only take from the player on your right or your left.');
  }
  const block = ser9aStealBlock(state, thief);
  if (block) return block;
  if (handFull(state, thief)) return fail('hand_full', `That hand is full (${ser9aHandMax(state, thief)} cards).`);
  const hand = state.hands[victim] || [];
  if (!hand.length) return fail('no_cards', 'That player has no cards.');
  const s = clone(state);
  const idx = Math.min(hand.length - 1, Math.max(0, Math.floor(rng() * hand.length)));
  const [card] = s.hands[victim].splice(idx, 1);
  s.hands[thief].push(card);
  markCheated(s, thief);
  noteSteal(s, thief);
  applySer9aTurnSteal(s, thief);
  return pass(s, { action: 'ser9a-steal-neighbor', card, seat: thief, from: victim });
}

// Hand one card to the player on your right or left.
export function ser9aGiveCard(state, fromSeat, toSeat, cardId) {
  if (!state.ser9a) return fail('not_ser9a', 'Giving cards is only allowed in Ser9a mode.');
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[fromSeat] || state.kicked?.[toSeat]) return fail('kicked', 'A kicked player cannot exchange cards.');
  if (fromSeat === toSeat || !neighbour(fromSeat, toSeat)) {
    return fail('not_neighbor', 'You can only give a card to the player on your right or your left.');
  }
  if (handFull(state, toSeat)) return fail('hand_full', `That hand is full (${ser9aHandMax(state, toSeat)} cards).`);
  const card = state.hands[fromSeat].find((c) => c.id === cardId);
  if (!card) return fail('not_in_hand', 'That card is not in your hand.');
  const s = clone(state);
  s.hands[fromSeat] = s.hands[fromSeat].filter((c) => c.id !== cardId);
  s.hands[toSeat].push(card);
  markCheated(s, fromSeat);
  return pass(s, { action: 'ser9a-give', card, from: fromSeat, to: toSeat });
}

// Give ALL matching copies of a card (by suit & rank) from one player to another,
// clamped safely to the recipient's Ser9a max hand size (18 normal / 19 jarey).
export function ser9aGiveAll(state, fromSeat, toSeat, suit, rank) {
  if (!state.ser9a) return fail('not_ser9a', 'Giving cards is only allowed in Ser9a mode.');
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (!Number.isInteger(fromSeat) || fromSeat < 0 || fromSeat >= SEATS || !Number.isInteger(toSeat) || toSeat < 0 || toSeat >= SEATS || fromSeat === toSeat) {
    return fail('bad_seat', 'Invalid target seat.');
  }
  if (!neighbour(fromSeat, toSeat)) {
    return fail('not_neighbor', 'You can only give cards to the player on your right or your left.');
  }
  if (state.kicked?.[fromSeat] || state.kicked?.[toSeat]) return fail('kicked', 'A kicked player cannot exchange cards.');
  const cap = ser9aHandMax(state, toSeat);
  const avail = Math.max(0, cap - state.hands[toSeat].length);
  if (avail <= 0) return fail('hand_full', `That hand is full (${cap} cards).`);
  const matching = state.hands[fromSeat].filter((c) => !c.j && c.s === suit && c.r === rank);
  if (!matching.length) return fail('no_matching_cards', 'You do not have that card.');
  const transfer = matching.slice(0, avail);
  const transferIds = new Set(transfer.map((c) => c.id));
  const s = clone(state);
  s.hands[fromSeat] = s.hands[fromSeat].filter((c) => !transferIds.has(c.id));
  s.hands[toSeat].push(...transfer);
  markCheated(s, fromSeat);
  markCheated(s, toSeat);
  return pass(s, { action: 'ser9a-give-all', cards: transfer, count: transfer.length, from: fromSeat, to: toSeat });
}

// Throwing is only allowed on your own turn, in Ser9a too. A steal never lets
// you throw out of turn.
export function ser9aThrow(state, seat, cardId) {
  if (!state.ser9a) return fail('not_ser9a', 'Ser9a throws are only allowed in Ser9a mode.');
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.kicked?.[seat]) return fail('kicked', 'You have been kicked from this round.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  return throwCard(state, seat, cardId);
}

// ---------- Leftover Jokers ----------

// Give one leftover Joker of the winner: kind = '1' | '2' | '3' (opponent seat) or 'centre'.
export function giftJoker(state, kind) {
  if (!state.jokerPlan) return fail('no_joker_plan', 'There is no Joker to give.');
  const s = clone(state);
  const plan = s.jokerPlan;
  const gifts = { ...plan.gifts, [kind]: (plan.gifts[kind] || 0) + 1 };
  const leftover = s.hands[s.winner].filter((c) => c.j).length;
  if (!jokerGiftsValid(leftover, gifts, s.winner)) return fail('invalid_gift', 'That Joker gift is not valid.');
  plan.gifts = gifts;
  plan.remaining -= 1;
  const done = plan.remaining <= 0;
  if (done) finishRound(s, gifts);
  return pass(s, { action: 'gift', kind, remaining: done ? 0 : plan.remaining, done });
}

// Local bot policy (not a table rule): give leftover Jokers to the lowest-score opponent.
export function autoGiftJoker(state) {
  if (!state.jokerPlan) return fail('no_joker_plan', 'There is no Joker to give.');
  const others = [...Array(SEATS).keys()]
    .filter((i) => i !== state.winner)
    .sort((a, b) => state.scores[a] - state.scores[b] || a - b);
  return giftJoker(state, String(others[0]));
}

// ---------- Local bot choices (pure, engine-driven) ----------

export function botFarcha(state, seat) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  if (!state.farchaOption || state.farchaOption.seat !== seat) return fail('no_farcha', 'Farcha is not possible.');
  const s = clone(state);
  const f = s.farchaOption;
  layGroups(s, seat, f.groups);
  s.hands[seat] = f.leftoverJokers.slice();
  s.pile.push(f.closingCard);
  s.opened[seat] = true;
  s.farchaOption = null;
  s.farchaLaid = false;
  closeRound(s, seat);
  return pass(s, {
    action: 'farcha',
    value: f.value,
    groups: f.groups,
    closingCard: f.closingCard,
    leftoverJokers: f.leftoverJokers,
  });
}

// A bot turn after drawing: open (Man3a) or lay more melds, then add cards to
// table melds. Engine-driven: findBestOpening / findBestMeldSplit / scoreMeld.
export function botLay(state, seat) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  if (state.jareyFirst) return fail('jarey_throw_first', 'El Jarey throws first.');
  if (mustDraw(state)) return fail('must_draw', 'Draw from the deck first.');
  const s = clone(state);
  let opened = false;
  let laid = false;
  let value = 0;
  const hand = s.hands[seat];
  if (!s.opened[seat]) {
    const open = findBestOpening(hand, s.need);
    if (open) {
      layGroups(s, seat, open.groups);
      s.opened[seat] = true;
      s.need = nextMan3a(open.value);
      opened = true;
      laid = true;
      value = open.value;
    }
  } else {
    const extra = findBestMeldSplit(hand, { mustKeep: true });
    if (extra.value > 0) {
      const left = hand.filter((c) => !extra.groups.flat().some((g) => g.id === c.id));
      if (left.some((c) => !c.j)) {
        layGroups(s, seat, extra.groups);
        laid = true;
        value = extra.value;
      }
    }
  }
  const added = s.opened[seat] ? botAddCards(s, seat) : 0;
  return pass(s, { opened, laid, added, value });
}

// Choose the card a bot throws: the least useful normal card. Returns cardId,
// or cardId: null when the hand holds only Jokers.
export function botDiscard(state, seat) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  if (mustDraw(state)) return fail('must_draw', 'Draw from the deck first.');
  const s = clone(state);
  let card = worstCard(s.hands[seat]);
  if (!card) {
    // Only Jokers (or nothing normal) left: try to add a Joker to a table meld.
    for (const c of [...s.hands[seat]]) {
      let placed = false;
      for (const m of s.melds) {
        if (canExtendMeld(m.cards, c)) {
          m.cards = orderMeldCards([...m.cards, c]);
          s.hands[seat] = s.hands[seat].filter((x) => x.id !== c.id);
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
    card = worstCard(s.hands[seat]);
  }
  if (!card) return pass(s, { cardId: null, card: null, passed: true });
  return pass(s, { cardId: card.id, card });
}

// Timer ran out for a seat: draw from the deck if needed, then throw a random
// normal card. Deliberately no strategy: a timeout must never help the player.
export function autoPlay(state, seat, { rng = Math.random } = {}) {
  if (state.phase !== 'play' || state.over) return fail('not_playing', 'The round is not in play.');
  if (state.turn !== seat) return fail('not_your_turn', 'It is not your turn.');
  const actions = [];
  let s = state;
  // Timeout during a partially laid Farcha: finish the remaining melds and
  // close with the planned closing card instead of leaving the seat stuck.
  if (s.farchaLaid && s.farchaOption && s.farchaOption.seat === seat) {
    const f = botFarcha(s, seat);
    if (f.ok) {
      return pass(f.state, {
        actions: [{ type: 'throw', card: f.closingCard, closed: true }],
        closed: true,
        passed: false,
      });
    }
  }
  if (
    !s.jareyFirst &&
    !s.drawn &&
    !s.farchaLaid &&
    !s.jokerPlan &&
    !(s.ser9a && s.hands[seat].length >= ser9aHandMax(s, seat)) &&
    (s.stock.length > 0 || s.pile.length > 0)
  ) {
    const d = draw(s, seat);
    if (d.ok) {
      s = d.state;
      actions.push({ type: 'draw', card: d.card, reshuffled: !!d.reshuffled });
    } else if (d.error.code !== 'stock_empty' && d.error.code !== 'hand_full') {
      return d;
    }
  }
  let picked = null;
  let next = s;
  const normals = s.hands[seat].filter((c) => !c.j);
  if (normals.length) {
    const idx = Math.min(normals.length - 1, Math.max(0, Math.floor(rng() * normals.length)));
    picked = normals[idx];
  } else {
    // Only Jokers left: no normal card can be thrown, so let the bot policy
    // try to place a Joker on a meld and otherwise pass.
    const pick = botDiscard(s, seat);
    if (!pick.ok) return pick;
    next = pick.state;
    if (pick.cardId == null) {
      const p = passTurn(next);
      if (!p.ok) return p;
      return pass(p.state, { actions, passed: true, closed: false });
    }
    picked = pick.card;
  }
  const t = throwCard(next, seat, picked.id);
  if (!t.ok) return t;
  actions.push({ type: 'throw', card: t.card, closed: !!t.closed });
  return pass(t.state, { actions, closed: !!t.closed, passed: false });
}
