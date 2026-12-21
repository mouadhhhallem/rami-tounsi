// Tunisian Rami - local playable app (1 human + 3 bots), portrait only.
// Rules come from engine/rami-engine.js (confirmed rules in RULEBOOK.md).

import {
  TARGETS,
  INITIAL_MAN3A,
  FRICH_SECONDS,
  shuffle,
  buildDeck,
  deal,
  cardPoints,
  scoreMeld,
  findBestMeldSplit,
  findBestOpening,
  findFarcha,
  nextMan3a,
  resolveFrich,
  resolveTarget,
  settlement,
  xMarks,
  isMatchOver,
  matchChampion,
} from '../engine/rami-engine.js';

const NAMES = ['You', 'Sinek', 'Am Salah', 'Khalti Zohra'];
const RANK_LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_SYMBOL = ['♥', '♦', '♣', '♠'];

// Sprite atlas (assets/cards-spritesheet.jpeg, 1232 x 1280, 6 rows).
// Row 0..4 = 10 cards each, row 5 = J♠ Q♠ K♠ + 2 Jokers.
// Index 19 is a duplicate 7♦ cell in the atlas and is skipped.
const SPRITE = '../assets/cards-spritesheet.jpeg';
const X = [
  [11, 140, 269, 394, 517, 641, 765, 889, 1012, 1126],
  [11, 140, 269, 395, 519, 642, 765, 888, 1012, 1126],
  [11, 140, 269, 395, 518, 642, 765, 889, 1012, 1126],
  [11, 140, 269, 396, 518, 642, 765, 890, 1012, 1126],
  [11, 142, 271, 397, 519, 642, 766, 890, 1013, 1126],
  [11, 144, 277, 416, 603],
];
const W = [120, 120, 120, 117, 117, 117, 117, 116, 106, 94];
const Y = [13, 235, 451, 658, 862, 1062];
const H = [212, 207, 200, 196, 190, 190];
const SW = 1232;

function cardStyle(c, w) {
  const base = c.s * 13 + c.r - 1;
  const k = c.j ? 53 + (c.d || 0) % 2 : base + (base >= 19 ? 1 : 0);
  const row = (k / 10) | 0;
  const col = k % 10;
  const cw = row === 5 ? (col > 2 ? 170 : 125) : W[col];
  const scale = w / cw;
  const h = (H[row] * scale * (cw < 110 ? 0.9 : 1)).toFixed(1);
  const sx = (SW * scale).toFixed(1);
  const px = (-X[row][col] * scale).toFixed(1);
  const py = (-Y[row] * scale).toFixed(1);
  return `width:${w}px;height:${h}px;background-image:url(${SPRITE});background-size:${sx}px auto;background-position:${px}px ${py}px`;
}

function cardName(c) {
  return c.j ? 'Joker' : `${RANK_LABEL[c.r]}${SUIT_SYMBOL[c.s]}`;
}

// ---------- State ----------

const app = document.getElementById('app');
let G = null;
let sel = [];
let seq = 0;
let frichTimer = null;

const later = (fn, ms) => {
  const g = G;
  const s = seq;
  setTimeout(() => {
    if (G === g && seq === s) fn();
  }, ms);
};

function sortHuman() {
  G.hands[0].sort((a, b) => (a.j || 0) - (b.j || 0) || a.s - b.s || a.r - b.r);
}

function startMatch(target) {
  const others = [1, 2, 3].map(() => TARGETS[Math.floor(Math.random() * TARGETS.length)]);
  const goal = resolveTarget(target, others);
  G = { goal, scores: [0, 0, 0, 0], dealer: Math.floor(Math.random() * 4), round: 0 };
  startRound();
}

