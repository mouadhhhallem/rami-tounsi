// Tunisian Rami — landscape drag-and-drop table (1 human + 3 bots).
// Table look: café table wood, black felt tapis, single-clean 3D cards, player
// chips with fanned card backs, gold turn timer, thrown pile in the center of
// the tapis. Rules come from engine/rami-engine.js (confirmed rules in RULEBOOK.md).

import { TARGETS, FRICH_SECONDS, xMarks } from '../engine/rami-engine.js';
import {
  createMatch,
  beginRound,
  finishDealing,
  frichVote as frichVoteIntent,
  nextRound as nextRoundIntent,
  draw,
  evaluateTakeDiscard,
  takeDiscard,
  evaluateStage,
  stageMeld,
  addToMeld,
  throwCard,
  passTurn as passTurnIntent,
  giftJoker,
  autoGiftJoker,
  botFarcha,
  botLay,
  botDiscard,
  autoPlay as autoPlayIntent,
} from '../engine/rami-table.js';
import { sound } from './sound.js';
import { music } from './music.js';

const NAMES = ['You', 'Sinek', 'Am Salah', 'Khalti Zohra'];
const DEFAULT_NAMES = ['You', 'Sinek', 'Am Salah', 'Khalti Zohra'];
function resetNames() {
  for (let i = 0; i < 4; i++) NAMES[i] = DEFAULT_NAMES[i];
}
function applyNames(names) {
  for (let i = 0; i < 4; i++) {
    const n = names && names[i] != null ? String(names[i]) : DEFAULT_NAMES[i];
    NAMES[i] = n;
  }
}
const RANK_LABEL = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_SYMBOL = ['♥', '♦', '♣', '♠'];

const TURN_SECONDS = 45;
const FW = 1440;
const FH = 900;
const CARD_R = 1.72; // height / width of every card
const W_HAND = 92;
const W_MELD = 40;
const W_PILE = 72;
const W_PEND = 46;
const W_STOCK = 64;
const W_FLY = 76;
const HAND_CX = 720;
const HAND_MAX_W = 940;
const HAND_STEP_MAX = 58;
const HAND_MIN_STEP = 32;
const HAND_BASE = 704;
const DECK = { x: 1358, y: 668 };
const PILE = { x: 720, y: 424 };
const RING_R = 40;
const RING_C = 2 * Math.PI * RING_R;
const SHUFFLE_MS = 950;
const DEAL_STEP = 74;
const DEAL_FLIGHT = 300;
const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';

// Sprite atlas (assets/cards-spritesheet.jpeg, 1232 x 1280, 6 rows).
const SPRITE = '../assets/cards-spritesheet.jpeg';
const SW = 1232;
const SH = 1280;
const X = [
  [11, 140, 269, 394, 517, 641, 765, 889, 1012, 1126],
  [11, 140, 269, 395, 519, 642, 765, 888, 1012, 1126],
  [11, 140, 269, 395, 518, 642, 765, 889, 1012, 1126],
  [11, 140, 269, 396, 518, 642, 765, 890, 1012, 1126],
  [11, 142, 271, 397, 519, 642, 766, 890, 1013, 1126],
];
const W = [120, 120, 120, 117, 117, 117, 117, 116, 106, 94];
const Y = [13, 235, 451, 658, 862];
const H = [212, 207, 200, 196, 190];
// Row 5 has its own cells: J♠, Q♠, K♠ (narrow) and the two Jokers (wide).
// One shared width showed a face card plus half of the next card in the row.
const X5 = [11, 141, 275, 408, 600];
const W5 = [127, 129, 129, 173, 174];
const Y5 = 1062;
const H5 = 194;

// Every card gets the same box (w x w*CARD_R). The atlas cell is fitted on
// both axes so all cards have the same size and shape.
function cardStyle(c, w) {
  const base = c.s * 13 + c.r - 1;
  const k = c.j ? 53 + ((c.d || 0) % 2) : base + (base >= 19 ? 1 : 0);
  const row = (k / 10) | 0;
  const col = k % 10;
  const r5 = row === 5;
  const cw = r5 ? W5[col] : W[col];
  const ch = r5 ? H5 : H[row];
  const cx = r5 ? X5[col] : X[row][col];
  const cy = r5 ? Y5 : Y[row];
  const h = w * CARD_R;
  const sx = SW * (w / cw);
  const sy = SH * (h / ch);
  const px = -cx * (w / cw);
  const py = -cy * (h / ch);
  return `width:${w}px;height:${h.toFixed(1)}px;background-size:${sx.toFixed(1)}px ${sy.toFixed(1)}px;background-position:${px.toFixed(1)}px ${py.toFixed(1)}px`;
}

function cardName(c) {
  return c.j ? 'Joker' : `${RANK_LABEL[c.r]}${SUIT_SYMBOL[c.s]}`;
}

// ---------- DOM ----------

const hero = document.getElementById('hero');
const stage = document.getElementById('stage');
const fxLayer = document.getElementById('fx-layer');
const ghostEl = document.getElementById('ghost-layer');
const root = document.documentElement;

// ---------- Layout (fixed 1440 x 900 landscape frame, scaled to fit) ----------

let L = { s: 1, ox: 0, oy: 0, vw: innerWidth, vh: innerHeight };

function layout() {
  const vw = innerWidth;
  const vh = innerHeight;
  const s = Math.min(vw / FW, vh / FH);
  const ox = (vw - FW * s) / 2;
  const oy = (vh - FH * s) / 2;
  L = { s, ox, oy, vw, vh };
  root.style.setProperty('--s', s);
  root.style.setProperty('--ox', ox + 'px');
  root.style.setProperty('--oy', oy + 'px');
  document.body.classList.toggle('portrait', vw < 700 || vh > vw);
  if (drag) {
    drag = null;
    ghostEl.innerHTML = '';
  }
}

function toFrame(clientX, clientY) {
  return { x: (clientX - L.ox) / L.s, y: (clientY - L.oy) / L.s };
}

// ---------- State ----------

let G = null;
let pending = []; // ids of human cards staged on the Tapis
let selected = new Set(); // ids of selected hand cards
let seq = 0;
let drag = null;
let enterIds = new Set();
let enterDelay = new Map();
let enterFrom = new Map();
let dealTimerId = null;
let seenMelds = new Set();
let lastTickSec = null;
let justSelectedId = null;
let takeCacheState = null;
let takeCache = null;
let audioOpen = false;
let audioResumeOnClose = false;
let pendingFrom = new Map();

// Online table session (Rust + WebSocket server). `online.room` is non-null
// once the server has confirmed our seat (or spectator spot).
const ONLINE_DEFAULT = {
  ws: null,
  status: 'idle', // idle | connecting | open | closed
  view: null, // null | 'create' | 'join' | 'lobby' | 'game' | 'watch'
  room: null,
  seat: -1,
  token: null,
  names: [...DEFAULT_NAMES],
  spectator: false,
  savedName: '',
  codeDraft: '',
  error: '',
  copied: false,
  busy: false,
  pingTimer: null,
  reconnectTimer: null,
  reconnectTries: 0,
  clockOffset: 0,
  eventSeq: 0,
  left: false,
  pendingJoin: null,
  urlCode: '',
  lastStateKey: '',
};
let online = { ...ONLINE_DEFAULT };

function onlineMode() {
  return !!online.room || online.status === 'connecting' || online.status === 'open';
}

// Menu + pause state.
let menuView = 'home'; // 'home' | 'target' | 'help'
let paused = false;
let pauseHelp = false;
let pauseRemainMs = 0;
let focusAfterRenderSelector = null;
let pTimerSeq = 0;
const pTimers = new Map();

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Pause-aware timeouts: bot turns, reactions and the deal pause with the clock.
function later(fn, ms) {
  const id = ++pTimerSeq;
  const rec = { id, fn, ms, startedAt: Date.now(), tid: null };
  rec.tid = setTimeout(() => {
    pTimers.delete(id);
    fn();
  }, ms);
  pTimers.set(id, rec);
  return id;
}

function cancelLater(id) {
  const rec = pTimers.get(id);
  if (!rec) return;
  clearTimeout(rec.tid);
  pTimers.delete(id);
}

function cancelAllLater() {
  for (const id of [...pTimers.keys()]) cancelLater(id);
}

function holdLater() {
  for (const rec of pTimers.values()) {
    clearTimeout(rec.tid);
    rec.remaining = Math.max(0, rec.ms - (Date.now() - rec.startedAt));
  }
}

function resumeLater() {
  const now = Date.now();
  for (const rec of pTimers.values()) {
    const ms = rec.remaining ?? rec.ms;
    rec.ms = ms;
    rec.startedAt = now;
    delete rec.remaining;
    rec.tid = setTimeout(() => {
      pTimers.delete(rec.id);
      rec.fn();
    }, ms);
  }
}

// ---------- Timer ----------

function armTimer(seconds) {
  if (!G) return;
  G.deadline = Date.now() + seconds * 1000;
  G.timerTotal = seconds;
  lastTickSec = null;
}

function clockLeft() {
  if (!G) return 0;
  if (G.phase === 'dealing') return TURN_SECONDS;
  if (paused && !onlineMode()) {
    if (G.over || G.showResult || G.jokerPlan) return 0;
    return Math.max(0, Math.ceil(pauseRemainMs / 1000));
  }
  if (G.phase === 'frich' && G.frich) return Math.max(0, Math.ceil((G.deadline - Date.now()) / 1000));
  if (G.over || G.showResult || G.jokerPlan) return 0;
  return Math.max(0, Math.ceil((G.deadline - Date.now()) / 1000));
}

let tickerId = null;
function startTicker() {
  if (tickerId) return;
  tickerId = setInterval(() => {
    if (!G || G.phase === 'dealing') return;
    if (paused && !onlineMode()) return;
    if (G.phase === 'frich' && G.frich) {
      const left = clockLeft();
      paintClock(left);
      tickSound(left);
      if (!onlineMode() && left <= 0 && !G.timeoutBusy) {
        G.timeoutBusy = true;
        frichVote(false);
        if (G) G.timeoutBusy = false;
      }
      return;
    }
    if (G.phase !== 'play' || G.over || G.jokerPlan || G.showResult) return;
    const left = clockLeft();
    paintClock(left);
    tickSound(left);
    if (!onlineMode() && left <= 0 && !G.timeoutBusy) {
      G.timeoutBusy = true;
      autoPlay();
      if (G) G.timeoutBusy = false;
    }
  }, 200);
}

function tickSound(left) {
  if (left === lastTickSec) return;
  lastTickSec = left;
  if (left <= 5 && left > 0) sound.tick(left <= 3);
}

function paintClock(left) {
  const total = G && G.timerTotal ? G.timerTotal : TURN_SECONDS;
  const frac = Math.max(0, Math.min(1, left / total));
  const num = document.getElementById('clock-num');
  if (num) num.innerHTML = `${Math.max(0, left)}<small>s</small>`;
  const ring = document.getElementById('clock-ring');
  if (ring) ring.style.strokeDashoffset = (RING_C * (1 - frac)).toFixed(1);
  const panel = document.getElementById('clock-panel');
  if (panel) panel.classList.toggle('hurry', left <= 5 && left > 0 && !G.over && !G.jokerPlan && !G.showResult && (!paused || onlineMode()));
  const fr = document.getElementById('frich-count');
  if (fr) fr.textContent = left;
}

function sortHuman() {
  G.hands[0].sort((a, b) => (a.j || 0) - (b.j || 0) || a.s - b.s || a.r - b.r);
}

// ---------- Match / round ----------

// ---------- State adoption ----------

// UI-only fields kept on the state object; the adapter ignores them.
function uiDefaults() {
  return {
    msg: '',
    flash: '',
    showResult: false,
    timeoutBusy: false,
    hidePile: null,
    landPile: false,
    deadline: 0,
    timerTotal: TURN_SECONDS,
    shown: [0, 0, 0, 0],
  };
}

// Adopt a state returned by the pure adapter. The adapter owns every rule
// field; the UI only derives display flags from it.
function adopt(state) {
  G = state;
  G.showResult = G.phase === 'roundOver' && !G.jokerPlan;
  return G;
}

// Show a structured adapter error (invalid UI action) and play the error sound.
function actionError(res) {
  if (res && res.error) {
    sound.error();
    if (G) {
      G.msg = res.error.message;
      render();
    }
  }
  return res;
}

// ---------- Match / round ----------

function startMatch(target) {
  if (onlineMode()) {
    onlineStart(target);
    return;
  }
  resetNames();
  sound.unlock();
  cancelAllLater();
  paused = false;
  pauseHelp = false;
  pauseRemainMs = 0;
  audioOpen = false;
  audioResumeOnClose = false;
  menuView = 'home';
  const others = [1, 2, 3].map(() => TARGETS[Math.floor(Math.random() * TARGETS.length)]);
  G = null;
  adopt(createMatch({ myVote: target, otherVotes: others }));
  Object.assign(G, uiDefaults());
  startRound();
}

// Reset the UI-only fields and start the shuffle + dealing animation.
function beginDealUI(flashMsg = '') {
  seq++;
  Object.assign(G, uiDefaults(), { flash: flashMsg });
  armTimer(TURN_SECONDS);
  pending = [];
  selected.clear();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
  seenMelds = new Set();
  takeCacheState = null;
  takeCache = null;
  justSelectedId = null;
  pendingFrom = new Map();
  render();
  runDeal();
}

// Ask the adapter for a new deal (engine shuffle + engine dealSequence).
function startRound() {
  const res = beginRound(G);
  if (!res.ok) return actionError(res);
  adopt(res.state);
  beginDealUI('');
}

// ---------- Dealing animation ----------

function runDeal() {
  const g = G;
  const s = seq;
  sound.shuffle();
  cancelLater(dealTimerId);
  dealTimerId = later(() => {
    if (G !== g || seq !== s || !G || G.phase !== 'dealing') return;
    const step = () => {
      if (G !== g || seq !== s || !G || G.phase !== 'dealing') return;
      const d = G.deal;
      if (!d || d.done >= d.seqs.length) return finishDeal();
      const { seat, card } = d.seqs[d.done++];
      G.shown[seat] = Math.min((G.shown[seat] || 0) + 1, G.hands[seat].length);
      flyDeal(seat, card, G.shown[seat] - 1);
      sound.deal(panFor(seat) * 0.6, 0.9);
      render();
      dealTimerId = later(step, DEAL_STEP);
    };
    step();
  }, SHUFFLE_MS);
}

function finishDeal() {
  if (!G || G.phase !== 'dealing') return;
  cancelLater(dealTimerId);
  dealTimerId = null;
  const res = finishDealing(G);
  if (!res.ok) return actionError(res);
  adopt(res.state);
  G.deal = null;
  G.shown = [0, 0, 0, 0];
  pending = [];
  selected.clear();
  sortHuman(); // display order only (not a rule)
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
  G.hands[0].forEach((c, i) => {
    enterIds.add(c.id);
    enterDelay.set(c.id, i * 26);
  });
  sound.pick();
  const flash = G.flash || '';
  G.flash = '';
  if (G.phase === 'frich') {
    armTimer(FRICH_SECONDS);
    G.msg = flash;
    render();
  } else {
    announceTurn(flash);
  }
  // The class is already on the rendered cards; clear so later renders do not replay it.
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
}

// ---------- FX: flying cards, bubbles ----------

function flyElNew(el) {
  if (!fxLayer) return null;
  fxLayer.appendChild(el);
  return el;
}

function makeFlyFace(card, w) {
  const el = document.createElement('div');
  el.className = 'c card3d fly';
  el.style.cssText = cardStyle(card, w);
  return el;
}

function makeFlyBack(w) {
  const el = document.createElement('div');
  el.className = 'back3d fly';
  el.style.width = w + 'px';
  el.style.height = (w * CARD_R).toFixed(1) + 'px';
  return el;
}

