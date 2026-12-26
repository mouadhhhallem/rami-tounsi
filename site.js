// Tunisian Rami — landing page: room-code join, sticky header state,
// "Can you open?" Man3a practice hand (powered directly by the game engine),
// and GPU-friendly scroll reveals.
import {
  INITIAL_MAN3A,
  findBestMeldSplit,
  hasPureTrise,
} from './engine/rami-engine.js';

const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const RANKS = ['', 'ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'jack', 'queen', 'king'];
const NEG = -1e6;

// ---------- sticky header ----------
const siteHead = document.querySelector('.site-head');
if (siteHead) {
  let ticking = false;
  const syncHead = () => {
    siteHead.classList.toggle('is-scrolled', window.scrollY > 28);
    ticking = false;
  };
  syncHead();
  window.addEventListener(
    'scroll',
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(syncHead);
    },
    { passive: true }
  );
}

// ---------- room code join form ----------
const joinForm = document.getElementById('room-join-form');
const codeInput = document.getElementById('room-code-input');
const joinMsg = document.getElementById('room-join-msg');

if (joinForm && codeInput) {
  codeInput.addEventListener('input', () => {
    const cleaned = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (codeInput.value !== cleaned) codeInput.value = cleaned;
    if (joinMsg && joinMsg.textContent) joinMsg.textContent = '';
  });

  joinForm.addEventListener('submit', (e) => {
    const code = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    codeInput.value = code;
    if (code.length < 3) {
      e.preventDefault();
      if (joinMsg) joinMsg.textContent = 'Enter a valid room code (at least 3 characters).';
      codeInput.focus();
      return;
    }
    e.preventDefault();
    window.location.href = `app/?room=${encodeURIComponent(code)}`;
  });
}

// ---------- "Can you open?" Man3a hand ----------
// 5♥ 6♥ 7♥ 8♥ 9♥ · 7♦ 7♣ 7♠ · 10♣ J♣ Q♣ K♣ · Joker
const HAND = [
  { id: 'h5', s: 0, r: 5 },
  { id: 'h6', s: 0, r: 6 },
  { id: 'h7', s: 0, r: 7 },
  { id: 'h8', s: 0, r: 8 },
  { id: 'h9', s: 0, r: 9 },
  { id: 'd7', s: 1, r: 7 },
  { id: 'c7', s: 2, r: 7 },
  { id: 's7', s: 3, r: 7 },
  { id: 'c10', s: 2, r: 10 },
  { id: 'cj', s: 2, r: 11 },
  { id: 'cq', s: 2, r: 12 },
  { id: 'ck', s: 2, r: 13 },
  { id: 'joker', j: true },
];
const TILTS = [-4, -2, 1, -1, 3, -3, 0, 2, -2, 1, -1, 3, -2];

// Atlas cell index in assets/cards.css.
function atlasCell(card) {
  if (card.j) return 53;
  const base = card.s * 13 + card.r - 1;
  return base + (base >= 19 ? 1 : 0);
}

function labelFor(card) {
  return card.j ? 'Joker' : `${RANKS[card.r]} of ${SUITS[card.s]}`;
}

const handEl = document.getElementById('try-hand');
const panelEl = document.getElementById('try-panel');
const valueEl = document.getElementById('try-value');
const statusEl = document.getElementById('try-status');
const barEl = document.getElementById('try-bar');
const barFill = barEl ? barEl.querySelector('i') : null;
const resetEl = document.getElementById('try-reset');

const picked = new Set();
const buttons = new Map();

function buildHand() {
  if (!handEl) return;
  HAND.forEach((card, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `card-face cf-${atlasCell(card)} hand-card`;
    btn.style.setProperty('--tilt', `${TILTS[i] || 0}deg`);
    btn.dataset.id = card.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', labelFor(card));
    btn.title = labelFor(card);
    btn.addEventListener('click', () => toggle(card.id));
    handEl.appendChild(btn);
    buttons.set(card.id, btn);
  });
}

function toggle(id) {
  if (picked.has(id)) picked.delete(id);
  else picked.add(id);
  update();
}

function clearPicks() {
  picked.clear();
  update();
}

function update() {
  if (!handEl) return;
  for (const [id, btn] of buttons) {
    const on = picked.has(id);
    btn.classList.toggle('is-picked', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  const cards = HAND.filter((c) => picked.has(c.id));
  const remaining = HAND.length - cards.length;
  const need = INITIAL_MAN3A;
  let value = 0;
  let ready = false;
  let message = 'Pick cards from the hand. A run needs the same suit in order; a set needs the same rank.';

  if (cards.length) {
    const exact = findBestMeldSplit(cards, { exact: true, requirePureTrise: false });
    if (exact.value > NEG) {
      value = exact.value;
      const pure = hasPureTrise(exact.groups);
      const short = Math.max(0, need - value);
      if (remaining === 0) {
        message = `${value} points in melds, but that uses your whole hand. Keep at least one card back from a Man3a.`;
      } else if (value >= need && pure) {
        ready = true;
        message = `Man3a. ${value} points laid with a pure run, and ${remaining} card${remaining === 1 ? '' : 's'} kept in hand.`;
      } else if (!pure && value < need) {
        message = `${value} points so far, but opening needs a pure run with no Joker. ${short} more ${short === 1 ? 'point' : 'points'} to go.`;
      } else if (!pure) {
        message = `${value} points is enough on value, but opening needs a pure run with no Joker.`;
      } else {
        message = `${value} points with a pure run. ${short} more ${short === 1 ? 'point' : 'points'} to reach Man3a.`;
      }
    } else {
      const best = findBestMeldSplit(cards, { requirePureTrise: false });
      value = Math.max(0, best.value);
      const counted = value
        ? `${value} ${value === 1 ? 'point counts' : 'points count'} as melds, but not every picked card fits`
        : 'Those cards do not split into runs or sets yet';
      message = `${counted}. Take one back or add the card that completes it.`;
    }
  }

  if (valueEl) valueEl.textContent = String(value);
  if (statusEl) statusEl.textContent = message;
  if (panelEl) panelEl.classList.toggle('is-ready', ready);
  if (barFill) barFill.style.width = `${Math.min(100, (value / need) * 100)}%`;
  if (barEl) {
    barEl.setAttribute('aria-valuenow', String(Math.min(need, value)));
    barEl.setAttribute('aria-valuetext', `${value} of ${need} points${ready ? ', ready to open' : ''}`);
  }
}

buildHand();
update();
if (resetEl) resetEl.addEventListener('click', clearPicks);

// ---------- scroll reveal ----------
const revealTargets = [
  ...document.querySelectorAll(
    '.facts-row, .modes-head, .mode-card, #try .try-grid, .night-head, .beat, .room-media, .room-copy, .seats-head, .seat, .faq-intro, .faq-list details, .invite-door'
  ),
];
const reducedMotion =
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

if (revealTargets.length && 'IntersectionObserver' in window && !reducedMotion) {
  for (const el of revealTargets) {
    const siblings = [...el.parentElement.children].filter((n) => revealTargets.includes(n));
    const idx = Math.max(0, siblings.indexOf(el));
    el.style.setProperty('--rd', `${Math.min(idx, 4) * 65}ms`);
    el.classList.add('reveal');
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in');
        io.unobserve(entry.target);
      }
    },
    { rootMargin: '0px 0px -6% 0px', threshold: 0.04 }
  );
  for (const el of revealTargets) io.observe(el);
}