function startRound() {
  seq++;
  clearInterval(frichTimer);
  const { hands, stock } = deal(shuffle(buildDeck()), G.dealer);
  G.hands = hands;
  G.stock = stock;
  G.pile = [];
  G.melds = [];
  G.opened = [false, false, false, false];
  G.need = INITIAL_MAN3A;
  G.turn = G.dealer;
  G.jareyFirst = true;
  G.drawn = false;
  G.over = false;
  G.showResult = false;
  G.jokerPlan = null;
  G.farchaOption = null;
  G.msg = '';
  G.round++;
  sel = [];
  sortHuman();
  if (G.round === 1) startFrich();
  else beginTurn();
}

// ---------- Frich vote (first round, 45 s) ----------

function startFrich() {
  G.phase = 'frich';
  G.frich = { left: FRICH_SECONDS };
  render();
  clearInterval(frichTimer);
  frichTimer = setInterval(() => {
    if (!G || G.phase !== 'frich') {
      clearInterval(frichTimer);
      return;
    }
    G.frich.left--;
    const el = document.getElementById('frich-count');
    if (el) el.textContent = G.frich.left;
    if (G.frich.left <= 0) {
      clearInterval(frichTimer);
      frichVote(false);
    }
  }, 1000);
}

function frichVote(yes) {
  if (!G || G.phase !== 'frich') return;
  clearInterval(frichTimer);
  const votes = [yes, ...[1, 2, 3].map(() => Math.random() < 0.2)];
  if (resolveFrich(votes)) {
    G.dealer = (G.dealer + 1) % 4;
    G.round--;
    G.phase = 'play';
    startRound();
    G.msg = 'All 4 said frich: the deal is cancelled. The next player deals.';
    render();
    return;
  }
  G.phase = 'play';
  beginTurn();
}

// ---------- Turn flow ----------

function beginTurn() {
  if (!G || G.over || G.phase !== 'play') return;
  G.drawn = false;
  sel = [];
  G.farchaOption = null;
  if (G.jareyFirst) {
    if (G.turn === 0) {
      G.msg = 'You are El Jarey: throw one card first (select a card, then Armi).';
      render();
      return;
    }
    G.msg = `${NAMES[G.turn]} (El Jarey) throws first…`;
    render();
    later(() => {
      const c = worstCard(G.hands[G.turn]);
      throwCard(G.turn, c);
      G.jareyFirst = false;
      if (!G.hands[G.turn].length) {
        closeRound(G.turn, []);
        return;
      }
      passTurn();
    }, 800);
    return;
  }
  if (G.turn === 0) {
    const f = G.hands[0].length === 14 ? findFarcha(G.hands[0]) : null;
    if (f) {
      G.farchaOption = f;
      G.msg = 'You can Farcha: lay your melds and close with one normal card.';
    } else {
      G.msg = 'Your turn: draw from el carta.';
    }
    render();
    return;
  }
  G.msg = `${NAMES[G.turn]} is playing…`;
  render();
  later(() => {
    if (!G || G.over || G.phase !== 'play' || G.turn === 0) return;
    const f = G.hands[G.turn].length === 14 ? findFarcha(G.hands[G.turn]) : null;
    if (f) botFarcha(G.turn, f);
    else botTurn();
  }, 800);
}

function passTurn() {
  if (!G || G.over) return;
  G.turn = (G.turn + 1) % 4;
  G.drawn = false;
  sel = [];
  beginTurn();
}

function drawFor(p) {
  if (!G.stock.length) {
    if (G.pile.length) {
      G.stock = shuffle(G.pile);
      G.pile = [];
    } else {
      return null;
    }
  }
  const c = G.stock.pop();
  G.hands[p].push(c);
  return c;
}

function throwCard(p, card) {
  G.hands[p] = G.hands[p].filter((c) => c !== card);
  G.pile.push(card);
}

function layGroups(p, groups) {
  for (const g of groups) {
    G.melds.push({ owner: p, cards: g.slice() });
    G.hands[p] = G.hands[p].filter((c) => !g.includes(c));
  }
}