function fly(el, from, to, { rot0 = 0, rot1 = 0, arc = 60, dur = 340, done } = {}) {
  if (!flyElNew(el)) return;
  const w = el.offsetWidth || 60;
  const h = el.offsetHeight || 100;
  const x0 = from.x - w / 2;
  const y0 = from.y - h / 2;
  const x1 = to.x - w / 2;
  const y1 = to.y - h / 2;
  const midX = x0 + (x1 - x0) * 0.55;
  const midY = Math.min(y0, y1) - arc;
  let finished = false;
  const end = () => {
    if (finished) return;
    finished = true;
    el.remove();
    if (done) done();
  };
  try {
    const anim = el.animate(
      [
        { transform: `translate(${x0}px,${y0}px) rotate(${rot0}deg)`, opacity: 1 },
        { transform: `translate(${midX}px,${midY}px) rotate(${rot0 + (rot1 - rot0) * 0.6}deg) scale(1.07)`, offset: 0.55 },
        { transform: `translate(${x1}px,${y1}px) rotate(${rot1}deg) scale(1)`, opacity: 1 },
      ],
      { duration: dur, easing: 'cubic-bezier(.22,.68,.28,1)', fill: 'both' }
    );
    anim.onfinish = end;
    anim.oncancel = end;
    setTimeout(end, dur + 90);
  } catch {
    end();
  }
}

function seatPos(p) {
  return p === 1 ? { x: 1384, y: 432 } : p === 2 ? { x: 720, y: 100 } : p === 3 ? { x: 74, y: 432 } : { x: 700, y: 760 };
}

function panFor(p) {
  return p === 1 ? 0.75 : p === 3 ? -0.75 : 0;
}

// Hand layout: always centered and fitted to the width, so a full hand stays
// inside the frame. Staged cards leave the hand and the rest close up.
function handSlotInfo(n) {
  const count = Math.max(1, n);
  const step = count > 1 ? Math.min(HAND_STEP_MAX, Math.max(HAND_MIN_STEP, (HAND_MAX_W - W_HAND) / (count - 1))) : HAND_STEP_MAX;
  const total = (count - 1) * step + W_HAND;
  return { step, start: HAND_CX - total / 2 };
}

function slotOf(i, n = 15) {
  const { step, start } = handSlotInfo(n);
  const k = i - (n - 1) / 2;
  const lift = Math.min(28, k * k * 0.55);
  const rot = clamp(k * 1.5, -11, 11);
  return { left: start + i * step, top: HAND_BASE + lift, rot };
}

// Cards shown in the hand fan: dealt cards, without the ones staged on the Tapis.
function visibleHand(state = G) {
  if (!state) return [];
  const hand = state.hands[0];
  const shown = state.deal ? hand.slice(0, Math.min(state.shown[0] || 0, hand.length)) : hand;
  return shown.filter((c) => !pending.includes(c.id));
}

function handSlotCenterId(state, cardId, ids = pending) {
  const vis = state.hands[0].filter((c) => !ids.includes(c.id));
  const idx = Math.max(0, vis.findIndex((c) => c.id === cardId));
  const s = slotOf(idx, vis.length);
  return { x: s.left + W_HAND / 2, y: s.top + (W_HAND * CARD_R) / 2 };
}

// Start point for a card flying to the thrown pile (hand or staged row).
function cardSource(cardId, state = G) {
  const el = stage.querySelector(`[data-id="${cardId}"]`);
  if (el) {
    const r = el.getBoundingClientRect();
    if (r.width && r.height) return toFrame(r.left + r.width / 2, r.top + r.height / 2);
  }
  return handSlotCenterId(state, cardId);
}

function flyDeal(seat, card, idxInHand) {
  const el = seat === 0 ? makeFlyFace(card, W_FLY) : makeFlyBack(56);
  let to;
  if (seat === 0) {
    const s = slotOf(idxInHand, G.hands[0].length);
    to = { x: s.left + W_HAND / 2, y: s.top + 62 };
  } else {
    const c = seatPos(seat);
    to = { x: c.x + rnd(-24, 24), y: c.y + rnd(-16, 16) };
  }
  fly(el, DECK, to, { rot0: rnd(-22, 22), rot1: rnd(-28, 28), arc: 44, dur: DEAL_FLIGHT });
}

function animThrow(p, card, from) {
  const el = makeFlyFace(card, W_PILE);
  sound.play(panFor(p));
  fly(el, from, PILE, {
    rot0: rnd(-22, 22),
    rot1: rnd(-5, 5),
    arc: p === 0 ? 70 : 50,
    dur: 340,
    done: () => {
      if (!G || G.hidePile !== card.id) return;
      G.hidePile = null;
      G.landPile = true;
      if (!drag) render();
    },
  });
}

function animBotDraw(seat) {
  const el = makeFlyBack(54);
  const to = seatPos(seat);
  sound.draw(panFor(seat));
  fly(el, DECK, { x: to.x + rnd(-18, 18), y: to.y + rnd(-12, 12) }, {
    rot0: rnd(-14, 14),
    rot1: rnd(-34, 34),
    arc: 40,
    dur: 320,
  });
}

function animBotTake(seat, card) {
  const el = makeFlyFace(card, W_PILE);
  const to = seatPos(seat);
  sound.take();
  fly(el, PILE, { x: to.x + rnd(-10, 10), y: to.y + rnd(-8, 8) }, {
    rot0: rnd(-8, 8),
    rot1: rnd(-24, 24),
    arc: 54,
    dur: 380,
  });
}

function clearFlyCards() {
  if (!fxLayer) return;
  for (const el of fxLayer.querySelectorAll('.fly')) el.remove();
}

// ---------- Reactions ----------

const REACTIONS = [
  { e: '👍', word: 'Bravo!', snd: 'nice' },
  { e: '😂', word: 'Hahaha', snd: 'laugh' },
  { e: '😮', word: 'Wallah?', snd: 'wow' },
  { e: '🔥', word: 'Chbik!', snd: 'fire' },
  { e: '👏', word: 'Ahla!', snd: 'clap' },
  { e: '😢', word: 'Ya hasra', snd: 'sad' },
];
let lastReactAt = 0;

function bubblePos(who) {
  return who === 1 ? { x: 1336, y: 468 } : who === 2 ? { x: 892, y: 74 } : who === 3 ? { x: 252, y: 548 } : { x: 286, y: 46 };
}

function showBubble(who, idx) {
  if (!fxLayer) return;
  const r = REACTIONS[idx % REACTIONS.length];
  const p = bubblePos(who);
  const el = document.createElement('div');
  el.className = 'bubble' + (who === 0 ? ' mine' : '');
  el.innerHTML = `<span class="be">${r.e}</span>${who ? `<span class="bt">${r.word}</span>` : ''}`;
  el.style.left = p.x + 'px';
  el.style.top = p.y + 'px';
  fxLayer.appendChild(el);
  try {
    const anim = el.animate(
      [
        { transform: 'translate(-50%,-50%) scale(.5) translateY(10px)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(1.08) translateY(-4px)', opacity: 1, offset: 0.18 },
        { transform: 'translate(-50%,-50%) scale(1) translateY(-6px)', opacity: 1, offset: 0.7 },
        { transform: 'translate(-50%,-50%) scale(.96) translateY(-24px)', opacity: 0 },
      ],
      { duration: 1500, easing: 'ease-out' }
    );
    anim.onfinish = () => el.remove();
    setTimeout(() => el.remove(), 1700);
  } catch {
    setTimeout(() => el.remove(), 1500);
  }
}

function react(who, idx) {
  if (!G || G.phase === 'dealing') return;
  const now = performance.now();
  if (now - lastReactAt < 500) return;
  lastReactAt = now;
  const r = REACTIONS[idx % REACTIONS.length];
  sound.reaction(r.snd, panFor(who));
  showBubble(who, idx);
}

function botReact(seats, idx, chance = 0.6) {
  if (Math.random() > chance) return;
  const seat = seats[Math.floor(Math.random() * seats.length)];
  const g = G;
  const s = seq;
  const k = typeof idx === 'function' ? idx() : idx;
  later(() => {
    if (G === g && seq === s && !paused) react(seat, k);
  }, 560);
}

// ---------- Frich vote (first round, 45 s) ----------

function frichVote(yes) {
  if (!G || paused || G.phase !== 'frich' || !G.frich) return;
  if (onlineMode()) {
    if (online.spectator) return;
    sound.click();
    sendAction('frich', { vote: !!yes });
    return;
  }
  sound.click();
  const votes = [yes, ...[1, 2, 3].map(() => Math.random() < 0.2)];
  const res = frichVoteIntent(G, votes);
  if (!res.ok) return actionError(res);
  if (res.cancelled) {
    adopt(res.state);
    beginDealUI('All 4 said frich: the deal is cancelled.');
    return;
  }
  adopt(res.state);
  announceTurn('');
}

// ---------- Turn flow (UI orchestration only: rules come from the adapter) ----------

function announceTurn(flash = '') {
  if (!G || G.phase !== 'play' || G.over) return;
  pending = [];
  selected.clear();
  armTimer(TURN_SECONDS);
  G.timeoutBusy = false;
  if (flash) G.flash = flash;
  const pre = G.flash ? G.flash + ' ' : '';
  G.flash = '';
  if (G.turn === 0) sound.turn();
  else sound.botTurn(panFor(G.turn));
  if (G.jareyFirst) {
    if (G.turn === 0) {
      G.msg = pre + 'You are El Jarey: drag one card to the thrown pile.';
      render();
      return;
    }
    G.msg = pre + `${NAMES[G.turn]} (El Jarey) throws first…`;
    render();
    scheduleBotJareyThrow();
    return;
  }
  if (G.turn === 0) {
    const offer = !G.jareyFirst && !G.drawn && !G.farchaLaid ? takeOffer() : null;
    const refill = !G.stock.length && G.pile.length > 0;
    const top = G.pile[G.pile.length - 1];
    const locked = G.deuxieme && top && !G.drawn && !G.jareyFirst;
    const base = G.farchaOption
      ? 'Farcha! Drag a card to the Tapis to lay your melds, then throw your last card.'
      : locked
        ? `Your turn: ${cardName(top)} stays locked (Deuxième). ${refill ? 'Drag el carta to shuffle the thrown pile and draw.' : 'Drag el carta to your hand.'}`
        : offer
          ? offer.canFarcha
            ? `Your turn: take ${cardName(offer.card)} from the pile to Farcha, or drag el carta to your hand.`
            : `Your turn: take ${cardName(offer.card)} from the pile to open Man3a, or drag el carta to your hand.`
          : refill
            ? 'Your turn: el carta is empty. Drag it to shuffle the thrown pile into a new el carta and draw.'
            : 'Your turn: drag a card from el carta to your hand.';
    G.msg = pre + base;
    render();
    return;
  }
  G.msg = pre + `${NAMES[G.turn]} is playing…`;
  render();
  scheduleBotTurn();
}

function finishThrowUI(res, p, from, flash) {
  adopt(res.state);
  G.hidePile = res.card.id;
  G.flash = '';
  animThrow(p, res.card, from);
  if (res.closed) {
    // Let the closing card land on the pile before the result card appears.
    const g = G;
    const s = seq;
    G.showResult = false;
    G.msg = flash || G.msg;
    render();
    later(() => {
      if (G !== g || seq !== s || paused) return;
      if (G && G.hidePile === res.card.id) G.hidePile = null;
      roundOverUI();
    }, 430);
    return;
  }
  announceTurn(flash);
}

function roundOverUI() {
  if (onlineMode()) {
    if (G) render();
    return;
  }
  pending = [];
  selected.clear();
  // Bots hand out their leftover Jokers with the local bot policy.
  let guard = 0;
  while (G && G.jokerPlan && G.winner !== 0 && guard++ < 8) {
    const r = autoGiftJoker(G);
    if (!r.ok) break;
    adopt(r.state);
  }
  G.hidePile = null;
  clearFlyCards();
  G.showResult = G.phase === 'roundOver' && !G.jokerPlan;
  sound.farcha();
  if (G.winner === 0) {
    botReact([1, 2, 3], 4, 1);
    botReact([1, 2, 3], 0, 0.7);
  } else {
    const g = G;
    const s = seq;
    const w = G.winner;
    later(() => {
      if (G === g && seq === s && !paused) react(w, 3);
    }, 380);
  }
  if (G.jokerPlan) {
    G.msg = 'Farcha! Choose what to do with each leftover Joker.';
    sound.joker();
  }
  if (G.matchOver && G.champion !== 0) sound.lose();
  render();
}

function scheduleBotJareyThrow() {
  const g = G;
  const s = seq;
  later(() => {
    if (G !== g || seq !== s || !G || G.over || G.phase !== 'play' || !G.jareyFirst || G.turn === 0) return;
    const p = G.turn;
    const pick = botDiscard(G, p);
    if (!pick.ok) return actionError(pick);
    adopt(pick.state);
    if (pick.cardId == null) {
      const r = passTurnIntent(G);
      if (!r.ok) return actionError(r);
      adopt(r.state);
      announceTurn(`${NAMES[p]} has only Jokers and passes.`);
      return;
    }
    const res = throwCard(G, p, pick.cardId);
    if (!res.ok) return actionError(res);
    finishThrowUI(res, p, seatPos(p), `${NAMES[p]} (El Jarey) threw ${cardName(res.card)}.${res.deuxieme ? ' Deuxième!' : ''}`);
  }, 900);
}

function scheduleBotTurn() {
  const g = G;
  const s = seq;
  later(() => {
    if (G !== g || seq !== s || !G || G.over || G.phase !== 'play' || G.turn === 0) return;
    const p = G.turn;
    if (G.farchaOption && G.farchaOption.seat === p) {
      const res = botFarcha(G, p);
      if (!res.ok) return actionError(res);
      adopt(res.state);
      roundOverUI();
      return;
    }
    let took = false;
    // New rule: the latest thrown card may be taken instead of drawing when it
    // lets this seat open Man3a or close with Farcha.
    const offer = evaluateTakeDiscard(G, p);
    if (offer.ok) {
      const take = takeDiscard(G, p);
      if (take.ok) {
        adopt(take.state);
        took = true;
        animBotTake(p, take.card);
        if (take.farcha && G.farchaOption) {
          const res = botFarcha(G, p);
          if (!res.ok) return actionError(res);
          adopt(res.state);
          roundOverUI();
          return;
        }
      }
    }
    if (!took) {
      const d = draw(G, p);
      if (d.ok) {
        adopt(d.state);
        animBotDraw(p);
      } else if (d.error.code !== 'stock_empty') {
        return actionError(d);
      }
    }
    const lay = botLay(G, p);
    if (lay.ok) {
      adopt(lay.state);
      if (lay.laid) {
        if (lay.opened) {
          sound.man3a();
          react(p, 3);
        } else sound.meld();
      }
    }
    const pick = botDiscard(G, p);
    if (!pick.ok) return actionError(pick);
    adopt(pick.state);
    if (pick.cardId == null) {
      const r = passTurnIntent(G);
      if (!r.ok) return actionError(r);
      adopt(r.state);
      announceTurn(`${NAMES[p]} has only Jokers and passes.`);
      return;
    }
    G.msg = took ? `${NAMES[p]} took the thrown card and is playing…` : `${NAMES[p]} is playing…`;
    render();
    const g2 = G;
    const s2 = seq;
    later(() => {
      if (G !== g2 || seq !== s2 || !G || G.over || G.phase !== 'play' || G.turn !== p) return;
      const res = throwCard(G, p, pick.cardId);
      if (!res.ok) return actionError(res);
      finishThrowUI(res, p, seatPos(p), `${NAMES[p]} threw ${cardName(res.card)}.${res.deuxieme ? ' Deuxième!' : ''}`);
    }, 460);
  }, 900);
}

// Timer ran out for the human: the adapter draws from el carta if needed and
// throws a random normal card (never the smart bot choice).
function autoPlay() {
  if (onlineMode()) return;
  if (!G || G.phase !== 'play' || G.over || G.turn !== 0) return;
  // The clock can run out while a card is being dragged; drop the drag first
  // so a late pointerup cannot act on the stale hand.
  cancelDrag();
  const res = autoPlayIntent(G, 0);
  if (!res.ok) return actionError(res);
  const drawn = res.actions.find((a) => a.type === 'draw');
  const thrown = res.actions.find((a) => a.type === 'throw');
  const from = thrown ? cardSource(thrown.card.id, G) : null;
  adopt(res.state);
  if (drawn) sound.draw(0.2);
  if (thrown) {
    const flash = `Time is up: you threw ${cardName(thrown.card)}.${res.state.deuxieme ? ' Deuxième!' : ''}`;
    finishThrowUI({ ...res, card: thrown.card }, 0, from, flash);
  } else {
    announceTurn('Time is up.');
  }
}

// ---------- Leftover Jokers and next round ----------

