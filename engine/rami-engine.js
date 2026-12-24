// Tunisian Rami - pure rule functions for the confirmed rulebook (see RULEBOOK.md).
// No DOM, no network, no hidden state.
//
// Card shape: { s: 0..3, r: 1..13, id } for a normal card (r: 1=Ace, 11=J, 12=Q, 13=K)
//             { j: 1, d: 0|1, id } for a Joker.

export const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
export const RANKS = 13;
export const DECK_SIZE = 108;
export const HAND_SIZE = { dealer: 15, other: 14 };
export const STOCK_SIZE = 51;
export const TARGETS = [601, 1001, 1201, 1501];
export const INITIAL_MAN3A = 71;
export const X_SIZE = 100;
export const FRICH_SECONDS = 45;

// Card values (confirmed):
// - Kaf / set / high Ace: A = 10, 10/J/Q/K = 10, 2..9 = face value.
// - Run with the Ace low (A-2-3): the Ace counts 1.
// - Joker in the Kaf = 20. In a meld, a Joker counts the card it replaces.
export const JOKER_KAF_POINTS = 20;
export const UNOPENED_PENALTY = 100;

// Leftover Jokers when a player closes (Farcha):
// - Joker given to one opponent = +100 for each Joker.
// - Joker put in the centre = +50 for each opponent, for each Joker.
export const JOKER_GIFT_BONUS = 100;
export const JOKER_CENTRE_BONUS = 50;

export const MIN_MELD = 3;
export const MAX_SET = 4; // 4 suits
export const MAX_RUN = 13;
// Owner rule (2026-12-23): two Jokers never share the same meld.
export const MAX_JOKERS_PER_MELD = 1;
export const CENTER_PLACEMENT_PENALTY = 50;
const NEG = -1e9;

// ---------- Card values ----------

export function cardPoints(rank) {
  return rank === 1 || rank >= 10 ? 10 : rank;
}

// Value of a rank inside a run. The Ace is 1 at the bottom (A-2-3) and 10 at the top.
export function runPoints(rank) {
  return rank === 1 ? 1 : cardPoints(rank);
}

// Sum of the cards left in a Kaf (Joker = 20). Used after a Man3a.
export function kafPoints(hand) {
  return hand.reduce((total, c) => total + (c.j ? JOKER_KAF_POINTS : cardPoints(c.r)), 0);
}

// ---------- Deck and deal ----------

// 2 copies of every standard card (52 x 2) + 4 Jokers = 108 cards.
export function buildDeck() {
  const deck = [];
  let id = 0;
  for (let copy = 0; copy < 2; copy++) {
    for (let s = 0; s < 4; s++) for (let r = 1; r < 14; r++) deck.push({ s, r, id: id++ });
    for (let j = 0; j < 2; j++) deck.push({ j: 1, d: j, id: id++ });
  }
  return deck;
}