function worstCard(hand) {
  const normals = hand.filter((c) => !c.j);
  if (!normals.length) return null;
  const val = (c) =>
    cardPoints(c.r) -
    8 *
      hand.filter(
        (o) =>
          o !== c &&
          !o.j &&
          ((o.r === c.r && o.s !== c.s) || (o.s === c.s && Math.abs(o.r - c.r) === 1))
      ).length;
  return normals.slice().sort((a, b) => val(a) - val(b) || a.r - b.r)[0];
}

// ---------- Closing and score ----------

function closeRound(winner, leftoverJokers = []) {
  if (!G || G.over) return;
  G.over = true;
  sel = [];
  G.hands[winner] = leftoverJokers.slice();
  if (leftoverJokers.length && winner === 0) {
    G.winner = winner;
    G.jokerPlan = { remaining: leftoverJokers.length, gifts: {} };
    G.msg = 'Farcha! Choose what to do with each leftover Joker.';
    render();
    return;
  }
  let gifts = {};
  if (leftoverJokers.length) {
    const opponent = [0, 1, 2, 3]
      .filter((i) => i !== winner)
      .sort((a, b) => G.scores[a] - G.scores[b] || a - b)[0];
    gifts = { [opponent]: leftoverJokers.length };
  }
  finishRound(winner, gifts);
}

function chooseJoker(kind) {
  if (!G || !G.jokerPlan) return;
  const plan = G.jokerPlan;
  plan.gifts[kind] = (plan.gifts[kind] || 0) + 1;
  plan.remaining--;
  if (plan.remaining <= 0) finishRound(G.winner, plan.gifts);
  else render();
}

function finishRound(winner, gifts) {
  G.over = true;
  G.jokerPlan = null;
  G.winner = winner;
  G.gifts = gifts;
  const add = settlement({ hands: G.hands, opened: G.opened, winner, jokerGifts: gifts });
  G.add = add;
  G.scores = G.scores.map((s, i) => s + add[i]);
  G.matchOver = isMatchOver(G.scores, G.goal);
  G.champion = G.matchOver ? matchChampion(G.scores) : -1;
  G.showResult = true;
  render();
}

function nextRound() {
  if (!G) return;
  if (G.matchOver) {
    G = null;
    render();
    return;
  }
  G.dealer = (G.dealer + 1) % 4;
  startRound();
}

// ---------- Human actions ----------

function say(text) {
  G.msg = text;
  render();
}

function humanDraw() {
  if (!G || G.over || G.phase !== 'play' || G.turn !== 0 || G.drawn || G.jareyFirst) return;
  const c = drawFor(0);
  G.drawn = true;
  say(c ? 'You drew a card. Lay melds (Habbat) or throw one card (Armi).' : 'El carta is empty. Throw a card.');
}

function humanPick(id) {
  if (!G || G.over || G.phase !== 'play' || G.turn !== 0) return;
  sel = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
  render();
}

function humanLay() {
  if (!G || G.over || G.phase !== 'play' || G.turn !== 0) return;
  if (!G.drawn) return say('Draw from el carta first.');
  if (!sel.length) return say('Select the cards you want to lay.');
  const h = G.hands[0];
  const chosen = h.filter((c) => sel.includes(c.id));
  if (chosen.length === h.length) return say('Keep one card to close.');
  const needPure = !G.opened[0];
  const r = findBestMeldSplit(chosen, { exact: true, requirePureTrise: needPure });
  if (r.value < 0) {
    return say(needPure ? 'Not valid melds. The opening needs at least one pure trise (run without Joker).' : 'Those cards do not make valid melds.');
  }
  if (needPure) {
    if (r.value < G.need) return say(`You have ${r.value}, you need ${G.need}.`);
    G.opened[0] = true;
    G.need = nextMan3a(r.value);
  }
  layGroups(0, r.groups);
  sel = [];
  say(needPure ? `Man3a! Opened with ${r.value}. Next Man3a: ${G.need}.` : 'Melds laid.');
}