function chooseJoker(kind) {
  if (!G || !G.jokerPlan) return;
  if (onlineMode()) {
    if (online.spectator || G.winner !== 0) return;
    sound.click();
    sendAction('gift', { kind: String(kind) });
    return;
  }
  sound.click();
  const res = giftJoker(G, kind);
  if (!res.ok) return actionError(res);
  adopt(res.state);
  if (G.jokerPlan) {
    sound.joker();
    render();
    return;
  }
  if (G.matchOver && G.champion !== 0) sound.lose();
  render();
}

function nextRound() {
  if (!G) return;
  sound.click();
  if (onlineMode()) {
    if (online.spectator) return;
    if (G.matchOver) {
      if (online.room?.host) sendAction('newMatch');
      return;
    }
    sendAction('nextRound');
    return;
  }
  if (G.matchOver) {
    G = null;
    pending = [];
    selected.clear();
    clearFlyCards();
    render();
    return;
  }
  const res = nextRoundIntent(G);
  if (!res.ok) return actionError(res);
  adopt(res.state);
  beginDealUI('');
}

// ---------- Human actions (drag and drop only) ----------

// Live preview for the Man3a counter (staged + selected). Pure engine call.
function previewInfo() {
  const ids = new Set([...pending, ...selected]);
  return evaluateStage(G, 0, [...ids]);
}

function humanTurnReady() {
  if (onlineMode() && online.spectator) return false;
  return G && !paused && !G.over && G.phase === 'play' && G.turn === 0 && !G.jokerPlan && !G.showResult;
}

// Latest thrown card may be taken only when it lets the human open Man3a or
// declare Farcha. Cached per state object because the 15-card solver is costly.
function takeOffer() {
  if (!G) return null;
  if (!humanTurnReady() || G.jareyFirst || G.drawn || G.farchaLaid || !G.pile.length) return null;
  if (takeCacheState === G) return takeCache;
  const res = evaluateTakeDiscard(G, 0);
  takeCacheState = G;
  takeCache = res.ok ? res : null;
  return takeCache;
}

// Short names for meld groups: "Run 10-J-Q", "Set 8s", joined with " + ".
function describeGroups(groups = []) {
  return groups
    .map((group) => {
      const normal = group.filter((c) => !c.j);
      if (normal.length && normal.every((c) => c.r === normal[0].r)) {
        return `Set ${RANK_LABEL[normal[0].r]}s`;
      }
      const aceHigh = normal.some((c) => c.r === 1) && normal.some((c) => c.r === 13);
      const key = (c) => (c.j ? 99 : c.r === 1 ? (aceHigh ? 14 : 1) : c.r);
      const labels = group
        .slice()
        .sort((a, b) => key(a) - key(b))
        .map((c) => (c.j ? 'Joker' : RANK_LABEL[c.r]));
      return `Run ${labels.join('-')}`;
    })
    .join(' + ');
}

// Label above the Tapis staging zone: shows the groups being selected or staged.
function stageLabel() {
  if (pending.length) {
    const ev = evaluateStage(G, 0, pending);
    const summary = describeGroups(ev.groups);
    return summary
      ? `Staged · ${summary}`
      : `Staged · ${pending.length} card${pending.length === 1 ? '' : 's'} · not a meld`;
  }
  if (selected.size) {
    const ev = evaluateStage(G, 0, [...selected]);
    if (ev.meldValid) return `Selected · ${describeGroups(ev.groups)} · drop on Tapis`;
    return `Selected · ${selected.size} card${selected.size === 1 ? '' : 's'} · not a meld`;
  }
  if (G.farchaOption && G.farchaOption.seat === 0 && (!G.drawn || G.farchaOption.viaTake)) {
    return 'Farcha · drop any card here to lay melds';
  }
  if (G.farchaLaid) return 'Your melds · drag your closing card to the thrown pile';
  if (G.opened[0] && meldEntries(0).length) return 'Your melds · add to any meld';
  return G.opened[0] ? 'Drop melds here to lay them' : 'Drop a meld here to open';
}

function humanDraw() {
  if (!humanTurnReady()) return;
  if (onlineMode()) {
    sendAction('draw');
    return;
  }
  const res = draw(G, 0);
  if (!res.ok) return actionError(res);
  const reshuffled = !!res.reshuffled;
  adopt(res.state);
  enterIds.add(res.card.id);
  enterDelay.set(res.card.id, 0);
  enterFrom.set(res.card.id, reshuffled ? PILE : DECK);
  if (reshuffled) sound.shuffle();
  sound.draw(0.2);
  G.msg = reshuffled
    ? `El carta was empty: shuffled the thrown pile into a new deck and drew ${cardName(res.card)}. Lay melds on the Tapis, or throw a card.`
    : `You drew ${cardName(res.card)}. Lay melds on the Tapis, or drag a card to the thrown pile to throw.`;
  render();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
}

// New rule: take the latest thrown card when it enables Man3a or Farcha.
function takeLatestCard() {
  if (!humanTurnReady()) return;
  const offer = takeOffer();
  if (!offer) return;
  if (onlineMode()) {
    sendAction('take');
    return;
  }
  const res = takeDiscard(G, 0);
  if (!res.ok) return actionError(res);
  adopt(res.state);
  pending = [];
  selected.clear();
  enterIds.add(res.card.id);
  enterDelay.set(res.card.id, 0);
  enterFrom.set(res.card.id, { x: PILE.x, y: PILE.y });
  sound.take();
  const farcha = !!G.farchaOption && G.farchaOption.seat === 0;
  G.msg = farcha
    ? `You took ${cardName(res.card)} from the pile. Farcha ready: drag a card to the Tapis to lay your melds, then throw your last card.`
    : `You took ${cardName(res.card)} from the pile. Drag a meld to the Tapis to open Man3a.`;
  takeCacheState = null;
  render();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
}

function humanThrow(card, auto = false, src = null) {
  if (humanTurnReady() && card && onlineMode()) {
    if (online.spectator) return;
    sendAction('throw', { cardId: card.id });
    return;
  }
  if (!humanTurnReady() || !card) return;
  const from = src || cardSource(card.id, G);
  const res = throwCard(G, 0, card.id);
  if (!res.ok) return actionError(res);
  pending = pending.filter((id) => id !== card.id);
  selected.clear();
  const flash = auto
    ? `Time is up: you threw ${cardName(res.card)}.${res.deuxieme ? ' Deuxième!' : ''}`
    : `You threw ${cardName(res.card)}.${res.deuxieme ? ' Deuxième!' : ''}`;
  finishThrowUI(res, 0, from, flash);
}

function toggleSelect(card) {
  if (!humanTurnReady()) return;
  if (selected.has(card.id)) {
    selected.delete(card.id);
    justSelectedId = null;
    sound.deselect();
  } else {
    selected.add(card.id);
    justSelectedId = card.id;
    sound.select();
  }
}

function afterStage(res) {
  if (res.action === 'farcha') {
    sound.farcha();
    botReact([1, 2, 3], 2, 0.8);
    G.msg = `Farcha! Melds laid: ${describeGroups(res.groups)}. Drag your closing card (${cardName(res.closingCard)}) to the thrown pile.`;
  } else if (res.action === 'man3a') {
    sound.man3a();
    botReact([1, 2, 3], 2, 0.75);
    G.msg = `Man3a! Opened with ${res.value}: ${describeGroups(res.groups)}. Next Man3a: ${res.need}.`;
  } else {
    sound.meld();
    botReact([1, 2, 3], Math.random() < 0.5 ? 0 : 4, 0.5);
    G.msg = `Melds laid: ${describeGroups(res.groups)}. Drag a card to the thrown pile to throw.`;
  }
  render();
}

// Drag-to-Tapis intent. Only complete runs (A-2-3, 10-J-Q) or sets
// (3-4 cards of one rank) can be staged. A random mixture is refused.
function stageCards(cards, origin = null) {
  if (!humanTurnReady()) return;
  pending = pending.filter((id) => G.hands[0].some((c) => c.id === id));
  const add = cards.filter((c) => G.hands[0].some((h) => h.id === c.id) && !pending.includes(c.id));
  if (!add.length) return;
  const origins = new Map();
  const singleOrigin = origin && add.length === 1 ? origin : null;
  for (const c of add) origins.set(c.id, singleOrigin || cardSource(c.id));

  // Farcha: any card dragged to the Tapis lays all Farcha melds (also after
  // taking the latest thrown card for Farcha, where the hand has 15 cards).
  if (G.farchaOption && G.farchaOption.seat === 0 && (!G.drawn || G.farchaOption.viaTake)) {
    if (onlineMode()) {
      sendAction('stage', { ids: [add[0].id] });
      return;
    }
    const res = stageMeld(G, 0, [add[0].id]);
    if (!res.ok) return actionError(res);
    adopt(res.state);
    pending = [];
    selected.clear();
    sound.pick();
    afterStage(res);
    return;
  }

  const ids = [...pending, ...add.map((c) => c.id)];
  const ev = evaluateStage(G, 0, ids);
  if (!ev.meldValid) {
    sound.error();
    selected.clear();
    G.msg = 'Not a meld. Select a run (A-2-3 or 10-J-Q, same suit) or a set (3 or 4 of one rank).';
    render();
    return;
  }

  const res = stageMeld(G, 0, ids);
  if (res.ok) {
    if (onlineMode()) {
      sendAction('stage', { ids });
      return;
    }
    adopt(res.state);
    pending = [];
    selected.clear();
    sound.pick();
    afterStage(res);
    return;
  }
  // Valid melds can wait on the Tapis while the opening is still short of the
  // Man3a value or still missing a pure run.
  if (res.error.code === 'below_man3a' || res.error.code === 'not_a_meld') {
    pending = ids;
    pendingFrom = origins;
    selected.clear();
    sound.pick();
    const toGo = Math.max(0, G.need - ev.meldValue);
    G.msg = toGo > 0
      ? `Staged ${describeGroups(ev.groups)} (${ev.meldValue} pts). Need ${toGo} more to open (Man3a ${G.need}, needs a pure run).`
      : `Staged ${describeGroups(ev.groups)} (${ev.meldValue} pts). Add a pure run to open (Man3a ${G.need}).`;
    render();
    return;
  }
  actionError(res);
}

// Drop on a table meld intent: the adapter validates every card with scoreMeld.
function addCardsToMeld(cards, index) {
  if (!humanTurnReady()) return;
  if (onlineMode()) {
    sendAction('add', { meldIndex: index, ids: cards.map((c) => c.id) });
    return;
  }
  const res = addToMeld(G, 0, index, cards.map((c) => c.id));
  if (!res.ok) return actionError(res);
  adopt(res.state);
  const addedIds = new Set(res.added.map((c) => c.id));
  pending = pending.filter((id) => !addedIds.has(id));
  selected.clear();
  sound.meld();
  const owner = G.melds[index].owner;
  G.msg = `Added ${res.added.length > 1 ? `${res.added.length} cards` : cardName(res.added[0])} to ${owner === 0 ? 'your' : `${NAMES[owner]}'s`} meld.`;
  render();
}

// ---------- Hand reorder + drag and drop ----------

function applyHandOrder() {
  const vis = visibleHand();
  const n = vis.length;
  vis.forEach((c, i) => {
    const el = stage.querySelector(`.handcard[data-id="${c.id}"]`);
    if (!el) return;
    const s = slotOf(i, n);
    el.style.left = s.left + 'px';
    el.style.top = s.top.toFixed(1) + 'px';
    el.style.setProperty('--r', s.rot.toFixed(2) + 'deg');
    el.style.zIndex = String(i + 1);
  });
}

function tryReorder(e) {
  const f = toFrame(e.clientX, e.clientY);
  if (f.y < 650) return;
  const vis = visibleHand().slice();
  const cur = vis.indexOf(drag.card);
  if (cur < 0) return;
  const { step, start } = handSlotInfo(vis.length);
  const right = start + (vis.length - 1) * step + W_HAND;
  if (f.x < start - 60 || f.x > right + 60) return;
  const idx = clamp(Math.round((f.x - (start + W_HAND / 2)) / step), 0, vis.length - 1);
  if (idx === cur) return;
  vis.splice(cur, 1);
  vis.splice(idx, 0, drag.card);
  G.hands[0] = [...vis, ...G.hands[0].filter((c) => pending.includes(c.id))];
  drag.reordered = true;
  applyHandOrder();
  sound.pick();
}

function zoneAt(x, y) {
  const els = stage.querySelectorAll('[data-zone]');
  const prio = { meld: 0, stage: 1, pile: 2, hand: 3 };
  let best = null;
  let bestP = 99;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      const p = prio[el.dataset.zone] ?? 9;
      if (p < bestP) {
        best = el;
        bestP = p;
      }
    }
  }
  return best;
}

function cancelDrag() {
  if (!drag) return;
  if (drag.hot) drag.hot.classList.remove('drop-hot');
  drag.el.classList.remove('dragging-card');
  drag = null;
  ghostEl.innerHTML = '';
}

function setHot(el) {
  if (drag && drag.hot === el) return;
  if (drag && drag.hot) drag.hot.classList.remove('drop-hot');
  if (drag) drag.hot = el;
  if (el) el.classList.add('drop-hot');
}

function buildGhost() {
  const { kind, cards, card, gw, gh } = drag;
  let inner;
  let w = gw;
  if (kind === 'stock') {
    inner = `<div class="back3d" style="position:absolute;left:0;top:0;width:${gw}px;height:${gh.toFixed(1)}px"></div>`;
  } else {
    const list = [card, ...cards.filter((c) => c !== card)];
    w = gw + Math.max(0, list.length - 1) * 16;
    inner = list
      .map(
        (c, i) =>
          `<div class="c card3d" style="position:absolute;left:${i * 16}px;top:${-i * 3}px;transform:rotate(${i * 2.2}deg);${cardStyle(c, gw)}"></div>`
      )
      .join('');
  }
  ghostEl.innerHTML = `<div class="ghost-wrap" style="width:${w}px;height:${gh}px">${inner}</div>`;
}

function moveGhost(e) {
  if (!drag || !ghostEl.firstChild) return;
  ghostEl.firstChild.style.transform = `translate(${e.clientX - drag.offX}px,${e.clientY - drag.offY}px) scale(${L.s}) rotate(2.5deg)`;
}

function onPointerDown(e) {
  sound.unlock();
  if (paused || !G || G.showResult || G.jokerPlan) return;
  if (onlineMode() && online.spectator) return;
  if (G.phase === 'dealing') {
    finishDeal();
    return;
  }
  if (G.phase !== 'play' || G.over || drag || G.turn !== 0) return;
  const el = e.target.closest('[data-drag]');
  if (!el) return;
  const kind = el.dataset.drag;
  let card = null;
  let cards = [];
  if (kind === 'stock') {
    card = G.stock[G.stock.length - 1] || null;
    // When el carta is empty, drawing shuffles the thrown pile into a new el
    // carta (engine draw), so the deck stays draggable as long as cards remain.
    if (stockLeft() <= 0 && !G.pile.length) {
      sound.error();
      G.msg = 'El carta is empty and there is nothing on the pile to reshuffle.';
      render();
      return;
    }
  } else {
    card = G.hands[0].find((c) => c.id === +el.dataset.id) || null;
    if (!card) return;
    if (kind === 'hand') {
      cards = selected.has(card.id) ? G.hands[0].filter((c) => selected.has(c.id)) : [card];
    } else cards = [card];
  }

  e.preventDefault();
  sound.pick();
  const r = el.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width;
  const fy = (e.clientY - r.top) / r.height;
  const gw = kind === 'stock' ? W_STOCK : kind === 'pending' ? W_PEND : W_HAND;
  const gh = gw * CARD_R;
  drag = {
    kind,
    card,
    cards,
    el,
    startX: e.clientX,
    startY: e.clientY,
    moved: false,
    hot: null,
    gw,
    gh,
    offX: fx * gw * L.s,
    offY: fy * gh * L.s,
    src: toFrame(r.left + r.width / 2, r.top + r.height / 2),
    reordered: false,
    wasSelected: card ? selected.has(card.id) : false,
  };
  el.classList.add('dragging-card');
  buildGhost();
  moveGhost(e);
}

window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 5) drag.moved = true;
  moveGhost(e);
  if (drag.moved && drag.kind === 'hand' && drag.cards.length === 1) tryReorder(e);
  setHot(zoneAt(e.clientX, e.clientY));
});

