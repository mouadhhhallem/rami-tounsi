// Tunisian Rami — landscape drag-and-drop table (1 human + 3 bots).
// Table look: café table wood, black felt tapis, single-clean 3D cards, player
// chips with fanned card backs, gold turn timer, thrown pile in the center of
// the tapis. Rules come from engine/rami-engine.js (confirmed rules in RULEBOOK.md).

import { TARGETS, FRICH_SECONDS, xMarks, orderMeldCards, canExtendMeld, scoreMeld } from '../engine/rami-engine.js';
import TABLE_DESIGN from './table-design.js';
import { pointInRects } from './drop-target.js';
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
  centerPenalty,
  passTurn as passTurnIntent,
  giftJoker,
  autoGiftJoker,
  botFarcha,
  botLay,
  botDiscard,
  autoPlay as autoPlayIntent,
  ser9aStealDeck,
  ser9aStealPile,
  ser9aStealNeighbor,
  ser9aGiveCard,
  isPlayerCheating,
} from '../engine/rami-table.js';
import { cardFaceCssUri, isFaceArt } from '../assets/cardface.js';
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

// ---------- Local settings (menu > Settings, saved in localStorage) ----------

const SETTINGS_KEY = 'rami:settings';
const DEFAULT_SETTINGS = {
  thinkSeconds: 45, // thinking time for every player's turn
  man3a: 71, // opening Man3a score
  frichEveryRound: true, // ask the frich vote in every round
  ser9a: false, // Ser9a stealing mode (local play)
};

function clampInt(v, lo, hi, dflt) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
}

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        thinkSeconds: clampInt(raw.thinkSeconds, 10, 120, DEFAULT_SETTINGS.thinkSeconds),
        man3a: clampInt(raw.man3a, 30, 150, DEFAULT_SETTINGS.man3a),
        frichEveryRound: true,
        ser9a: window.RAMI_DEVTOOLS === true && localStorage.getItem('rami:dev-ser9a') === '1',
      };
    }
  } catch {}
  return { ...DEFAULT_SETTINGS };
}

const SETTINGS = loadSettings();

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...SETTINGS, ser9a: false }));
    if (window.RAMI_DEVTOOLS === true) localStorage.setItem('rami:dev-ser9a', SETTINGS.ser9a ? '1' : '0');
  } catch {}
}

function turnSeconds() {
  return SETTINGS.thinkSeconds || TURN_SECONDS;
}

const DESIGN_W = 1440;
const DESIGN_H = 900;
const CARD_R = 1.72; // height / width of every card
const W_HAND = 88;
const W_MELD = 92;
const W_PILE = 80;
const W_PEND = W_HAND;
// Layout controls are loaded only by the local development server.
const TABLE_LAYOUT_DEFAULTS = {
  slotCardWidth: 68, slotOverlap: 22, slotGap: 12,
  backWidth: 44, backSpread: 144, handSpread: 100, handLift: 100,
};
const TABLE_LAYOUT_LIMITS = {
  slotCardWidth: [52, 80], slotOverlap: [0, 36], slotGap: [4, 28],
  backWidth: [28, 56], backSpread: [70, 170], handSpread: [75, 140], handLift: [0, 150],
};
let tableLayout = validTableLayout(TABLE_DESIGN.layout || {});
let layoutRenderFrame = 0;
function validTableLayout(values) {
  const result = { ...TABLE_LAYOUT_DEFAULTS };
  for (const [key, [min, max]] of Object.entries(TABLE_LAYOUT_LIMITS)) {
    if (Number.isFinite(Number(values?.[key]))) result[key] = Math.round(Math.max(min, Math.min(max, Number(values[key]))));
  }
  return result;
}
const W_STOCK = 74;
const W_FLY = 80;
const HAND_STEP_MAX = 58;
const HAND_MIN_STEP = 32;
const RING_R = 40;
const RING_C = 2 * Math.PI * RING_R;
const SHUFFLE_MS = 950;
const DEAL_STEP = 74;
const DEAL_FLIGHT = 300;
const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';

// The table is one coordinate frame in design units (1440 x 900 on a 16:10
// screen). It is scaled uniformly to the viewport and then extended on the
// longer axis, so the wood and felt fill the whole page and only the vertical
// layout stays fixed. Every anchor below is recomputed in layout().
let FW = DESIGN_W;
let FH = DESIGN_H;
let HAND_CX = DESIGN_W / 2;
let HAND_MAX_W = 940;
let HAND_BASE = 704;
let DECK = { x: 1358, y: 668 };
let PILE = { x: 720, y: 424 };
let SLOT_ROW = { x: 330, y: 570, w: 780, h: 122 };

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

// Every card gets the same box (w x w*CARD_R). Number cards (A, 2..10) use a
// clean SVG face with the right number of pips (assets/cardface.js); J, Q, K
// and the Jokers use the vintage atlas cell, fitted on both axes.
const cardStyleCache = new Map();
function cardStyle(c, w) {
  const key = `${c.j ? `j${c.d || 0}` : `${c.s}-${c.r}`}@${w}`;
  const hit = cardStyleCache.get(key);
  if (hit) return hit;
  const h = w * CARD_R;
  let style;
  if (!isFaceArt(c)) {
    style = `width:${w}px;height:${h.toFixed(1)}px;background-image:${cardFaceCssUri(c)};background-size:100% 100%;background-position:0 0;background-repeat:no-repeat`;
  } else {
    const base = c.s * 13 + c.r - 1;
    const k = c.j ? 53 + ((c.d || 0) % 2) : base + (base >= 19 ? 1 : 0);
    const row = (k / 10) | 0;
    const col = k % 10;
    const r5 = row === 5;
    const cw = r5 ? W5[col] : W[col];
    const ch = r5 ? H5 : H[row];
    const cx = r5 ? X5[col] : X[row][col];
    const cy = r5 ? Y5 : Y[row];
    const sx = SW * (w / cw);
    const sy = SH * (h / ch);
    const px = -cx * (w / cw);
    const py = -cy * (h / ch);
    style = `width:${w}px;height:${h.toFixed(1)}px;background-size:${sx.toFixed(1)}px ${sy.toFixed(1)}px;background-position:${px.toFixed(1)}px ${py.toFixed(1)}px`;
  }
  cardStyleCache.set(key, style);
  return style;
}

function cardName(c) {
  return c.j ? 'Joker' : `${RANK_LABEL[c.r]}${SUIT_SYMBOL[c.s]}`;
}

// ---------- DOM ----------

const hero = document.getElementById('hero');
const stage = document.getElementById('stage');
const fxLayer = document.getElementById('fx-layer');
const ghostEl = document.getElementById('ghost-layer');
const ejectLayer = document.getElementById('eject-layer');
const root = document.documentElement;
const phoneMedia = matchMedia('(max-width: 600px), (max-height: 520px) and (pointer: coarse)');
let phoneFullscreenTried = false;
const installedApp = () => navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
root.classList.toggle('installed-app', installedApp());

// Fullscreen and orientation locks require a user gesture and browser support.
async function enterPhoneFullscreen(showHelp = false) {
  if (!phoneMedia.matches || installedApp() || isFullscreen()) return;
  if (phoneFullscreenTried && !showHelp) return;
  phoneFullscreenTried = true;
  const request = root.requestFullscreen || root.webkitRequestFullscreen || root.webkitRequestFullScreen;
  try {
    if (!request) throw new Error('Fullscreen unavailable');
    if (request === root.requestFullscreen) await request.call(root, { navigationUI: 'hide' });
    else await request.call(root);
    try { await screen.orientation?.lock?.('landscape'); } catch {}
    if (isFullscreen()) return;
  } catch {}
  if (showHelp) showPhoneFullscreenHelp();
}

function showPhoneFullscreenHelp() {
  if (document.getElementById('phone-fullscreen-help')) return;
  const overlay = document.createElement('div');
  overlay.id = 'phone-fullscreen-help';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Phone fullscreen');
  overlay.innerHTML = '<div><h2>Play fullscreen</h2><p>This browser cannot hide its bars here. On iPhone, tap Share, then Add to Home Screen. On Android, open the browser menu and choose Install app or Add to Home screen.</p><p>Open Tunisian Rami from its new icon and turn your phone sideways.</p><button type="button">Got it</button></div>';
  document.body.append(overlay);
  const close = overlay.querySelector('button');
  close.onclick = () => overlay.remove();
  close.focus();
}
// ---------- Layout (one design frame, scaled to fill the viewport) ----------

let L = { s: 1, ox: 0, oy: 0, vw: innerWidth, vh: innerHeight };
let layoutTimer = null;

function relayout() {
  layout();
  render();
  // Some browsers dispatch resize before innerWidth/innerHeight settle
  // (notably under devtools emulation): one short follow-up keeps the frame
  // exactly on the viewport.
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => {
    layoutTimer = null;
    layout();
    render();
  }, 140);
}

function layout() {
  const vw = innerWidth;
  const vh = innerHeight;
  const s = Math.min(vw / DESIGN_W, vh / DESIGN_H) || 1;
  L = { s, ox: 0, oy: 0, vw, vh };
  FW = vw / s;
  FH = vh / s;
  // Keep the fan clear of the Rachma panel on the left and the buttons on the right.
  HAND_CX = FW / 2 + 49;
  HAND_MAX_W = Math.min(870, FW - 560);
  HAND_BASE = FH - 410;
  DECK = { x: FW - 82, y: FH - 330 };
  PILE = { x: FW / 2, y: FH / 2 - 75 };
  const stageWidth = Math.min(1040, FW - 620);
  SLOT_ROW = { x: HAND_CX - stageWidth / 2, y: FH - 196, w: stageWidth, h: 182 };
  root.style.setProperty('--s', s);
  root.style.setProperty('--fw', FW + 'px');
  root.style.setProperty('--fh', FH + 'px');
  // Only block real phone portrait screens. Wider windows (even a bit taller
  // than wide) still get the scaled table so nobody is stuck on the rotate screen.
  document.body.classList.toggle('portrait', vw < 560 && vh > vw);
  if (drag) {
    drag = null;
    root.classList.remove('dragging-cards');
    ghostEl.innerHTML = '';
  }
}

function toFrame(clientX, clientY) {
  return { x: (clientX - L.ox) / L.s, y: (clientY - L.oy) / L.s };
}

// ---------- State ----------

let G = null;
let pending = []; // ids of human cards staged on the Tapis
const meldSlotHints = new Map();
let selected = new Set(); // ids of selected hand cards
let seq = 0;
let drag = null;
let dragFrame = 0;
let dragPoint = null;
let deferredRender = false;
let previewGame = null;
let previewCache = new Map();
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
let scoreHistory = []; // per-round score snapshots for the paper arrows
let scoreHistoryIndex = -1; // -1 = live scores
let lastDrop = null; // debug: last hand drop decision
let ser9aChat = []; // private direct chat lines (local play)
let tableChat = []; // table-wide chat lines (local play)
let chatMode = 'table'; // 'table' | 'direct'
let ser9aTarget = 1; // current direct chat partner (1, 2, or 3)
let ser9aBotTimer = null; // guards the single bot-steal chain
let activeAsk = null; // private Ser9a card ask: { id, from, to, card: {r, s, j, code}, count, canGiveAll, ts }
let airShow = null; // Ser9a card shown "in the air" between giver and asker (local seats): { from, to, card, cardId, askId, ts }
let kickVotes = {}; // { [targetSeat]: number[] } voter seats per target this round
let kickedSeats = new Set(); // seats kicked this round
let cheatedSeats = new Set(); // local tracking of seats that stole/cheated this round
let ejectTimer = null;

function resetScoreHistory() {
  scoreHistory = [];
  scoreHistoryIndex = -1;
}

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
  chat: [],
  throwPower: 1,
};
let online = { ...ONLINE_DEFAULT };

function onlineMode() {
  return !!online.room || online.status === 'connecting' || online.status === 'open';
}

// Menu + pause state.
let menuView = 'home'; // 'home' | 'target' | 'help'
let menuHelpPage = 0;
let paused = false;
let pauseHelp = false;
let pauseSettings = false;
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
  if (G.phase === 'dealing') return G.timerTotal || turnSeconds();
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
  if (G && (G.turn === 0 || G.phase === 'frich') && left <= 5 && left > 0) sound.tick(left <= 3);
}

function paintClock(left) {
  const total = G && G.timerTotal ? G.timerTotal : TURN_SECONDS;
  const frac = Math.max(0, Math.min(1, left / total));
  const num = document.getElementById('clock-num');
  if (num && num.dataset.seconds !== String(left)) { num.textContent = Math.max(0, left) + "s"; num.dataset.seconds = String(left); }
  const ring = document.getElementById('clock-ring');
  if (ring) ring.style.strokeDashoffset = (RING_C * (1 - frac)).toFixed(1);
  const panel = document.getElementById('clock-panel');
  if (panel) panel.classList.toggle('hurry', left <= 5 && left > 0 && !G.over && !G.jokerPlan && !G.showResult && (!paused || onlineMode()));
  const fr = document.getElementById('frich-count');
  if (fr) fr.textContent = left;
  const phoneClock = document.getElementById('phone-clock');
  if (phoneClock && G) phoneClock.textContent = `${left}s · Round ${G.round}`;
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
    timerTotal: turnSeconds(),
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
    toast(res.error.message);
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
  resetScoreHistory();
  sound.unlock();
  cancelAllLater();
  paused = false;
  pauseHelp = false;
  pauseSettings = false;
  ser9aBotTimer = null;
  pauseRemainMs = 0;
  audioOpen = false;
  audioResumeOnClose = false;
  menuView = 'home';
  const others = [1, 2, 3].map(() => TARGETS[Math.floor(Math.random() * TARGETS.length)]);
  G = null;
  ser9aChat = [];
  tableChat = [];
  chatMode = SETTINGS.ser9a ? 'direct' : 'table';
  ser9aTarget = 1;
  activeAsk = null;
  kickVotes = {};
  kickedSeats = new Set();
  cheatedSeats = new Set();
  hideEjection();
  adopt(
    createMatch({
      myVote: target,
      otherVotes: others,
      initialNeed: SETTINGS.man3a,
      frichEveryRound: SETTINGS.frichEveryRound,
      ser9a: SETTINGS.ser9a,
    })
  );
  Object.assign(G, uiDefaults());
  startRound();
}

// Reset the UI-only fields and start the shuffle + dealing animation.
function beginDealUI(flashMsg = '') {
  seq++;
  Object.assign(G, uiDefaults(), { flash: flashMsg });
  armTimer(turnSeconds());
  pending = [];
  meldSlotHints.clear();
  selected.clear();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
  seenMelds = new Set();
  takeCacheState = null;
  takeCache = null;
  justSelectedId = null;
  pendingFrom = new Map();
  scoreHistoryIndex = -1;
  activeAsk = null;
  kickVotes = {};
  kickedSeats = new Set();
  cheatedSeats = new Set();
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
      renderDealHands(seat);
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
  if (G.ser9a) scheduleSer9aBot();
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

let backFlight = 0;
function makeFlyBack(w) {
  const el = document.createElement('div');
  el.className = 'back3d fly' + (++backFlight % 2 ? ' blue-back' : '');
  el.style.width = w + 'px';
  el.style.height = (w * CARD_R).toFixed(1) + 'px';
  return el;
}

function fly(el, from, to, { rot0 = 0, rot1 = 0, arc = 60, dur = 340, scale0 = 1, scale1 = 1, easing = 'cubic-bezier(.22,.68,.28,1)', done } = {}) {
  if (!el || !flyElNew(el)) {
    if (done) done();
    return;
  }
  const safePt = (p, fallback) =>
    p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : fallback;
  const fPt = safePt(from, { x: FW / 2, y: FH / 2 });
  const tPt = safePt(to, { x: FW / 2, y: FH / 2 });
  // Force layout read so offsetWidth/offsetHeight are valid before animate()
  void el.offsetWidth;
  const w = el.offsetWidth || parseFloat(el.style.width) || 60;
  const h = el.offsetHeight || parseFloat(el.style.height) || 100;
  const x0 = fPt.x - w / 2;
  const y0 = fPt.y - h / 2;
  const x1 = tPt.x - w / 2;
  const y1 = tPt.y - h / 2;
  const midX = x0 + (x1 - x0) * 0.52;
  const midY = Math.min(y0, y1) - arc;
  el.style.opacity = '1';
  let finished = false;
  let tid = null;
  const end = () => {
    if (finished) return;
    finished = true;
    if (tid) clearTimeout(tid);
    if (el.isConnected) el.remove();
    if (done) done();
  };
  try {
    if (typeof el.animate !== 'function') {
      tid = setTimeout(end, dur);
      return;
    }
    const anim = el.animate(
      [
        { transform: `translate3d(${x0.toFixed(1)}px,${y0.toFixed(1)}px,0) rotate(${rot0}deg) scale(${scale0})`, opacity: 1 },
        { transform: `translate3d(${midX.toFixed(1)}px,${midY.toFixed(1)}px,0) rotate(${(rot0 + (rot1 - rot0) * 0.6).toFixed(1)}deg) scale(${Math.max(scale0, scale1) * 1.06})`, offset: 0.55, opacity: 1 },
        { transform: `translate3d(${x1.toFixed(1)}px,${y1.toFixed(1)}px,0) rotate(${rot1}deg) scale(${scale1})`, opacity: 0.96 },
      ],
      { duration: Math.max(80, dur), easing, fill: 'forwards' }
    );
    anim.onfinish = end;
    anim.oncancel = end;
    tid = setTimeout(end, Math.max(80, dur) + 120);
  } catch {
    end();
  }
}

function refreshPileCards() {
  const pile = stage.querySelector('.center-pile');
  if (!pile || !G) return;
  pile.querySelectorAll('.pilebase, .pilecard').forEach(el => el.remove());
  pile.insertAdjacentHTML('beforeend', pileHTML());
}

function seatPos(p) {
  const chip = stage ? stage.querySelector(`.chip[data-seat="${p}"]`) : null;
  if (chip) {
    const r = chip.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return toFrame(r.left + r.width / 2, r.top + r.height / 2);
    }
  }
  return p === 1
    ? { x: FW - 90, y: FH / 2 + 64 }
    : p === 2
      ? { x: FW / 2, y: 98 }
      : p === 3
        ? { x: 96, y: FH / 2 + 64 }
        : { x: FW / 2 - 20, y: FH - 130 };
}

function panFor(p) {
  return p === 1 ? 0.75 : p === 3 ? -0.75 : 0;
}

// Hand layout: always centered and fitted to the width, so a full hand stays
// inside the frame. Staged cards leave the hand and the rest close up.
function handSlotInfo(n) {
  const count = Math.max(1, n);
  const spread = tableLayout.handSpread / 100;
  const step = count > 1 ? Math.min(HAND_STEP_MAX * spread, Math.max(HAND_MIN_STEP, (HAND_MAX_W - W_HAND) / (count - 1))) : HAND_STEP_MAX * spread;
  const total = (count - 1) * step + W_HAND;
  return { step, start: HAND_CX - total / 2 };
}