function humanAdd(index) {
  if (!G || G.over || G.phase !== 'play' || G.turn !== 0) return;
  if (!G.drawn) return say('Draw from el carta first.');
  if (!G.opened[0]) return say('Do Man3a first. Then you can add cards to any meld on the Tapis.');
  if (sel.length !== 1) return say('Select one card, then tap a meld.');
  const hand = G.hands[0];
  if (hand.length < 2) return say('Keep one card to close.');
  const card = hand.find((c) => c.id === sel[0]);
  const meld = G.melds[index];
  if (!card || !meld) return;
  if (scoreMeld([...meld.cards, card]) <= 0) return say('That card does not fit this meld.');
  meld.cards.push(card);
  G.hands[0] = hand.filter((c) => c !== card);
  sel = [];
  say('Card added.');
}

function humanThrow() {
  if (!G || G.over || G.phase !== 'play' || G.turn !== 0) return;
  const jareyThrow = G.jareyFirst;
  if (!jareyThrow && !G.drawn) return say('Draw from el carta first.');
  if (sel.length !== 1) return say('Select one card to throw.');
  const card = G.hands[0].find((c) => c.id === sel[0]);
  if (!card) return say('Select one card to throw.');
  if (card.j) return say('A Joker cannot be thrown. Close with a normal card.');
  sel = [];
  G.hands[0] = G.hands[0].filter((c) => c !== card);
  G.pile.push(card);
  if (jareyThrow) G.jareyFirst = false;
  if (!G.hands[0].length) {
    closeRound(0, []);
    return;
  }
  passTurn();
}

function humanFarcha() {
  if (!G || G.over || G.phase !== 'play' || G.turn !== 0 || G.drawn || G.jareyFirst) return;
  const f = G.farchaOption || (G.hands[0].length === 14 ? findFarcha(G.hands[0]) : null);
  if (!f) return;
  G.farchaOption = null;
  sel = [];
  layGroups(0, f.groups);
  G.hands[0] = G.hands[0].filter((c) => c !== f.closingCard);
  G.pile.push(f.closingCard);
  G.opened[0] = true;
  closeRound(0, f.leftoverJokers);
}

// ---------- Bots ----------

function botAddCards(p) {
  let progress = true;
  let guard = 0;
  while (progress && guard++ < 40 && G.hands[p].length > 1) {
    progress = false;
    const hand = G.hands[p];
    const candidates = [...hand].sort(
      (a, b) => (a.j ? 99 : cardPoints(a.r)) - (b.j ? 99 : cardPoints(b.r))
    );
    outer: for (const c of candidates) {
      const leftNormals = hand.filter((x) => x !== c && !x.j).length;
      if (leftNormals === 0) continue;
      for (const m of G.melds) {
        if (scoreMeld([...m.cards, c]) > 0) {
          m.cards.push(c);
          G.hands[p] = hand.filter((x) => x !== c);
          progress = true;
          break outer;
        }
      }
    }
  }
}

function botFarcha(p, f) {
  layGroups(p, f.groups);
  G.hands[p] = f.leftoverJokers.slice();
  G.pile.push(f.closingCard);
  G.opened[p] = true;
  G.msg = `${NAMES[p]} says Farcha!`;
  closeRound(p, f.leftoverJokers);
}