window.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.hot) d.hot.classList.remove('drop-hot');
  d.el.classList.remove('dragging-card');
  ghostEl.innerHTML = '';
  if (!G) return;

  if (d.kind === 'stock') {
    const z = zoneAt(e.clientX, e.clientY);
    const zname = z ? z.dataset.zone : null;
    if (!d.moved || zname === 'hand') humanDraw();
    else render();
    return;
  }

  if (!d.moved) {
    if (d.kind === 'hand') toggleSelect(d.card);
    render();
    return;
  }

  const zone = zoneAt(e.clientX, e.clientY);
  const zname = zone ? zone.dataset.zone : null;
  if (d.kind === 'hand' && !d.wasSelected && selected.size) selected.clear();

  if (d.kind === 'pending') {
    if (zname === 'hand') {
      const src = cardSource(d.card.id);
      pending = pending.filter((id) => id !== d.card.id);
      enterIds.add(d.card.id);
      enterDelay.set(d.card.id, 0);
      enterFrom.set(d.card.id, src);
      sound.deselect();
      G.msg = 'Card returned to your hand.';
      render();
      enterIds = new Set();
      enterDelay = new Map();
      enterFrom = new Map();
    } else if (zname === 'meld') addCardsToMeld([d.card], +zone.dataset.meld);
    else if (zname === 'pile') {
      pending = pending.filter((id) => id !== d.card.id);
      humanThrow(d.card, false, d.src);
    }
    return;
  }

  if (zname === 'pile') humanThrow(d.card, false, d.src);
  else if (zname === 'stage') stageCards(d.cards, toFrame(e.clientX, e.clientY));
  else if (zname === 'meld') addCardsToMeld(d.cards, +zone.dataset.meld);
  else if (zname === 'hand' || d.reordered) {
    selected.clear();
    G.msg = 'Hand order saved.';
    render();
  }
});

window.addEventListener('pointercancel', () => {
  if (!drag) return;
  if (drag.hot) drag.hot.classList.remove('drop-hot');
  drag.el.classList.remove('dragging-card');
  ghostEl.innerHTML = '';
  drag = null;
});

// ---------- Bots ----------
// Bot decisions (Farcha, opening, extra melds, adding cards, discard) live in
// engine/rami-table.js: botFarcha, botLay, botDiscard. The code above only
// schedules timers, sounds and animations.

// ---------- Render ----------

const SOUND_ON =
  '<svg class="ico-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
const SOUND_OFF =
  '<svg class="ico-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
const MENU_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg>';

const MUSIC_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg>';
const FS_ENTER_ICON =
  '<svg class="ico-enter" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const FS_EXIT_ICON =
  '<svg class="ico-exit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';

function reduceMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function escapeHTML(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isFullscreen() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function toggleFullscreen() {
  try {
    if (isFullscreen()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        const p = exit.call(document);
        if (p && p.catch) p.catch(() => {});
      }
    } else {
      const req = root.requestFullscreen || root.webkitRequestFullscreen;
      if (req) {
        const p = req.call(root);
        if (p && p.catch) p.catch(() => {});
      }
    }
  } catch {}
}

function syncFullscreenButtons() {
  const on = isFullscreen();
  for (const btn of document.querySelectorAll('[data-action="fullscreen"]')) {
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const enter = on ? 'Exit fullscreen' : 'Fullscreen';
    btn.title = enter;
    btn.setAttribute('aria-label', enter);
    const label = btn.querySelector('.fs-label');
    if (label) label.textContent = on ? 'Exit fullscreen' : 'Fullscreen';
  }
}

function topFactsHTML() {
  const facts = G
    ? [
        ['Target', G.goal],
        ['Round', G.round],
        ...(online.room ? [['Table', escapeHTML(online.room.code)]] : []),
      ]
    : [
        ['Players', 4],
        ['Cards', 108],
      ];
  const mSnap = music.snapshot();
  return `<div class="topfacts">
    <button class="sndbtn ${sound.enabled ? '' : 'off'}" data-action="sound" title="${sound.enabled ? 'Sound on' : 'Sound off'}" aria-label="${sound.enabled ? 'Sound on. Turn sound off' : 'Sound off. Turn sound on'}">${SOUND_ON}${SOUND_OFF}</button>
    <button class="sndbtn musicbtn ${!mSnap.musicOn && !mSnap.ambienceOn ? 'is-off' : ''}" data-action="audio-panel" title="Music &amp; sound" aria-label="Music and sound" aria-haspopup="dialog" aria-expanded="${audioOpen}">${MUSIC_ICON}</button>
    <button class="sndbtn fsbtn ${isFullscreen() ? 'is-on' : ''}" data-action="fullscreen" title="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-label="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-pressed="${isFullscreen()}">${FS_ENTER_ICON}${FS_EXIT_ICON}</button>
    ${G ? `<button class="menubtn" data-action="pause" title="Pause (Esc)" aria-label="Pause menu" aria-haspopup="dialog">${MENU_ICON}<span>Menu</span></button>` : ''}
    ${facts.map(([k, v]) => `<div class="fact">${k}<b>${v}</b></div>`).join('')}
  </div>`;
}

function countFor(i) {
  if (i !== 0 && G.handCounts && G.handCounts[i] != null) return G.handCounts[i];
  if (G.deal) return Math.min(G.shown[i] || 0, G.hands[i].length);
  return G.hands[i].length;
}

function stockLeft() {
  if (G.deal) return G.stock.length + (G.deal.seqs.length - G.deal.done);
  if (typeof G.stockCount === 'number') return G.stockCount;
  return G.stock.length;
}

function chipHTML(i) {
  const playing = G.phase === 'play';
  const active = G.turn === i && !G.over && !G.showResult && !G.jokerPlan;
  const cls = i === 1 ? 'seat1' : i === 2 ? 'seat2' : 'seat3';
  const tags = [];
  if (i === G.dealer) tags.push('El Jarey');
  if (G.opened[i]) tags.push('Opened');
  if (active && playing && !G.deal) tags.push('Playing');
  const marks = '✕'.repeat(xMarks(G.scores[i]));
  return `<div class="chip ${cls} ${active && playing ? 'active' : ''}">
    <div class="avatar">${escapeHTML(NAMES[i][0] || '?')}</div>
    <div class="chip-txt">
      <div class="chip-name">${escapeHTML(NAMES[i])}</div>
      <div class="chip-meta">${countFor(i)} cards · ${G.scores[i]} pts ${marks}</div>
      ${tags.length ? `<span class="chip-pill">${tags.join(' · ')}</span>` : ''}
    </div>
  </div>`;
}

function youChipHTML() {
  const playing = G.phase === 'play';
  const active = G.turn === 0 && !G.over && !G.showResult && !G.jokerPlan;
  const tags = [];
  if (active && playing && !G.deal) tags.push('Playing');
  if (G.dealer === 0) tags.push('El Jarey');
  if (G.opened[0]) tags.push('Opened');
  const marks = '✕'.repeat(xMarks(G.scores[0]));
  return `<div class="chip you ${active && playing ? 'active' : ''}">
    <div class="avatar">${escapeHTML((NAMES[0] || 'Y')[0])}</div>
    <div class="chip-txt">
      <div class="chip-name">${escapeHTML(NAMES[0] || 'You')}</div>
      <div class="chip-meta">${countFor(0)} cards · ${G.scores[0]} pts ${marks}</div>
      ${tags.length ? `<span class="chip-pill">${tags.join(' · ')}</span>` : ''}
    </div>
  </div>`;
}

function reactBarHTML() {
  return `<div class="reactbar">${REACTIONS.map(
    (r, i) => `<button class="react-btn" data-action="react" data-r="${i}" title="${r.word}">${r.e}</button>`
  ).join('')}</div>`;
}

function fanHTML(seat) {
  const n = countFor(seat);
  const cfg =
    seat === 2
      ? { px: 720, py: 70, w: 42, h: 72, base: 0 }
      : seat === 3
        ? { px: 54, py: 408, w: 44, h: 76, base: -90 }
        : { px: 1386, py: 408, w: 44, h: 76, base: 90 };
  const d = 4.2;
  let out = '';
  for (let i = 0; i < n; i++) {
    const k = i - (n - 1) / 2;
    const ang = cfg.base + k * d;
    out += `<div class="fan-card" style="left:${cfg.px - cfg.w / 2}px;top:${cfg.py}px;width:${cfg.w}px;height:${cfg.h}px;transform:rotate(${ang.toFixed(1)}deg);z-index:${25 + i}"></div>`;
  }
  return out;
}

function fansHTML() {
  return fanHTML(1) + fanHTML(2) + fanHTML(3);
}

function meldKey(m) {
  return `${m.owner}:${m.cards.map((c) => c.id).join(',')}`;
}

// One table meld. `opt` lets the tray scale cards down to fit your hand area;
// felt zones use the shared W_MELD size and squeeze only very long runs.
function meldHTML(m, idx, opt = null) {
  const key = meldKey(m);
  const isNew = !seenMelds.has(key);
  seenMelds.add(key);
  const w = opt ? opt.w : W_MELD;
  const lap = opt ? opt.lap : 14;
  const cards = m.cards
    .map((c, i) => {
      const lapStyle = opt && i ? `margin-left:-${lap}px;` : '';
      return `<div class="c card3d" style="--i:${i};${lapStyle}${cardStyle(c, w)}"></div>`;
    })
    .join('');
  return `<div class="meld owner${m.owner} ${isNew ? 'meld-new' : ''}" data-zone="meld" data-meld="${idx}" aria-label="${escapeHTML(NAMES[m.owner])} meld">${cards}</div>`;
}

function meldEntries(owner) {
  return G.melds.map((m, idx) => ({ m, idx })).filter((x) => x.m.owner === owner);
}

// Felt melds for the three opponents, each group kept in front of its seat:
// Am Salah (top) flanks the timer in two balanced halves; Khalti Zohra sits on
// the left field and Sinek on the right field. Your melds live in the Tapis tray.
function feltMeldsHTML() {
  let out = '';
  const top = meldEntries(2);
  if (top.length) {
    const left = top.filter((_, i) => i % 2 === 0);
    const right = top.filter((_, i) => i % 2 === 1);
    const half = (list) =>
      list.length
        ? `<div class="meldhalf"><span class="meldzone-label"><i></i>${escapeHTML(NAMES[2])}</span><div class="meld-list">${list.map((x) => meldHTML(x.m, x.idx)).join('')}</div></div>`
        : '<div class="meldhalf"></div>';
    out += `<div class="meldzone owner2" data-owner="2">${half(left)}${half(right)}</div>`;
  }
  for (const owner of [3, 1]) {
    const entries = meldEntries(owner);
    if (!entries.length) continue;
    out += `<div class="meldzone owner${owner} ${owner === 3 ? 'seat-left' : 'seat-right'}" data-owner="${owner}">
      <span class="meldzone-label"><i></i>${escapeHTML(NAMES[owner])}</span>
      <div class="meld-list">${entries.map((x) => meldHTML(x.m, x.idx)).join('')}</div>
    </div>`;
  }
  return out;
}

// Your own laid melds, displayed in the Tapis tray in front of you.
function trayMeldsHTML() {
  const entries = meldEntries(0);
  if (!entries.length) return '';
  const { w, overlap, gap } = pendingLayout(entries.map((x) => x.m.cards), 452, 8, [42, 40, 38, 36, 32, 28, 25]);
  return `<div class="tray-melds" style="gap:${gap}px">${entries
    .map((x) => meldHTML(x.m, x.idx, { w, lap: overlap }))
    .join('')}</div>`;
}

// Fit groups of cards into a row without overlap overflow.
function pendingLayout(list, maxWidth = 448, pad = 0, widths = [44, 40, 36, 32, 28, 25]) {
  for (const w of widths) {
    for (const ratio of [0.36, 0.44, 0.52]) {
      const overlap = Math.min(w - 8, Math.max(8, Math.round(w * ratio)));
      const gap = w >= 34 ? 8 : 6;
      const content =
        list.reduce((sum, g) => sum + w + (g.length - 1) * (w - overlap), 0) +
        Math.max(0, list.length - 1) * gap +
        pad * list.length;
      if (content <= maxWidth) return { w, overlap, gap };
    }
  }
  return { w: 25, overlap: 13, gap: 5 };
}

// Staged cards, shown in their meld groups (runs and sets) with a gap between groups.
function pendingRowHTML() {
  if (!pending.length) return '';
  const ev = evaluateStage(G, 0, pending);
  const groups = ev.groups && ev.groups.length ? ev.groups : [];
  const shown = new Set(groups.flat().map((c) => c.id));
  const rest = G.hands[0].filter((c) => pending.includes(c.id) && !shown.has(c.id));
  const list = rest.length ? [...groups, rest] : groups;
  const { w, overlap, gap } = pendingLayout(list);
  return list
    .map(
      (group, gi) =>
        `<div class="pending-group"${gi ? ` style="margin-left:${gap}px"` : ''}>${group
          .map(
            (c, i) =>
              `<div class="c card3d${pendingFrom.has(c.id) ? ' stage-in' : ''}" data-drag="pending" data-id="${c.id}" style="${i ? `margin-left:-${overlap}px;` : ''}${cardStyle(c, w)}"></div>`
          )
          .join('')}</div>`
    )
    .join('');
}

function handHTML() {
  const vis = visibleHand();
  const n = vis.length;
  const h = W_HAND * CARD_R;
  return vis
    .map((c, i) => {
      const s = slotOf(i, n);
      const sel = selected.has(c.id);
      let cls = 'handcard c card3d';
      if (sel) cls += ' selected';
      let extra = '';
      if (!G.deal && enterIds.has(c.id)) {
        cls += ' draw-in';
        const from = enterFrom.get(c.id) || DECK;
        const dx = from.x - (s.left + W_HAND / 2);
        const dy = from.y - (s.top + h / 2);
        extra = `--dx:${dx.toFixed(1)}px;--dy:${dy.toFixed(1)}px;animation-delay:${enterDelay.get(c.id) || 0}ms;`;
      }
      return `<div class="${cls}" data-drag="hand" data-id="${c.id}" style="left:${s.left}px;top:${s.top.toFixed(1)}px;--r:${s.rot.toFixed(2)}deg;z-index:${i + 1};${extra}${cardStyle(c, W_HAND)}"></div>`;
    })
    .join('');
}

function pileHTML() {
  const top = G.pile[G.pile.length - 1];
  if (!top && !G.pile.length) return '';
  const hidden = top && G.hidePile === top.id;
  const show = hidden ? G.pile[G.pile.length - 2] : top;
  const h = W_PILE * CARD_R;
  const left = PILE.x - W_PILE / 2;
  const topY = PILE.y - h / 2;
  let out = `<div class="pilebase" style="left:${left}px;top:${(topY + 3).toFixed(1)}px;width:${W_PILE}px;height:${h.toFixed(1)}px"></div>`;
  if (show && !(hidden && !show)) {
    out += `<div class="pilecard c card3d ${!hidden && G.landPile ? 'land' : ''}" style="left:${left}px;top:${topY.toFixed(1)}px;${cardStyle(show, W_PILE)}"></div>`;
  }
  return out;
}

function clockLabel() {
  if (paused) return onlineMode() ? 'Menu open' : 'Paused';
  if (G.phase === 'dealing') return 'Dealing';
  if (G.over || G.showResult || G.jokerPlan) return 'Round over';
  if (G.phase === 'frich') return 'Frich vote';
  return G.turn === 0 ? 'Your turn' : `${escapeHTML(NAMES[G.turn])}'s turn`;
}

function scoresHTML() {
  const rows = NAMES.map(
    (n, i) =>
      `<div class="row ${G.turn === i && !G.over && !G.showResult ? 'active' : ''}"><span>${escapeHTML(n)}</span><span>${G.scores[i]} ${'✕'.repeat(xMarks(G.scores[i]))}</span></div>`
  ).join('');
  return `<div class="scores-paper"><h3>Scores</h3>${rows}</div>`;
}