// Fisher-Yates shuffle. Returns a new array.
export function shuffle(deck, rng = Math.random) {
  const d = deck.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// Deal for El Jarey (dealer):
//   1. The dealer takes 3 cards first.
//   2. 2-card batches go around the table (dealer+1, +2, +3, dealer, ...)
//      until the dealer has 15 cards and every other player has 14.
// `deck[0]` is the top of el carta (the stock). Returns { hands, stock }.
export function deal(deck, dealer) {
  const { hands, stock } = dealSequence(deck, dealer);
  return { hands, stock };
}

// Same deal as deal(), plus `sequence`: every dealt card in order with its seat.
// The UI plays the dealing animation from this list, so it never repeats the
// deal order. 57 cards are dealt (dealer 3 first, then 2 by 2), 51 stay in stock.
export function dealSequence(deck, dealer) {
  const stock = deck.slice();
  const hands = [[], [], [], []];
  const sequence = [];
  const cap = (i) => (i === dealer ? HAND_SIZE.dealer : HAND_SIZE.other);
  const take = (i, n) => {
    for (let k = 0; k < n; k++) {
      const card = stock.shift();
      hands[i].push(card);
      sequence.push({ seat: i, card });
    }
  };
  take(dealer, 3);
  for (let p = 1; hands.some((h, i) => h.length < cap(i)); p++) {
    const i = (dealer + p) % 4;
    if (hands[i].length < cap(i)) take(i, 2);
  }
  return { hands, stock, sequence };
}

// ---------- Melds (bakou) ----------

// Set (brelan / carre): same rank, different suits, 3 or 4 cards in total.
// Jokers can fill missing suits. The value is L x card points of the rank.
function setValue(naturals, L) {
  if (L > MAX_SET || naturals.length === 0) return 0;
  const r = naturals[0].r;
  if (!naturals.every((c) => c.r === r)) return 0;
  if (new Set(naturals.map((c) => c.s)).size !== naturals.length) return 0;
  return L * cardPoints(r);
}

// Run (tierce): 3 to 13 cards of the same suit in a row.
// Ace is low (A-2-3) or high (10-J-Q-K-A), never in the middle (K-A-2 is refused).
// Any number of Jokers can fill missing ranks, but two Jokers cannot be next to
// each other (1-2-J-J-5-6 is refused). A Joker counts the rank it replaces.
function runValue(naturals, jokers) {
  if (naturals.length === 0) return 0;
  if (new Set(naturals.map((c) => c.s)).size !== 1) return 0;
  if (naturals.filter((c) => c.r === 1).length > 1) return 0;
  const L = naturals.length + jokers;
  if (L > MAX_RUN) return 0;
  let best = 0;
  for (const aceHigh of [false, true]) {
    const v = naturals.map((c) => (aceHigh && c.r === 1 ? 14 : c.r));
    if (new Set(v).size !== v.length) continue;
    const lo = Math.min(...v);
    const top = Math.max(...v);
    const maxRank = aceHigh ? 14 : 13;
    const minStart = aceHigh ? 2 : 1;
    if (top > maxRank) continue;
    const sMin = Math.max(minStart, top - L + 1);
    const sMax = Math.min(lo, maxRank - L + 1);
    for (let s = sMin; s <= sMax; s++) {
      let missing = 0;
      let previousMissing = false;
      let adjacentJokers = false;
      let total = 0;
      for (let p = s; p < s + L; p++) {
        const isMissing = !v.includes(p);
        if (isMissing) {
          missing++;
          if (previousMissing) adjacentJokers = true;
        }
        previousMissing = isMissing;
        total += runPoints(p);
      }
      if (missing === jokers && !adjacentJokers) best = Math.max(best, total);
    }
  }
  return best;
}

// Validate a meld and return its value, or 0 when it is not valid.
export function scoreMeld(cards) {
  if (!Array.isArray(cards)) return 0;
  const L = cards.length;
  const naturals = cards.filter((c) => !c.j);
  const jokers = L - naturals.length;
  if (L < MIN_MELD || naturals.length === 0) return 0;
  if (jokers > MAX_JOKERS_PER_MELD) return 0;
  return Math.max(setValue(naturals, L), runValue(naturals, jokers));
}

// Canonical reading of a run: the one consecutive window the meld occupies.
// It is the same window orderMeldCards() displays (highest value, then lowest
// start), so a run on the table has exactly ONE reading. Returns null when the
// cards are not a valid run.
function runWindow(cards) {
  const naturals = cards.filter((c) => !c.j);
  const jokers = cards.length - naturals.length;
  const L = cards.length;
  if (!naturals.length) return null;
  if (new Set(naturals.map((c) => c.s)).size !== 1) return null;
  if (new Set(naturals.map((c) => c.r)).size !== naturals.length) return null;
  let best = null;
  for (const aceHigh of [false, true]) {
    if (aceHigh && !naturals.some((c) => c.r === 1)) continue;
    const v = naturals.map((c) => (aceHigh && c.r === 1 ? 14 : c.r));
    const lo = Math.min(...v);
    const top = Math.max(...v);
    const maxRank = aceHigh ? 14 : 13;
    const minStart = aceHigh ? 2 : 1;
    const sMin = Math.max(minStart, top - L + 1);
    const sMax = Math.min(lo, maxRank - L + 1);
    for (let s = sMin; s <= sMax; s++) {
      let missing = 0;
      let previousMissing = false;
      let adjacent = false;
      let total = 0;
      let jokerRank = null;
      for (let p = s; p < s + L; p++) {
        const isMissing = !v.includes(p);
        if (isMissing) {
          missing++;
          jokerRank = p;
          if (previousMissing) adjacent = true;
        }
        previousMissing = isMissing;
        total += runPoints(p);
      }
      if (missing !== jokers || adjacent) continue;
      if (!best || total > best.total || (total === best.total && s < best.start)) {
        best = { start: s, end: s + L - 1, aceHigh, total, jokerRank: missing ? jokerRank : null, minStart, maxRank };
      }
    }
  }
  return best;
}

// May `card` be added to the table meld `meldCards`? The meld has ONE reading
// (canonical window). A card fits only:
//   - just before the first rank, just after the last rank, or
//   - in the Joker's seat (the Joker then moves to a free end),
//   - or, for a set: same rank, unused suit, at most 4 cards.
// A Joker never goes after a high Ace and never joins a meld that already has
// a Joker. Examples (hearts): 5-6-J fits 4, 7, 8 — not 3 or 9; Q-K-A fits J —
// not the Ace again and nothing after the Ace.
export function canExtendMeld(meldCards, card) {
  if (!Array.isArray(meldCards) || !card || meldCards.length < MIN_MELD) return false;
  const next = [...meldCards, card];
  if (scoreMeld(next) <= 0) return false;
  const naturals = meldCards.filter((c) => !c.j);
  if (!naturals.length) return false;
  const isSet = naturals.every((c) => c.r === naturals[0].r);
  if (isSet) return true;
  const w = runWindow(meldCards);
  if (!w) return false;
  const { start, end, aceHigh, jokerRank, minStart, maxRank } = w;
  if (card.j) {
    if (jokerRank != null) return false;
    return start - 1 >= minStart || end + 1 <= maxRank || (!aceHigh && end + 1 === 14);
  }
  const p = aceHigh && card.r === 1 ? 14 : card.r;
  if (p === start - 1 && start - 1 >= minStart) return true;
  if (p === end + 1 && end + 1 <= maxRank) return true;
  // A high Ace may close a run that ends on a King (10-J-Q-K + A).
  if (!aceHigh && card.r === 1 && end + 1 === 14) return true;
  if (jokerRank != null && p === jokerRank) {
    return start - 1 >= minStart || end + 1 <= maxRank || (!aceHigh && end + 1 === 14);
  }
  return false;
}

// A pure tierce: a run of 3 or more cards with no Joker.
export function isPureTrise(cards) {
  if (!Array.isArray(cards) || cards.length < MIN_MELD) return false;
  if (cards.some((c) => c.j)) return false;
  if (new Set(cards.map((c) => c.s)).size !== 1) return false;
  if (new Set(cards.map((c) => c.r)).size !== cards.length) return false;
  return scoreMeld(cards) > 0;
}

export function hasPureTrise(groups) {
  return Array.isArray(groups) && groups.some(isPureTrise);
}

// Display order for a laid meld:
// - sets are grouped by suit, Jokers after the natural cards;
// - runs are ordered in their real sequence. The Joker sits exactly in the
//   missing rank (never after the Ace or at the end of the run), and the Ace
//   is only ever first (A-2-3) or last (10-J-Q-K-A).
export function orderMeldCards(cards) {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const naturals = cards.filter((c) => !c.j);
  const jokers = cards.filter((c) => c.j);
  if (!naturals.length) return cards.slice();
  if (naturals.every((c) => c.r === naturals[0].r)) {
    return [...naturals.slice().sort((a, b) => a.s - b.s), ...jokers];
  }
  const L = cards.length;
  let best = null;
  for (const aceHigh of [false, true]) {
    const vals = naturals.map((c) => (aceHigh && c.r === 1 ? 14 : c.r));
    if (new Set(vals).size !== vals.length) continue;
    const present = new Set(vals);
    const lo = Math.min(...vals);
    const top = Math.max(...vals);
    const maxRank = aceHigh ? 14 : 13;
    const minStart = aceHigh ? 2 : 1;
    const sMin = Math.max(minStart, top - L + 1);
    const sMax = Math.min(lo, maxRank - L + 1);
    for (let s = sMin; s <= sMax; s++) {
      let missing = 0;
      let previousMissing = false;
      let adjacent = false;
      let total = 0;
      for (let p = s; p < s + L; p++) {
        const isMissing = !present.has(p);
        if (isMissing) {
          missing++;
          if (previousMissing) adjacent = true;
        }
        previousMissing = isMissing;
        total += runPoints(p);
      }
      if (missing !== jokers.length || adjacent) continue;
      if (!best || total > best.total || (total === best.total && s < best.start)) {
        best = { start: s, aceHigh, total };
      }
    }
  }
  if (!best) {
    const aceHigh = naturals.some((c) => c.r === 1) && naturals.some((c) => c.r >= 10);
    const key = (c) => (c.r === 1 ? (aceHigh ? 14 : 1) : c.r);
    return [...naturals.slice().sort((a, b) => key(a) - key(b)), ...jokers];
  }
  const logical = new Map();
  for (const c of naturals) {
    const v = best.aceHigh && c.r === 1 ? 14 : c.r;
    logical.set(v, c);
  }
  const out = [];
  let ji = 0;
  for (let p = best.start; p < best.start + L; p++) {
    if (logical.has(p)) out.push(logical.get(p));
    else out.push(jokers[ji++]);
  }
  while (ji < jokers.length) out.push(jokers[ji++]);
  return out;
}

// ---------- Hand solver ----------

// All valid melds inside a hand (at most 19 cards in Ser9a mode).
// Generated combinatorially by rank (sets) and by suit (runs) so 18-19 card
// hands stay instant instead of enumerating all 2^19 bitmasks.
function meldList(hand) {
  const n = hand.length;
  if (n > 19) throw new Error('Hand too large for the meld solver');
  const seen = new Set();
  const list = [];
  const pushMask = (indices) => {
    let mask = 0;
    for (const i of indices) mask |= 1 << i;
    if (seen.has(mask)) return;
    seen.add(mask);
    const cards = indices.map((i) => hand[i]);
    const value = scoreMeld(cards);
    if (value > 0) list.push({ mask, value, pure: isPureTrise(cards), saved: kafPoints(cards) });
  };
  const jokers = [];
  const byRank = new Map();
  const bySuit = [[], [], [], []];
  for (let i = 0; i < n; i++) {
    const c = hand[i];
    if (c.j) {
      jokers.push(i);
    } else {
      if (!byRank.has(c.r)) byRank.set(c.r, []);
      byRank.get(c.r).push(i);
      bySuit[c.s].push(i);
    }
  }
  const jOpts = [null, ...jokers];
  // Sets (3 or 4 cards of same rank, distinct suits, at most 1 Joker).
  for (const idxs of byRank.values()) {
    const byS = new Map();
    for (const i of idxs) {
      const s = hand[i].s;
      if (!byS.has(s)) byS.set(s, []);
      byS.get(s).push(i);
    }
    const suits = [...byS.keys()];
    // Choose 2, 3, or 4 distinct suits (2 only with 1 Joker).
    const dfsSet = (pos, chosen) => {
      if (chosen.length >= 2 && chosen.length <= MAX_SET) {
        if (chosen.length >= 3) pushMask(chosen);
        if (chosen.length < MAX_SET) {
          for (const ji of jokers) pushMask([...chosen, ji]);
        }
      }
      if (chosen.length === MAX_SET) return;
      for (let k = pos; k < suits.length; k++) {
        for (const idx of byS.get(suits[k])) {
          chosen.push(idx);
          dfsSet(k + 1, chosen);
          chosen.pop();
        }
      }
    };
    dfsSet(0, []);
  }
  // Runs (3..13 cards of same suit, Ace low or high, at most 1 Joker).
  for (let s = 0; s < 4; s++) {
    const idxs = bySuit[s];
    if (idxs.length < 2) continue;
    for (const aceHigh of [false, true]) {
      const byVal = new Map();
      let hasAce = false;
      for (const i of idxs) {
        const r = hand[i].r;
        if (r === 1) hasAce = true;
        const v = aceHigh && r === 1 ? 14 : r;
        if (!byVal.has(v)) byVal.set(v, []);
        byVal.get(v).push(i);
      }
      if (aceHigh && !hasAce) continue;
      const minV = aceHigh ? 2 : 1;
      const maxV = aceHigh ? 14 : 13;
      for (let start = minV; start <= maxV - MIN_MELD + 1; start++) {
        const endLimit = Math.min(maxV, start + MAX_RUN - 1);
        for (let end = start + MIN_MELD - 1; end <= endLimit; end++) {
          let missing = 0;
          const slotLists = [];
          for (let v = start; v <= end; v++) {
            const arr = byVal.get(v);
            if (arr && arr.length) slotLists.push(arr);
            else {
              missing++;
              if (missing > MAX_JOKERS_PER_MELD) break;
            }
          }
          if (missing > MAX_JOKERS_PER_MELD) continue;
          const useJokers = missing === 0 ? [null] : jokers;
          if (missing > 0 && !useJokers.length) continue;
          const cur = [];
          const dfsRun = (pos) => {
            if (pos === slotLists.length) {
              if (missing === 0) pushMask(cur);
              else {
                for (const ji of useJokers) pushMask([...cur, ji]);
              }
              return;
            }
            for (const idx of slotLists[pos]) {
              cur.push(idx);
              dfsRun(pos + 1);
              cur.pop();
            }
          };
          dfsRun(0);
        }
      }
    }
  }
  void jOpts;
  return list;
}

// Best split of a hand into valid melds.
//   exact            : every card of `hand` must be in a meld.
//   requirePureTrise : at least one run without Joker is needed (opening rule).
//   mustKeep         : at least one card of `hand` stays out of the melds.
// Returns { value, groups }. Impossible -> value = -1e9 and groups = [].
function solveSplit(hand, { exact = false, requirePureTrise = false, mustKeep = false } = {}) {
  const n = hand.length;
  const list = meldList(hand);
  const memo = new Map();
  function best(mask, needPure, kept) {
    if (!mask) return needPure || (mustKeep && !kept) ? [NEG, []] : [0, []];
    const key = `${mask}|${needPure ? 1 : 0}|${kept ? 1 : 0}`;
    if (memo.has(key)) return memo.get(key);
    const low = mask & -mask;
    let result = [NEG, []];
    if (!exact) {
      const skipped = best(mask ^ low, needPure, true);
      if (skipped[0] > NEG) result = skipped;
    }
    for (const meld of list) {
      if ((meld.mask & low) === 0 || (meld.mask & mask) !== meld.mask) continue;
      const rest = best(mask ^ meld.mask, needPure && !meld.pure, kept);
      if (rest[0] > NEG && rest[0] + meld.value > result[0]) {
        result = [rest[0] + meld.value, [meld.mask, ...rest[1]]];
      }
    }
    memo.set(key, result);
    return result;
  }
  const [value, masks] = best((1 << n) - 1, requirePureTrise, false);
  return { value, groups: masks.map((m) => hand.filter((_, i) => (m >> i) & 1)) };
}

export function findBestMeldSplit(hand, opts = {}) {
  const options = typeof opts === 'boolean' ? { exact: opts } : opts;
  return solveSplit(hand, options);
}

// ---------- Opening (Man3a) ----------

// Man3a = lay one or more melds with a value >= `need` (71 first).
// The opening must contain at least one pure tierce (run with no Joker),
// and it must leave at least one card in the hand.
// `cards` are the cards the player wants to lay.
export function canOpen(cards, need = INITIAL_MAN3A) {
  return solveSplit(cards, { exact: true, requirePureTrise: true }).value >= need;
}

// Best opening from a whole hand. Returns { value, groups } or null.
export function findBestOpening(hand, need = INITIAL_MAN3A) {
  const r = solveSplit(hand, { requirePureTrise: true, mustKeep: true });
  return r.value >= need ? r : null;
}

// After an opening with `laidValue`, the next Man3a is `laidValue + 1`.
// Example: opening with 85 -> next Man3a is 86.
export function nextMan3a(laidValue) {
  return laidValue + 1;
}

// ---------- Farcha (closing the round) ----------

// Farcha from a full 14-card hand (start of the turn, before drawing):
// - put melds on the table (13 cards when no Joker is left over, or 11 cards
//   when 2 Jokers are left over, ...);
// - close with one normal card (never a Joker);
// - leftover cards can only be Jokers;
// - the melds must contain at least one pure tierce;
// - no 71-point minimum.
// With `allowExtra: true`, a 15-card hand (after taking the last thrown card)
// can also close by laying 14 cards as melds and throwing the closing card.
// Returns { value, groups, closingCard, leftoverJokers } or null.
export function findFarcha(hand, { allowExtra = false } = {}) {
  const n = hand.length;
  if (n !== HAND_SIZE.other && !(allowExtra && n === HAND_SIZE.other + 1)) return null;
  let best = null;
  for (let closeIdx = 0; closeIdx < n; closeIdx++) {
    if (hand[closeIdx].j) continue;
    const rest = [...Array(n).keys()].filter((i) => i !== closeIdx);
    const restJokers = rest.filter((i) => hand[i].j);
    const k = restJokers.length;
    for (let sub = 0; sub < 1 << k; sub++) {
      const leftoverIdx = restJokers.filter((_, b) => (sub >> b) & 1);
      const leftover = new Set(leftoverIdx);
      const meldCards = rest.filter((i) => !leftover.has(i)).map((i) => hand[i]);
      const r = solveSplit(meldCards, { exact: true, requirePureTrise: true });
      if (r.value <= NEG) continue;
      if (!best || r.value > best.value) {
        best = {
          value: r.value,
          groups: r.groups,
          closingCard: hand[closeIdx],
          leftoverJokers: leftoverIdx.map((i) => hand[i]),
        };
      }
    }
  }
  return best;
}

// ---------- Frich vote ----------

// Frich = vote to cancel the deal, before anyone draws (45 s to see the cards).
// The deal is cancelled only when all 4 players vote yes.
// If one player says no, the round is played. Returns true = round cancelled.
export function resolveFrich(votes) {
  return Array.isArray(votes) && votes.length === 4 && votes.every(Boolean);
}

// ---------- Score (Kaf) ----------

// Leftover Jokers of the winner: each one is given to one opponent (+100 each)
// or put in the centre (+50 for each opponent).
// gifts = { 1: n, 2: n, 3: n, centre: n } (seat numbers 1..3 = opponents).
// `winner` is optional (default 0 = local player) so a bot winner can also give
// a Joker to seat 0.
export function jokerGiftsValid(leftoverJokers, gifts = {}, winner = 0) {
  let total = 0;
  for (const [key, count] of Object.entries(gifts)) {
    const isOpponent = ['0', '1', '2', '3'].includes(key) && key !== String(winner);
    if (key !== 'centre' && !isOpponent) return false;
    if (!Number.isInteger(count) || count < 0) return false;
    total += count;
  }
  return total <= leftoverJokers;
}

// Round settlement after Farcha:
//   winner 0; opened players = Kaf sum after laying any remaining melds;
//   players who did not open = 100; then Joker bonuses (winner stays at 0).
// End-of-round melds are counted silently (not exposed on the table unless the
// player wins/closes).
export function layOffCards(hand) {
  if (!Array.isArray(hand) || hand.length <= MIN_MELD) return { remaining: (hand || []).slice(), groups: [] };
  const n = hand.length;
  if (n > 19) return { remaining: hand.slice(), groups: [] };
  const list = meldList(hand);
  const memo = new Map();
  // End-of-round lay-off: silently lay off valid melds to reduce the Kaf as
  // much as possible, while keeping at least one card in hand. Scoring uses
  // the real Kaf values (Ace = 10, Joker = 20), not the run value of the Ace.
  function best(mask, kept) {
    if (!mask) return kept ? { saved: 0, count: 0, masks: [] } : { saved: NEG, count: 0, masks: [] };
    const key = `${mask}|${kept ? 1 : 0}`;
    if (memo.has(key)) return memo.get(key);
    const low = mask & -mask;
    let res = best(mask ^ low, true);
    for (const meld of list) {
      if ((meld.mask & low) === 0 || (meld.mask & mask) !== meld.mask) continue;
      const rest = best(mask ^ meld.mask, kept);
      if (rest.saved <= NEG) continue;
      const cand = { saved: rest.saved + meld.saved, count: rest.count + 1, masks: [meld.mask, ...rest.masks] };
      if (cand.saved > res.saved || (cand.saved === res.saved && cand.count > res.count)) res = cand;
    }
    memo.set(key, res);
    return res;
  }
  const r = best((1 << n) - 1, false);
  if (r.saved <= 0 || !r.masks.length) return { remaining: hand.slice(), groups: [] };
  let used = 0;
  for (const m of r.masks) used |= m;
  const remaining = hand.filter((_, i) => (used & (1 << i)) === 0);
  const groups = r.masks.map((m) => orderMeldCards(hand.filter((_, i) => (m & (1 << i)) !== 0)));
  return { remaining, groups };
}

export function settlement({ hands, opened, winner, jokerGifts = {} }) {
  const gift = (seat) => Number(jokerGifts[seat] || 0);
  const centre = Number(jokerGifts.centre || 0);
  return hands.map((hand, i) => {
    if (i === winner) return 0;
    const base = opened[i] ? kafPoints(layOffCards(hand).remaining) : UNOPENED_PENALTY;
    return base + JOKER_GIFT_BONUS * gift(i) + JOKER_CENTRE_BONUS * centre;
  });
}

// ---------- Target vote and match ----------

// Target vote: 4 players vote for one of TARGETS. Most votes wins.
// Local rule kept from the existing game: a tie goes to the local player's vote.
export function resolveTarget(myVote, otherVotes = [], options = TARGETS) {
  const votes = [myVote, ...otherVotes];
  const count = (x) => votes.filter((y) => y === x).length;
  return options.reduce(
    (a, b) => (count(b) > count(a) || (count(b) === count(a) && b === myVote) ? b : a),
    myVote
  );
}

// One X for every full 100 points.
export function xMarks(score) {
  return Math.floor(score / X_SIZE);
}

// The match ends when at least one total reaches the target.
export function isMatchOver(scores, goal) {
  return Math.max(...scores) >= goal;
}

// The match winner is the player with the lowest total.
export function matchChampion(scores) {
  return scores.indexOf(Math.min(...scores));
}