function botTurn() {
  if (!G || G.over || G.phase !== 'play' || G.turn === 0) return;
  const p = G.turn;
  G.msg = `${NAMES[p]} is playing…`;
  render();
  drawFor(p);
  let hand = G.hands[p];
  if (!G.opened[p]) {
    const open = findBestOpening(hand, G.need);
    if (open) {
      layGroups(p, open.groups);
      G.opened[p] = true;
      G.need = nextMan3a(open.value);
    }
  } else {
    const extra = findBestMeldSplit(hand, { mustKeep: true });
    if (extra.value > 0) {
      const left = hand.filter((c) => !extra.groups.flat().includes(c));
      if (left.some((c) => !c.j)) layGroups(p, extra.groups);
    }
  }
  if (G.opened[p]) botAddCards(p);
  hand = G.hands[p];
  let card = worstCard(hand);
  if (!card) {
    // Only Jokers left: try to place one Joker into a table meld.
    for (const c of [...hand]) {
      let placed = false;
      for (const m of G.melds) {
        if (scoreMeld([...m.cards, c]) > 0) {
          m.cards.push(c);
          G.hands[p] = G.hands[p].filter((x) => x !== c);
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
    card = worstCard(G.hands[p]);
  }
  if (!card) {
    G.msg = `${NAMES[p]} has only Jokers and cannot throw.`;
    render();
    later(() => passTurn(), 900);
    return;
  }
  throwCard(p, card);
  if (!G.hands[p].length) {
    closeRound(p, []);
    return;
  }
  G.msg = `${NAMES[p]} threw ${cardName(card)}.`;
  later(() => passTurn(), 350);
}

// ---------- Render ----------

function foeBox(i) {
  const marks = '✕'.repeat(xMarks(G.scores[i]));
  const tags = [];
  if (i === G.dealer) tags.push('Jarey');
  if (G.opened[i]) tags.push('opened');
  return `<div class="foe ${G.turn === i && !G.over ? 'turn' : ''}">
    <b>${NAMES[i]}</b>🂠 ${G.hands[i].length} · ${G.scores[i]} <span class="x">${marks}</span>
    <div>${tags.join(' · ') || '&nbsp;'}</div>
  </div>`;
}

function menuHTML() {
  return `<div class="menu">
    <div class="logo">رامي تونسي</div>
    <h1>Tunisian Rami</h1>
    <p>Vote the target for the match. 4 players, 2 decks + 4 Jokers, portrait only.</p>
    <div class="row">${TARGETS.map(
      (v) => `<button class="target-btn" data-action="vote" data-goal="${v}">${v}</button>`
    ).join('')}</div>
    <p class="hint">Match ends when a score reaches the target. The lowest score wins.</p>
  </div>`;
}

function frichHTML() {
  return `<div class="pop">
    <h1>Frich?</h1>
    <p>All 4 players see their cards. Vote frich to cancel the deal.<br>One "no" = the round is played.</p>
    <p>Time: <b id="frich-count">${G.frich.left}</b> s</p>
    <div class="cards">${G.hands[0]
      .map((c) => `<div class="c" style="${cardStyle(c, 40)}"></div>`)
      .join('')}</div>
    <div class="row">
      <button data-action="frich-yes">Frich</button>
      <button class="on" data-action="frich-no">Play (no)</button>
    </div>
    <p class="hint">You are El Jarey this deal.</p>
  </div>`;
}

function jokerHTML() {
  const plan = G.jokerPlan;
  const left = G.hands[G.winner].filter((c) => c.j);
  const gifts = Object.entries(plan.gifts)
    .map(([k, n]) => `${k === 'centre' ? 'centre' : NAMES[+k]} ×${n}`)
    .join(', ');
  return `<div class="pop">
    <h1>Farcha! Leftover Jokers: ${plan.remaining}</h1>
    <div class="cards">${left.slice(0, plan.remaining).map((c) => `<div class="c" style="${cardStyle(c, 46)}"></div>`).join('')}</div>
    <p>Give each Joker to one opponent (+100 for him) or put it in the centre (+50 for each opponent).</p>
    <div class="jrow">
      ${[1, 2, 3].map((i) => `<button data-action="joker" data-kind="${i}">Give to ${NAMES[i]} (+100)</button>`).join('')}
      <button class="on" data-action="joker" data-kind="centre">Centre (+50 each)</button>
    </div>
    <p class="hint">${gifts ? `Chosen: ${gifts}` : 'No Joker chosen yet.'}</p>
  </div>`;
}

function resultHTML() {
  const title = G.matchOver ? `${NAMES[G.champion]} wins the match!` : `${NAMES[G.winner]} — Farcha!`;
  const rows = NAMES.map((n, i) => {
    const add = G.add[i];
    return `<div>${n}: +${add} = <b>${G.scores[i]}</b> <span class="x">${'✕'.repeat(xMarks(G.scores[i]))}</span>${i === G.winner ? ' · Farcha (0)' : G.opened[i] ? ' · kaf' : ' · did not open (100)'}</div>`;
  }).join('');
  return `<div class="pop">
    <h1>${title}</h1>
    <div class="stats">${rows}</div>
    <p>Target ${G.goal} · Man3a next: ${G.need}</p>
    <div class="row">
      <button class="on" data-action="${G.matchOver ? 'menu' : 'next'}">${G.matchOver ? 'New match' : 'Next round'}</button>
      ${G.matchOver ? '' : '<button data-action="menu">Menu</button>'}
    </div>
  </div>`;
}

function render() {
  if (!G) {
    app.innerHTML = menuHTML();
    return;
  }
  const farchaBtn = G.farchaOption
    ? '<button class="on" data-action="farcha">Farcha</button>'
    : '';
  const melds = G.melds.length
    ? G.melds.map(
        (m, idx) =>
          `<div class="meld" data-action="add" data-meld="${idx}">${m.cards
            .map((c) => `<div class="c" style="${cardStyle(c, 28)}"></div>`)
            .join('')}</div>`
      ).join('')
    : '<div class="hint">Tapis — melds go here</div>';
  app.innerHTML = `<div id="table" style="background-image:url(../assets/tapis-mat.jpeg)">
    <div class="topbar">
      <button data-action="menu">☰</button>
      <b>Target ${G.goal}</b>
      <b>Man3a ${G.need}</b>
    </div>
    <div class="foes">${foeBox(1)}${foeBox(2)}${foeBox(3)}</div>
    <div class="melds">${melds}</div>
    <div class="center">
      <div class="deck" data-action="draw" title="El carta"><span>${G.stock.length}</span></div>
      <div class="pile">Thrown: ${G.pile.length}</div>
    </div>
    <div id="msg">${G.msg || ''}</div>
    <div class="you">
      <b>You${G.turn === G.dealer && G.jareyFirst ? ' (El Jarey)' : ''}</b>
      <span>${G.scores[0]} / ${G.goal}</span>
      <span class="x">${'✕'.repeat(xMarks(G.scores[0]))}</span>
      ${G.opened[0] ? '<span class="tag">opened</span>' : ''}
    </div>
    <div id="hand">${G.hands[0]
      .map(
        (c) =>
          `<div class="c ${sel.includes(c.id) ? 'sel' : ''}" data-action="pick" data-id="${c.id}" style="${cardStyle(c, 46)}"></div>`
      )
      .join('')}</div>
    <div class="controls">
      <button class="on" data-action="lay">Habbat</button>
      <button data-action="throw">Armi</button>
      ${farchaBtn}
      <button data-action="sort">Sort</button>
    </div>
  </div>
  ${G.phase === 'frich' && G.frich ? frichHTML() : ''}
  ${G.jokerPlan ? jokerHTML() : ''}
  ${G.showResult ? resultHTML() : ''}`;
}

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  if (a === 'vote') return startMatch(+el.dataset.goal);
  if (!G) return;
  if (a === 'menu') {
    clearInterval(frichTimer);
    seq++;
    G = null;
    sel = [];
    render();
    return;
  }
  if (a === 'frich-yes') return frichVote(true);
  if (a === 'frich-no') return frichVote(false);
  if (a === 'draw') return humanDraw();
  if (a === 'pick') return humanPick(+el.dataset.id);
  if (a === 'lay') return humanLay();
  if (a === 'add') return humanAdd(+el.dataset.meld);
  if (a === 'throw') return humanThrow();
  if (a === 'farcha') return humanFarcha();
  if (a === 'sort') {
    sortHuman();
    return render();
  }
  if (a === 'joker') return chooseJoker(el.dataset.kind);
  if (a === 'next') return nextRound();
});

render();