function counterHTML() {
  const info = previewInfo();
  const need = G.need;
  const groups = info.groups.length ? describeGroups(info.groups) : '';
  let lbl;
  let big;
  let sub;
  let frac = 0;
  let ready = false;
  const farchaReady = !!(
    G.farchaOption &&
    G.farchaOption.seat === 0 &&
    !G.farchaLaid &&
    (!G.drawn || G.farchaOption.viaTake)
  );
  if (farchaReady && !info.count) {
    lbl = 'Farcha <b>ready</b>';
    big = 'Close';
    sub = 'drop any card on the Tapis to lay melds';
    frac = 1;
    ready = true;
  } else if (G.farchaLaid) {
    lbl = 'Farcha <b>laid</b>';
    big = 'Close';
    sub = 'drag your closing card to the thrown pile';
    frac = 1;
    ready = true;
  } else if (G.opened[0]) {
    lbl = 'Man3a <b>done</b>';
    if (info.valid) {
      big = `+${info.value}`;
      sub = info.leavesOne ? `${groups} · drop on Tapis` : 'keep a card in hand';
      frac = 1;
      ready = info.ready;
    } else {
      big = 'Open';
      sub = 'drop melds on the Tapis';
    }
  } else if (!info.count) {
    lbl = 'Man3a <b>71</b>';
    big = `${need}<small>to go</small>`;
    sub = 'needs a pure run (no Joker)';
  } else if (info.valid && info.value >= need) {
    lbl = `Man3a <b>${need}</b>`;
    big = 'Ready';
    sub = info.leavesOne ? `${groups} · ${info.value} pts · drop on Tapis` : 'keep a card in hand';
    frac = 1;
    ready = info.ready;
  } else if (info.valid) {
    lbl = `Man3a <b>${need}</b>`;
    big = `${info.toGo}<small>to go</small>`;
    sub = `${groups} · ${info.value} pts`;
    frac = info.value / need;
  } else if (info.meldValid) {
    const toGo = Math.max(0, need - info.meldValue);
    lbl = `Man3a <b>${need}</b>`;
    big = toGo > 0 ? `${toGo}<small>to go</small>` : 'Run';
    sub = `${groups} · needs a pure run`;
    frac = info.meldValue / need;
  } else {
    lbl = `Man3a <b>${need}</b>`;
    big = `${need}<small>to go</small>`;
    sub = `${info.count} card${info.count === 1 ? '' : 's'} · not a meld`;
  }
  return `<div class="counter ${ready ? 'ready' : ''}">
    <div class="mc-lbl">${lbl}</div>
    <div class="mc-big">${big}</div>
    <div class="mc-bar"><i style="width:${(clamp(frac, 0, 1) * 100).toFixed(0)}%"></i></div>
    <div class="mc-sub" title="${escapeHTML(sub)}">${sub}</div>
  </div>`;
}

function takeButtonHTML() {
  if (!G || !humanTurnReady()) return '';
  const offer = takeOffer();
  if (!offer) return '';
  const farcha = offer.canFarcha;
  return `<button class="takebtn" data-action="take-pile" aria-label="${farcha ? `Take the latest thrown card ${cardName(offer.card)} to declare Farcha` : `Take the latest thrown card ${cardName(offer.card)} to open Man3a`}" title="${farcha ? 'Take the latest thrown card to declare Farcha' : 'Take the latest thrown card to open Man3a'}">
    <span>${farcha ? 'Take to Farcha' : 'Take to open'}</span><b>${cardName(offer.card)}</b>
  </button>`;
}

function stageZoneHTML() {
  if (online.spectator) return '';
  const label = stageLabel();
  const body = pending.length
    ? `<div class="pending-row">${pendingRowHTML()}</div>`
    : trayMeldsHTML();
  return `<div class="zone stage ${pending.length ? 'has-pending' : ''}" data-zone="stage">
    <span class="zone-label" title="${escapeHTML(label)}">${label}</span>
    ${body}
    ${counterHTML()}
  </div>`;
}

function timerHTML() {
  const left = clockLeft();
  const total = G.timerTotal || TURN_SECONDS;
  const frac = Math.max(0, Math.min(1, left / total));
  const hurry = left <= 5 && left > 0 && G.phase === 'play' && !G.over && !G.jokerPlan && !G.showResult && (!paused || onlineMode());
  const label = clockLabel();
  const yours = G.turn === 0 && G.phase === 'play' && !G.over && !paused && !(onlineMode() && online.spectator);
  return `<div class="timer ${hurry ? 'hurry' : ''} ${paused ? 'paused' : ''}" id="clock-panel">
      <svg viewBox="0 0 86 86"><circle class="timer-ring-bg" cx="43" cy="43" r="${RING_R}"/><circle class="timer-ring" id="clock-ring" cx="43" cy="43" r="${RING_R}" stroke-dasharray="${RING_C.toFixed(1)}" stroke-dashoffset="${(RING_C * (1 - frac)).toFixed(1)}"/></svg>
      <span class="timer-num" id="clock-num">${G.phase === 'dealing' && !paused ? '··' : Math.max(0, left)}<small>${G.phase === 'dealing' && !paused ? '' : 's'}</small></span>
    </div>
    <div class="turnpill ${yours ? 'yours' : ''}" id="turn-pill">${label}</div>`;
}

function frichHTML() {
  const wait = online.spectator
    ? '<p>Watching — the seats are voting…</p>'
    : `<div class="row">
        <button class="btn" data-action="frich-yes">Frich</button>
        <button class="btn primary" data-action="frich-no">Play (no)</button>
      </div>`;
  return `<div class="pop">
    <div class="pop-card">
      <h2>Frich?</h2>
      <p>All 4 players see their cards. Vote frich to cancel the deal. One “no” means the round is played.</p>
      <p>Time: <b id="frich-count">${clockLeft()}</b> s · ${onlineMode() ? 'Every human seat votes; the house seats roll when all have voted.' : 'You are El Jarey this deal.'}</p>
      <div class="cards">${G.hands[0]
        .map((c) => `<div class="c card3d" style="${cardStyle(c, 40)}"></div>`)
        .join('')}</div>
      ${wait}
    </div>
  </div>`;
}

function jokerHTML() {
  const plan = G.jokerPlan;
  if (online.spectator || (onlineMode() && G.winner !== 0)) {
    const who = escapeHTML(NAMES[G.winner] || 'The winner');
    return `<div class="pop">
      <div class="pop-card">
        <h2>Farcha! Left Jokers: ${plan.remaining}</h2>
        <p>${who} is choosing what to do with the leftover Jokers…</p>
      </div>
    </div>`;
  }
  const left = G.hands[G.winner].filter((c) => c.j);
  const gifts = Object.entries(plan.gifts)
    .map(([k, n]) => `${k === 'centre' ? 'centre' : escapeHTML(NAMES[+k])} ×${n}`)
    .join(', ');
  return `<div class="pop">
    <div class="pop-card">
      <h2>Farcha! Left Jokers: ${plan.remaining}</h2>
      <div class="cards">${left
        .slice(0, plan.remaining)
        .map((c) => `<div class="c card3d" style="${cardStyle(c, 48)}"></div>`)
        .join('')}</div>
      <p>Give each Joker to one opponent (+100 for them) or put it in the centre (+50 for each opponent).</p>
      <div class="row">
        ${[1, 2, 3].map((i) => `<button class="btn" data-action="joker" data-kind="${i}">${escapeHTML(NAMES[i])} +100</button>`).join('')}
        <button class="btn primary" data-action="joker" data-kind="centre">Centre +50</button>
      </div>
      <p>${gifts ? `Chosen: ${gifts}` : 'No Joker chosen yet.'}</p>
    </div>
  </div>`;
}

function resultHTML() {
  const title = G.matchOver
    ? G.champion === 0 ? 'You win the match!' : `${escapeHTML(NAMES[G.champion])} wins the match!`
    : `${escapeHTML(NAMES[G.winner])} — Farcha!`;
  const rows = NAMES.map((n, i) => {
    const add = G.add[i];
    const marks = '✕'.repeat(xMarks(G.scores[i]));
    return `<div><span>${escapeHTML(n)}${i === G.winner ? ' · Farcha (0)' : G.opened[i] ? ' · Kaf' : ' · did not open (100)'}</span><span>+${add} = <b>${G.scores[i]}</b> ${marks}</span></div>`;
  }).join('');
  let buttons;
  if (onlineMode()) {
    if (online.spectator) {
      buttons = '<button class="btn" data-action="online-leave">Leave table</button>';
    } else if (G.matchOver) {
      buttons = `${online.room?.host ? '<button class="btn primary" data-action="online-rematch">Deal a new match</button>' : '<span class="door-note">Waiting for the host to deal again…</span>'}
        <button class="btn" data-action="online-leave">Leave table</button>`;
    } else {
      buttons = `<button class="btn primary" data-action="next">Next round</button>
        <button class="btn" data-action="online-leave">Leave table</button>`;
    }
  } else {
    buttons = `<button class="btn primary" data-action="${G.matchOver ? 'menu' : 'next'}">${G.matchOver ? 'New match' : 'Next round'}</button>
        ${G.matchOver ? '' : '<button class="btn" data-action="menu">Main menu</button>'}`;
  }
  return `<div class="pop">
    <div class="pop-card">
      <h2>${title}</h2>
      <div class="stats">${rows}</div>
      <p>Target ${G.goal} · Man3a next: ${G.need}</p>
      <div class="row">
        ${buttons}
      </div>
    </div>
  </div>`;
}

function gameHTML() {
  return `<div class="frame-bg" aria-hidden="true"></div>
    ${topFactsHTML()}
    ${chipHTML(1)}${chipHTML(2)}${chipHTML(3)}${youChipHTML()}
    ${reactBarHTML()}
    ${fansHTML()}
    ${feltMeldsHTML()}
    ${timerHTML()}
    ${takeButtonHTML()}
    <div class="zone pile ${G.deuxieme ? 'locked' : ''}" data-zone="pile">
      <span class="zone-label">Thrown · ${G.pile.length}${G.deuxieme ? ' <b class="pile-lock" title="The thrower kept the identical twin: this card cannot be taken">Deuxième</b>' : ''}</span>
    </div>
    ${pileHTML()}
    <div class="statpills">
      <div class="stat">Target<b>${G.goal}</b></div>
      <div class="stat">Stock<b>${stockLeft()}</b></div>
      <div class="stat">Round<b>${G.round}</b></div>
    </div>
    <div class="msgstrip">${escapeHTML(G.msg || '')}</div>
    ${stageZoneHTML()}
    <div class="zone hand" data-zone="hand"></div>
    ${handHTML()}
    <div class="deck-stack ${G.deal && G.deal.done === 0 ? 'shuffling' : ''} ${stockLeft() <= 0 && G.pile.length && !G.deal ? 'refill' : ''}" data-drag="stock" title="${stockLeft() <= 0 && G.pile.length && !G.deal ? 'El carta is empty — drag to shuffle the thrown pile into a new el carta' : 'El carta — drag to your hand'}"></div>
    <div class="decklabel">El Carta<b>${stockLeft() <= 0 && G.pile.length && !G.deal ? `Shuffle pile · ${G.pile.length}` : `${stockLeft()} left`}</b></div>
    ${scoresHTML()}
    ${online.spectator ? `<div class="watchbar">Watching table ${escapeHTML(online.room?.code || '')} · <button class="watch-leave" data-action="online-leave">Leave</button></div>` : ''}
    ${G.phase === 'frich' && G.frich && !online.spectator ? frichHTML() : ''}
    ${G.jokerPlan ? jokerHTML() : ''}
    ${G.showResult ? resultHTML() : ''}
    ${paused ? pauseHTML() : ''}
    ${audioOpen ? audioPanelHTML() : ''}`;
}

// Shared house rules for the main-menu help view and the pause dialog.
const HELP_ROWS = [
  [
    'The deal',
    'El Jarey takes three cards, then deals two at a time: fifteen for El Jarey, fourteen for everyone else. El Jarey throws first, then el carta comes into play. On round one the table votes frich: all four yes cancels the deal, one no plays on.',
  ],
  [
    'Opening (Man3a)',
    'Lay runs and sets worth at least 71, with a pure run — no Joker — among them. Every new Man3a must beat the last one laid by a single point, and you keep at least one card in hand. If the latest thrown card lets you open Man3a right away, take it from the pile instead of drawing.',
  ],
  [
    'Farcha',
    'Lay your melds, then finish on one ordinary card. Leftover Jokers pay your rivals: +100 to one player, or +50 each if they go to the centre. Before drawing, you may take the latest thrown card instead if it completes your Farcha.',
  ],
  [
    'Deuxième',
    'If you throw a card while still holding its identical twin — same rank and suit — call deuxième. That thrown card stays locked: the next player cannot take it for Man3a or Farcha and must draw from el carta instead.',
  ],
  [
    'Kaf and X',
    'The Farcha winner scores 0. Opened hands count their Kaf; an unopened hand counts 100. Lowest score leads, and one X marks each 100 points.',
  ],
  [
    'At the table',
    'Drag el carta into your hand; when it runs out, drag it to shuffle the thrown pile into a new el carta. Drag a run or set onto the Tapis to lay it, and drag a card to the thrown pile to end your turn. Every opened player’s melds sit in front of them — drop a card from your hand onto any meld where it fits. If 45 seconds run out, the table draws for you if needed and throws a random normal card. Esc or Menu pauses; fullscreen and the café radio sit in the top bar.',
  ],
];

function helpListHTML() {
  return `<ul class="help-list">${HELP_ROWS.map(
    ([title, body]) => `<li><h3>${title}</h3><p>${body}</p></li>`
  ).join('')}</ul>`;
}

function menuHomeHTML() {
  const mSnap = music.snapshot();
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <p class="door-ar" lang="ar" dir="rtl">أهلاً وسهلاً</p>
    <h2 id="menu-title">The table is set.</h2>
    <p class="door-lede">Four seats, 108 cards and a lantern-lit room in Sidi Bou Said. Open a private table and send the link to friends, or sit down with the house regulars.</p>
    <div class="door-actions">
      <button class="m-btn brass" data-action="online-create">Open an online table</button>
      <button class="m-btn online" data-action="online-join">Join with a room code</button>
      <button class="m-btn ghost" data-action="menu-target">Play locally vs 3 bots</button>
      <button class="m-btn ghost" data-action="menu-help">How to play</button>
      <button class="m-btn ghost" data-action="audio-panel" aria-haspopup="dialog" aria-expanded="${audioOpen}">${MUSIC_ICON}<span>Music &amp; sound${!mSnap.musicOn && !mSnap.ambienceOn ? ' · off' : ''}</span></button>
      <div class="door-mini">
        <button class="m-btn ghost small" data-action="sound" aria-pressed="${sound.enabled}">${sound.enabled ? SOUND_ON : SOUND_OFF}<span>Sound: ${sound.enabled ? 'on' : 'off'}</span></button>
        <button class="m-btn ghost small fsbtn ${isFullscreen() ? 'is-on' : ''}" data-action="fullscreen" title="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-label="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-pressed="${isFullscreen()}">${FS_ENTER_ICON}${FS_EXIT_ICON}<span class="fs-label">${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}</span></button>
      </div>
    </div>
    <a class="door-link" href="../">Back to Dar Rami</a>
    <p class="door-note">Online 2–4 friends · house bots fill empty seats · Local 1 + 3 bots · no account needed</p>`;
}

function menuTargetHTML() {
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <button class="door-back" data-action="menu-home">Back</button>
    <h2 id="menu-title">Choose the target.</h2>
    <p class="door-lede">Lowest score wins. The match ends when a score reaches the target.</p>
    <div class="targets">${TARGETS.map(
      (v) =>
        `<button class="target-btn" data-action="vote" data-goal="${v}"><span class="tb-cards"></span><b>${v}</b><span class="mode">Play to ${v}</span></button>`
    ).join('')}</div>
    <p class="door-note">Every match is 1 player against Sinek, Am Salah and Khalti Zohra.</p>`;
}