function slotOf(i, n = 15) {
  const { step, start } = handSlotInfo(n);
  const k = i - (n - 1) / 2;
  const lift = Math.min(42, Math.min(28, k * k * 0.55) * tableLayout.handLift / 100);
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

// Deterministic scatter for the thrown pile: every card keeps its own offset
// and rotation, so the pile looks tossed instead of stacked, and redraws never
// make the cards jump.
function hash32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function scatterOf(card, fromTop) {
  const h = hash32(String(card.id));
  const a = (h % 997) / 997;
  const b = ((h >>> 10) % 991) / 991;
  const c = ((h >>> 20) % 983) / 983;
  const s = ((h >>> 27) % 127) / 127;
  const spread = 1.65;
  return {
    dx: (a - 0.5) * 46 * spread,
    dy: (b - 0.5) * 30 * spread,
    rot: (c - 0.5) * 26 * spread,
    lift: 0,
    // Each thrown card gets its own size once (stable for the whole round,
    // including when it is thrown again after being stolen or reshuffled).
    size: 0.86 + s * 0.24,
  };
}

function animThrow(p, card, from, power = 1) {
  const sc = scatterOf(card, 0);
  const w = W_PILE * sc.size;
  const el = makeFlyFace(card, w);
  sound.play(panFor(p));
  const fast = clamp(power, 0.55, 1.9);
  const rect = stage.querySelector('.center-pile')?.getBoundingClientRect();
  const center = rect ? toFrame(rect.left + rect.width / 2, rect.top + rect.height / 2) : PILE;
  fly(el, from, { x: center.x + sc.dx, y: center.y + sc.dy }, {
    rot0: rnd(-26, 26),
    rot1: sc.rot,
    arc: (p === 0 ? 76 : 52) * fast,
    dur: Math.round(235 / fast),
    done: () => {
      if (!G || G.hidePile !== card.id) return;
      G.hidePile = null;
      refreshPileCards();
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
  return who === 1
    ? { x: FW - 104, y: FH / 2 + 18 }
    : who === 2
      ? { x: FW / 2 + 172, y: 74 }
      : who === 3
        ? { x: 252, y: FH / 2 + 98 }
        : { x: 286, y: 46 };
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

// Red +50 that floats off the seat when a placement is attempted in the centre.
function penaltyBubble(who, amount = 50) {
  if (!fxLayer) return;
  const p = who === 0 ? { x: FW / 2, y: FH / 2 - 130 } : seatPos(who);
  const el = document.createElement('div');
  el.className = 'penalty-pop';
  el.textContent = `+${amount}`;
  el.style.left = p.x + 'px';
  el.style.top = p.y + 'px';
  fxLayer.appendChild(el);
  try {
    const anim = el.animate(
      [
        { transform: 'translate(-50%,-50%) scale(.6)', opacity: 0 },
        { transform: 'translate(-50%,-58%) scale(1.12)', opacity: 1, offset: 0.2 },
        { transform: 'translate(-50%,-90%) scale(1)', opacity: 1, offset: 0.68 },
        { transform: 'translate(-50%,-130%) scale(.94)', opacity: 0 },
      ],
      { duration: 1150, easing: 'ease-out' }
    );
    anim.onfinish = () => el.remove();
    setTimeout(() => el.remove(), 1300);
  } catch {
    setTimeout(() => el.remove(), 900);
  }
}

// Short-lived feedback for a refused drop or action (never a status strip).
let toastSeq = 0;
function toast(text, kind = 'error') {
  if (!fxLayer || !text) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  el.style.left = FW / 2 + 'px';
  el.style.top = FH / 2 + 118 + 'px';
  fxLayer.appendChild(el);
  const id = ++toastSeq;
  setTimeout(() => {
    if (id && el.isConnected) el.remove();
  }, 1700);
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
  armTimer(turnSeconds());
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
        ? `Your turn: ${cardName(top)} stays locked (Deuxième). ${refill ? 'Drag the deck to shuffle the thrown pile and draw.' : 'Drag the deck to your hand.'}`
        : offer
          ? offer.canFarcha
            ? `Your turn: take ${cardName(offer.card)} from the pile to Farcha, or drag the deck to your hand.`
            : `Your turn: take ${cardName(offer.card)} from the pile to open Man3a, or drag the deck to your hand.`
          : refill
            ? 'Your turn: the deck is empty. Drag it to shuffle the thrown pile into a new deck and draw.'
            : 'Your turn: drag a card from the deck to your hand.';
    G.msg = pre + base;
    render();
    return;
  }
  G.msg = pre + `${NAMES[G.turn]} is playing…`;
  render();
  scheduleBotTurn();
}

function finishThrowUI(res, p, from, flash, power = 1) {
  adopt(res.state);
  G.hidePile = res.card.id;
  G.flash = '';
  animThrow(p, res.card, from, power);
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
  recordScoreHistory();
  // Bots hand out their leftover Jokers with the local bot policy.
  let guard = 0;
  while (G && G.jokerPlan && G.winner !== 0 && guard++ < 8) {
    const r = autoGiftJoker(G);
    if (!r.ok) break;
    adopt(r.state);
  }
  G.hidePile = null;
  online.chat = [];
  ser9aChat = [];
  tableChat = [];
  activeAsk = null;
  kickVotes = {};
  kickedSeats = new Set();
  cheatedSeats = new Set();
  hideEjection();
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
  if (G.matchOver) {
    if (G.champion === 0) sound.victory();
    else sound.lose();
  }
  render();
}

function scheduleBotJareyThrow() {
  const g = G;
  const s = seq;
  later(() => {
    if (G !== g || seq !== s || !G || G.over || G.phase !== 'play' || !G.jareyFirst || G.turn === 0) return;
    if (isSeatKicked(G.turn)) {
      const skipped = G.turn;
      const r = passTurnIntent(G);
      if (r.ok) { adopt(r.state); announceTurn(`${NAMES[skipped]} was kicked — skipped.`); }
      return;
    }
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
    if (isSeatKicked(p)) {
      const r = passTurnIntent(G);
      if (r.ok) {
        adopt(r.state);
        announceTurn(`${NAMES[p]} was kicked — skipped.`);
      }
      return;
    }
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
    if (!took && !G.drawn && !G.jareyFirst) {
      const d = draw(G, p);
      if (d.ok) {
        adopt(d.state);
        animBotDraw(p);
      } else if (d.error.code !== 'stock_empty' && d.error.code !== 'hand_full') {
        return actionError(d);
      }
    }
    // Farcha is offered on the 15-card hand after the draw, the take or an
    // own-turn Ser9a steal.
    if (!took && G.farchaOption && G.farchaOption.seat === p) {
      const f = botFarcha(G, p);
      if (!f.ok) return actionError(f);
      adopt(f.state);
      roundOverUI();
      return;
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

// Timer ran out for the human: the adapter draws from the deck if needed and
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
  if (G.matchOver) {
    if (G.champion === 0) sound.victory();
    else sound.lose();
  }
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
    online.chat = [];
  ser9aChat = [];
  tableChat = [];
  activeAsk = null;
  kickVotes = {};
  kickedSeats = new Set();
  cheatedSeats = new Set();
  hideEjection();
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
  return stagePreview([...ids]);
}

function stagePreview(ids) {
  if (previewGame !== G) {
    previewGame = G;
    previewCache = new Map();
  }
  const key = `${G.need}|${G.opened[0] ? 1 : 0}|${[...ids].sort((a, b) => a - b).join(',')}`;
  if (!previewCache.has(key)) {
    if (previewCache.size >= 40) previewCache.clear();
    previewCache.set(key, evaluateStage(G, 0, ids));
  }
  return previewCache.get(key);
}

function humanTurnReady() {
  if (onlineMode() && online.spectator) return false;
  if (isSeatKicked(0)) return false;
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

function humanDraw() {
  if (!humanTurnReady()) {
    if (G && G.phase === 'play' && !G.over && G.turn !== 0) {
      sound.error();
      toast(`Wait for your turn (${NAMES[G.turn]} is playing).`);
    }
    return;
  }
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
    ? `The deck was empty: shuffled the thrown pile into a new deck and drew ${cardName(res.card)}. Lay melds on the Tapis, or throw a card.`
    : `You drew ${cardName(res.card)}. Lay melds on the Tapis, or drag a card to the thrown pile to throw.`;
  render();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
}

// Take the latest thrown card. Strictly gated to your turn!
function takeLatestCard() {
  // Ser9a permits one out-of-turn pile steal. The normal take rule remains
  // restricted to the active player.
  if (ser9aReady()) {
    ser9aPileSteal();
    return;
  }
  if (!humanTurnReady()) {
    if (G && G.phase === 'play' && !G.over && G.turn !== 0) {
      sound.error();
      toast(`Wait for your turn (${NAMES[G.turn]} is playing).`);
    }
    return;
  }
  const offer = takeOffer();
  if (!offer) return;
  if (onlineMode()) {
    sendAction('take');
    return;
  }
  const res = takeDiscard(G, 0);
  if (!res.ok) return actionError(res);
  adopt(res.state);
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

function humanThrow(card, auto = false, src = null, power = 1) {
  if (!card) return;
  if (!humanTurnReady()) {
    if (G && G.phase === 'play' && !G.over && G.turn !== 0) {
      sound.error();
      toast(`Not your turn! Wait for ${NAMES[G.turn]}.`);
    }
    return;
  }
  if (onlineMode()) {
    if (online.spectator) return;
    online.throwPower = power;
    sendAction('throw', { cardId: card.id });
    return;
  }
  const from = src || cardSource(card.id, G);
  const res = throwCard(G, 0, card.id);
  if (!res.ok) return actionError(res);
  pending = pending.filter((id) => id !== card.id);
  selected.clear();
  const deux = res.deuxieme || (res.state && res.state.deuxieme);
  const flash = auto
    ? `Time is up: you threw ${cardName(res.card)}.${deux ? ' Deuxième!' : ''}`
    : `You threw ${cardName(res.card)}.${deux ? ' Deuxième!' : ''}`;
  finishThrowUI(res, 0, from, flash, power);
}

function toggleSelect(card) {
  if (!G || paused || G.phase !== 'play' || G.over || G.showResult || G.jokerPlan) return;
  if (onlineMode() && online.spectator) return;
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

// Keep the hand nodes alive while tapping several cards in succession.
function refreshSelection() {
  stage.querySelectorAll('.handcard[data-id]').forEach(el => {
    const active = selected.has(Number(el.dataset.id));
    el.classList.toggle('selected', active);
    el.setAttribute('aria-pressed', String(active));
  });
  const counter = stage.querySelector('.counter');
  if (counter) counter.outerHTML = counterHTML();
}

function afterStage(res) {
  if (res.action === 'farcha') {
    if (res.complete === false) {
      sound.meld();
      G.msg = `Farcha melds laid: ${describeGroups(res.groups)}. ${
        (res.remainingGroups || []).length
          ? `${res.remainingGroups.length} meld${res.remainingGroups.length === 1 ? '' : 's'} still to lay.`
          : ''
      }`;
    } else {
      sound.farcha();
      botReact([1, 2, 3], 2, 0.8);
      G.msg = `Farcha! Melds laid: ${describeGroups(res.groups)}. Throw your closing card (${cardName(res.closingCard)}).`;
    }
  } else if (res.action === 'man3a') {
    sound.man3a();
    botReact([1, 2, 3], 2, 0.75);
    G.msg = `Man3a! Opened with ${res.value}: ${describeGroups(res.groups)}. Next Man3a: ${res.need}.`;
  } else {
    sound.meld();
    botReact([1, 2, 3], Math.random() < 0.5 ? 0 : 4, 0.5);
    G.msg = `Melds laid: ${describeGroups(res.groups)}.`;
  }
  render();
}

// Drag-to-Tapis intent. Only complete runs (A-2-3, 10-J-Q) or sets
// (3-4 cards of one rank) can be staged. A random mixture is refused.
function hintMeldSlot(groups, ids, slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 3) return;
  const group = (groups || []).find(g => g.some(c => ids.has(c.id)));
  if (group) for (const c of group) meldSlotHints.set(c.id, slot);
}

function stageCards(cards, origin = null, slot = null) {
  if (!humanTurnReady()) return;
  pending = pending.filter((id) => G.hands[0].some((c) => c.id === id));
  const add = cards.filter((c) => G.hands[0].some((h) => h.id === c.id) && !pending.includes(c.id));
  if (!add.length) return;
  const origins = new Map();
  const singleOrigin = origin && add.length === 1 ? origin : null;
  for (const c of add) origins.set(c.id, singleOrigin || cardSource(c.id));

  // Farcha: the engine decides whether the selection lays Farcha melds,
  // falls through to a normal opening, or is refused. A single dragged card
  // lays the whole remaining plan; whole melds can be laid partially.
  if (G.farchaOption && G.farchaOption.seat === 0) {
    const ids = [...pending, ...add.map((c) => c.id)];
    if (onlineMode()) {
      hintMeldSlot(G.farchaOption.groups, new Set(add.map(c => c.id)), slot);
      sendAction('stage', { ids });
      return;
    }
    const res = stageMeld(G, 0, ids);
    if (!res.ok) return actionError(res);
    hintMeldSlot(res.groups, new Set(add.map(c => c.id)), slot);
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
    toast('Not a meld. Select a run (A-2-3 or 10-J-Q, same suit) or a set (3 or 4 of one rank).');
    selected.clear();
    G.msg = 'Not a meld. Select a run (A-2-3 or 10-J-Q, same suit) or a set (3 or 4 of one rank).';
    render();
    return;
  }

  const res = stageMeld(G, 0, ids);
  if (res.ok) {
    hintMeldSlot(res.groups, new Set(add.map(c => c.id)), slot);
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
    hintMeldSlot(ev.groups, new Set(add.map(c => c.id)), slot);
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

// ---------- Vote-to-Kick (Among Us style) & Ser9a Max Hand ----------

function isSeatKicked(seat) {
  if (G && Array.isArray(G.kicked) && G.kicked[seat] === true) return true;
  if (kickedSeats.has(seat)) return true;
  const rSeat = online.room && Array.isArray(online.room.seats) ? online.room.seats[seat] : null;
  if (rSeat && rSeat.kicked === true) return true;
  return false;
}

function kickVoteCount(seat) {
  if (G && Array.isArray(G.kickVotes) && typeof G.kickVotes[seat] === 'number') {
    const localLen = Array.isArray(kickVotes[seat]) ? kickVotes[seat].length : 0;
    return Math.max(G.kickVotes[seat], localLen);
  }
  return Array.isArray(kickVotes[seat]) ? kickVotes[seat].length : 0;
}

function hasMyKickVote(seat) {
  const voters = kickVotes[seat];
  return Array.isArray(voters) && voters.includes(0);
}

// Ser9a max hand: 19 for El Jarey (dealer / first player, 15 + 4), 18 for normal (14 + 4).
function ser9aMaxFor(seat = 0) {
  if (!G || !G.ser9a) return 15;
  if (Array.isArray(G.handMax) && typeof G.handMax[seat] === 'number' && G.handMax[seat] >= 16) {
    return G.handMax[seat];
  }
  if (G.dealer === seat) return 19;
  if (G.jareyFirst && G.turn === seat) return 19;
  return 18;
}

// Mirrors the engine: on your turn a steal replaces your draw (once, not before
// El Jarey's first throw, not after Farcha melds); out of turn you get one steal
// per round. Returns { ok, why } for clear, predictable UI feedback.
function ser9aStealStatus() {
  if (!ser9aReady()) return { ok: false, why: 'Ser9a steals are not available now.' };
  const maxH = ser9aMaxFor(0);
  if (G.hands[0].length >= maxH) {
    return { ok: false, why: `Your hand is full (${maxH} cards). Lay melds or throw.` };
  }
  if (G.turn === 0) {
    if (G.jareyFirst) return { ok: false, why: 'El Jarey throws first. You can steal after that.' };
    if (G.farchaLaid) return { ok: false, why: 'Throw your closing card to finish the Farcha.' };
    if (G.drawn) return { ok: false, why: 'You already drew or stole this turn. Throw a card.' };
    return { ok: true, why: 'Steal instead of drawing (one this turn).' };
  }
  const used = Array.isArray(G.ser9aOut) ? Number(G.ser9aOut[0]) || 0 : 0;
  if (used >= 1) return { ok: false, why: 'You used your one out-of-turn steal this round.' };
  return { ok: true, why: `One out-of-turn steal this round (${NAMES[G.turn]} is playing).` };
}

function showEjection({ targetSeat, name, wasCheating, remainingSeats }) {
  if (!ejectLayer) return;
  if (ejectTimer) {
    clearTimeout(ejectTimer);
    ejectTimer = null;
  }
  const safeName = name || NAMES[targetSeat] || `Seat ${targetSeat + 1}`;
  const others = Array.isArray(remainingSeats) && remainingSeats.length
    ? remainingSeats
    : [0, 1, 2, 3].filter((s) => s !== targetSeat && !isSeatKicked(s));
  const crowdHTML = others
    .slice(0, 3)
    .map((s) => {
      const nm = NAMES[s] || `P${s + 1}`;
      return `<div class="eject-silhouette">
        <div class="eject-sil-badge">${escapeHTML((nm[0] || '?').toUpperCase())}</div>
        <div class="eject-sil-name">${escapeHTML(nm)}</div>
      </div>`;
    })
    .join('');
  const mainTitle = wasCheating ? 'IMPOSTOR! Was stealing' : 'NOT STEALING';
  const subTitle = wasCheating
    ? `${safeName} was caught stealing from the table.`
    : `${safeName} was NOT stealing this round.`;
  ejectLayer.className = `eject-layer ${wasCheating ? 'is-cheating' : 'is-innocent'}`;
  ejectLayer.innerHTML = `
    <div class="eject-stars" aria-hidden="true"></div>
    <div class="eject-flash" aria-hidden="true"></div>
    <div class="eject-crowd">${crowdHTML}</div>
    <div class="eject-target-wrap">
      <div class="eject-target">
        <div class="eject-avatar">${escapeHTML((safeName[0] || '?').toUpperCase())}</div>
        <div class="eject-target-name">${escapeHTML(safeName)}</div>
      </div>
    </div>
    <div class="eject-verdict">
      <div class="eject-verdict-main">${mainTitle}</div>
      <div class="eject-verdict-sub">${escapeHTML(subTitle)}</div>
    </div>
    <button type="button" class="eject-skip" data-action="eject-dismiss">Continue</button>
  `;
  ejectLayer.hidden = false;
  sound.eject(!!wasCheating);
  ejectTimer = setTimeout(() => hideEjection(), 3900);
}

function hideEjection() {
  if (ejectTimer) {
    clearTimeout(ejectTimer);
    ejectTimer = null;
  }
  if (!ejectLayer) return;
  ejectLayer.hidden = true;
  ejectLayer.innerHTML = '';
}

function triggerVoteKick(targetSeat) {
  if (!G || paused || G.phase === 'dealing' || G.over) return;
  if (targetSeat < 1 || targetSeat > 3 || isSeatKicked(targetSeat)) return;
  if (G.phase !== 'play' || G.jokerPlan || G.showResult) return;
  if (onlineMode()) {
    if (!online.spectator && !hasMyKickVote(targetSeat)) sendAction('vote_kick', { target: targetSeat });
    return;
  }
  if (hasMyKickVote(targetSeat)) return;
  // Keep at least one opponent at the table: kicking the last bot would leave
  // the human playing alone with no turn order.
  const remainingSeats = [0, 1, 2, 3].filter((s) => s !== targetSeat && !isSeatKicked(s));
  if (remainingSeats.length <= 1) {
    sound.error();
    toast("You can't kick the last opponent.");
    render();
    return;
  }
  sound.voteAlarm();
  kickVotes[targetSeat] = [0];
  const wasCheating = isPlayerCheating(G, targetSeat) || cheatedSeats.has(targetSeat);
  const otherVoters = remainingSeats.filter(s => s !== 0 && !isSeatKicked(s));
  for (const voter of otherVoters) {
    if (wasCheating || Math.random() < 0.35) kickVotes[targetSeat].push(voter);
  }
  if (kickVotes[targetSeat].length < 2) {
    toast(`Vote to kick ${NAMES[targetSeat]}: 1/2`);
    render();
    return;
  }
  kickedSeats.add(targetSeat);
  if (Array.isArray(G.kicked)) G.kicked[targetSeat] = true;
  else {
    G.kicked = [false, false, false, false];
    for (const s of kickedSeats) G.kicked[s] = true;
  }
  if (activeAsk && (activeAsk.from === targetSeat || activeAsk.to === targetSeat)) activeAsk = null;
  if (airShow && (airShow.from === targetSeat || airShow.to === targetSeat)) airShow = null;
  showEjection({ targetSeat, name: NAMES[targetSeat], wasCheating, remainingSeats });
  if (G.turn === targetSeat) {
    const r = passTurnIntent(G);
    if (r.ok) adopt(r.state);
  }
  if (ser9aTarget === targetSeat) {
    ser9aTarget = remainingSeats.find((s) => s !== 0) || 1;
  }
  render();
}

// ---------- Ser9a mode (stealing mode) ----------

function ser9aReady() {
  if (onlineMode() && online.spectator) return false;
  if (isSeatKicked(0)) return false;
  return !!(G && G.ser9a && !paused && G.phase === 'play' && !G.over && !G.jokerPlan && !G.showResult);
}

// Throws are own-turn only: a steal never unlocks an out-of-turn throw.
function ser9aThrowReady() {
  return false;
}

// Local seats are relative to the viewer: 1 = right, 3 = left, 2 = opposite.
function neighbourSeat(a, b) {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || a >= 4 || b < 0 || b >= 4) return false;
  return (a + 1) % 4 === b || (a + 3) % 4 === b;
}

// Subtle fast steal flight for deck/pile/neighbor steals.
function ser9aFly(card, from, to, kind) {
  if (!fxLayer) return;
  if (kind === 'give') {
    ser9aGiveAnim(null, null, 1, card, from, to);
    return;
  }
  const el = kind === 'deck' || !card ? makeFlyBack(58) : makeFlyFace(card, W_HAND * 0.85);
  el.classList.add('fast-steal', `fast-${kind}`);
  fly(el, from, to, { rot0: rnd(-10, 10), rot1: rnd(-6, 6), arc: 18, dur: 180 });
}

// Ultra-fast (~220ms) streaking card trail visible to ALL 4 players on give/give_all.
function ser9aGiveAnim(fromSeat, toSeat, count = 1, card = null, fromPt = null, toPt = null) {
  if (!fxLayer) return;
  const from = fromPt || (fromSeat != null ? seatPos(fromSeat) : { x: FW / 2, y: FH - 130 });
  const to = toPt || (toSeat != null ? seatPos(toSeat) : { x: FW / 2, y: 100 });
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.max(24, Math.hypot(dx, dy));
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const n = Math.max(1, Math.min(4, Math.round(Number(count) || 1)));
  sound.giveZip(toSeat != null ? panFor(toSeat) * 0.65 : 0);

  // Sleek glowing streak line (~220ms)
  const streak = document.createElement('div');
  streak.className = 'give-streak';
  streak.style.width = `${dist.toFixed(1)}px`;
  streak.style.left = `${from.x.toFixed(1)}px`;
  streak.style.top = `${(from.y - 3).toFixed(1)}px`;
  streak.style.transform = `rotate(${ang.toFixed(1)}deg) scaleX(0)`;
  fxLayer.appendChild(streak);
  let streakDone = false;
  const killStreak = () => {
    if (streakDone) return;
    streakDone = true;
    if (streak.isConnected) streak.remove();
  };
  try {
    const a = streak.animate(
      [
        { transform: `rotate(${ang.toFixed(1)}deg) scaleX(0.08)`, opacity: 0 },
        { transform: `rotate(${ang.toFixed(1)}deg) scaleX(1)`, opacity: 0.95, offset: 0.35 },
        { transform: `rotate(${ang.toFixed(1)}deg) scaleX(0.18) translateX(${(dist * 0.82).toFixed(1)}px)`, opacity: 0 },
      ],
      { duration: 220, easing: 'cubic-bezier(.16,.84,.3,1)', fill: 'forwards' }
    );
    a.onfinish = killStreak;
    a.oncancel = killStreak;
    setTimeout(killStreak, 300);
  } catch {
    setTimeout(killStreak, 220);
  }

  // Fleeting card ghosts streaking along the trail (~220ms)
  for (let i = 0; i < n; i++) {
    const el = card && i === 0 ? makeFlyFace(card, 52) : makeFlyBack(46);
    el.classList.add('fast-steal', 'fast-give');
    setTimeout(() => {
      fly(el, from, to, {
        rot0: ang * 0.15 + (i - 0.5) * 14,
        rot1: ang * 0.08 + rnd(-12, 12),
        arc: 14 + i * 7,
        dur: 210 + i * 24,
        scale0: 0.92,
        scale1: 0.68,
        easing: 'cubic-bezier(.18,.9,.32,1)',
      });
    }, i * 28);
  }

  // Crisp fleeting +N flash at midpoint
  if (n > 1) {
    const badge = document.createElement('div');
    badge.className = 'give-count-flash';
    badge.textContent = `+${count}`;
    badge.style.left = `${(from.x + dx * 0.5).toFixed(1)}px`;
    badge.style.top = `${(from.y + dy * 0.5).toFixed(1)}px`;
    fxLayer.appendChild(badge);
    const killBadge = () => { if (badge.isConnected) badge.remove(); };
    try {
      const ba = badge.animate(
        [
          { transform: 'translate(-50%,-50%) scale(.5)', opacity: 0 },
          { transform: 'translate(-50%,-55%) scale(1.1)', opacity: 1, offset: 0.3 },
          { transform: 'translate(-50%,-95%) scale(.9)', opacity: 0 },
        ],
        { duration: 360, easing: 'ease-out', fill: 'forwards' }
      );
      ba.onfinish = killBadge;
      ba.oncancel = killBadge;
      setTimeout(killBadge, 440);
    } catch {
      setTimeout(killBadge, 340);
    }
  }
}

function ser9aDeckSteal() {
  if (!ser9aReady()) return;
  const st = ser9aStealStatus();
  if (!st.ok) {
    sound.error();
    toast(st.why);
    render();
    return;
  }
  const maxH = ser9aMaxFor(0);
  if (onlineMode()) {
    sendAction('ser9a-steal-deck');
    return;
  }
  const res = ser9aStealDeck(G, 0);
  if (!res.ok) return actionError(res);
  cheatedSeats.add(0);
  adopt(res.state);
  selected.clear();
  takeCacheState = null;
  const to = handSlotCenterId(G, res.card.id, []);
  ser9aFly(res.card, DECK, to, 'deck');
  sound.steal(0.35);
  G.msg = `You stole ${cardName(res.card)} from the deck (${G.hands[0].length}/${maxH}).`;
  render();
}

function ser9aPileSteal() {
  if (!ser9aReady()) return;
  const st = ser9aStealStatus();
  if (!st.ok) {
    sound.error();
    toast(st.why);
    render();
    return;
  }
  if (!G.pile.length) {
    sound.error();
    toast('There is no thrown card to take.');
    return;
  }
  const maxH = ser9aMaxFor(0);
  if (onlineMode()) {
    sendAction('ser9a-steal-pile');
    return;
  }
  const res = ser9aStealPile(G, 0);
  if (!res.ok) return actionError(res);
  cheatedSeats.add(0);
  adopt(res.state);
  selected.clear();
  takeCacheState = null;
  const to = handSlotCenterId(G, res.card.id, []);
  ser9aFly(res.card, { x: PILE.x, y: PILE.y }, to, 'pile');
  sound.steal(0);
  G.msg = `You stole ${cardName(res.card)} from the pile (${G.hands[0].length}/${maxH}).`;
  render();
}

function ser9aStealFrom(seat) {
  if (!ser9aReady()) return;
  if (isSeatKicked(seat)) return;
  if (seat !== 1 && seat !== 3) {
    toast('You can only steal from the player on your right or left.');
    return;
  }
  const st = ser9aStealStatus();
  if (!st.ok) {
    sound.error();
    toast(st.why);
    render();
    return;
  }
  const maxH = ser9aMaxFor(0);
  if (onlineMode()) {
    sendAction('ser9a-steal-neighbor', { from: seat });
    return;
  }
  const res = ser9aStealNeighbor(G, 0, seat);
  if (!res.ok) return actionError(res);
  cheatedSeats.add(0);
  adopt(res.state);
  selected.clear();
  takeCacheState = null;
  const to = handSlotCenterId(G, res.card.id, []);
  ser9aFly(res.card, seatPos(seat), to, 'neighbor');
  sound.steal(panFor(seat));
  G.msg = `You took a card from ${NAMES[seat]} (${G.hands[0].length}/${maxH}).`;
  render();
}

function ser9aGive(seat, card) {
  if (!ser9aReady() || !card || isSeatKicked(seat)) return;
  if (onlineMode()) {
    sendAction('ser9a-give', { to: seat, cardId: card.id });
    pending = pending.filter((id) => id !== card.id);
    selected.clear();
    render();
    return;
  }
  const from = handSlotCenterId(G, card.id, []);
  const res = ser9aGiveCard(G, 0, seat, card.id);
  if (!res.ok) return actionError(res);
  cheatedSeats.add(0);
  adopt(res.state);
  pending = pending.filter((id) => id !== card.id);
  selected.clear();
  ser9aGiveAnim(0, seat, 1, card, from, seatPos(seat));
  G.msg = `You gave ${cardName(card)} to ${NAMES[seat]}. Your hand: ${G.hands[0].length}/${ser9aMaxFor(0)}.`;
  render();
}

// ---------- Dual Chat (Table + Direct, NO /name) & Ser9a Card Ask / Give All ----------

const SUIT_WORDS = {
  '♥': 0, hearts: 0, heart: 0, h: 0,
  '♦': 1, diamonds: 1, diamond: 1, d: 1,
  '♣': 2, clubs: 2, club: 2, c: 2,
  '♠': 3, spades: 3, spade: 3, s: 3,
};

// "7♥", "7h", "7 of hearts", "Q♠" -> { r, s, code, text }.
function parseCardRef(text) {
  const m = String(text || '').match(/(?:^|[^\w])(10|[2-9]|[ajqk])\s*(?:of\s*)?(♥|♦|♣|♠|hearts?|diamonds?|clubs?|spades?|[hdsc](?![a-z]))/i);
  if (!m) return null;
  const r = { a: 1, j: 11, q: 12, k: 13 }[m[1].toLowerCase()] || Number(m[1]);
  const s = SUIT_WORDS[m[2].toLowerCase()];
  if (!r || s == null) return null;
  const code = `${RANK_LABEL[r]}${SUIT_SYMBOL[s]}`;
  return { r, s, code, label: code, text: code };
}

function normalizeAskCard(raw) {
  if (!raw) return null;
  const r = Number(raw.r ?? raw.rank) || 0;
  const s = raw.s != null ? Number(raw.s) : (raw.suit != null ? Number(raw.suit) : -1);
  if (r < 1 || r > 13 || s < 0 || s > 3) return null;
  const code = raw.label || raw.code || `${RANK_LABEL[r]}${SUIT_SYMBOL[s]}`;
  return { r, s, j: 0, code, label: code };
}

function cardThumbHTML(card, w = 26) {
  const norm = normalizeAskCard(card);
  if (!norm) return '';
  return `<div class="c card3d" style="${cardStyle(norm, w)}" aria-label="${escapeHTML(norm.code)}"></div>`;
}

// A neighbour hands a card to you (private direct chat request or Give All).
function ser9aNeighborGive(target, card) {
  if (!ser9aReady() || !card) return { ok: false, error: { message: 'No card to give.' } };
  const maxH = ser9aMaxFor(0);
  if (G.hands[0].length >= maxH) return { ok: false, error: { message: `Your hand is full (${maxH} cards max).` } };
  const res = ser9aGiveCard(G, target, 0, card.id);
  if (!res.ok) return res;
  cheatedSeats.add(target);
  adopt(res.state);
  pending = pending.filter((id) => id !== res.card.id);
  selected.clear();
  takeCacheState = null;
  const to = handSlotCenterId(G, res.card.id, []);
  ser9aGiveAnim(target, 0, 1, res.card, seatPos(target), to);
  G.msg = `${NAMES[target]} gave you ${cardName(res.card)} (${G.hands[0].length}/${maxH}).`;
  return res;
}

function ser9aAskCard(toSeat, ref) {
  if (!G || !G.ser9a || !ref) return;
  if (!neighbourSeat(0, toSeat) || isSeatKicked(toSeat)) {
    sound.error();
    toast('In Ser9a you can only ask the player on your right or your left.');
    render();
    return;
  }
  const card = normalizeAskCard(ref);
  if (!card) return;
  if (onlineMode()) {
    sendAction('ser9a_ask', { to: toSeat, card: { s: card.s, r: card.r } });
    return;
  }
  const matches = (G.hands[toSeat] || []).filter((c) => !c.j && c.r === card.r && c.s === card.s);
  activeAsk = {
    askId: `local-${Date.now()}`,
    from: 0,
    to: toSeat,
    fromName: NAMES[0] || 'You',
    toName: NAMES[toSeat],
    card,
    role: 'asker',
    canGiveAll: false,
    matchCount: matches.length,
    ts: Date.now(),
  };
  ser9aChat.push({ from: 0, to: toSeat, text: `Do you have ${card.code}?`, card, channel: 'direct', private: true });
  if (matches.length) {
    ser9aChat.push({
      from: toSeat,
      to: 0,
      text: `Yes, I have ${matches.length}× ${card.code}. Look!`,
      card,
      canGiveAll: true,
      askId: activeAsk.askId,
      channel: 'direct',
      private: true,
    });
    // The bot lays the asked card in the air in front of you.
    airShow = {
      askId: activeAsk.askId,
      from: toSeat,
      to: 0,
      card: { ...card },
      cardId: matches[0].id,
      ts: Date.now(),
    };
  } else {
    ser9aChat.push({ from: toSeat, to: 0, text: `No, I don't have ${card.code}.`, card, channel: 'direct', private: true });
  }
  sound.whisper();
  if (ser9aChat.length > 80) ser9aChat = ser9aChat.slice(-80);
  render();
}

function ser9aGiveAll(askObj = activeAsk) {
  if (!askObj || !G || !G.ser9a) return;
  const card = normalizeAskCard(askObj.card);
  if (!card) return;
  if (onlineMode()) {
    sendAction('give_all', {
      askId: askObj.askId,
      to: askObj.role === 'target' ? askObj.from : askObj.to,
      card: { s: card.s, r: card.r },
    });
    activeAsk = null;
    render();
    return;
  }
  // Local mode: transfer all matching cards between target and asker (works both directions)
  const giver = askObj.role === 'target' ? 0 : askObj.to;
  const receiver = askObj.role === 'target' ? askObj.from : 0;
  if (!neighbourSeat(giver, receiver)) {
    sound.error();
    toast('You can only give cards to the player on your right or your left.');
    activeAsk = null;
    render();
    return;
  }
  const matches = (G.hands[giver] || []).filter((c) => !c.j && c.r === card.r && c.s === card.s);
  if (!matches.length) {
    toast(`No ${card.code} left to give.`);
    activeAsk = null;
    render();
    return;
  }
  const maxR = ser9aMaxFor(receiver);
  let moved = 0;
  for (const c of matches) {
    if (G.hands[receiver].length >= maxR) break;
    const res = ser9aGiveCard(G, giver, receiver, c.id);
    if (!res.ok) break;
    adopt(res.state);
    moved++;
  }
  if (moved > 0) {
    cheatedSeats.add(giver);
    pending = [];
    selected.clear();
    takeCacheState = null;
    const fromAir = airShow && Number(airShow.cardId) === Number(matches[0].id) ? airPos(airShow.to) : null;
    airShow = null;
    ser9aGiveAnim(giver, receiver, moved, card, fromAir, null);
    ser9aChat.push({ from: giver, to: receiver, text: `Sent ${moved}× ${card.code}`, card, channel: 'direct', private: true });
    G.msg = `${NAMES[giver]} gave ${moved}× ${card.code} to ${NAMES[receiver]}.`;
  } else {
    sound.error();
    toast(`${NAMES[receiver]}'s hand is full (${maxR} max).`);
  }
  activeAsk = null;
  render();
}

// ---------- Ser9a "show the asked card in the air" ----------

// Where the floating card hovers in front of each local seat (frame units).
function airPos(seat) {
  if (seat === 0) return { x: FW / 2, y: FH / 2 - 6 };
  if (seat === 1) return { x: FW - 480, y: FH / 2 - 10 };
  if (seat === 2) return { x: FW / 2, y: 304 };
  return { x: 430, y: FH / 2 - 10 };
}

function airShowHTML() {
  if (!G || !G.ser9a || !airShow) return '';
  if (onlineMode() && online.spectator) return '';
  if (airShow.from !== 0 && airShow.to !== 0) return '';
  const card = normalizeAskCard(airShow.card);
  if (!card) return '';
  const pos = airPos(airShow.to);
  const imAsker = airShow.to === 0;
  const imOwner = airShow.from === 0;
  const giverName = escapeHTML(NAMES[airShow.from] || 'Player');
  const askerName = escapeHTML(NAMES[airShow.to] || 'Player');
  const label = imAsker ? `${giverName} is showing you` : `Showing ${askerName}`;
  return `<div class="air-show ${imAsker ? 'is-asker' : 'is-owner'}" style="left:${pos.x.toFixed(0)}px;top:${pos.y.toFixed(0)}px" role="status" aria-live="polite">
    <div class="air-label">${label} <b>${escapeHTML(card.code)}</b></div>
    <div class="air-card-wrap">
      <div class="air-card c card3d${imOwner ? ' is-drag' : ''}"${imOwner ? ' data-drag="air"' : ''} style="${cardStyle(card, 92)}"${imOwner ? ' title="Drag back to your hand to take it back"' : ''}></div>
    </div>
    <div class="air-actions">
      ${imAsker ? `<button type="button" class="air-btn accept" data-action="air-accept">Give it to me</button>
        <button type="button" class="air-btn decline" data-action="air-decline">No thanks</button>` : ''}
      ${imOwner ? `<button type="button" class="air-btn back" data-action="air-takeback">Take back</button>
        <span class="air-wait">Waiting for ${askerName}…</span>` : ''}
    </div>
  </div>`;
}

// The target drags the asked card to the asker (or presses "Show card"): the
// card hovers in the air in front of the asker. Only for a real ask.
function showAskedCard(askerSeat, card) {
  if (!G || !G.ser9a || !card || !activeAsk || !onlineMode()) return false;
  if (activeAsk.role !== 'target' || activeAsk.from !== askerSeat) return false;
  const want = normalizeAskCard(activeAsk.card);
  if (!want || want.r !== card.r || want.s !== card.s) return false;
  sendAction('ser9a_show', { askId: activeAsk.askId, to: askerSeat, cardId: card.id });
  toast(`Showing ${cardName(card)} in the air…`);
  return true;
}

// The asker takes the hovering card: the giver slides it over.
function acceptAirShow() {
  if (!airShow || !G || !G.ser9a) return;
  if (onlineMode()) {
    sendAction('ser9a_show_accept');
    return;
  }
  const card = normalizeAskCard(airShow.card);
  if (!card) {
    airShow = null;
    render();
    return;
  }
  // Local game: the bot is the giver, you are the asker.
  ser9aGiveAll({ askId: airShow.askId, role: 'asker', from: 0, to: airShow.from, card });
}

// The asker says no: the card flies back to the giver.
function declineAirShow() {
  if (!airShow) return;
  if (onlineMode()) {
    sendAction('ser9a_show_cancel');
    return;
  }
  const show = airShow;
  airShow = null;
  activeAsk = null;
  const card = normalizeAskCard(show.card);
  if (card) ser9aFly(card, airPos(show.to), seatPos(show.from), 'neighbor');
  sound.deselect();
  toast('The card goes back to their hand.');
  render();
}

// The giver drags the hovering card back (or presses "Take back").
function takeBackAirShow() {
  if (!airShow) return;
  if (onlineMode()) {
    sendAction('ser9a_show_cancel');
    return;
  }
  airShow = null;
  activeAsk = null;
  render();
}

// Dual Chat sender: NO `/name` needed! Pick Table or Direct tab + player pill.
function sendDualChat(text) {
  const body = String(text || '').trim().slice(0, 240);
  if (!body) return;
  const clear = () => {
    const el = document.getElementById('chat-input');
    if (el) {
      el.value = '';
      el.focus({ preventScroll: true });
    }
  };
  if (chatMode === 'table') {
    if (onlineMode()) {
      if (!online.ws || online.ws.readyState !== WebSocket.OPEN) return;
      try {
        online.ws.send(JSON.stringify({ type: 'chat', channel: 'table', text: body }));
      } catch {}
    } else {
      tableChat.push({ seat: 0, name: NAMES[0] || 'You', text: body, channel: 'table', private: false });
      if (tableChat.length > 80) tableChat = tableChat.slice(-80);
      sound.click();
    }
    clear();
    render();
    return;
  }
  // Direct chat mode (no /name required!). In Ser9a it is neighbour-only.
  const directSeats = G && G.ser9a ? [1, 3] : [1, 2, 3];
  let target = ser9aTarget;
  if (!directSeats.includes(target) || isSeatKicked(target)) {
    target = directSeats.find((s) => !isSeatKicked(s));
  }
  if (!target) {
    sound.error();
    toast(G && G.ser9a ? 'In Ser9a you can only chat privately with your right or left neighbour.' : 'No player is available for a direct message.');
    render();
    return;
  }
  ser9aTarget = target;
  if (onlineMode()) {
    if (!online.ws || online.ws.readyState !== WebSocket.OPEN) return;
    try {
      // The server turns a card mention into a private Ser9a ask (or a bot reply)
      // exactly once, so the client must not send a second ser9a_ask action here.
      online.ws.send(JSON.stringify({ type: 'chat', channel: 'direct', to: target, text: body }));
    } catch {}
    clear();
    render();
    return;
  }
  // Local/offline direct chat
  const ref = G && G.ser9a ? parseCardRef(body) : null;
  if (ref) {
    ser9aAskCard(target, ref);
    clear();
    return;
  }
  ser9aChat.push({ from: 0, to: target, text: body, channel: 'direct', private: true });
  ser9aChat.push({ from: target, to: 0, text: 'Got it! Ask a card like 7♥ or Q♠.', channel: 'direct', private: true });
  sound.whisper();
  if (ser9aChat.length > 80) ser9aChat = ser9aChat.slice(-80);
  clear();
  render();
}

// Bots also steal (up to 18/19 limit) in Ser9a mode, skipping kicked seats.
function scheduleSer9aBot() {
  if (!G || !G.ser9a || onlineMode() || ser9aBotTimer) return;
  const g = G;
  const s = seq;
  ser9aBotTimer = later(() => {
    ser9aBotTimer = null;
    if (G !== g || seq !== s || !G || !G.ser9a || G.phase !== 'play' || G.over || G.jokerPlan || G.showResult) return;
    if (drag) {
      scheduleSer9aBot();
      return;
    }
    const seats = [1, 2, 3].filter((x) => !isSeatKicked(x) && G.hands[x].length < ser9aMaxFor(x));
    if (seats.length && Math.random() < 0.72) {
      const seat = seats[Math.floor(Math.random() * seats.length)];
      const canDeck = G.stock.length > 0 || G.pile.length > 0;
      const canPile = G.pile.length > 0;
      const neighbours = [1, -1]
        .map((d) => (seat + d + 4) % 4)
        .filter((v) => !isSeatKicked(v) && G.hands[v] && G.hands[v].length > 0);
      const roll = Math.random();
      const victim = neighbours.length && roll < 0.36 ? neighbours[Math.floor(Math.random() * neighbours.length)] : null;
      let res = null;
      if (victim != null) {
        res = ser9aStealNeighbor(G, seat, victim);
        if (res.ok) {
          cheatedSeats.add(seat);
          adopt(res.state);
          ser9aFly(res.card, seatPos(victim), seatPos(seat), 'neighbor');
        }
      } else if (canDeck && Math.random() < 0.62) {
        res = ser9aStealDeck(G, seat);
        if (res.ok) {
          cheatedSeats.add(seat);
          adopt(res.state);
          ser9aFly(res.card, DECK, seatPos(seat), 'deck');
        }
      } else if (canPile) {
        res = ser9aStealPile(G, seat);
        if (res.ok) {
          cheatedSeats.add(seat);
          adopt(res.state);
          ser9aFly(res.card, { x: PILE.x, y: PILE.y }, seatPos(seat), 'pile');
        }
      }
      if (res && res.ok) {
        takeCacheState = null;
        render();
      }
    }
    scheduleSer9aBot();
  }, 4800 + Math.random() * 4200);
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
  if (!drag || drag.kind !== 'hand') return;
  const f = toFrame(e.clientX, e.clientY);
  if (f.y < HAND_BASE - 20) return;
  const vis = visibleHand().slice();
  const inBlock = (c) => drag.cards.some((x) => x.id === c.id);
  const block = vis.filter(inBlock);
  if (!block.length) return;
  const rest = vis.filter((c) => !inBlock(c));
  const { step, start } = handSlotInfo(vis.length);
  const right = start + (vis.length - 1) * step + W_HAND;
  if (f.x < start - 90 || f.x > right + 90) return;
  const idx = clamp(Math.round((f.x - (start + W_HAND / 2)) / step), 0, rest.length);
  const order = [...rest.slice(0, idx), ...block, ...rest.slice(idx)];
  const pendingCards = G.hands[0].filter((c) => pending.includes(c.id));
  const next = [...order, ...pendingCards];
  if (next.every((c, i) => G.hands[0][i] && G.hands[0][i].id === c.id)) return;
  G.hands[0] = next;
  drag.reordered = true;
  applyHandOrder();
}

function zoneAt(x, y) {
  const els = stage.querySelectorAll('[data-zone]');
  const prio = { meld: 0, stage: 1, pile: 2, hand: 3 };
  let best = null;
  let bestP = 99;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    const scroller = el.closest('.meld-rail-scroll, .man3a-slot-cards, .opponent-meld-cards, .meldzone .meld-list');
    if (scroller) {
      const clip = scroller.getBoundingClientRect();
      if (x < clip.left || x > clip.right || y < clip.top || y > clip.bottom) continue;
    }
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

function inCenterArea(f) {
  const el = stage.querySelector('.center-pile');
  if (el) {
    const r = el.getBoundingClientRect();
    const a = toFrame(r.left, r.top), b = toFrame(r.right, r.bottom);
    return Math.abs(f.x - (a.x + b.x) / 2) < (b.x - a.x) * 262 / 260 &&
      Math.abs(f.y - (a.y + b.y) / 2) < (b.y - a.y) * 182 / 220;
  }
  return Math.abs(f.x - PILE.x) < 262 && Math.abs(f.y - PILE.y) < 182;
}

// True only when the dropped card is a real placement on that meld. The meld
// has one reading: the card fits at an end or in the Joker's seat.
function cardFitsMeld(card, meldCards) {
  return canExtendMeld(meldCards, card);
}

function centerPlacementAttempt(cards) {
  if (!G || !cards || !cards.length) return false;
  if (cards.length > 1) {
    const ev = evaluateStage(G, 0, cards.map((c) => c.id));
    if (ev.meldValid) return true;
  }
  return cards.some((card) => G.melds.some((m) => cardFitsMeld(card, m.cards)));
}

// A card that belongs to the remaining Farcha plan: dropping it on a table
// meld should continue the Farcha lay instead of trying to extend the meld.
function isFarchaPlanCard(card) {
  const f = G && G.farchaOption;
  if (!f || f.seat !== 0 || !Array.isArray(f.groups)) return false;
  return f.groups.some((group) => group.some((c) => c.id === card.id));
}

function nearDeck(f) {
  return Math.hypot(f.x - DECK.x, f.y - DECK.y) < 210;
}

// The centre is for throwing only. A placement attempt is refused, the cards
// stay in hand and the seat takes an immediate, repeatable +50.
function centerPenaltyAction() {
  sound.error();
  if (onlineMode()) {
    render();
    sendAction('centerPenalty');
    return;
  }
  const res = centerPenalty(G, 0);
  if (!res.ok) {
    render();
    return actionError(res);
  }
  adopt(res.state);
  penaltyBubble(0, res.penalty);
  render();
}

function stopDragFrame() {
  if (dragFrame) cancelAnimationFrame(dragFrame);
  dragFrame = 0;
  dragPoint = null;
}

function flushDeferredRender() {
  if (!deferredRender) return;
  deferredRender = false;
  queueMicrotask(() => { if (!drag) render(); });
}

function cancelDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  stopDragFrame();
  try { if (hero.hasPointerCapture(d.pointerId)) hero.releasePointerCapture(d.pointerId); } catch {}
  if (d.hot) d.hot.classList.remove('drop-hot');
  d.el.classList.remove('dragging-card');
  root.classList.remove('dragging-cards');
  ghostEl.innerHTML = '';
  flushDeferredRender();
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
  if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
  if (drag) cancelDrag();
  sound.unlock();
  if (paused || !G || G.showResult || G.jokerPlan) return;
  if (onlineMode() && online.spectator) return;
  if (G.phase === 'dealing') {
    finishDeal();
    return;
  }
  if (G.phase !== 'play' || G.over || drag) return;
  const el = e.target.closest('[data-drag]');
  if (!el) return;
  const kind = el.dataset.drag;
  // Strict turn gating: hand cards can always be reordered/selected, a shown
  // card can be dragged back, and in Ser9a the deck is draggable for the one
  // allowed steal. Drawing stays gated to your own turn.
  const canStockSteal = kind === 'stock' && ser9aReady() && ser9aStealStatus().ok;
  if (G.turn !== 0 && kind !== 'hand' && kind !== 'pending' && kind !== 'air' && !canStockSteal) {
    if (kind === 'stock') {
      const st = ser9aReady() ? ser9aStealStatus() : null;
      sound.error();
      toast(st && st.why ? st.why : `Wait for your turn (${NAMES[G.turn]} is playing).`);
      render();
    }
    return;
  }
  let card = null;
  let cards = [];
  if (kind === 'air') {
    if (!airShow || airShow.from !== 0) return;
    card = normalizeAskCard(airShow.card);
    if (!card) return;
    cards = [card];
  } else if (kind === 'stock') {
    card = G.stock[G.stock.length - 1] || null;
    // When the deck is empty, drawing shuffles the thrown pile into a new
    // deck, so it stays draggable as long as cards remain.
    if (stockLeft() <= 0 && !G.pile.length) {
      sound.error();
      G.msg = 'The deck is empty and there is nothing on the pile to reshuffle.';
      render();
      return;
    }
  } else {
    card = G.hands[0].find((c) => c.id === +el.dataset.id) || null;
    if (!card) return;
    if (kind === 'hand') {
      cards = selected.has(card.id) ? G.hands[0].filter((c) => selected.has(c.id)) : [card];
    } else if (kind === 'pending') {
      cards = pendingGroups().find(group => group.some(c => c.id === card.id)) || [card];
    } else cards = [card];
  }

  e.preventDefault();
  sound.pick();
  const r = el.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width;
  const fy = (e.clientY - r.top) / r.height;
  const gw = kind === 'stock' ? W_STOCK : kind === 'pending' ? (parseFloat(el.style.width) || W_PEND) : kind === 'air' ? 92 : W_HAND;
  const gh = gw * CARD_R;
  drag = {
    pointerId: e.pointerId,
    turn: G.turn,
    round: G.round,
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
    lastX: e.clientX,
    lastY: e.clientY,
    lastT: performance.now(),
    vx: 0,
    vy: 0,
    power: 1,
  };
  try { hero.setPointerCapture(e.pointerId); } catch {}
}

window.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <= (e.pointerType === 'touch' ? 8 : 5)) return;
    drag.moved = true;
    drag.el.classList.add('dragging-card');
    root.classList.add('dragging-cards');
    buildGhost();
  }
  const now = performance.now();
  const dt = Math.max(1, now - drag.lastT);
  const ivx = (e.clientX - drag.lastX) / dt;
  const ivy = (e.clientY - drag.lastY) / dt;
  drag.vx = drag.vx * 0.6 + ivx * 0.4;
  drag.vy = drag.vy * 0.6 + ivy * 0.4;
  drag.power = clamp(Math.hypot(drag.vx, drag.vy) * 1.6 + 0.65, 0.6, 1.9);
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
  drag.lastT = now;
  dragPoint = { clientX: e.clientX, clientY: e.clientY };
  if (!dragFrame) dragFrame = requestAnimationFrame(() => {
    dragFrame = 0;
    if (!drag || !dragPoint) return;
    const p = dragPoint;
    const zone = zoneAt(p.clientX, p.clientY);
    moveGhost(p);
    if (drag.moved && drag.kind === 'hand') tryReorder(p);
    setHot(zone);
  });
});

function overVisibleHand(x, y) {
  const rects = [...stage.querySelectorAll('.handcard')].map(el => el.getBoundingClientRect());
  return pointInRects(x, y, rects, 14);
}

function returnPendingCards(cards) {
  const ids = new Set(cards.map(c => c.id));
  const sources = new Map(cards.map(c => [c.id, cardSource(c.id)]));
  pending = pending.filter(id => !ids.has(id));
  for (const id of ids) {
    pendingFrom.delete(id);
    meldSlotHints.delete(id);
    enterIds.add(id);
    enterDelay.set(id, 0);
    enterFrom.set(id, sources.get(id));
  }
  sound.deselect();
  G.msg = 'Meld returned to your Kaf.';
  render();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
}

window.addEventListener('pointerup', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const d = drag;
  if (d.moved && d.kind === 'hand') tryReorder(e);
  stopDragFrame();
  drag = null;
  try { if (hero.hasPointerCapture(d.pointerId)) hero.releasePointerCapture(d.pointerId); } catch {}
  flushDeferredRender();
  root.classList.remove('dragging-cards');
  if (d.hot) d.hot.classList.remove('drop-hot');
  d.el.classList.remove('dragging-card');
  ghostEl.innerHTML = '';
  if (!G) return;

  if (d.kind === 'air') {
    const z = zoneAt(e.clientX, e.clientY);
    const zname = z ? z.dataset.zone : null;
    const f = toFrame(e.clientX, e.clientY);
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const ownChip = over && over.closest ? over.closest('.chip[data-seat="0"]') : null;
    if (zname === 'hand' || ownChip || (zname === null && f.y > FH - 260)) takeBackAirShow();
    else render();
    return;
  }

  if (d.kind === 'stock') {
    const z = zoneAt(e.clientX, e.clientY);
    const zname = z ? z.dataset.zone : null;
    if (!d.moved || zname === 'hand') {
      if (G.ser9a && ser9aReady()) {
        ser9aDeckSteal();
        return;
      }
      if (!humanTurnReady()) {
        sound.error();
        toast(`Wait for your turn (${NAMES[G.turn]} is playing).`);
        render();
        return;
      }
      humanDraw();
    } else render();
    return;
  }

  if (!d.moved) {
    if (d.kind === 'hand') {
      toggleSelect(d.card);
      refreshSelection();
    } else if (d.kind === 'pending') returnPendingCards(d.cards);
    else render();
    return;
  }

  const zone = zoneAt(e.clientX, e.clientY);
  const zname = zone ? zone.dataset.zone : null;
  const f = toFrame(e.clientX, e.clientY);
  const power = d.power || 1;
  if (d.kind === 'hand') {
    lastDrop = {
      zname, fx: +f.x.toFixed(1), fy: +f.y.toFixed(1), ids: d.cards.map((c) => c.id),
      ready: humanTurnReady(), multi: d.cards.length > 1, center: inCenterArea(f),
      placement: centerPlacementAttempt(d.cards), melds: G.melds.map((m) => m.cards.map((c) => c.id)),
      turn: G.turn,
    };
  }
  if (d.kind === 'hand' && !d.wasSelected && selected.size) selected.clear();

  // Ser9a: give a card to the neighbour on your right or left by dropping it
  // on their name plate.
  if (d.kind === 'hand' && d.cards.length === 1 && G.ser9a) {
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const seatEl = over && over.closest ? over.closest('.chip[data-seat]') : null;
    const seat = seatEl ? +seatEl.dataset.seat : null;
    // Dropping the asked card on the asker shows it in the air (not a give yet).
    if (seat && seat !== 0 && showAskedCard(seat, d.card)) return;
    const bannerEl = over && over.closest ? over.closest('.ser9a-ask-banner') : null;
    if (bannerEl && activeAsk && showAskedCard(activeAsk.from, d.card)) return;
    if (ser9aReady() && (seat === 1 || seat === 3)) {
      ser9aGive(seat, d.card);
      return;
    }
  }

  // Dropping cards in the middle as a placement is refused (+50) only when
  // those cards really belong on a meld. A plain throw in the centre is just
  // a throw, and with no meld able to take the card there is never a penalty.
  const canAct = humanTurnReady() || ser9aThrowReady();
  if (d.kind === 'hand' && canAct) {
    const multi = d.cards.length > 1;
    const centerDrop =
      zname !== 'stage' && zname !== 'meld' && zname !== 'hand' && inCenterArea(f);
    // Dropping the last card(s) from your hand in the centre is always a
    // closing throw, never a meld placement: a player must keep one card, so
    // there is nothing to place. This is what wrongly added +50 on the final
    // card of a round.
    const canPlaceInCentre = !G.farchaLaid && G.hands[0].length > d.cards.length;
    if (humanTurnReady() && canPlaceInCentre && centerDrop && centerPlacementAttempt(d.cards)) {
      selected.clear();
      centerPenaltyAction();
      return;
    }
    if (centerDrop && !multi) {
      humanThrow(d.card, false, d.src, power);
      return;
    }
    if (centerDrop || (zname === 'pile' && multi)) {
      selected.clear();
      if (multi) toast('Throw one card, or lay a valid meld on your meld area.');
      render();
      return;
    }
  }

  if (d.kind === 'pending') {
    if (overVisibleHand(e.clientX, e.clientY) || zname === 'hand') {
      returnPendingCards(d.cards);
    } else if (zname === 'stage') {
      hintMeldSlot(pendingGroups(), new Set(d.cards.map(c => c.id)), Number(zone.dataset.slot));
      render();
    } else if (zname === 'meld') addCardsToMeld(d.cards, +zone.dataset.meld);
    else if (zname === 'pile' || (zname === null && nearDeck(f))) {
      if (d.cards.length > 1) {
        toast('Return the meld to your Kaf to throw a single card.');
        render();
        return;
      }
      pending = pending.filter((id) => id !== d.card.id);
      humanThrow(d.card, false, d.src, power);
    } else {
      render();
    }
    return;
  }

  if (zname === 'pile') humanThrow(d.card, false, d.src, power);
  else if (zname === 'stage') stageCards(d.cards, f, Number(zone.dataset.slot));
  else if (zname === 'meld') {
    if (G.farchaOption && G.farchaOption.seat === 0 && d.cards.every(isFarchaPlanCard)) stageCards(d.cards, f);
    else addCardsToMeld(d.cards, +zone.dataset.meld);
  } else if (zname === null && nearDeck(f)) humanThrow(d.card, false, d.src, power);
  else if (zname === 'hand' || d.reordered) {
    selected.clear();
    render();
  }
});

window.addEventListener('pointercancel', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  cancelDrag();
});
hero.addEventListener('lostpointercapture', (e) => {
  if (drag && drag.pointerId === e.pointerId) cancelDrag();
});
window.addEventListener('blur', cancelDrag);
document.addEventListener('visibilitychange', () => { if (document.hidden) cancelDrag(); });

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
  if (phoneMedia.matches && !isFullscreen() && !installedApp()) {
    enterPhoneFullscreen(true);
    return;
  }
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

function controlsHTML() {
  const mSnap = music.snapshot();
  return `<div class="table-controls">
    <button class="sndbtn ${sound.enabled ? '' : 'off'}" data-action="sound" title="${sound.enabled ? 'Sound on' : 'Sound off'}" aria-label="${sound.enabled ? 'Sound on. Turn sound off' : 'Sound off. Turn sound on'}">${SOUND_ON}${SOUND_OFF}</button>
    <button class="sndbtn musicbtn ${!mSnap.musicOn && !mSnap.ambienceOn ? 'is-off' : ''}" data-action="audio-panel" title="Music &amp; sound" aria-label="Music and sound" aria-haspopup="dialog" aria-expanded="${audioOpen}">${MUSIC_ICON}</button>
    <button class="sndbtn fsbtn ${isFullscreen() ? 'is-on' : ''}" data-action="fullscreen" title="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-label="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-pressed="${isFullscreen()}">${FS_ENTER_ICON}${FS_EXIT_ICON}</button>
    ${G ? `<button class="sndbtn menubtn" data-action="pause" title="Pause (Esc)" aria-label="Pause menu" aria-haspopup="dialog">${MENU_ICON}</button>` : ''}
  </div>`;
}

function countFor(i) {
  const spectator = onlineMode() && online.spectator;
  if ((i !== 0 || spectator) && G.handCounts && G.handCounts[i] != null) return G.handCounts[i];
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
  const kicked = isSeatKicked(i);
  const active = !kicked && G.turn === i && !G.over && !G.showResult && !G.jokerPlan;
  const cls = i === 1 ? 'seat1' : i === 2 ? 'seat2' : 'seat3';
  const n = countFor(i);
  const maxH = G.ser9a ? ser9aMaxFor(i) : 0;
  const isJarey = G.dealer === i;
  const countCls = G.ser9a && n >= maxH ? 'at-max' : G.ser9a && n >= maxH - 1 ? 'near-max' : '';
  const canSteal =
    !kicked && G.ser9a && !(onlineMode() && online.spectator) && (i === 1 || i === 3) && G.phase === 'play' && !G.over && !G.jokerPlan && !G.showResult;
  const stealSt = canSteal ? ser9aStealStatus() : null;
  const steal = canSteal
    ? `<button class="steal-btn ${stealSt.ok ? '' : 'is-off'}" data-action="ser9a-steal" data-seat="${i}" title="${escapeHTML(stealSt.why)}" aria-label="Take a random card from ${escapeHTML(NAMES[i])}">Take</button>`
    : '';
  const canKick = !kicked && !(onlineMode() && online.spectator) && playing && !G.over && !G.jokerPlan && !G.showResult;
  const kickBtn = canKick
    ? `<button class="kick-btn" data-action="vote-kick" data-seat="${i}" ${hasMyKickVote(i) ? 'disabled' : ''} title="Vote to kick ${escapeHTML(NAMES[i])}" aria-label="Vote to kick ${escapeHTML(NAMES[i])}">Vote kick ${kickVoteCount(i) ? `${kickVoteCount(i)}/2` : ''}</button>`
    : '';
  const actions = kickBtn || steal ? `<div class="chip-actions">${kickBtn}${steal}</div>` : '';
  return `<div class="chip ${cls} ${active && playing ? 'active' : ''} ${kicked ? 'kicked' : ''} ${actions ? 'has-actions' : ''}" data-seat="${i}">
    <div class="avatar">${escapeHTML((NAMES[i] || '?')[0])}</div>
    <div class="chip-txt">
      <div class="chip-name">${escapeHTML(NAMES[i])}${kicked ? '<span class="chip-kicked-tag">Out</span>' : ''}</div>
      <div class="chip-meta">
        <span class="chip-count ${countCls}">${G.ser9a ? `${n}/${maxH}` : `${n} card${n === 1 ? '' : 's'}`}</span>
        ${isJarey ? '<span class="jarey-pill">Jarey</span>' : ''}
      </div>
    </div>
    ${actions}
  </div>`;
}

function youChipHTML() {
  const playing = G.phase === 'play';
  const watching = onlineMode() && online.spectator;
  const kicked = isSeatKicked(0);
  const active = !kicked && G.turn === 0 && !G.over && !G.showResult && !G.jokerPlan;
  const n = countFor(0);
  const maxH = G.ser9a ? ser9aMaxFor(0) : 0;
  const isJarey = G.dealer === 0;
  const countCls = G.ser9a && n >= maxH ? 'at-max' : G.ser9a && n >= maxH - 1 ? 'near-max' : '';
  return `<div class="chip you ${watching ? 'watching' : ''} ${active && playing ? 'active' : ''} ${kicked ? 'kicked' : ''}" data-seat="0">
    <div class="avatar">${escapeHTML((NAMES[0] || 'Y')[0])}</div>
    <div class="chip-txt">
      <div class="chip-name">${escapeHTML(NAMES[0] || 'You')}${kicked ? '<span class="chip-kicked-tag">Out</span>' : ''}</div>
      <div class="chip-meta">
        <span class="chip-count ${countCls}">${G.ser9a ? `${n}/${maxH}` : `${n} card${n === 1 ? '' : 's'}`}</span>
        ${isJarey ? '<span class="jarey-pill">Jarey</span>' : ''}
      </div>
    </div>
  </div>`;
}

// Opponents' hands show card backs only, including in online rooms.
function opponentHandHTML(seat) {
    const count = countFor(seat);
    if (!count || isSeatKicked(seat)) return '';
    const shown = Math.min(count, 19);
    const back = tableLayout.backWidth;
    const step = shown > 1 ? Math.min(14, tableLayout.backSpread / (shown - 1)) : 0;
    const width = back + (shown - 1) * step;
    const cards = Array.from({ length: shown }, (_, i) => {
      const k = i - (shown - 1) / 2;
      return `<i class="back3d" style="left:${i * step}px;width:${back}px;height:${back * CARD_R}px;top:${Math.min(10, k * k * .12)}px;transform:rotate(${k * 1.7}deg);z-index:${i}"></i>`;
    }).join('');
    return `<div class="opponent-hand opponent-hand-${seat}" role="img" aria-label="${escapeHTML(NAMES[seat])}: ${count} hidden cards"><div class="opponent-fan" style="width:${width}px">${cards}</div></div>`;
}

function opponentHandsHTML() {
  return [1, 2, 3].map(opponentHandHTML).join('');
}

// During the deal, update only the receiving hand and its count.
function renderDealHands(seat) {
  const chip = stage.querySelector(`.chip[data-seat="${seat}"]`);
  const badge = chip?.querySelector('.chip-count');
  const n = countFor(seat);
  if (badge) badge.textContent = G.ser9a ? `${n}/${ser9aMaxFor(seat)}` : `${n} card${n === 1 ? '' : 's'}`;
  if (seat === 0) {
    stage.querySelectorAll('.handcard').forEach(el => el.remove());
    stage.querySelector('.deck-stack')?.insertAdjacentHTML('beforebegin', handHTML());
  } else {
    const old = stage.querySelector(`.opponent-hand-${seat}`);
    if (old) old.outerHTML = opponentHandHTML(seat);
    else chip?.insertAdjacentHTML('beforebegin', opponentHandHTML(seat));
  }
}

function reactBarHTML() {
  return `<div class="reactbar">${REACTIONS.map(
    (r, i) => `<button class="react-btn" data-action="react" data-r="${i}" title="${r.word}">${r.e}</button>`
  ).join('')}</div>`;
}

function meldKey(m) {
  return `${m.owner}:${m.cards.map((c) => c.id).join(',')}`;
}

// One table meld. `opt` lets a meld slot scale cards down to fit; felt zones
// use the shared W_MELD size. Cards are always shown in run/set order so a
// Joker sits inside its run and an Ace only ends a run where the rules allow.
function meldHTML(m, idx, opt = null) {
  const key = meldKey(m);
  const isNew = !seenMelds.has(key);
  seenMelds.add(key);
  const w = opt ? opt.w : W_MELD;
  const lap = opt ? opt.lap : 14;
  const cards = orderMeldCards(m.cards)
    .map((c, i) => {
      const lapStyle = i ? `margin-left:-${lap}px;` : '';
      return `<div class="c card3d" style="--i:${i};${lapStyle}${cardStyle(c, w)}"></div>`;
    })
    .join('');
  return `<div class="meld owner${m.owner} ${isNew ? 'meld-new' : ''}" data-zone="meld" data-meld="${idx}" aria-label="${escapeHTML(NAMES[m.owner])} meld">${cards}</div>`;
}

function meldEntries(owner) {
  return G.melds.map((m, idx) => ({ m, idx })).filter((x) => x.m.owner === owner);
}

// Fit every card into its space without a scroll bar.
function fitMeldCards(groups, available, preferred, overlap) {
  if (!groups.length) return { w: preferred, lap: overlap };
  const n = groups.length, extra = groups.reduce((sum, g) => sum + g.length, 0) - n;
  const room = Math.max(12, available - Math.max(0, n - 1) * 8);
  let w = Math.min(preferred, room / n);
  let step = Math.max(0, w - overlap);
  if (n * w + extra * step > room && extra) {
    const minStep = Math.min(10, room / (n + extra * 2));
    w = Math.min(w, Math.max(12, (room - extra * minStep) / n));
    step = Math.max(0, Math.min(w, (room - n * w) / extra));
  }
  w = Math.max(12, Math.floor(w));
  return { w, lap: Math.max(0, Math.ceil(w - step)) };
}

// Each seat has four spaces, rotated toward its player.
function feltMeldsHTML() {
  return [1, 2, 3].filter(seat => !isSeatKicked(seat)).map(seat => {
    const across = seat === 2;
    const width = across ? Math.min(620, FW - 820) : Math.min(400, Math.max(300, FH - 650));
    const x = across ? FW / 2 : seat === 3 ? 440 : FW - 440;
    const y = across ? 208 : Math.max(420, FH / 2 - 45);
    const angle = across ? 180 : seat === 3 ? -90 : 90;
    const entries = meldEntries(seat);
    const spaces = Array.from({ length: 4 }, (_, slot) => {
      const groups = entries.filter((_, i) => Math.min(i, 3) === slot);
      const slotWidth = (width - 24) / 4 - 10;
      const fit = fitMeldCards(groups.map(x => x.m.cards), slotWidth, across ? 48 : 36, across ? 16 : 22);
      return `<div class="opponent-meld-slot ${groups.length ? 'occupied' : ''}"><div class="opponent-meld-cards">
        ${groups.map(({ m, idx }) => meldHTML(m, idx, fit)).join('')}
      </div></div>`;
    }).join('');
    return `<div class="opponent-meld-spaces" data-owner="${seat}" aria-label="${escapeHTML(NAMES[seat])} meld spaces"
      style="left:${x}px;top:${y}px;width:${width}px;transform:translate(-50%,-50%) rotate(${angle}deg)">${spaces}</div>`;
  }).join('');
}

// Staged cards, grouped into the melds the engine sees.
function pendingGroups() {
  if (!pending.length) return [];
  const ev = stagePreview(pending);
  const groups = ev.groups && ev.groups.length ? ev.groups : [];
  const shown = new Set(groups.flat().map((c) => c.id));
  const rest = G.hands[0].filter((c) => pending.includes(c.id) && !shown.has(c.id));
  const list = rest.length ? [...groups, rest] : groups;
  return list.map((g) => orderMeldCards(g));
}

// Four independent drop spaces. Extra groups remain accessible by scrolling
// within a space, so the display never limits the legal number of melds.
function meldslotsHTML() {
  if (online.spectator) return '';
  const items = [
    ...meldEntries(0).map(x => ({ kind: 'meld', ...x, group: x.m.cards })),
    ...pendingGroups().map(group => ({ kind: 'pending', group })),
  ];
  const slots = Array.from({ length: 4 }, () => []);
  const unassigned = [];
  for (const item of items) {
    const hint = item.group.map(c => meldSlotHints.get(c.id)).find(n => n != null);
    if (hint != null && slots[hint]) slots[hint].push(item);
    else unassigned.push(item);
  }
  for (const item of unassigned) {
    const idx = slots.reduce((best, s, i) => s.length < slots[best].length ? i : best, 0);
    slots[idx].push(item);
    for (const c of item.group) meldSlotHints.set(c.id, idx);
  }
  const spaces = slots.map((items, slot) => {
    const available = (SLOT_ROW.w - tableLayout.slotGap * 3) / 4 - 20;
    const { w, lap } = fitMeldCards(items.map(item => item.group), available, tableLayout.slotCardWidth, tableLayout.slotOverlap);
    const cards = items.map(item => {
      if (item.kind === 'meld') return meldHTML(item.m, item.idx, { w, lap });
      return `<div class="pending-group">${item.group.map((c, j) =>
        `<div class="c card3d${pendingFrom.has(c.id) ? ' stage-in' : ''}" data-drag="pending" data-id="${c.id}" role="button" tabindex="0" aria-label="Return ${escapeHTML(cardName(c))} meld to your Kaf" title="Drag or tap to return this meld to your Kaf" style="${j ? `margin-left:-${lap}px;` : ''}${cardStyle(c, w)}"></div>`
      ).join('')}</div>`;
    }).join('');
    return `<div class="zone man3a-slot ${items.length ? 'occupied' : ''}" data-zone="stage" data-slot="${slot}" aria-label="Man3a space ${slot + 1}">
      <div class="man3a-slot-cards" tabindex="0">${cards}</div>
    </div>`;
  }).join('');
  return `<div class="man3a-slots" style="left:${SLOT_ROW.x}px;top:${SLOT_ROW.y}px;width:${SLOT_ROW.w}px;height:${SLOT_ROW.h}px;--slot-gap:${tableLayout.slotGap}px">${spaces}</div>`;
}

function handHTML() {
  // A card shown "in the air" is hidden from the giver's hand while it floats.
  const vis = visibleHand().filter((c) => !(airShow && airShow.from === 0 && Number(airShow.cardId) === Number(c.id)));
  const n = vis.length;
  const h = W_HAND * CARD_R;
  const farcha = G.farchaOption && G.farchaOption.seat === 0 ? G.farchaOption : null;
  const planIds = farcha && Array.isArray(farcha.groups) ? new Set(farcha.groups.flat().map((c) => c.id)) : null;
  const closingId = farcha && farcha.closingCard ? farcha.closingCard.id : null;
  return vis
    .map((c, i) => {
      const s = slotOf(i, n);
      const sel = selected.has(c.id);
      let cls = 'handcard c card3d';
      if (sel) cls += ' selected';
      if (planIds && planIds.has(c.id)) cls += ' plan-card';
      if (closingId != null && c.id === closingId) cls += ' closing-card';
      let extra = '';
      if (!G.deal && enterIds.has(c.id)) {
        cls += ' draw-in';
        const from = enterFrom.get(c.id) || DECK;
        const dx = from.x - (s.left + W_HAND / 2);
        const dy = from.y - (s.top + h / 2);
        extra = `--dx:${dx.toFixed(1)}px;--dy:${dy.toFixed(1)}px;animation-delay:${enterDelay.get(c.id) || 0}ms;`;
      }
      return `<div class="${cls}" role="button" tabindex="0" aria-label="${escapeHTML(cardName(c))}" aria-pressed="${sel}" data-drag="hand" data-id="${c.id}" data-hand-index="${i}" style="left:${s.left}px;top:${s.top.toFixed(1)}px;--r:${s.rot.toFixed(2)}deg;z-index:${i + 1};${extra}${cardStyle(c, W_HAND)}"></div>`;
    })
    .join('');
}

function pileHTML() {
  if (!G.pile.length) return '';
  const h = W_PILE * CARD_R;
  const left = 130 - W_PILE / 2;
  const topY = 110 - h / 2;
  const shown = G.pile;
  let out = `<div class="pilebase" style="left:${left}px;top:${(topY + 4).toFixed(1)}px;width:${W_PILE}px;height:${h.toFixed(1)}px"></div>`;
  shown.forEach((card, i) => {
    const fromTop = shown.length - 1 - i;
    if (G.hidePile === card.id && fromTop === 0) return;
    const sc = scatterOf(card, fromTop);
    const w = W_PILE * sc.size;
    const ch = w * CARD_R;
    out += `<div class="pilecard c card3d" data-card-id="${card.id}" style="left:${(130 - w / 2 + sc.dx).toFixed(1)}px;top:${(110 - ch / 2 + sc.dy + sc.lift).toFixed(1)}px;z-index:${17 + i};transform:rotate(${sc.rot.toFixed(1)}deg);${cardStyle(card, w)}"></div>`;
  });
  return out;
}

function centerPileHTML(disabled) {
  const title = G.ser9a ? ser9aStealStatus().why : G.deuxieme ? 'Deuxième: this card is locked' : 'Thrown pile';
  return `<div class="center-pile" style="left:${PILE.x - 130}px;top:${PILE.y - 110}px">
    <div class="zone pile ${G.deuxieme && !G.ser9a ? 'locked' : ''} ${disabled ? 'is-disabled' : ''}" role="button" tabindex="0"
      aria-label="Take from thrown pile" data-zone="pile" data-action="take-pile" title="${escapeHTML(title)}"></div>
    ${pileHTML()}</div>`;
}

function recordScoreHistory() {
  if (!G || !Array.isArray(G.scores)) return;
  const entry = {
    round: G.round,
    scores: [...G.scores],
    add: Array.isArray(G.add) ? [...G.add] : [0, 0, 0, 0],
  };
  const last = scoreHistory[scoreHistory.length - 1];
  if (last && last.round === entry.round) {
    if (last.scores.join(',') === entry.scores.join(',')) return;
    scoreHistory[scoreHistory.length - 1] = entry;
  } else {
    scoreHistory.push(entry);
  }
  scoreHistoryIndex = -1;
}

function scoresHTML() {
  const total = scoreHistory.length;
  const snap = scoreHistoryIndex >= 0 && scoreHistoryIndex < total ? scoreHistory[scoreHistoryIndex] : null;
  const scores = snap ? snap.scores : G.scores;
  const rows = NAMES.map((n, i) => {
    const kicked = isSeatKicked(i);
    const active = !snap && !kicked && G.turn === i && !G.over && !G.showResult;
    const delta = snap && snap.add && snap.add[i] ? snap.add[i] : 0;
    const base = snap ? scores[i] - delta : scores[i];
    const deltaTag = delta ? `<em>+${delta}</em>` : '';
    return `<div class="row ${active ? 'active' : ''} ${kicked ? 'kicked' : ''}"><span>${escapeHTML(n)}${kicked ? '<span class="rachma-kicked-badge">Kicked</span>' : ''}</span><span>${base}${deltaTag} ${'✕'.repeat(xMarks(scores[i]))}</span></div>`;
  }).join('');
  return `<div class="scores-paper">
    <div class="scores-head">
      <button class="score-arrow" data-action="score-prev" ${total ? '' : 'disabled'} aria-label="Previous round scores">‹</button>
      <h3>Rachma${snap ? `<small>Round ${snap.round}</small>` : ''}</h3>
      <button class="score-arrow" data-action="score-next" ${scoreHistoryIndex >= 0 ? '' : 'disabled'} aria-label="${scoreHistoryIndex >= 0 && scoreHistoryIndex < total - 1 ? 'Next round scores' : 'Back to live scores'}">›</button>
    </div>
    ${rows}
  </div>`;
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
  const farchaReady = !!(G.farchaOption && G.farchaOption.seat === 0 && !G.farchaLaid);
  if (farchaReady && !info.count) {
    lbl = 'Farcha <b>ready</b>';
    big = 'Close';
    sub = 'drop a meld card to lay it';
    frac = 1;
    ready = true;
  } else if (G.farchaLaid) {
    const rem = G.farchaOption && G.farchaOption.seat === 0 && Array.isArray(G.farchaOption.groups) ? G.farchaOption.groups.length : 0;
    lbl = 'Farcha <b>laid</b>';
    big = rem ? 'Lay' : 'Close';
    sub = rem ? `${rem} meld${rem === 1 ? '' : 's'} still to lay` : 'throw your closing card';
    frac = 1;
    ready = true;
  } else if (G.opened[0]) {
    lbl = 'Man3a <b>done</b>';
    if (info.valid) {
      big = `+${info.value}`;
      sub = info.leavesOne ? `${groups} · drop on a slot` : 'keep a card in hand';
      frac = 1;
      ready = info.ready;
    } else {
      big = 'Open';
      sub = 'drop melds on a slot';
    }
  } else if (!info.count) {
    lbl = `Man3a <b>${need}</b>`;
    big = `${need}<small>to go</small>`;
    sub = 'needs a pure run (no Joker)';
  } else if (info.valid && info.value >= need) {
    lbl = `Man3a <b>${need}</b>`;
    big = 'Ready';
    sub = info.leavesOne ? `${groups} · ${info.value} pts` : 'keep a card in hand';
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
  return `<div class="counter ${ready ? 'ready' : ''}" style="left:${(FW - 236).toFixed(0)}px;top:14px">
    <div class="mc-lbl">${lbl}</div>
    <div class="mc-big">${big}</div>
    <div class="mc-bar"><i style="width:${(clamp(frac, 0, 1) * 100).toFixed(0)}%"></i></div>
    <div class="mc-sub" title="${escapeHTML(sub)}">${sub}</div>
  </div>`;
}



function timerHTML() {
  const left = clockLeft();
  const total = G.timerTotal || turnSeconds();
  const frac = Math.max(0, Math.min(1, left / total));
  const dealing = G.phase === 'dealing' && !paused;
  const running = G.phase === 'play' && !G.over && !G.jokerPlan && !G.showResult && (!paused || onlineMode());
  const hurry = left <= 5 && left > 0 && running;
  const mine = running && G.turn === 0;
  const who = !running
    ? G.phase === 'frich'
      ? 'Frich vote'
      : G.phase === 'dealing'
        ? 'Dealing'
        : 'Table'
    : G.turn === 0
      ? 'Your turn'
      : `${NAMES[G.turn]}'s turn`;
  return `<div class="timer ${hurry ? 'hurry' : ''} ${paused ? 'paused' : ''} ${mine ? 'mine' : ''}" id="clock-panel" role="timer" aria-label="${who}: ${Math.max(0, left)} seconds left">
      <span class="timer-ringwrap"><svg viewBox="0 0 86 86"><circle class="timer-ring-bg" cx="43" cy="43" r="${RING_R}"/><circle class="timer-ring" id="clock-ring" cx="43" cy="43" r="${RING_R}" stroke-dasharray="${RING_C.toFixed(1)}" stroke-dashoffset="${(RING_C * (1 - frac)).toFixed(1)}"/></svg></span>
      <span class="timer-core">
        <span class="timer-who">${escapeHTML(who)}</span>
        <span class="timer-num" id="clock-num">${dealing ? '··' : Math.max(0, left)}<small>${dealing ? '' : 's'}</small></span>
      </span>
      <span class="timer-foot">${total}s</span>
    </div>`;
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
      <p>All 4 players see their cards. Vote frich to cancel the deal. One “no” means the round is played. Frich is asked again in every round.</p>
      <p>Time: <b id="frich-count">${clockLeft()}</b> s · ${onlineMode() ? 'Every human seat votes; the house seats roll when all have voted.' : `${NAMES[G.dealer]} is El Jarey this deal.`}</p>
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
    const kicked = isSeatKicked(i);
    const marks = '✕'.repeat(xMarks(G.scores[i]));
    return `<div class="${kicked ? 'kicked' : ''}"><span>${escapeHTML(n)}${kicked ? ' · Kicked' : i === G.winner ? ' · Farcha (0)' : G.opened[i] ? ' · Kaf' : ' · did not open (100)'}</span><span>+${add} = <b>${G.scores[i]}</b> ${marks}</span></div>`;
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

// Small Ser9a rules card: hand cap, turn owner and whether a steal is ready.
function ser9aBadgeHTML(myMax) {
  const st = ser9aStealStatus();
  const mine = G.turn === 0;
  const state = st.ok ? (mine ? 'Steal = your draw' : 'Steal ready') : mine ? 'Draw or throw' : 'No steal now';
  return `<div class="ser9a-badge ${st.ok ? 'can-steal' : ''}" title="${escapeHTML(st.why)}">
    <b>Ser9a</b>
    <span class="ser9a-badge-line">${myMax} max · ${escapeHTML(state)}</span>
    <span class="ser9a-badge-line ser9a-why">${escapeHTML(st.why)}</span>
  </div>`;
}

function ser9aAskBannerHTML() {
  if (!activeAsk || !G || !G.ser9a || (onlineMode() && online.spectator)) return '';
  const card = normalizeAskCard(activeAsk.card);
  if (!card) return '';
  // Strictly private: show only to asker (role === 'asker' / from === 0) and target (role === 'target' / to === 0).
  const isAsker = activeAsk.role === 'asker' || activeAsk.from === 0;
  const isTarget = activeAsk.role === 'target' || activeAsk.to === 0;
  if (!isAsker && !isTarget) return '';
  const showGiveBtn = isTarget ? !!activeAsk.canGiveAll : (activeAsk.canGiveAll || activeAsk.matchCount > 0);
  const title = isTarget
    ? `${escapeHTML(activeAsk.fromName || NAMES[activeAsk.from] || 'Player')} asked for ${escapeHTML(card.code)}`
    : `Asked ${escapeHTML(activeAsk.toName || NAMES[activeAsk.to] || 'Player')} for ${escapeHTML(card.code)}`;
  const sub = isTarget
    ? (activeAsk.matchCount > 0 ? `You have ${activeAsk.matchCount}× ${escapeHTML(card.code)}.` : `You don't hold ${escapeHTML(card.code)}.`)
    : (onlineMode() ? 'Waiting for their reply…' : (activeAsk.matchCount > 0 ? `They have ${activeAsk.matchCount}×!` : `They don't have it.`));
  return `<div class="ser9a-ask-banner" role="status" aria-live="polite">
    <div class="ser9a-ask-card">${cardThumbHTML(card, 38)}</div>
    <div class="ser9a-ask-body">
      <div class="ser9a-ask-title">${title}</div>
      <div class="ser9a-ask-sub">${sub}</div>
      <div class="ser9a-ask-actions">
        ${isTarget && showGiveBtn && onlineMode() ? `<button type="button" class="btn-show-card" data-action="ask-show-card">Show card</button>` : ''}
        ${showGiveBtn && !onlineMode() ? `<button type="button" class="btn-give-all" data-action="ser9a-give-all">Give All (${escapeHTML(card.code)})</button>` : ''}
        ${showGiveBtn && onlineMode() && isTarget ? `<button type="button" class="btn-give-all" data-action="ser9a-give-all">Give All (${activeAsk.matchCount || 1})</button>` : ''}
        <button type="button" class="btn-ask-dismiss" data-action="ser9a-ask-dismiss">Close</button>
      </div>
      ${isTarget ? '<div class="ser9a-ask-tip">Tip: drag the card to their name plate to show it in the air. Drag the floating card back to keep it.</div>' : ''}
    </div>
  </div>`;
}

// Unified Dual-Mode Chat Dock: Table Chat (all 4) + Direct Chat (pick player pill, NO /name).
function dualChatHTML() {
  if (onlineMode() && online.spectator && chatMode === 'direct') chatMode = 'table';
  const directSeats = G && G.ser9a ? [1, 3] : [1, 2, 3];
  if (!directSeats.includes(ser9aTarget) || isSeatKicked(ser9aTarget)) {
    ser9aTarget = directSeats.find((s) => !isSeatKicked(s)) || directSeats[0];
  }
  const canDirect = !(onlineMode() && online.spectator);
  const modesHTML = `<div class="chat-modes" role="tablist" aria-label="Chat channel">
    <button type="button" role="tab" aria-selected="${chatMode === 'table'}" class="chat-mode-btn ${chatMode === 'table' ? 'is-on' : ''}" data-action="chat-mode-table">Table (4)</button>
    ${canDirect ? `<button type="button" role="tab" aria-selected="${chatMode === 'direct'}" class="chat-mode-btn ${chatMode === 'direct' ? 'is-on' : ''}" data-action="chat-mode-direct">Direct</button>` : ''}
  </div>`;

  let pillsHTML = '';
  let linesHTML = '';
  let placeholder = 'Message all 4 players…';

  if (chatMode === 'direct' && canDirect) {
    pillsHTML = `<div class="direct-pills">${directSeats.map((s) => {
      const k = isSeatKicked(s);
      return `<button type="button" class="direct-pill ${ser9aTarget === s ? 'is-on' : ''} ${k ? 'is-kicked' : ''}" data-action="direct-target" data-seat="${s}" title="Direct chat with ${escapeHTML(NAMES[s])}${G && G.ser9a ? ' (neighbour)' : ''}">${escapeHTML(NAMES[s])}</button>`;
    }).join('')}</div>`;
    const src = onlineMode()
      ? online.chat.filter((m) => m.private || m.channel === 'direct').map((m) => ({
          from: m.seat,
          to: m.to,
          text: m.text,
          card: m.card,
          canGiveAll: m.canGiveAll,
          askId: m.askId,
        }))
      : ser9aChat;
    const filtered = src.filter((m) => (m.from === 0 && m.to === ser9aTarget) || (m.from === ser9aTarget && m.to === 0));
    linesHTML = filtered.slice(-30).map((m) => {
      const mine = m.from === 0;
      const who = mine ? 'You' : (NAMES[m.from] || 'Player');
      const cardHtml = m.card ? `<div class="chat-ask-chip">${cardThumbHTML(m.card, 20)}<span>${escapeHTML(m.card.code || m.card.label || '')}</span></div>` : '';
      const giveBtn = m.canGiveAll && m.card && (!onlineMode() || m.from !== 0)
        ? `<button type="button" class="chat-give-btn" data-action="ser9a-give-all" ${m.askId ? `data-ask-id="${escapeHTML(m.askId)}"` : ''}>Give All</button>`
        : '';
      return `<div class="chat-line is-direct${mine ? ' mine' : ''}"><b>${escapeHTML(who)}</b><span>${escapeHTML(m.text || '')}</span>${cardHtml}${giveBtn}</div>`;
    }).join('');
    if (!linesHTML) {
      linesHTML = `<p class="chat-empty">${G && G.ser9a ? `Direct to ${escapeHTML(NAMES[ser9aTarget])}. Type a card like 7♥ or Q♠ to ask!` : `Direct message to ${escapeHTML(NAMES[ser9aTarget])}…`}</p>`;
    }
    placeholder = G && G.ser9a ? `Ask ${NAMES[ser9aTarget]} (e.g. 7♥) or chat…` : `Direct to ${NAMES[ser9aTarget]}…`;
  } else {
    const src = onlineMode() ? online.chat.filter((m) => !m.private && m.channel !== 'direct') : tableChat;
    linesHTML = src.slice(-40).map((m) => {
      const mine = !online.spectator && m.seat === 0;
      const who = m.name || (m.seat < 0 ? 'Guest' : NAMES[m.seat] || 'Guest');
      return `<div class="chat-line${mine ? ' mine' : ''}"><b>${escapeHTML(who)}</b><span>${escapeHTML(m.text || '')}</span></div>`;
    }).join('');
    if (!linesHTML) linesHTML = '<p class="chat-empty">Table chat (all 4 players)…</p>';
  }

  return `<div class="chat dual-chat" id="chat-panel" aria-label="Game chat">
    ${modesHTML}
    ${pillsHTML}
    <div class="chat-log" id="chat-log">${linesHTML}</div>
    <form class="chat-form" data-chat-form>
      <input id="chat-input" type="text" maxlength="240" autocomplete="off" placeholder="${escapeHTML(placeholder)}" aria-label="Chat message">
      <button type="submit" class="chat-send" aria-label="Send">➤</button>
    </form>
  </div>`;
}

function gameHTML() {
  const myTurn = humanTurnReady();
  const deckDisabled = G.phase === 'play' && !myTurn;
  const pileDisabled = G.phase === 'play' && (G.ser9a ? !ser9aStealStatus().ok : (!myTurn || G.deuxieme));
  const myMax = G.ser9a ? ser9aMaxFor(0) : 15;
  return `<div class="frame-bg" aria-hidden="true"></div>
    ${controlsHTML()}
    ${opponentHandsHTML()}
    ${chipHTML(1)}${chipHTML(2)}${chipHTML(3)}${youChipHTML()}
    ${reactBarHTML()}

    ${feltMeldsHTML()}
    ${timerHTML()}
    ${centerPileHTML(pileDisabled)}
    ${G.deuxieme && G.pile.length ? `<div class="deux-badge" role="status" aria-live="polite"><b>Deuxième</b><span>the thrown card is locked</span></div>` : ''}
    ${meldslotsHTML()}
    ${counterHTML()}
    ${G.ser9a ? ser9aBadgeHTML(myMax) : ''}
    <div class="zone hand" data-zone="hand"></div>
    ${handHTML()}
    <div class="deck-stack ${(G.ser9a ? !ser9aStealStatus().ok : deckDisabled) ? 'is-disabled' : ''} ${G.deal && G.deal.done === 0 ? 'shuffling' : ''} ${stockLeft() <= 0 && G.pile.length && !G.deal ? 'refill' : ''}" role="button" tabindex="0" aria-label="Draw from deck" data-drag="stock" title="${G.ser9a ? escapeHTML(ser9aStealStatus().why) : !myTurn && G.phase === 'play' ? 'Wait for your turn' : 'The deck — drag to your hand'}"></div>
    ${scoresHTML()}
    ${dualChatHTML()}
    ${ser9aAskBannerHTML()}
    ${airShowHTML()}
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
    'El Jarey takes three cards, then deals two at a time: fifteen for El Jarey, fourteen for everyone else. El Jarey throws first, then the deck comes into play. Every round the table votes frich: all four yes cancels the deal, one no plays on. The frich vote can be turned off in Settings.',
  ],
  [
    'Opening (Man3a)',
    'Lay runs and sets worth at least the Man3a score — 71 by default, set in Settings — with a pure run — no Joker — among them. Every new Man3a must beat the last one laid by a single point, and you keep at least one card in hand. Drop the cards on the meld area in front of you. If the latest thrown card lets you open Man3a right away, take it from the pile instead of drawing.',
  ],
  [
    'Draw to 15 first',
    'On an ordinary turn you draw before throwing, laying melds or closing with Farcha, so you play from 15 cards (El Jarey throws first without drawing). Take the latest thrown card instead only when it lets you open Man3a or close Farcha. ',
  ],
  [
    'Melds and Jokers',
    'A meld is a run of the same suit or a set of the same rank. One Joker per meld at most: two Jokers in one meld do not count. A meld has only one reading, so it can only be extended in its right place. On 5-6-Joker (the Joker is 7): 4 goes before 5, 7 takes the Joker’s seat, 8 goes after the Joker. No card goes after a high Ace: on J-Q-K-A nothing can be added, and no Joker goes after the Ace.',
  ],
  [
    'Farcha',
    'Farcha closes the round and needs no Man3a first. With 15 cards in hand, when your hand can close, lay your melds on your slots — a single dragged card lays the rest of the plan, or lay complete melds one at a time — then throw the closing card. Leftover Jokers pay your rivals: +100 to one player, or +50 each if they go to the centre. Before drawing, you may take the latest thrown card instead if it completes your Farcha.',
  ],
  [
    'The centre',
    'The middle of the table is for throwing only. If you drop cards there that could go on a meld (or form one), it is refused: they come back to your hand and you take +50 on the spot. Every attempt costs another +50, and you still have to throw a card to end your turn. A card that fits no meld is simply thrown.',
  ],
  [
    'Deuxième',
    'If you throw a card while still holding its identical twin — same rank and suit — call deuxième. That thrown card stays locked: the next player cannot take it for Man3a or Farcha and must draw from the deck instead.',
  ],
  [
    'Kaf and X',
    'The Farcha winner scores 0. Opened hands count their Kaf; an unopened hand counts 100. Lowest score leads, and one X marks each 100 points.',
  ],
  [
    'End of the round',
    'When a round closes, every player’s leftover cards that fit a table meld are laid off automatically. Those lay-offs stay hidden: a rival’s cards are only shown when they Farcha. Unopened hands still count 100.',
  ],
  [
    'At the table',
    'Drag the deck into your hand; when it runs out, drag it to shuffle the thrown pile. Tap cards to select several, drag to reorder them even while another seat plays, and drag a run or set onto a slot to lay it. Throw by dragging a card to the centre pile or near the deck. In online rooms the chat sits under the scores. When the clock runs out (45 s by default, set in Settings), the table draws for you if needed and throws a random normal card. Esc or Menu pauses; fullscreen and the café radio sit in the corner.',
  ],
  [
    'Ser9a mode',
    'Enable Ser9a in local Dev tools before the deal. Max hand is 18 (normal) / 19 (El Jarey). You throw only on your own turn — a steal never lets you throw out of turn. On your turn you may steal the deck, the thrown pile or a neighbour card instead of drawing (once, and not before El Jarey throws first), then lay, throw or close Farcha right away. Out of turn you get one steal per round. Use the chat dock (Table or Direct, no /name) to chat privately with your right or left neighbour and ask for a card: they can show it in the air — take it or send it back. Small chat and Give All stay private to the two players. Kick is for bot games only and needs one click.',
  ],
];

function helpListHTML() {
  return `<ul class="help-list">${HELP_ROWS.filter(([title]) => title !== "Ser9a mode" || window.RAMI_DEVTOOLS === true).map(
    ([title, body]) => `<li><h3>${title}</h3><p>${body}</p></li>`
  ).join('')}</ul>`;
}

function menuHomeHTML() {
  const mSnap = music.snapshot();
  return `<img class="door-brand-logo" src="../assets/rami-icon-192.png" alt="">
    <p class="door-ar">Welcome</p>
    <h2 id="menu-title">Choose your table.</h2>
    <p class="door-lede">Four seats, 108 cards and a lantern-lit room in Sidi Bou Said. Open a private table and send the link to friends, or sit down with the house regulars.</p>
    <p class="mode-note">Classic Rami · Four seats · Frich every round</p>
    <p class="phone-install-note">For an app-like view, use your browser’s Add to Home Screen or Install app option.</p>
    ${phoneMedia.matches && !installedApp() ? '<button class="m-btn ghost small" data-action="phone-fullscreen-help">Phone fullscreen help</button>' : ''}
    <div class="door-actions">
      <button class="m-btn brass" data-action="online-create">Open an online table</button>
      <button class="m-btn online" data-action="online-join">Join with a room code</button>
      <button class="m-btn ghost" data-action="menu-target">Play locally vs 3 bots</button>
      <button class="m-btn ghost" data-action="menu-settings">Settings</button>
      <button class="m-btn ghost" data-action="menu-help">How to play</button>
      <button class="m-btn ghost" data-action="audio-panel" aria-haspopup="dialog" aria-expanded="${audioOpen}">${MUSIC_ICON}<span>Music &amp; sound${!mSnap.musicOn && !mSnap.ambienceOn ? ' · off' : ''}</span></button>
      <div class="door-mini">
        <button class="m-btn ghost small" data-action="sound" aria-pressed="${sound.enabled}">${sound.enabled ? SOUND_ON : SOUND_OFF}<span>Sound: ${sound.enabled ? 'on' : 'off'}</span></button>
        <button class="m-btn ghost small fsbtn ${isFullscreen() ? 'is-on' : ''}" data-action="fullscreen" title="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-label="${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}" aria-pressed="${isFullscreen()}">${FS_ENTER_ICON}${FS_EXIT_ICON}<span class="fs-label">${isFullscreen() ? 'Exit fullscreen' : 'Fullscreen'}</span></button>
      </div>
    </div>
    <a class="door-link" href="?dev=1">Developer mode</a>
    <a class="door-link" href="../">Back to Tunisian Rami</a>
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

function phoneHelpTopics() {
  return HELP_ROWS.filter(([title]) => title !== 'Ser9a mode' || window.RAMI_DEVTOOLS === true)
    .flatMap(([title, body]) => {
      const chunks = [];
      let part = '';
      for (const word of body.split(' ')) {
        if (part && part.length + word.length > 145) { chunks.push(part); part = ''; }
        part += (part ? ' ' : '') + word;
      }
      if (part) chunks.push(part);
      return chunks.map(text => [title, text]);
    });
}

function menuHelpHTML() {
  if (phoneMedia.matches) {
    const rows = phoneHelpTopics();
    const [title, body] = rows[menuHelpPage] || rows[0];
    return `<button class="door-back" data-action="menu-home">Back</button>
      <h2 id="menu-title">How to play.</h2>
      <article class="phone-help-topic"><h3>${escapeHTML(title)}</h3><p>${escapeHTML(body)}</p></article>
      <div class="phone-help-nav"><button class="m-btn ghost" data-action="help-prev" ${menuHelpPage === 0 ? 'disabled' : ''}>Previous</button>
      <span>${menuHelpPage + 1} / ${rows.length}</span><button class="m-btn ghost" data-action="help-next" ${menuHelpPage >= rows.length - 1 ? 'disabled' : ''}>Next</button></div>`;
  }
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <button class="door-back" data-action="menu-home">Back</button>
    <h2 id="menu-title">How to play.</h2>
    ${helpListHTML()}`;
}

// Table settings: thinking time, opening Man3a, frich vote, Ser9a mode.
// `onlineHost` swaps the footer note and wires changes to the online room.
function settingsHTML(onlineHost = false) {
  const fill = (v, min, max) => `${(((v - min) / (max - min)) * 100).toFixed(1)}%`;
  const think = SETTINGS.thinkSeconds;
  const need = SETTINGS.man3a;
  const toggle = (key, label, hint, on) => `<label class="set-toggle">
      <input type="checkbox" data-setting="${key}" ${on ? 'checked' : ''}>
      <span class="set-switch" aria-hidden="true"><i></i></span>
      <span class="set-toggle-txt"><b>${label}</b><em>${hint}</em></span>
    </label>`;
  return `<div class="settings">
    <div class="set-row">
      <div class="set-head"><span>Thinking time</span><b id="set-think-val">${think}s</b></div>
      <input class="set-slider" type="range" min="10" max="120" step="5" value="${think}" data-setting="thinkSeconds" style="--fill:${fill(think, 10, 120)}" aria-label="Thinking time for each player in seconds">
      <p class="set-hint">Seconds on the clock for every player’s turn. 45 s is the house clock.</p>
    </div>
    <div class="set-row">
      <div class="set-head"><span>Man3a opening score</span><b id="set-man3a-val">${need}</b></div>
      <input class="set-slider" type="range" min="30" max="150" step="1" value="${need}" data-setting="man3a" style="--fill:${fill(need, 30, 150)}" aria-label="Man3a opening score">
      <p class="set-hint">Score needed for the first Man3a. Every next Man3a is that value + 1. Drag the slider or scroll it with the mouse wheel.</p>
    </div>
    <p class="set-hint">Frich is offered at the start of every round.</p>
    <p class="set-note">${onlineHost ? 'Changes update this online room for everyone before the deal.' : 'Changes apply to the next local match (you against Sinek, Am Salah and Khalti Zohra). Online tables use the room settings set by the host.'}</p>
  </div>`;
}

function menuSettingsHTML() {
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <button class="door-back" data-action="menu-home">Back</button>
    <h2 id="menu-title">Settings.</h2>
    <p class="door-lede">Set the turn clock and opening Man3a score for your next table.</p>
    ${settingsHTML()}`;
}

function menuShell(panelHTML) {
  return `<div class="frame-bg" aria-hidden="true"></div>
    <div class="menu-shade" aria-hidden="true"></div>
    <div class="menu-wrap">
      <div class="menu-left">
        <a class="m-brand" href="../" aria-label="Tunisian Rami, home">
          <img class="app-brand-mark" src="../assets/rami-icon-192.png" alt="">
          <span><b>Tunisian Rami</b><em>Card Café</em></span>
        </a>
        <p class="m-kicker"><svg aria-hidden="true"><use href="#star8"/></svg>Ramadan nights at Tunisian Rami</p>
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
  const view =
    menuView === 'target'
      ? menuTargetHTML()
      : menuView === 'help'
        ? menuHelpHTML()
        : menuView === 'settings'
          ? menuSettingsHTML()
          : menuHomeHTML();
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
    <p class="door-ar">${isJoin ? 'Join a table' : 'Welcome'}</p>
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
    <p class="door-ar" >Please wait</p>
    <h2 id="menu-title">Opening the table…</h2>
    <p class="door-lede">Connecting to the Tunisian Rami table server.</p>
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
      ${settingsHTML(true)}
      <button class="m-btn brass" data-action="online-start">Start the match</button>
      <p class="door-note">${humans >= 4 ? 'Four seats full — every seat plays.' : 'Empty seats are taken by the house bots (Sinek, Am Salah, Khalti Zohra) when you start.'}</p>`;
  } else {
    const roomNote = `Target ${r.goal} · Man3a ${r.man3a ?? 71} · ${r.thinkSeconds ?? 45}s turns · Frich every round`;
    actions = `<p class="door-note">You are seated. Waiting for the host to start the match — ${escapeHTML(roomNote)}.</p>`;
  }
  return `<svg class="door-star" aria-hidden="true"><use href="#star8"/></svg>
    <p class="door-ar">${online.spectator ? 'Spectating' : 'Welcome'}</p>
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
  if (pauseSettings) {
    return `<div class="pause" role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <div class="pause-card is-settings">
        <svg class="pause-star" aria-hidden="true"><use href="#star8"/></svg>
        <p class="pause-kicker">Table settings</p>
        <h2 id="pause-title">Settings</h2>
        ${settingsHTML()}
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
        <button class="btn" data-action="pause-settings">Settings</button>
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
      ? '.table-controls [data-action="audio-panel"]'
      : '.door-panel [data-action="audio-panel"]';
  render();
}

function pauseGame() {
  if (!G || paused || G.showResult || G.jokerPlan) return;
  paused = true;
  pauseHelp = false;
  pauseSettings = false;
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
  pauseSettings = false;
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
  pauseSettings = false;
  ser9aBotTimer = null;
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
  resetScoreHistory();
  enterIds = new Set();
  enterDelay = new Map();
  enterFrom = new Map();
  online.chat = [];
  ser9aChat = [];
  tableChat = [];
  activeAsk = null;
  kickVotes = {};
  kickedSeats = new Set();
  cheatedSeats = new Set();
  hideEjection();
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
function isLocalDevHost() {
  const h = location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
}

function configuredWsUrl() {
  // Local pages always talk to the server on the same origin (the Rust server
  // when using `npm run server`), even though config.js points static hosting
  // (GitHub Pages) at the deployed Render server.
  if (isLocalDevHost()) return '';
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
      ws.send(JSON.stringify({ type: 'create', name: pj.name, ...onlineSettingsPayload(online.room?.goal || TARGETS[0]) }));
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
  resetScoreHistory();
  seq++;
  cancelLater(dealTimerId);
  dealTimerId = null;
  cancelAllLater();
  paused = false;
  pauseHelp = false;
  pauseSettings = false;
  ser9aBotTimer = null;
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
  online.chat = [];
  ser9aChat = [];
  tableChat = [];
  activeAsk = null;
  kickVotes = {};
  kickedSeats = new Set();
  cheatedSeats = new Set();
  hideEjection();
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

function onlineSettingsPayload(goalOverride) {
  const r = online.room || {};
  return {
    goal: goalOverride || r.goal || TARGETS[0],
    thinkSeconds: SETTINGS.thinkSeconds,
    man3a: SETTINGS.man3a,
    frichEveryRound: true,
    ser9a: false,
  };
}

function adoptRoomSettings(r) {
  if (!r) return;
  if (typeof r.thinkSeconds === 'number') SETTINGS.thinkSeconds = clampInt(r.thinkSeconds, 10, 120, DEFAULT_SETTINGS.thinkSeconds);
  if (typeof r.man3a === 'number') SETTINGS.man3a = clampInt(r.man3a, 30, 150, DEFAULT_SETTINGS.man3a);
  SETTINGS.frichEveryRound = true;
  SETTINGS.ser9a = false;
  saveSettings();
}

function onlineStart(goal) {
  if (!online.ws || online.ws.readyState !== WebSocket.OPEN) return;
  online.ws.send(JSON.stringify({ type: 'start', ...onlineSettingsPayload(goal || online.room?.goal || TARGETS[0]) }));
}

function onlineSetSettings(patch = {}) {
  if (!online.ws || online.ws.readyState !== WebSocket.OPEN || !online.room?.host) return;
  const payload = { ...onlineSettingsPayload(patch.goal), ...patch };
  online.room = { ...online.room, ...payload };
  online.ws.send(JSON.stringify({ type: 'setGoal', ...payload }));
  render();
}

function onlineSetGoal(goal) {
  onlineSetSettings({ goal });
}

function sendChat(text) {
  sendDualChat(text);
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
  if (msg.type === 'chat') {
    const isDirect = msg.private === true || msg.channel === 'direct';
    online.chat.push({
      seat: msg.seat,
      to: msg.to,
      name: msg.name,
      toName: msg.toName,
      text: msg.text,
      ts: msg.ts,
      channel: isDirect ? 'direct' : 'table',
      private: isDirect,
      card: msg.card ? normalizeAskCard(msg.card) : null,
      canGiveAll: msg.canGiveAll === true,
      askId: msg.askId || null,
    });
    if (online.chat.length > 160) online.chat = online.chat.slice(-160);
    if (isDirect) sound.whisper();
    else sound.click();
    render();
    return;
  }
  if (msg.type === 'ser9a_ask') {
    // Asking replies with `ser9a_ask` only (no state broadcast): release the action lock.
    online.busy = false;
    const card = normalizeAskCard(msg.card);
    activeAsk = {
      askId: msg.askId,
      from: msg.from,
      to: msg.to,
      fromName: msg.fromName || NAMES[msg.from],
      toName: msg.toName || NAMES[msg.to],
      card,
      role: msg.role || (msg.to === 0 ? 'target' : 'asker'),
      canGiveAll: msg.canGiveAll === true,
      matchCount: Number(msg.matchCount) || 0,
      ts: msg.ts || Date.now(),
    };
    if (card) {
      const text = activeAsk.role === 'target'
        ? `Asked you for ${card.code}${activeAsk.matchCount > 0 ? ` (${activeAsk.matchCount}×)` : ''}`
        : `Asked for ${card.code}`;
      online.chat.push({
        seat: activeAsk.from,
        to: activeAsk.to,
        name: activeAsk.fromName,
        toName: activeAsk.toName,
        text,
        ts: activeAsk.ts,
        channel: 'direct',
        private: true,
        card,
        canGiveAll: activeAsk.role === 'target' && activeAsk.canGiveAll,
        askId: activeAsk.askId,
      });
      if (online.chat.length > 160) online.chat = online.chat.slice(-160);
    }
    chatMode = 'direct';
    ser9aTarget = activeAsk.role === 'target' ? activeAsk.from : activeAsk.to;
    sound.whisper();
    render();
    return;
  }
  if (msg.type === 'ser9a_show') {
    // Showing a card has no state broadcast; clear the sender's action lock here
    // so the giver and asker can still take it back / accept it / play on.
    online.busy = false;
    const card = normalizeAskCard(msg.card);
    if (!card) return;
    airShow = {
      from: msg.from,
      to: msg.to,
      card,
      cardId: msg.cardId != null ? Number(msg.cardId) : null,
      askId: msg.askId || '',
      ts: msg.ts || Date.now(),
    };
    chatMode = 'direct';
    ser9aTarget = msg.to === 0 ? msg.from : msg.to;
    sound.whisper();
    toast(msg.to === 0 ? `${msg.name || NAMES[msg.from] || 'Player'} is showing you ${card.code}.` : `Showing ${card.code} in the air…`);
    render();
    return;
  }
  if (msg.type === 'ser9a_show_cancel') {
    // Cancelling a shown card also has no state broadcast: release the action lock.
    online.busy = false;
    if (airShow && airShow.from === msg.from && airShow.to === msg.to) {
      const show = airShow;
      airShow = null;
      const card = normalizeAskCard(show.card);
      if (card) ser9aFly(card, airPos(show.to), seatPos(show.from), 'neighbor');
      render();
    }
    return;
  }
  if (msg.type === 'ser9a_ask_resolved') {
    if (activeAsk && (!msg.askId || activeAsk.askId === msg.askId)) activeAsk = null;
    if (airShow && (!msg.askId || !airShow.askId || airShow.askId === msg.askId)) airShow = null;
    const card = normalizeAskCard(msg.card);
    const label = card ? card.code : 'card';
    online.chat.push({
      seat: msg.from,
      to: msg.to,
      name: NAMES[msg.from] || 'Player',
      text: msg.count > 0 ? `Sent ${msg.count}× ${label}` : `No ${label} sent.`,
      ts: msg.ts || Date.now(),
      channel: 'direct',
      private: true,
      card,
    });
    if (online.chat.length > 160) online.chat = online.chat.slice(-160);
    render();
    return;
  }
  if (msg.type === 'ser9a_give_anim') {
    // When a card was shown in the air, the give slides out of the air.
    let fromPt = null;
    if (airShow && airShow.from === msg.from && airShow.to === msg.to) {
      fromPt = airPos(airShow.to);
      airShow = null;
    }
    ser9aGiveAnim(msg.from, msg.to, msg.count || 1, null, fromPt, null);
    return;
  }
  if (msg.type === 'kick_vote_update') {
    online.busy = false;
    const t = msg.targetSeat;
    if (typeof t === 'number' && t >= 0 && t < 4) {
      kickVotes[t] = Array.isArray(msg.voters) ? msg.voters : new Array(msg.votes || 0).fill(-1);
      if (G && Array.isArray(G.kickVotes)) G.kickVotes[t] = msg.votes || kickVotes[t].length;
      sound.voteAlarm();
      toast(`Vote to kick ${NAMES[t] || `Seat ${t + 1}`}: ${msg.votes || 1}/${msg.needed || 2}`);
      render();
    }
    return;
  }
  if (msg.type === 'player_kicked') {
    const t = msg.targetSeat;
    if (typeof t === 'number' && t >= 0 && t < 4) {
      kickedSeats.add(t);
      if (airShow && (airShow.from === t || airShow.to === t)) airShow = null;
      if (G) {
        if (!Array.isArray(G.kicked)) G.kicked = [false, false, false, false];
        G.kicked[t] = true;
      }
      kickVotes[t] = Array.isArray(msg.voters) ? msg.voters : [];
      showEjection({
        targetSeat: t,
        name: msg.name || NAMES[t],
        wasCheating: msg.wasCheating === true,
        remainingSeats: msg.remainingSeats,
      });
      render();
    }
    return;
  }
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
      toast(G.msg);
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
  if (r.host && !r.started) adoptRoomSettings(r);
  if (Array.isArray(msg.chat)) online.chat = msg.chat.slice(-160);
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
  if (Array.isArray(msg.chat)) online.chat = msg.chat.slice(-160);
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
  if (Array.isArray(msg.chat)) online.chat = msg.chat.slice(-160);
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
  if (freshDeal && s.round === 1) resetScoreHistory();
  if (freshDeal) {
    activeAsk = null;
    airShow = null;
    kickVotes = {};
    kickedSeats = new Set();
  }
  if (Array.isArray(s.kicked)) {
    kickedSeats = new Set();
    s.kicked.forEach((k, idx) => { if (k) kickedSeats.add(idx); });
  }
  if (Array.isArray(s.kickVotes)) {
    s.kickVotes.forEach((v, idx) => {
      if (typeof v === 'number' && v === 0) kickVotes[idx] = [];
    });
  }
  const turnChanged = !prev || prev.turn !== s.turn || prev.phase !== s.phase || freshDeal;
  if (turnChanged) {
    pending = [];
    selected.clear();
    if (drag) cancelDrag();
  }

  if (
    ev && actor === 0 &&
    (kind === 'draw' ||
      kind === 'take' ||
      kind === 'ser9a-deck' ||
      kind === 'ser9a-pile' ||
      kind === 'ser9a-neighbor' ||
      kind === 'ser9a-give')
  ) {
    selected.clear();
    if (drag) cancelDrag();
  }
  if (drag && drag.kind !== 'stock' && drag.kind !== 'air' &&
      drag.cards.some(c => !s.hands[0].some(h => h.id === c.id))) cancelDrag();

  let flyingFrom = null;
  let hidePileId = null;
  if (ev && ((kind === 'throw' && ev.card) || (kind === 'timeout' && ev.card) || (kind === 'ser9a-throw' && ev.card))) {
    flyingFrom = actor === 0 && prev ? cardSource(ev.card.id, prev) : seatPos(actor);
    hidePileId = ev.card.id;
  }

  // Subtle Ser9a steal flights replayed after the state is drawn.
  const stealFlights = [];
  if (ev && !duplicate) {
    const ownTarget = (card) => (card && s.hands[0] ? handSlotCenterId(s, card.id, []) : seatPos(0));
    if (kind === 'ser9a-deck') {
      stealFlights.push({ card: actor === 0 ? ev.card : null, from: DECK, to: actor === 0 ? ownTarget(ev.card) : seatPos(actor), kind: 'deck' });
    } else if (kind === 'ser9a-pile') {
      stealFlights.push({ card: actor === 0 ? ev.card : null, from: { x: PILE.x, y: PILE.y }, to: actor === 0 ? ownTarget(ev.card) : seatPos(actor), kind: 'pile' });
    } else if (kind === 'ser9a-neighbor') {
      if (actor === 0) {
        stealFlights.push({ card: ev.card, from: seatPos(ev.from), to: ownTarget(ev.card), kind: 'neighbor' });
      } else if (ev.from === 0) {
        stealFlights.push({ card: ev.card, from: { x: FW / 2 - 20, y: FH - 140 }, to: seatPos(actor), kind: 'neighbor' });
      } else {
        stealFlights.push({ card: null, from: seatPos(ev.from), to: seatPos(actor), kind: 'neighbor' });
      }
    } else if (kind === 'ser9a-give') {
      if (actor === 0) {
        stealFlights.push({ card: ev.card || null, from: seatPos(0), to: seatPos(ev.to), kind: 'give' });
      } else if (ev.to === 0) {
        stealFlights.push({ card: ev.card || null, from: seatPos(actor), to: ownTarget(ev.card), kind: 'give' });
      } else {
        stealFlights.push({ card: null, from: seatPos(actor), to: seatPos(ev.to), kind: 'give' });
      }
    }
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

  const delayResult = !!(ev && (kind === 'throw' || kind === 'timeout' || kind === 'ser9a-throw') && ev.closed && s.phase === 'roundOver' && !s.jokerPlan);
  if (delayResult) s.showResult = false;

  if (hidePileId && s.pile.length && s.pile[s.pile.length - 1].id === hidePileId) s.hidePile = hidePileId;
  else hidePileId = null;

  G = s;
  if (G.phase === 'roundOver') recordScoreHistory();
  else scoreHistoryIndex = -1;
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
    } else if ((kind === 'throw' || kind === 'timeout' || kind === 'ser9a-throw') && ev.card) {
      if (flyingFrom) animThrow(actor, ev.card, flyingFrom, actor === 0 ? online.throwPower || 1 : 1);
      else sound.play(panFor(actor >= 0 ? actor : 0));
      online.throwPower = 1;
    } else if (kind === 'ser9a-deck' || kind === 'ser9a-pile' || kind === 'ser9a-neighbor' || kind === 'ser9a-give') {
      sound.pick();
    } else if (kind === 'stage') {
      if (ev.action === 'farcha') {
        if (ev.complete === false) sound.meld();
        else sound.farcha();
      } else if (ev.action === 'man3a') sound.man3a();
      else sound.meld();
    } else if (kind === 'centerPenalty') {
      sound.error();
      penaltyBubble(actor >= 0 ? actor : 0, ev.penalty || 50);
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
    } else if (kind === 'player_kicked' && typeof ev.targetSeat === 'number') {
      kickedSeats.add(ev.targetSeat);
    }
  }
  if (prev && turnChanged && G.phase === 'play' && !G.over) {
    if (G.turn === 0) sound.turn();
    else if (actor !== 0) sound.botTurn(panFor(G.turn));
  }
  if (prev && G.phase === 'roundOver' && prev.phase !== 'roundOver') {
    if (!delayResult) sound.farcha();
    if (G.matchOver) {
      if (G.champion === 0) sound.victory();
      else sound.lose();
    }
  }
  if (!duplicate && G.jokerPlan && G.winner === 0 && (!prev || !prev.jokerPlan)) sound.joker();

  lastTickSec = null;
  render();
  for (const f of stealFlights) ser9aFly(f.card, f.from, f.to, f.kind);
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
        refreshPileCards();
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
  for (const el of stage.querySelectorAll('.pending-group .c[data-id]')) {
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
    for (const el of stage.querySelectorAll('.pending-group .c.stage-in[data-id]')) {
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
  for (const el of stage.querySelectorAll('.pending-group .c[data-id]')) {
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

function captureChatInput() {
  const el = document.getElementById('chat-input');
  if (!el) return null;
  const focused = document.activeElement === el;
  if (!focused && !el.value) return null;
  return { value: el.value, start: el.selectionStart, end: el.selectionEnd, focused };
}

function restoreChatInput(saved) {
  if (!saved) return;
  const el = document.getElementById('chat-input');
  if (!el) return;
  el.value = saved.value;
  if (!saved.focused) return;
  el.focus({ preventScroll: true });
  try {
    el.setSelectionRange(saved.start, saved.end);
  } catch {}
}

function scrollChat() {
  const log = document.getElementById('chat-log');
  if (log) log.scrollTop = log.scrollHeight;
}

function render() {
  // Replacing the hand DOM during a gesture interrupts pointer capture.
  if (drag) {
    if (G && G.phase === 'play' && !G.over && !paused && G.turn === drag.turn && G.round === drag.round) {
      deferredRender = true;
      return;
    }
    cancelDrag();
  }
  if (airShow && (!G || !G.ser9a || G.over || G.phase !== 'play')) airShow = null;
  const prevHand = captureHandState();
  const prevPending = capturePendingState();
  const chatFocus = captureChatInput();
  const oldRail = stage.querySelector('.meld-rail-scroll');
  const railLeft = oldRail?.scrollLeft || 0;
  const railAtEnd = oldRail && oldRail.scrollWidth > oldRail.clientWidth &&
    railLeft + oldRail.clientWidth >= oldRail.scrollWidth - 4;
  let html;
  if (G) html = gameHTML();
  else if (isOnlineScreen()) html = menuShell(onlinePanelHTML());
  else html = menuHTML();
  stage.innerHTML = html;
  const rail = stage.querySelector('.meld-rail-scroll');
  if (rail) rail.scrollLeft = railAtEnd ? rail.scrollWidth : railLeft;
  document.body.classList.toggle('menu-active', !G);

  restoreChatInput(chatFocus);
  if (G) {
    G.landPile = false;
    animateHandDiff(prevHand);
    animatePendingIn();
    animatePendingDiff(prevPending);
  } else {
    pendingFrom.clear();
  }
  scrollChat();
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
  if (a === 'help-prev' || a === 'help-next') {
    const count = phoneHelpTopics().length;
    menuHelpPage = clamp(menuHelpPage + (a === 'help-next' ? 1 : -1), 0, count - 1);
    render();
    return;
  }
  if (a === 'phone-fullscreen-help') { showPhoneFullscreenHelp(); return; }
  if (a === 'pick-mode' && !G && window.RAMI_DEVTOOLS === true) {
    SETTINGS.ser9a = el.dataset.mode === 'ser9a';
    saveSettings();
    sound.click();
    focusAfterRenderSelector = `[data-action="pick-mode"][data-mode="${el.dataset.mode}"]`;
    render();
    return;
  }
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
    sendAction('newMatch', onlineSettingsPayload(online.room?.goal));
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
  if (a === 'ser9a-steal') {
    sound.click();
    ser9aStealFrom(+el.dataset.seat);
    return;
  }
  if (a === 'vote-kick') {
    triggerVoteKick(+el.dataset.seat);
    return;
  }
  if (a === 'eject-dismiss') {
    sound.click();
    hideEjection();
    return;
  }
  if (a === 'chat-mode-table') {
    sound.click();
    chatMode = 'table';
    render();
    return;
  }
  if (a === 'chat-mode-direct') {
    sound.click();
    chatMode = 'direct';
    render();
    return;
  }
  if (a === 'direct-target') {
    const seat = +el.dataset.seat;
    if (G && G.ser9a && !neighbourSeat(0, seat)) {
      sound.error();
      toast('In Ser9a you can only chat privately with your right or left neighbour.');
      return;
    }
    if (isSeatKicked(seat)) return;
    sound.click();
    chatMode = 'direct';
    ser9aTarget = seat;
    render();
    return;
  }
  if (a === 'ser9a-give-all') {
    const askId = el.dataset.askId;
    if (askId && activeAsk && activeAsk.askId === askId) ser9aGiveAll(activeAsk);
    else if (activeAsk) ser9aGiveAll(activeAsk);
    else if (askId) {
      const m = (onlineMode() ? online.chat : ser9aChat).find((x) => x.askId === askId && x.card);
      if (m) ser9aGiveAll({ askId, card: m.card, from: m.seat ?? m.from, to: m.to, role: (m.to === 0 ? 'target' : 'asker') });
    }
    return;
  }
  if (a === 'air-accept') {
    sound.click();
    acceptAirShow();
    return;
  }
  if (a === 'air-decline') {
    sound.click();
    declineAirShow();
    return;
  }
  if (a === 'air-takeback') {
    sound.click();
    takeBackAirShow();
    return;
  }
  if (a === 'ask-show-card') {
    sound.click();
    if (!activeAsk) return;
    const card = normalizeAskCard(activeAsk.card);
    if (!card) return;
    if (!onlineMode()) {
      toast('In bot games the bots show their own card.');
      return;
    }
    const mine = (G && G.hands && G.hands[0] ? G.hands[0] : []).find((c) => !c.j && c.r === card.r && c.s === card.s);
    if (!mine) {
      toast(`You don't hold ${card.code}.`);
      return;
    }
    sendAction('ser9a_show', { askId: activeAsk.askId, to: activeAsk.from, cardId: mine.id });
    return;
  }
  if (a === 'ser9a-ask-dismiss') {
    sound.click();
    if (airShow) {
      if (onlineMode()) {
        // Tell the server to take the shown card back (the cancel broadcast
        // clears the floating card and flies it home).
        sendAction('ser9a_show_cancel');
        activeAsk = null;
        render();
        return;
      }
      activeAsk = null;
      declineAirShow();
      return;
    }
    activeAsk = null;
    render();
    return;
  }
  if (a === 'ser9a-chat-right' || a === 'ser9a-chat-left') {
    sound.click();
    chatMode = 'direct';
    ser9aTarget = a === 'ser9a-chat-right' ? 1 : 3;
    render();
    return;
  }
  if (a === 'score-prev') {
    if (!scoreHistory.length) return;
    sound.click();
    scoreHistoryIndex = scoreHistoryIndex < 0 ? scoreHistory.length - 1 : Math.max(0, scoreHistoryIndex - 1);
    render();
    return;
  }
  if (a === 'score-next') {
    if (scoreHistoryIndex < 0) return;
    sound.click();
    scoreHistoryIndex = scoreHistoryIndex < scoreHistory.length - 1 ? scoreHistoryIndex + 1 : -1;
    render();
    return;
  }
  if (a === 'sound') {
    const on = sound.toggle();
    if (on) sound.click();
    if (audioOpen) focusAfterRenderSelector = '.audio-panel [data-action="sound"]';
    else if (paused) focusAfterRenderSelector = '.pause-card [data-action="sound"]';
    else if (!G) focusAfterRenderSelector = '.door-panel [data-action="sound"]';
    else focusAfterRenderSelector = '.table-controls [data-action="sound"]';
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
    menuHelpPage = 0;
    sound.click();
    menuView = 'help';
    focusAfterRenderSelector = '.door-back';
    render();
    return;
  }
  if (a === 'menu-settings') {
    sound.click();
    menuView = 'settings';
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
    pauseSettings = false;
    focusAfterRenderSelector = '.pause-card [data-action="pause-back"]';
    render();
    return;
  }
  if (a === 'pause-settings') {
    pauseSettings = true;
    pauseHelp = false;
    focusAfterRenderSelector = '.pause-card [data-action="pause-back"]';
    render();
    return;
  }
  if (a === 'pause-back') {
    pauseHelp = false;
    pauseSettings = false;
    focusAfterRenderSelector = '.pause-card [data-action="resume"]';
    render();
    return;
  }
  if (a === 'menu') return goMenu();
  if (a === 'frich-yes') return frichVote(true);
  if (a === 'frich-no') return frichVote(false);
  if (a === 'joker') return chooseJoker(el.dataset.kind);
  if (a === 'next') return nextRound();
});

// ---------- Chat (online tables) ----------

document.addEventListener('submit', (e) => {
  const form = e.target && e.target.closest ? e.target.closest('[data-chat-form]') : null;
  if (!form) return;
  e.preventDefault();
  const input = form.querySelector('#chat-input');
  const text = input ? input.value : '';
  sendDualChat(text);
});

// ---------- Keyboard: Esc toggles pause, Tab stays inside the pause dialog ----------

window.addEventListener('keydown', (e) => {
  if (G && !paused && (e.key === 'Enter' || e.key === ' ')) {
    const staged = e.target?.closest?.('[data-drag="pending"]');
    if (staged) {
      e.preventDefault();
      const group = pendingGroups().find(g => g.some(c => c.id === +staged.dataset.id));
      if (group) returnPendingCards(group);
      return;
    }
    if (e.target?.closest?.('[data-drag="stock"]')) {
      e.preventDefault();
      if (G.ser9a) ser9aDeckSteal();
      else humanDraw();
      return;
    }
    if (e.target?.closest?.('[data-action="take-pile"]')) {
      e.preventDefault();
      takeLatestCard();
      return;
    }
  }
  const cardEl = e.target?.closest?.('.handcard[data-id]');
  if (cardEl && (e.key === 'Enter' || e.key === ' ') && G && !paused) {
    e.preventDefault();
    const card = G.hands[0].find(c => c.id === Number(cardEl.dataset.id));
    if (card) {
      toggleSelect(card);
      refreshSelection();
    }
    return;
  }
  if (e.target && e.target.closest && e.target.closest('.chat')) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.target.blur();
    }
    return;
  }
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
      } else if (pauseHelp || pauseSettings) {
        pauseHelp = false;
        pauseSettings = false;
        focusAfterRenderSelector = '.pause-card [data-action="resume"]';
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

// Audio sliders update the shared table levels without re-rendering. Local
// settings sliders update live (value label, filled track) and are saved.
function syncSettingUI(inp) {
  const key = inp.dataset.setting;
  const val = clampInt(inp.value, Number(inp.min), Number(inp.max), DEFAULT_SETTINGS[key]);
  SETTINGS[key] = val;
  const span = inp.max - Number(inp.min);
  inp.style.setProperty('--fill', `${(((val - Number(inp.min)) / span) * 100).toFixed(1)}%`);
  const out = document.getElementById(key === 'thinkSeconds' ? 'set-think-val' : 'set-man3a-val');
  if (out) out.textContent = key === 'thinkSeconds' ? `${val}s` : String(val);
  saveSettings();
}

document.addEventListener('input', (e) => {
  const set = e.target.closest ? e.target.closest('[data-setting]') : null;
  if (set) {
    if (set.type === 'checkbox') {
      SETTINGS[set.dataset.setting] = set.checked;
      saveSettings();
    } else {
      syncSettingUI(set);
    }
    return;
  }
  const inp = e.target.closest('[data-audio-vol]');
  if (!inp) return;
  const val = Number(inp.value);
  if (inp.dataset.audioVol === 'music') music.setMusicVolume(val);
  else music.setAmbienceVolume(val);
  syncAudioUI();
});

function maybeUpdateOnlineSettings(key) {
  if (onlineMode() && online.room && !online.room.started && online.room.host && !online.spectator) {
    onlineSetSettings({ [key]: SETTINGS[key] });
  }
}

document.addEventListener('change', (e) => {
  const set = e.target.closest ? e.target.closest('[data-setting]') : null;
  if (!set) return;
  maybeUpdateOnlineSettings(set.dataset.setting);
});

// Mouse wheel over a settings slider changes it by one step (scrollable slider).
document.addEventListener(
  'wheel',
  (e) => {
    const inp = e.target.closest ? e.target.closest('input.set-slider[data-setting]') : null;
    if (!inp) return;
    e.preventDefault();
    const step = Number(inp.step) || 1;
    const dir = e.deltaY < 0 ? 1 : -1;
    const next = clampInt(Number(inp.value) + dir * step, Number(inp.min), Number(inp.max), Number(inp.value));
    if (next !== Number(inp.value)) {
      inp.value = String(next);
      syncSettingUI(inp);
      maybeUpdateOnlineSettings(inp.dataset.setting);
    }
  },
  { passive: false }
);

// Browsers only allow audible playback after a real gesture; unlock both the
// synthesized cues and the YouTube players from the first tap or keypress.
document.addEventListener('click', e => {
  if (!e.isTrusted || !e.target.closest('#hero') ||
      e.target.closest('[data-action="fullscreen"], [data-action="phone-fullscreen-help"], input, select, textarea, a')) return;
  enterPhoneFullscreen();
}, true);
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
  relayout();
});
document.addEventListener('webkitfullscreenchange', () => {
  syncFullscreenButtons();
  relayout();
});
music.subscribe(syncAudioUI);

hero.addEventListener('pointerdown', onPointerDown);

// ---------- Init ----------

startTicker();
initOnlineFromUrl();
layout();
render();
syncFullscreenButtons();
window.addEventListener('resize', relayout);
if (window.ResizeObserver) new ResizeObserver(() => relayout()).observe(hero);

// The development server injects this flag. Production builds omit the tools.
if (window.RAMI_DEVTOOLS === true) window.__rami = {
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
  get lastDrop() {
    return lastDrop;
  },
  get timers() {
    return [...pTimers.values()].map((r) => ({ id: r.id, ms: r.ms, elapsed: Date.now() - r.startedAt, remaining: r.remaining }));
  },
  get geom() {
    return { FW, FH, HAND_CX, HAND_BASE, HAND_MAX_W, DECK: { ...DECK }, PILE: { ...PILE }, SLOT_ROW: { ...SLOT_ROW }, L: { ...L } };
  },
  zoneNameAt(x, y) {
    const z = zoneAt(x, y);
    return z ? z.dataset.zone : null;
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
  get settings() { return { ...SETTINGS }; },
  get defaults() { return { ...DEFAULT_SETTINGS }; },
  get tableLayout() { return { ...tableLayout }; },
  get savedDesign() { return structuredClone(TABLE_DESIGN); },
  get tableLayoutDefaults() { return { ...TABLE_LAYOUT_DEFAULTS }; },
  get tableLayoutLimits() { return { ...TABLE_LAYOUT_LIMITS }; },
  setTableLayout(values) {
    tableLayout = validTableLayout({ ...tableLayout, ...values });
    if (!layoutRenderFrame) layoutRenderFrame = setTimeout(() => {
      layoutRenderFrame = 0;
      if (G) render();
    }, 40);
    return { ...tableLayout };
  },
  get targets() { return [...TARGETS]; },
  setSettings(values) {
    if (onlineMode()) return false;
    if ('thinkSeconds' in values) SETTINGS.thinkSeconds = clampInt(values.thinkSeconds, 10, 120, 45);
    if ('man3a' in values) SETTINGS.man3a = clampInt(values.man3a, 30, 150, 71);
    if (typeof values.ser9a === 'boolean' && window.RAMI_DEVTOOLS === true) SETTINGS.ser9a = values.ser9a;
    SETTINGS.frichEveryRound = true;
    saveSettings();
    render();
    return true;
  },
  devAction(action, value) {
    // Online games are controlled by the server. Never mutate their state here.
    if (onlineMode()) return false;
    if (action === 'restart') {
      if (!TARGETS.includes(Number(value))) return false;
      startMatch(Number(value));
    } else if (action === 'defaults') {
      Object.assign(SETTINGS, DEFAULT_SETTINGS);
      saveSettings();
      render();
    } else if (!G) return false;
    else if (action === 'pause') paused ? resumeGame() : pauseGame();
    else if (action === 'deal' && G.phase === 'dealing') finishDeal();
    else if (action === 'auto' && !paused) autoPlay();
    else if (action === 'next' && G.showResult && !paused) nextRound();
    else if (action === 'clock') {
      const seconds = clampInt(value, 1, 600, 45);
      armTimer(seconds);
      if (paused) pauseRemainMs = seconds * 1000;
      paintClock(clockLeft());
    } else if (action === 'need' && G.phase === 'play') {
      G.need = clampInt(value, 1, 500, 71);
      takeCacheState = null;
      render();
    } else if (action === 'score' && Array.isArray(G.scores)) {
      const seat = Number(value.seat);
      if (!Number.isInteger(seat) || seat < 0 || seat > 3) return false;
      G.scores[seat] = clampInt(value.score, 0, 99999, 0);
      render();
    } else return false;
    return true;
  },
};
if (window.RAMI_DEVTOOLS === true) window.dispatchEvent(new Event('rami-dev-ready'));