function menuHelpHTML() {
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <button class="door-back" data-action="menu-home">Back</button>
    <h2 id="menu-title">How to play.</h2>
    ${helpListHTML()}`;
}

function menuShell(panelHTML) {
  return `<div class="frame-bg" aria-hidden="true"></div>
    <div class="menu-shade" aria-hidden="true"></div>
    <div class="menu-wrap">
      <div class="menu-left">
        <a class="m-brand" href="../" aria-label="Dar Rami, home">
          <svg aria-hidden="true"><use href="#star8"/></svg>
          <span><b lang="ar" dir="rtl">دار رامي</b><em>Dar Rami</em></span>
        </a>
        <p class="m-kicker"><svg aria-hidden="true"><use href="#star8"/></svg><span lang="ar" dir="rtl">رمضان كريم</span> — Ramadan nights at Dar Rami</p>
        <h1 class="m-title">Pull up<br><span>a chair.</span></h1>
        <p class="m-lede">Tunisian Rami at a Sidi Bou Said table. Share a private room with friends or face the house regulars, one lantern-lit table, no sign-up.</p>
        <ul class="m-facts"><li>4 seats</li><li>108 cards</li><li>45-second turns</li><li>71 to open</li></ul>
        <svg class="m-lantern" aria-hidden="true"><use href="#fanous"/></svg>
        <div class="m-fan" aria-hidden="true">
          <div class="card-face cf-4 m-card" style="--w:84px;--rot:-13deg;--x:-78px;--y:8px;--d:1"></div>
          <div class="card-face cf-5 m-card" style="--w:84px;--rot:-6deg;--x:-40px;--y:-6px;--d:2"></div>
          <div class="card-face cf-6 m-card" style="--w:84px;--rot:0deg;--x:0px;--y:-12px;--d:3"></div>
          <div class="card-face cf-37 m-card" style="--w:84px;--rot:6deg;--x:40px;--y:-6px;--d:4"></div>
          <div class="card-face cf-53 m-card" style="--w:84px;--rot:13deg;--x:78px;--y:8px;--d:5"></div>
        </div>
      </div>
      <div class="menu-right">
        <div class="door-panel" role="region" aria-labelledby="menu-title">${panelHTML}</div>
      </div>
    </div>
    ${audioOpen ? audioPanelHTML() : ''}`;
}

function menuHTML() {
  const view = menuView === 'target' ? menuTargetHTML() : menuView === 'help' ? menuHelpHTML() : menuHomeHTML();
  return menuShell(view);
}

// ---------- Online waiting room / entry panels ----------

function onlineEntryHTML(kind) {
  const isJoin = kind === 'join';
  const params = new URLSearchParams(location.search);
  const code = (online.codeDraft || params.get('room') || '').toUpperCase();
  const name = online.savedName || storedName() || '';
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <button class="door-back" data-action="online-entry-back">Back</button>
    <p class="door-ar" lang="ar" dir="rtl">${isJoin ? 'مرحبا' : 'أهلاً'}</p>
    <h2 id="menu-title">${isJoin ? 'Join a private table.' : 'Open your table.'}</h2>
    <p class="door-lede">${isJoin ? 'Type your name and the four-character code from your invite. You take the next free seat — or watch if the table is already playing.' : 'You get a private four-seat table and a link to share. Friends open the link and sit down — no account, no download.'}</p>
    <div class="online-form" data-online-form="${kind}">
      <label class="online-field"><span>Your name</span><input id="online-name" name="name" type="text" maxlength="18" autocomplete="nickname" placeholder="e.g. Tarek" value="${escapeHTML(name)}"></label>
      ${isJoin ? `<label class="online-field"><span>Room code</span><input id="online-code" name="code" type="text" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" value="${escapeHTML(code)}"></label>` : ''}
      ${online.error ? `<p class="online-error" role="alert">${escapeHTML(online.error)}</p>` : ''}
      <button class="m-btn brass" type="button" data-action="online-connect">${isJoin ? 'Take a seat' : 'Create the table'}</button>
    </div>
    <p class="door-note">${isJoin ? 'Up to 4 players · empty seats become house bots when the host starts.' : '2–4 friends share the link; empty seats are filled by house bots when you start.'}</p>`;
}

function onlineConnectingHTML() {
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <p class="door-ar" lang="ar" dir="rtl">لحظة</p>
    <h2 id="menu-title">Opening the table…</h2>
    <p class="door-lede">Connecting to the Dar Rami table server.</p>
    <div class="online-spinner" aria-hidden="true"></div>
    <p class="door-note">Private table · link-based · no account needed</p>`;
}

function waitingPanelHTML() {
  const r = online.room;
  if (!r) return onlineConnectingHTML();
  const code = r.code || '';
  const link = roomLink(code);
  const isHost = !!r.host && !online.spectator;
  const seats = Array.isArray(r.seats) ? r.seats : [];
  const rows = seats
    .map((s, i) => {
      if (!s) {
        return `<li class="seat-row open"><span class="seat-num">${i + 1}</span><span class="seat-avatar">+</span><span class="seat-name">Open seat</span><span class="seat-tag">Bot if empty</span></li>`;
      }
      const nm = String(s.name || 'Guest');
      const you = !online.spectator && s.seat === online.seat && !s.isBot;
      const tags = [];
      if (s.isHost) tags.push('<span class="seat-tag host">Host</span>');
      else if (s.isBot) tags.push('<span class="seat-tag">House bot</span>');
      else if (s.connected === false) tags.push('<span class="seat-tag away">Away</span>');
      return `<li class="seat-row ${s.isBot ? 'bot' : ''}"><span class="seat-num">${i + 1}</span><span class="seat-avatar">${escapeHTML((nm.trim()[0] || '?').toUpperCase())}</span><span class="seat-name">${escapeHTML(nm)}${you ? ' <em>(you)</em>' : ''}</span>${tags.join('')}</li>`;
    })
    .join('');
  const goals = TARGETS.map(
    (v) =>
      `<button class="goal-chip ${r.goal === v ? 'is-on' : ''}" data-action="online-goal" data-goal="${v}" ${isHost ? '' : 'disabled'} aria-pressed="${r.goal === v}">${v}</button>`
  ).join('');
  const humans = seats.filter((s) => s && !s.isBot).length;
  let actions = '';
  if (online.spectator) {
    actions = `<p class="door-note">The table is full — you are watching as a guest. The host starts when everyone is ready.</p>`;
  } else if (isHost) {
    actions = `<div class="goal-row"><span class="goal-label">Target</span><div class="goal-chips">${goals}</div></div>
      <button class="m-btn brass" data-action="online-start">Start the match</button>
      <p class="door-note">${humans >= 4 ? 'Four seats full — every seat plays.' : 'Empty seats are taken by the house bots (Sinek, Am Salah, Khalti Zohra) when you start.'}</p>`;
  } else {
    actions = `<p class="door-note">You are seated. Waiting for the host to start the match — target ${r.goal}.</p>`;
  }
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <p class="door-ar" lang="ar" dir="rtl">${online.spectator ? 'مشاهدة' : 'أهلاً وسهلاً'}</p>
    <h2 id="menu-title">${online.spectator ? 'Watching the table.' : 'The table is filling.'}</h2>
    <div class="room-share">
      <div class="room-code"><span>Room</span><b>${escapeHTML(code)}</b></div>
      <div class="room-link"><input id="room-link" type="text" readonly value="${escapeHTML(link)}" aria-label="Invite link" onclick="this.select()"><button class="btn" type="button" data-action="online-copy">${online.copied ? 'Copied!' : 'Copy link'}</button></div>
    </div>
    <ul class="seat-list">${rows}</ul>
    ${actions}
    ${online.error ? `<p class="online-error" role="alert">${escapeHTML(online.error)}</p>` : ''}
    <div class="waiting-actions">
      <button class="m-btn ghost small" data-action="online-leave">Leave table</button>
      <button class="m-btn ghost small" data-action="audio-panel" aria-haspopup="dialog" aria-expanded="${audioOpen}">${MUSIC_ICON}<span>Music &amp; sound</span></button>
      <button class="m-btn ghost small fsbtn ${isFullscreen() ? 'is-on' : ''}" data-action="fullscreen" title="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-label="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-pressed="${isFullscreen()}">${FS_ENTER_ICON}${FS_EXIT_ICON}<span class="fs-label">${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}</span></button>
    </div>`;
}

function onlinePanelHTML() {
  if (online.status === 'connecting') return onlineConnectingHTML();
  if (online.room) {
    if (!online.room.started || online.spectator) return waitingPanelHTML();
    return onlineConnectingHTML();
  }
  if (online.view === 'create' || online.view === 'join') return onlineEntryHTML(online.view);
  return menuHomeHTML();
}

function isOnlineScreen() {
  return !!(online.room || online.view === 'create' || online.view === 'join' || online.status === 'connecting');
}

function pauseHTML() {
  if (pauseHelp) {
    return `<div class="pause" role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <div class="pause-card is-help">
        <svg class="pause-star" aria-hidden="true"><use href="#star8"/></svg>
        <p class="pause-kicker">House rules</p>
        <h2 id="pause-title">How to play</h2>
        ${helpListHTML()}
        <button class="btn primary" data-action="pause-back">Back to pause</button>
      </div>
    </div>`;
  }
  return `<div class="pause" role="dialog" aria-modal="true" aria-labelledby="pause-title">
    <div class="pause-card">
      <svg class="pause-star" aria-hidden="true"><use href="#star8"/></svg>
      <p class="pause-kicker">${onlineMode() ? 'Table menu' : 'Table paused'}</p>
      <h2 id="pause-title">${onlineMode() ? 'Need a moment?' : 'Take a breath.'}</h2>
      <p class="pause-lede">${onlineMode() ? 'The online table clock keeps running while this menu is open. Jump back in whenever you are ready.' : 'The clock is stopped. Sinek, Am Salah and Khalti Zohra will wait.'}</p>
      <div class="pause-actions">
        <button class="btn primary" data-action="resume">Resume</button>
        <button class="btn" data-action="pause-help">How to play</button>
        <button class="btn" data-action="audio-panel" aria-haspopup="dialog" aria-expanded="${audioOpen}">${MUSIC_ICON}<span>Music &amp; sound</span></button>
        <button class="btn" data-action="sound" aria-pressed="${sound.enabled}">${sound.enabled ? SOUND_ON : SOUND_OFF}<span>Sound: ${sound.enabled ? 'on' : 'off'}</span></button>
        <button class="btn fsbtn ${isFullscreen() ? 'is-on' : ''}" data-action="fullscreen" title="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-label="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-pressed="${isFullscreen()}">${FS_ENTER_ICON}${FS_EXIT_ICON}<span class="fs-label">${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}</span></button>
        ${onlineMode() ? '<button class="btn" data-action="online-leave">Leave table</button>' : '<button class="btn" data-action="menu">Main menu</button>'}
      </div>
      <p class="pause-hint">Esc to resume</p>
    </div>
  </div>`;
}

function audioStatus(snap) {
  if (snap.apiStatus === 'unavailable') return snap.failure || 'YouTube is unavailable';
  if (snap.apiStatus === 'loading') return 'Connecting to YouTube…';
  if (snap.apiStatus === 'ready') {
    if (!snap.musicOn && !snap.ambienceOn) return 'Both channels are off';
    if (snap.musicReady && snap.musicState === 1) return 'Playing on the café speaker';
    if (snap.musicReady) return 'Ready — turn music on to play';
    return 'Warming up the speaker…';
  }
  return 'Tap to start the café radio';
}

function audioPanelHTML() {
  const s = music.snapshot();
  const status = audioStatus(s);
  return `<div class="audio-scrim" data-action="audio-close"></div>
  <div class="audio-panel ${s.apiStatus === 'unavailable' ? 'is-unavailable' : ''}" role="dialog" aria-modal="true" aria-labelledby="audio-title">
    <button class="audio-close" data-action="audio-close" aria-label="Close music and sound">×</button>
    <p class="audio-kicker">${MUSIC_ICON}<span>House radio</span></p>
    <h2 id="audio-title">Music &amp; sound</h2>
    <div class="audio-now">
      <span class="audio-dot ${s.apiStatus === 'unavailable' ? 'bad' : s.musicState === 1 ? 'live' : ''}" id="audio-dot" aria-hidden="true"></span>
      <div class="audio-now-txt">
        <b id="audio-track">${escapeHTML(s.title || 'Ramadan nights playlist')}</b>
        <span id="audio-status">${escapeHTML(status)}</span>
      </div>
      <button class="audio-skip" data-action="music-skip" ${s.canSkip ? '' : 'disabled'} title="Vote to skip this song and move to the next track">Skip vote</button>
    </div>
    <div class="audio-row">
      <div class="audio-row-head">
        <span>Music · Ramadan nights playlist</span>
        <button class="audio-switch ${s.musicOn ? 'on' : ''}" data-action="music-toggle" aria-pressed="${s.musicOn}" aria-label="Music ${s.musicOn ? 'on' : 'off'}"><i></i><span>${s.musicOn ? 'On' : 'Off'}</span></button>
      </div>
      <div class="audio-vol"><span>Table volume</span><b id="audio-music-vol">${s.musicVol}%</b></div>
      <input class="audio-range" type="range" min="0" max="100" step="1" value="${s.musicVol}" data-audio-vol="music" aria-label="Music volume">
    </div>
    <div class="audio-row">
      <div class="audio-row-head">
        <span>Café ambience</span>
        <button class="audio-switch ${s.ambienceOn ? 'on' : ''}" data-action="ambience-toggle" aria-pressed="${s.ambienceOn}" aria-label="Café ambience ${s.ambienceOn ? 'on' : 'off'}"><i></i><span>${s.ambienceOn ? 'On' : 'Off'}</span></button>
      </div>
      <div class="audio-vol"><span>Room level</span><b id="audio-ambience-vol">${s.ambienceVol}%</b></div>
      <input class="audio-range" type="range" min="0" max="100" step="1" value="${s.ambienceVol}" data-audio-vol="ambience" aria-label="Café ambience volume">
    </div>
    <div class="audio-foot">
      <button class="audio-sfx ${sound.enabled ? 'on' : ''}" data-action="sound" aria-pressed="${sound.enabled}">Sound effects: ${sound.enabled ? 'on' : 'off'}</button>
      <button class="audio-retry" data-action="music-retry" ${s.apiStatus === 'unavailable' ? '' : 'hidden'}>Try YouTube again</button>
      <span>Mute is for this device only. Volume is the shared table level, kept low under the cards.</span>
    </div>
  </div>`;
}

function syncAudioUI() {
  const snap = music.snapshot();
  const off = !snap.musicOn && !snap.ambienceOn;
  for (const btn of document.querySelectorAll('.musicbtn')) {
    btn.classList.toggle('is-off', off);
    btn.title = off ? 'Music and ambience are off' : 'Music & sound';
  }
  const panel = stage.querySelector('.audio-panel');
  if (!panel) return;
  panel.classList.toggle('is-unavailable', snap.apiStatus === 'unavailable');
  const track = panel.querySelector('#audio-track');
  if (track) track.textContent = snap.title || 'Ramadan nights playlist';
  const status = panel.querySelector('#audio-status');
  if (status) status.textContent = audioStatus(snap);
  const dot = panel.querySelector('#audio-dot');
  if (dot) {
    dot.classList.toggle('bad', snap.apiStatus === 'unavailable');
    dot.classList.toggle('live', snap.apiStatus !== 'unavailable' && snap.musicState === 1);
  }
  const skip = panel.querySelector('[data-action="music-skip"]');
  if (skip) skip.disabled = !snap.canSkip;
  const pairs = [
    ['music-toggle', snap.musicOn],
    ['ambience-toggle', snap.ambienceOn],
  ];
  for (const [action, on] of pairs) {
    const btn = panel.querySelector(`[data-action="${action}"]`);
    if (!btn) continue;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', `${action === 'music-toggle' ? 'Music' : 'Café ambience'} ${on ? 'on' : 'off'}`);
    const label = btn.querySelector('span');
    if (label) label.textContent = on ? 'On' : 'Off';
  }
  const ranges = [
    ['music', snap.musicVol, '#audio-music-vol'],
    ['ambience', snap.ambienceVol, '#audio-ambience-vol'],
  ];
  for (const [kind, val, labelSel] of ranges) {
    const input = panel.querySelector(`[data-audio-vol="${kind}"]`);
    if (input && document.activeElement !== input) input.value = String(val);
    const label = panel.querySelector(labelSel);
    if (label) label.textContent = `${val}%`;
  }
  const retry = panel.querySelector('[data-action="music-retry"]');
  if (retry) retry.hidden = snap.apiStatus !== 'unavailable';
}

function openAudioPanel() {
  if (audioOpen) return;
  audioResumeOnClose = false;
  if (G && !paused && !G.showResult && !G.jokerPlan) {
    audioResumeOnClose = true;
    pauseGame();
  }
  audioOpen = true;
  focusAfterRenderSelector = '.audio-close';
  render();
  syncAudioUI();
}

function closeAudioPanel() {
  if (!audioOpen) return;
  audioOpen = false;
  const shouldResume = audioResumeOnClose;
  audioResumeOnClose = false;
  if (shouldResume && G && paused) {
    resumeGame();
    return;
  }
  focusAfterRenderSelector = paused
    ? '.pause-card [data-action="resume"]'
    : G
      ? '.topfacts [data-action="audio-panel"]'
      : '.door-panel [data-action="audio-panel"]';
  render();
}

function pauseGame() {
  if (!G || paused || G.showResult || G.jokerPlan) return;
  paused = true;
  pauseHelp = false;
  if (!onlineMode()) {
    pauseRemainMs = Math.max(0, G.deadline - Date.now());
    holdLater();
  }
  cancelDrag();
  focusAfterRenderSelector = '.pause-card [data-action="resume"]';
  render();
}

function resumeGame() {
  if (!G || !paused) return;
  paused = false;
  pauseHelp = false;
  if (!onlineMode()) {
    G.deadline = Date.now() + pauseRemainMs;
    resumeLater();
  }
  lastTickSec = null;
  focusAfterRenderSelector = '[data-action="pause"]';
  render();
  paintClock(clockLeft());
}

function goMenu() {
  if (onlineMode() || online.room) {
    leaveOnline(true);
    return;
  }
  seq++;
  cancelLater(dealTimerId);
  dealTimerId = null;
  cancelAllLater();
  paused = false;
  pauseHelp = false;
  pauseRemainMs = 0;
  audioOpen = false;
  audioResumeOnClose = false;
  lastTickSec = null;
  menuView = 'home';
  G = null;
  pending = [];
  selected.clear();
  seenMelds = new Set();
  pendingFrom = new Map();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
  clearFlyCards();
  if (fxLayer) fxLayer.innerHTML = '';
  if (drag) {
    drag = null;
    ghostEl.innerHTML = '';
  }
  focusAfterRenderSelector = '.door-panel [data-action="menu-target"]';
  render();
}

// ---------- Online table (Rust + WebSocket) ----------

function storedName() {
  try {
    return localStorage.getItem('rami:name') || '';
  } catch {
    return '';
  }
}
function saveName(n) {
  try {
    if (n) localStorage.setItem('rami:name', n);
  } catch {}
}
function storedToken(code) {
  try {
    return sessionStorage.getItem('rami:token:' + code) || '';
  } catch {
    return '';
  }
}
function saveToken(code, token) {
  try {
    if (token) sessionStorage.setItem('rami:token:' + code, token);
    else sessionStorage.removeItem('rami:token:' + code);
  } catch {}
}

function roomLink(code) {
  try {
    const u = new URL(location.href);
    u.search = `?room=${encodeURIComponent(code)}`;
    u.hash = '';
    return u.toString();
  } catch {
    return `?room=${encodeURIComponent(code)}`;
  }
}

function ensureUrlRoom(code) {
  if (!code || online.urlCode === code) return;
  online.urlCode = code;
  try {
    const u = new URL(location.href);
    if (u.searchParams.get('room') !== code) {
      u.search = `?room=${encodeURIComponent(code)}`;
      history.replaceState(null, '', u.toString());
    }
  } catch {}
}

// WebSocket endpoint for online rooms. By default the Rust server that serves
// this page also answers /ws. On static hosting (GitHub Pages) set wsUrl in
// app/config.js to the deployed Rust server, e.g. "wss://dar-rami.onrender.com".
function configuredWsUrl() {
  return String((window.RAMI_CONFIG && window.RAMI_CONFIG.wsUrl) || '').trim();
}

function wsEndpoint() {
  let raw = configuredWsUrl();
  if (!raw) {
    const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    return `${proto}${location.host}/ws`;
  }
  raw = raw.replace(/\/+$/, '');
  if (/^https?:\/\//i.test(raw)) raw = raw.replace(/^http/i, location.protocol === 'https:' ? 'wss' : 'ws');
  else if (!/^wss?:\/\//i.test(raw)) raw = (location.protocol === 'https:' ? 'wss://' : 'ws://') + raw;
  if (!/\/ws$/i.test(raw)) raw += '/ws';
  return raw;
}

function isStaticPagesHost() {
  return location.protocol === 'file:' || /\.(github\.io|pages\.dev|netlify\.app|vercel\.app)$/i.test(location.hostname);
}

function onlineConnect(opts) {
  const mode = opts.mode === 'join' ? 'join' : 'create';
  const name = String(opts.name || '').trim().slice(0, 18) || storedName() || 'Guest';
  const code = String(opts.code || '').trim().toUpperCase();
  if (mode === 'join' && !code) {
    online.error = 'Enter the room code from your invite link.';
    online.view = 'join';
    render();
    return;
  }
  if (!configuredWsUrl() && isStaticPagesHost()) {
    online.status = 'idle';
    online.view = mode === 'join' ? 'join' : 'create';
    online.codeDraft = code;
    online.error = 'Online rooms need the table server address. Add wsUrl in app/config.js (see README). Solo play works on this page.';
    render();
    return;
  }
  saveName(name);
  online.savedName = name;
  online.codeDraft = code;
  online.error = '';
  online.copied = false;
  online.left = false;
  online.busy = false;
  online.spectator = false;
  online.view = null;
  online.status = 'connecting';
  online.reconnectTries = 0;
  if (!online.room) online.names = [...DEFAULT_NAMES];
  const token = opts.token || (code ? storedToken(code) : '') || '';
  online.pendingJoin = { mode, name, code, token };
  let ws;
  try {
    ws = new WebSocket(wsEndpoint());
  } catch {
    online.status = 'idle';
    online.view = mode === 'join' ? 'join' : 'create';
    online.error = 'Could not open a connection to the table server.';
    render();
    return;
  }
  online.ws = ws;
  render();
  ws.addEventListener('open', () => {
    if (online.ws !== ws) return;
    online.status = 'open';
    online.reconnectTries = 0;
    clearInterval(online.pingTimer);
    online.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }));
    }, 20000);
    const pj = online.pendingJoin;
    if (!pj) return;
    if (pj.mode === 'create') {
      ws.send(JSON.stringify({ type: 'create', name: pj.name, goal: online.room?.goal || TARGETS[0] }));
    } else {
      ws.send(JSON.stringify({ type: 'join', room: pj.code, name: pj.name, token: pj.token || '' }));
    }
  });
  ws.addEventListener('message', (ev) => {
    if (online.ws !== ws) return;
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    handleOnlineMessage(msg);
  });
  ws.addEventListener('close', () => {
    if (online.ws !== ws) return;
    clearInterval(online.pingTimer);
    online.ws = null;
    if (online.left) return;
    if (!online.room) {
      online.status = 'idle';
      online.view = online.pendingJoin?.mode === 'join' ? 'join' : 'create';
      online.error = online.error || 'The online table server is not reachable. Check wsUrl in app/config.js or start the Rust server (see README).';
      render();
      return;
    }
    // Lost the socket mid-session: try to take our seat back with our token.
    online.status = 'connecting';
    scheduleReconnect();
    render();
  });
}

function scheduleReconnect() {
  clearTimeout(online.reconnectTimer);
  online.reconnectTries++;
  if (online.reconnectTries > 12) {
    online.status = 'closed';
    online.error = 'Connection lost. Reopen the room link to sit back down.';
    render();
    return;
  }
  online.reconnectTimer = setTimeout(() => {
    if (online.left || !online.room) return;
    const code = online.room.code;
    onlineConnect({
      mode: 'join',
      name: online.savedName || storedName() || 'Guest',
      code,
      token: online.token || storedToken(code),
    });
  }, Math.min(4000, 600 * online.reconnectTries));
}

function leaveOnline(removeToken = true) {
  online.left = true;
  clearTimeout(online.reconnectTimer);
  clearInterval(online.pingTimer);
  const ws = online.ws;
  const code = online.room?.code;
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: 'leave' }));
    } catch {}
  }
  online.ws = null;
  try {
    ws?.close();
  } catch {}
  if (removeToken && code) saveToken(code, '');
  try {
    const u = new URL(location.href);
    if (u.search) {
      u.search = '';
      history.replaceState(null, '', u.pathname + u.hash);
    }
  } catch {}
  online = { ...ONLINE_DEFAULT, savedName: storedName() };
  resetNames();
  seq++;
  cancelLater(dealTimerId);
  dealTimerId = null;
  cancelAllLater();
  paused = false;
  pauseHelp = false;
  pauseRemainMs = 0;
  audioOpen = false;
  audioResumeOnClose = false;
  lastTickSec = null;
  menuView = 'home';
  G = null;
  pending = [];
  selected.clear();
  seenMelds = new Set();
  pendingFrom = new Map();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
  clearFlyCards();
  if (fxLayer) fxLayer.innerHTML = '';
  cancelDrag();
  render();
}

function sendAction(action, fields = {}) {
  if (online.spectator) return false;
  if (!online.ws || online.ws.readyState !== WebSocket.OPEN) {
    if (G) {
      G.msg = 'Connection lost — reconnecting…';
      render();
    }
    return false;
  }
  if (online.busy && action !== 'reaction') return false;
  if (action !== 'reaction') online.busy = true;
  try {
    online.ws.send(JSON.stringify({ type: 'action', action, ...fields }));
  } catch {
    online.busy = false;
    return false;
  }
  return true;
}

function onlineStart(goal) {
  if (!online.ws || online.ws.readyState !== WebSocket.OPEN) return;
  online.ws.send(JSON.stringify({ type: 'start', goal: goal || online.room?.goal || TARGETS[0] }));
}

function onlineSetGoal(goal) {
  if (!online.ws || online.ws.readyState !== WebSocket.OPEN || !online.room?.host) return;
  online.room.goal = goal;
  online.ws.send(JSON.stringify({ type: 'setGoal', goal }));
  render();
}

function copyText(text, done) {
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      done();
    } catch {
      done();
    }
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(fallback);
  else fallback();
}

function handleOnlineMessage(msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'lobby') return handleOnlineLobby(msg);
  if (msg.type === 'state') return handleOnlineState(msg);
  if (msg.type === 'spectator') return handleOnlineSpectator(msg);
  if (msg.type === 'reaction') {
    if (online.room && G) react(msg.seat, msg.idx);
    return;
  }
  if (msg.type === 'error') {
    online.busy = false;
    sound.error();
    if (!online.room) {
      online.error = msg.message || 'Could not join that table.';
      online.status = 'idle';
      const ws = online.ws;
      online.ws = null;
      try {
        ws?.close();
      } catch {}
      online.view = online.pendingJoin?.mode === 'join' ? 'join' : 'create';
      render();
      return;
    }
    if (G) {
      G.msg = msg.message || 'That move is not allowed.';
      render();
    } else {
      online.error = msg.message || 'Something went wrong.';
      render();
    }
  }
}

function handleOnlineLobby(msg) {
  const r = msg.room;
  if (!r) return;
  online.room = r;
  online.seat = r.seat;
  online.status = 'open';
  online.error = '';
  online.busy = false;
  online.spectator = r.spectator === true || r.seat === -1;
  if (r.token) {
    online.token = r.token;
    saveToken(r.code, r.token);
  }
  ensureUrlRoom(r.code);
  if (!r.started) {
    if (G) {
      G = null;
      pending = [];
      selected.clear();
    }
    online.view = online.spectator ? 'watch' : 'lobby';
    render();
    return;
  }
  // Started: the state message follows immediately (reconnect path).
  online.view = 'game';
}

function handleOnlineState(msg) {
  const r = msg.room;
  if (!r) return;
  online.room = r;
  online.seat = r.seat;
  online.status = 'open';
  online.error = '';
  online.busy = false;
  online.spectator = false;
  if (r.token) {
    online.token = r.token;
    saveToken(r.code, r.token);
  }
  online.view = 'game';
  ensureUrlRoom(r.code);
  applyNames(msg.names);
  online.names = NAMES.slice();
  adoptOnlineState(msg);
}

function handleOnlineSpectator(msg) {
  const r = msg.room;
  if (!r) return;
  online.room = r;
  online.seat = -1;
  online.status = 'open';
  online.error = '';
  online.busy = false;
  online.spectator = true;
  online.token = null;
  ensureUrlRoom(r.code);
  if (!r.started || !msg.state) {
    online.view = 'watch';
    if (G) G = null;
    render();
    return;
  }
  online.view = 'game';
  applyNames(msg.names);
  online.names = NAMES.slice();
  adoptOnlineState(msg);
}

// Adopt a server-authoritative table state (already rotated so our seat is 0)
// and replay the sounds / flights that match the server's event.
function adoptOnlineState(msg) {
  const s = msg.state;
  const rawEv = msg.event || null;
  const prev = G;
  // Broadcasts triggered by joins/leaves resend the last state; remember the
  // fingerprint so we still adopt it without replaying sounds and flights.
  const fingerprint = JSON.stringify(s) + '|' + JSON.stringify(rawEv);
  const duplicate = fingerprint === online.lastStateKey;
  online.lastStateKey = fingerprint;
  const ev = duplicate ? null : rawEv;
  const serverMsg = typeof s.msg === 'string' ? s.msg : '';
  const oldHandIds = new Set(prev ? prev.hands[0].map((c) => c.id) : []);

  const nowServer = typeof msg.now === 'number' ? msg.now : Date.now();
  online.clockOffset = nowServer - Date.now();
  const serverDeadline = typeof s.deadline === 'number' ? s.deadline : 0;
  const serverTimerTotal = s.timerTotal || TURN_SECONDS;
  // Keep the server's deadline/timer across uiDefaults (which holds local defaults).
  Object.assign(s, uiDefaults(), { flash: '', hidePile: null, landPile: false, timeoutBusy: false });
  s.deadline = serverDeadline ? serverDeadline - online.clockOffset : 0;
  s.timerTotal = serverTimerTotal;
  s.deal = null;
  s.shown = [0, 0, 0, 0];
  s.showResult = s.phase === 'roundOver' && !s.jokerPlan;
  s.msg = serverMsg;

  // Keep our own hand order where the same cards remain; new cards go on the end.
  if (prev && prev.hands && prev.hands[0] && prev.round === s.round && prev.phase !== 'roundOver') {
    const byId = new Map(s.hands[0].map((c) => [c.id, c]));
    const ordered = [];
    for (const c of prev.hands[0]) {
      const f = byId.get(c.id);
      if (f) {
        ordered.push(f);
        byId.delete(c.id);
      }
    }
    for (const c of s.hands[0]) {
      if (byId.has(c.id)) {
        ordered.push(c);
        byId.delete(c.id);
      }
    }
    s.hands[0] = ordered;
  }

  const actor = ev && typeof ev.seat === 'number' ? ev.seat : -1;
  const kind = ev ? ev.kind : '';
  const roundReset = !prev || prev.round !== s.round || (prev.phase === 'roundOver' && s.phase !== 'roundOver');
  const freshDeal =
    roundReset ||
    kind === 'start' ||
    kind === 'nextRound' ||
    kind === 'newMatch' ||
    (kind === 'frich' && ev && ev.cancelled);
  if (freshDeal || (prev && prev.phase === 'roundOver' && s.phase !== 'roundOver')) seenMelds = new Set();
  const turnChanged = !prev || prev.turn !== s.turn || prev.phase !== s.phase || freshDeal;
  if (turnChanged) {
    pending = [];
    selected.clear();
    if (drag) cancelDrag();
  }

  if (ev && (kind === 'draw' || kind === 'take')) {
    pending = [];
    selected.clear();
    if (drag) cancelDrag();
  }

  let flyingFrom = null;
  let hidePileId = null;
  if (ev && ((kind === 'throw' && ev.card) || (kind === 'timeout' && ev.card))) {
    flyingFrom = actor === 0 && prev ? cardSource(ev.card.id, prev) : seatPos(actor);
    hidePileId = ev.card.id;
  }

  const entering = [];
  if (!freshDeal && prev) {
    if (kind === 'draw' && actor === 0 && ev.card) entering.push({ card: ev.card, from: ev.reshuffled ? PILE : DECK });
    if (kind === 'take' && actor === 0 && ev.card) entering.push({ card: ev.card, from: { x: PILE.x, y: PILE.y } });
    if (kind === 'timeout' && actor === 0) {
      for (const c of s.hands[0]) if (!oldHandIds.has(c.id)) entering.push({ card: c, from: DECK });
    }
  }
  if (freshDeal) {
    s.hands[0].sort((a, b) => (a.j || 0) - (b.j || 0) || a.s - b.s || a.r - b.r);
    enterIds = new Set();
    enterDelay = new Map();
    enterFrom = new Map();
    s.hands[0].forEach((c, i) => {
      enterIds.add(c.id);
      enterDelay.set(c.id, i * 26);
    });
    pending = [];
    selected.clear();
  } else if (entering.length) {
    enterIds = new Set();
    enterDelay = new Map();
    enterFrom = new Map();
    for (const e of entering) {
      enterIds.add(e.card.id);
      enterDelay.set(e.card.id, 0);
      enterFrom.set(e.card.id, e.from);
    }
  }

  const delayResult = !!(ev && (kind === 'throw' || kind === 'timeout') && ev.closed && s.phase === 'roundOver' && !s.jokerPlan);
  if (delayResult) s.showResult = false;

  if (hidePileId && s.pile.length && s.pile[s.pile.length - 1].id === hidePileId) s.hidePile = hidePileId;
  else hidePileId = null;

  G = s;
  const handIds = new Set(G.hands[0].map((c) => c.id));
  pending = pending.filter((id) => handIds.has(id));
  for (const id of [...selected]) if (!handIds.has(id)) selected.delete(id);

  if (ev) {
    if (kind === 'draw') {
      if (actor !== 0 && actor >= 0) animBotDraw(actor);
      else {
        if (ev.reshuffled) sound.shuffle();
        sound.draw(0.2);
      }
    } else if (kind === 'take') {
      if (actor !== 0 && actor >= 0) animBotTake(actor, ev.card);
      else sound.take();
    } else if ((kind === 'throw' || kind === 'timeout') && ev.card) {
      if (flyingFrom) animThrow(actor, ev.card, flyingFrom);
      else sound.play(panFor(actor >= 0 ? actor : 0));
    } else if (kind === 'stage') {
      if (ev.action === 'farcha') sound.farcha();
      else if (ev.action === 'man3a') sound.man3a();
      else sound.meld();
    } else if (kind === 'farcha') {
      sound.farcha();
    } else if (kind === 'add') {
      sound.meld();
    } else if (kind === 'gift' || kind === 'giftTimeout') {
      sound.joker();
    } else if (kind === 'frich' && ev.cancelled) {
      sound.shuffle();
    } else if (kind === 'start' || kind === 'nextRound' || kind === 'newMatch') {
      sound.shuffle();
    } else if (kind === 'pass') {
      sound.deselect();
    }
  }
  if (prev && turnChanged && G.phase === 'play' && !G.over) {
    if (G.turn === 0) sound.turn();
    else if (actor !== 0) sound.botTurn(panFor(G.turn));
  }
  if (prev && G.phase === 'roundOver' && prev.phase !== 'roundOver') {
    if (!delayResult) sound.farcha();
    if (G.matchOver && G.champion !== 0) sound.lose();
  }
  if (!duplicate && G.jokerPlan && G.winner === 0 && (!prev || !prev.jokerPlan)) sound.joker();

  lastTickSec = null;
  render();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();

  if (delayResult) {
    setTimeout(() => {
      if (G === s && s.phase === 'roundOver') {
        s.showResult = true;
        render();
      }
    }, 430);
  }
  if (hidePileId) {
    setTimeout(() => {
      if (G === s && s.hidePile === hidePileId) {
        s.hidePile = null;
        s.landPile = true;
        render();
      }
    }, 370);
  }
  paintClock(clockLeft());
}

function initOnlineFromUrl() {
  online.savedName = storedName();
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch {
    return;
  }
  if (params.get('new') === '1') {
    online.view = 'create';
    online.status = 'idle';
    return;
  }
  const code = (params.get('room') || '').trim().toUpperCase();
  if (!code) return;
  online.codeDraft = code;
  const token = storedToken(code);
  if (token) {
    onlineConnect({ mode: 'join', name: storedName() || 'Guest', code, token });
  } else {
    online.view = 'join';
    online.status = 'idle';
  }
}

function captureHandState() {
  const prev = new Map();
  if (!G || !stage) return prev;
  for (const el of stage.querySelectorAll('.handcard[data-id]')) {
    const id = +el.dataset.id;
    const left = parseFloat(el.style.left);
    const top = parseFloat(el.style.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) continue;
    prev.set(id, {
      left,
      top,
      rot: parseFloat(el.style.getPropertyValue('--r')) || 0,
      selected: el.classList.contains('selected'),
    });
  }
  return prev;
}

// FLIP the hand: cards that stay animate from their old slot/selection to the
// new one, so drawing, staging, returning and selecting never snap.
function animateHandDiff(prev) {
  if (!G || reduceMotion() || !prev.size) return;
  for (const el of stage.querySelectorAll('.handcard[data-id]')) {
    const id = +el.dataset.id;
    if (enterIds.has(id)) continue;
    const p = prev.get(id);
    if (!p) continue;
    const left = parseFloat(el.style.left);
    const top = parseFloat(el.style.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) continue;
    const rot = parseFloat(el.style.getPropertyValue('--r')) || 0;
    const sel = el.classList.contains('selected');
    const dx = p.left - left;
    const dy = p.top - top;
    if (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25 && p.rot === rot && p.selected === sel) continue;
    const fromRot = p.selected ? p.rot * 0.3 : p.rot;
    const toRot = sel ? rot * 0.3 : rot;
    const fromY = p.selected ? -28 : 0;
    const toY = sel ? -28 : 0;
    try {
      el.animate(
        [
          { transform: `translate(${dx.toFixed(2)}px, ${(dy + fromY).toFixed(2)}px) rotate(${fromRot.toFixed(2)}deg)` },
          { transform: `translate(0px, ${toY}px) rotate(${toRot.toFixed(2)}deg)` },
        ],
        { duration: p.selected !== sel ? 180 : 210, easing: 'cubic-bezier(.2,.75,.3,1)' }
      );
    } catch {}
  }
}

function capturePendingState() {
  const prev = new Map();
  if (!G || !stage) return prev;
  for (const el of stage.querySelectorAll('.pending-row .c[data-id]')) {
    const id = +el.dataset.id;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    prev.set(id, toFrame(r.left + r.width / 2, r.top + r.height / 2));
  }
  return prev;
}

function animatePendingIn() {
  if (!pendingFrom.size) return;
  if (!reduceMotion() && G) {
    for (const el of stage.querySelectorAll('.pending-row .c.stage-in[data-id]')) {
      const from = pendingFrom.get(+el.dataset.id);
      if (!from) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cur = toFrame(r.left + r.width / 2, r.top + r.height / 2);
      const dx = from.x - cur.x;
      const dy = from.y - cur.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      try {
        el.animate(
          [
            { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(.86) rotate(-4deg)`, opacity: 0.35 },
            { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
          ],
          { duration: 230, easing: 'cubic-bezier(.2,.75,.3,1)' }
        );
      } catch {}
    }
  }
  pendingFrom.clear();
}

// Staged cards that stay in the tray slide to their new slot when a group is
// added, removed or reflowed.
function animatePendingDiff(prev) {
  if (!G || reduceMotion() || !prev.size) return;
  for (const el of stage.querySelectorAll('.pending-row .c[data-id]')) {
    const id = +el.dataset.id;
    if (pendingFrom.has(id)) continue;
    const fromPos = prev.get(id);
    if (!fromPos) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cur = toFrame(r.left + r.width / 2, r.top + r.height / 2);
    const dx = fromPos.x - cur.x;
    const dy = fromPos.y - cur.y;
    if (Math.abs(dx) < 0.75 && Math.abs(dy) < 0.75) continue;
    try {
      el.animate(
        [
          { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` },
          { transform: 'translate(0,0)' },
        ],
        { duration: 200, easing: 'cubic-bezier(.2,.75,.3,1)' }
      );
    } catch {}
  }
}

function render() {
  const prevHand = captureHandState();
  const prevPending = capturePendingState();
  let html;
  if (G) html = gameHTML();
  else if (isOnlineScreen()) html = menuShell(onlinePanelHTML());
  else html = menuHTML();
  stage.innerHTML = html;
  if (G) {
    G.landPile = false;
    animateHandDiff(prevHand);
    animatePendingIn();
    animatePendingDiff(prevPending);
  } else {
    pendingFrom.clear();
  }
  syncFullscreenButtons();
  const sel = focusAfterRenderSelector;
  if (sel) {
    focusAfterRenderSelector = null;
    const el = stage.querySelector(sel);
    if (el) el.focus({ preventScroll: true });
  }
}

// ---------- Clicks (buttons only: vote, frich, joker, next, menu, sound, react) ----------

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  sound.unlock();
  music.userGesture();
  const a = el.dataset.action;
  if (a === 'fullscreen') {
    sound.click();
    toggleFullscreen();
    return;
  }
  if (a === 'audio-panel') {
    sound.click();
    openAudioPanel();
    return;
  }
  if (a === 'audio-close') {
    sound.click();
    closeAudioPanel();
    return;
  }
  if (a === 'music-toggle') {
    sound.click();
    music.toggleMusic();
    syncAudioUI();
    return;
  }
  if (a === 'ambience-toggle') {
    sound.click();
    music.toggleAmbience();
    syncAudioUI();
    return;
  }
  if (a === 'music-skip') {
    if (music.voteSkip()) sound.skip();
    syncAudioUI();
    return;
  }
  if (a === 'music-retry') {
    sound.click();
    music.retry();
    syncAudioUI();
    return;
  }
  if (a === 'online-create') {
    sound.click();
    online.view = 'create';
    online.error = '';
    online.status = 'idle';
    render();
    const inp = document.getElementById('online-name');
    if (inp) inp.focus();
    return;
  }
  if (a === 'online-join') {
    sound.click();
    online.view = 'join';
    online.error = '';
    online.status = 'idle';
    render();
    const inp = document.getElementById(online.savedName || storedName() ? 'online-code' : 'online-name');
    if (inp) inp.focus();
    return;
  }
  if (a === 'online-entry-back') {
    sound.click();
    online.view = null;
    online.error = '';
    if (online.status !== 'open') online.status = 'idle';
    render();
    return;
  }
  if (a === 'online-connect') {
    sound.click();
    const mode = online.view === 'join' ? 'join' : 'create';
    const nameEl = document.getElementById('online-name');
    const codeEl = document.getElementById('online-code');
    onlineConnect({
      mode,
      name: nameEl ? nameEl.value : '',
      code: codeEl ? codeEl.value : '',
    });
    return;
  }
  if (a === 'online-copy') {
    sound.click();
    const link = roomLink(online.room?.code || '');
    copyText(link, () => {
      online.copied = true;
      render();
      setTimeout(() => {
        if (online.copied) {
          online.copied = false;
          render();
        }
      }, 1800);
    });
    return;
  }
  if (a === 'online-goal') {
    sound.click();
    if (online.room?.host) onlineSetGoal(+el.dataset.goal);
    return;
  }
  if (a === 'online-start') {
    sound.click();
    onlineStart(online.room?.goal);
    return;
  }
  if (a === 'online-rematch') {
    sound.click();
    sendAction('newMatch', online.room?.goal ? { goal: online.room.goal } : {});
    return;
  }
  if (a === 'online-leave') {
    sound.click();
    leaveOnline(true);
    return;
  }
  if (a === 'take-pile') {
    takeLatestCard();
    return;
  }
  if (a === 'sound') {
    const on = sound.toggle();
    if (on) sound.click();
    if (audioOpen) focusAfterRenderSelector = '.audio-panel [data-action="sound"]';
    else if (paused) focusAfterRenderSelector = '.pause-card [data-action="sound"]';
    else if (!G) focusAfterRenderSelector = '.door-panel [data-action="sound"]';
    else focusAfterRenderSelector = '.topfacts [data-action="sound"]';
    render();
    return;
  }
  if (a === 'menu-target') {
    sound.click();
    menuView = 'target';
    focusAfterRenderSelector = '.target-btn';
    render();
    return;
  }
  if (a === 'menu-help') {
    sound.click();
    menuView = 'help';
    focusAfterRenderSelector = '.door-back';
    render();
    return;
  }
  if (a === 'menu-home') {
    sound.click();
    menuView = 'home';
    focusAfterRenderSelector = '.door-panel [data-action="menu-target"]';
    render();
    return;
  }
  if (a === 'react') {
    if (!G || paused) return;
    if (onlineMode()) {
      if (online.spectator) return;
      sendAction('reaction', { idx: +el.dataset.r });
      return;
    }
    react(0, +el.dataset.r);
    if (Math.random() < 0.55) {
      const g = G;
      const s = seq;
      later(() => {
        if (G === g && seq === s && !paused) react(1 + Math.floor(Math.random() * 3), Math.floor(Math.random() * REACTIONS.length));
      }, 760);
    }
    return;
  }
  sound.click();
  if (a === 'vote') return startMatch(+el.dataset.goal);
  if (!G) return;
  if (a === 'pause') return pauseGame();
  if (a === 'resume') return resumeGame();
  if (a === 'pause-help') {
    pauseHelp = true;
    focusAfterRenderSelector = '.pause-card [data-action="pause-back"]';
    render();
    return;
  }
  if (a === 'pause-back') {
    pauseHelp = false;
    focusAfterRenderSelector = '.pause-card [data-action="pause-help"]';
    render();
    return;
  }
  if (a === 'menu') return goMenu();
  if (a === 'frich-yes') return frichVote(true);
  if (a === 'frich-no') return frichVote(false);
  if (a === 'joker') return chooseJoker(el.dataset.kind);
  if (a === 'next') return nextRound();
});

// ---------- Keyboard: Esc toggles pause, Tab stays inside the pause dialog ----------

window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target && e.target.closest && e.target.closest('.online-form')) {
    e.preventDefault();
    const btn = e.target.closest('.online-form').querySelector('[data-action="online-connect"]');
    if (btn) btn.click();
    return;
  }
  if (e.key === 'Escape' && audioOpen) {
    e.preventDefault();
    closeAudioPanel();
    return;
  }
  if (e.key === 'Escape') {
    if (G && !G.showResult && !G.jokerPlan) {
      if (!paused) {
        e.preventDefault();
        pauseGame();
      } else if (pauseHelp) {
        pauseHelp = false;
        focusAfterRenderSelector = '.pause-card [data-action="pause-help"]';
        render();
      } else {
        resumeGame();
      }
      return;
    }
    if (!G && menuView !== 'home') {
      menuView = 'home';
      focusAfterRenderSelector = '.door-panel [data-action="menu-target"]';
      render();
    }
    return;
  }
  if (e.key === 'Tab' && (audioOpen || paused)) {
    const card = stage.querySelector(audioOpen ? '.audio-panel' : '.pause-card');
    if (!card) return;
    const items = [...card.querySelectorAll('button:not([disabled]):not([hidden]), input:not([disabled]), a[href]')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const inside = card.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  }
});

// Audio sliders update the shared table levels without re-rendering.
document.addEventListener('input', (e) => {
  const inp = e.target.closest('[data-audio-vol]');
  if (!inp) return;
  const val = Number(inp.value);
  if (inp.dataset.audioVol === 'music') music.setMusicVolume(val);
  else music.setAmbienceVolume(val);
  syncAudioUI();
});

// Browsers only allow audible playback after a real gesture; unlock both the
// synthesized cues and the YouTube players from the first tap or keypress.
window.addEventListener(
  'pointerdown',
  () => {
    sound.unlock();
    music.userGesture();
  },
  { capture: true, passive: true }
);
window.addEventListener(
  'keydown',
  () => {
    sound.unlock();
    music.userGesture();
  },
  { capture: true, passive: true }
);
document.addEventListener('fullscreenchange', () => {
  syncFullscreenButtons();
  layout();
});
document.addEventListener('webkitfullscreenchange', () => {
  syncFullscreenButtons();
  layout();
});
music.subscribe(syncAudioUI);

hero.addEventListener('pointerdown', onPointerDown);

// ---------- Init ----------

startTicker();
initOnlineFromUrl();
render();
layout();
syncFullscreenButtons();
window.addEventListener('resize', layout);

// Small debug handle for local checks in the browser console.
window.__rami = {
  get G() {
    return G;
  },
  get pending() {
    return pending;
  },
  get selected() {
    return [...selected];
  },
  get paused() {
    return paused;
  },
  get menuView() {
    return menuView;
  },
  get timers() {
    return [...pTimers.values()].map((r) => ({ id: r.id, ms: r.ms, elapsed: Date.now() - r.startedAt, remaining: r.remaining }));
  },
  startMatch,
  finishDeal,
  autoPlay,
  pause: pauseGame,
  resume: resumeGame,
  render,
  adopt,
  get online() {
    return online;
  },
  get onlineMode() {
    return onlineMode();
  },
  onlineConnect,
  sendAction,
  leaveOnline,
};
