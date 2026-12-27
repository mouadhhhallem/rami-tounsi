const targets = [
  ['Man3a space', '.man3a-slot[data-slot]'],
  ['Opponent meld spaces', '.opponent-meld-spaces[data-owner]'],
  ['Opponent hand', '.opponent-hand'],
  ['Man3a counter', '.counter'], ['Hand cards', '.handcard'],
  ['Player plate', '.chip[data-seat]'], ['Turn clock', '.timer'],
  ['Turn actions', '.turn-actions'], ['Chat', '.chat.dual-chat'], ['Scores', '.scores-paper'],
  ['Ser9a status', '.ser9a-badge'], ['Card request', '.ser9a-ask-banner'],
  ['Toolbar', '.table-controls'], ['Deck', '.deck-stack'], ['Pile', '.zone.pile'],
  ['Meld area', '.meldzone'], ['Menu panel', '.door-panel'], ['Menu introduction', '.menu-left'],
  ['Dialog', '.pause-card, .pop-card, .audio-panel'], ['Website header', '.site-head'],
  ['Website hero', '.hero-copy, .hero-art'], ['Website card', '.mode-card, .try-panel, .invite-door'],
  ['Background', '.frame-bg'],
];
const allCards = '.handcard, .pilecard, .fan-card, .meld .card3d, .pending-group .card3d, .opponent-fan .back3d';
const initial = () => ({ x: 0, y: 0, size: 100 });
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const validColor = c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c);
const storageKey = 'rami:visual-editor:v1';
const pickRule = 'body.rami-picking .opponent-hand, body.rami-picking .opponent-meld-spaces { pointer-events: auto !important; }';

function colorHex(value, fallback) {
  const m = value?.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  return m ? '#' + m.slice(1, 4).map(n => (+n).toString(16).padStart(2, '0')).join('') : fallback;
}

function identify(el) {
  for (const [name, selector] of targets) {
    if (!el.matches(selector)) continue;
    if (name === 'Man3a space') return { name: `Man3a space ${Number(el.dataset.slot) + 1}`, selector: `.man3a-slot[data-slot="${el.dataset.slot}"]` };
    if (name === 'Opponent meld spaces') return { name: `Opponent meld spaces ${el.dataset.owner}`, selector: `.opponent-meld-spaces[data-owner="${el.dataset.owner}"]` };
    if (name === 'Opponent hand') {
      const seat = [1, 2, 3].find(n => el.classList.contains('opponent-hand-' + n));
      return { name: `Opponent hand ${seat}`, selector: '.opponent-hand-' + seat };
    }
    if (name === 'Player plate') return { name, selector: `.chip[data-seat="${el.dataset.seat}"]` };
    if (selector.includes(',')) return { name, selector: Array.from(el.classList).find(c => ['pause-card', 'pop-card', 'audio-panel', 'hero-copy', 'hero-art', 'mode-card', 'try-panel', 'invite-door'].includes(c)) ? '.' + Array.from(el.classList).find(c => ['pause-card', 'pop-card', 'audio-panel', 'hero-copy', 'hero-art', 'mode-card', 'try-panel', 'invite-door'].includes(c)) : selector };
    return { name, selector };
  }
  return null;
}
function describe(target) {
  for (let el = target; el instanceof Element && el !== document.body; el = el.parentElement) {
    const known = identify(el);
    if (known) return { ...known, anchor: el };
  }
  const el = target.closest('button, a, input, select, h1, h2, h3, p, section, article, div');
  if (!el || el === document.body || el === document.documentElement) return null;
  if (el.id) return { name: el.id, selector: '#' + CSS.escape(el.id), anchor: el };
  const parts = [];
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (node.id) { parts.unshift('#' + CSS.escape(node.id)); break; }
    const tag = node.localName;
    const siblings = node.parentElement ? [...node.parentElement.children].filter(s => s.localName === tag) : [];
    parts.unshift(`${tag}:nth-of-type(${siblings.indexOf(node) + 1})`);
  }
  return { name: el.localName + (el.classList[0] ? '.' + el.classList[0] : ''), selector: 'body > ' + parts.join(' > '), anchor: el };
}

export function installVisualEditor(root, host) {
  const $ = id => root.getElementById(id);
  let edits = {};
  try { edits = JSON.parse(localStorage.getItem(storageKey) || 'null') || window.__rami?.savedDesign?.config?.editor || {}; } catch {}
  // Recover older CSS-only project saves in a fresh browser.
  if (!Object.keys(edits).length && !window.__rami?.savedDesign?.config?.editor) {
    try {
      const sheet = document.querySelector('link[href="table-design.css"]')?.sheet;
      for (const rule of sheet?.cssRules || []) {
        const selector = rule.selectorText, s = rule.style;
        if (!selector || !s || selector.startsWith(':root') || selector.startsWith(':is(') || selector.startsWith('.m-btn.brass')) continue;
        const p = initial();
        const xy = s.getPropertyValue('translate').match(/(-?[\d.]+)px\s+(-?[\d.]+)px/);
        if (xy) { p.x = +xy[1]; p.y = +xy[2]; }
        const size = parseFloat(s.getPropertyValue('scale'));
        if (Number.isFinite(size)) p.size = Math.round(size * 100);
        const rotate = parseFloat(s.getPropertyValue('rotate'));
        if (Number.isFinite(rotate)) p.rotate = rotate;
        const brightness = s.getPropertyValue('filter').match(/brightness\(([\d.]+)%\)/);
        if (brightness) p.brightness = +brightness[1];
        const opacity = parseFloat(s.getPropertyValue('opacity'));
        if (Number.isFinite(opacity)) p.opacity = Math.round(opacity * 100);
        for (const [prop, cssProp] of [['bg', 'background-color'], ['text', 'color'], ['border', 'border-color']]) {
          const color = s.getPropertyValue(cssProp);
          if (color) p[prop] = colorHex(color, '');
        }
        if (Object.values(p).length > 3 || p.x || p.y || p.size !== 100) edits[selector] = p;
      }
    } catch {}
  }
  // Seat-facing layout changed the default positions. Keep a backup of older
  // offsets so they do not cover the new hand and meld spaces.
  try {
    if (!localStorage.getItem('rami:seat-layout:v1')) {
      const previous = structuredClone(edits);
      let changed = false;
      for (const [selector, p] of Object.entries(edits)) {
        if (!/^(?:\.man3a-slot|\.handcard(?:\[|$)|\.opponent-hand-|\.opponent-meld-spaces)/.test(selector)) continue;
        if (p.x || p.y || p.rotate) { p.x = 0; p.y = 0; p.rotate = 0; changed = true; }
      }
      if (changed) {
        localStorage.setItem('rami:seat-layout:previous', JSON.stringify(previous));
        localStorage.setItem(storageKey, JSON.stringify(edits));
        queueMicrotask(() => window.dispatchEvent(new Event('rami-design-changed')));
      }
      localStorage.setItem('rami:seat-layout:v1', '1');
    }
  } catch {}
  const style = document.createElement('style');
  style.id = 'rami-visual-editor';
  document.head.append(style);
  const overlay = document.createElement('div');
  overlay.className = 'editor-outline';
  overlay.hidden = true;
  overlay.innerHTML = '<button class="editor-move" title="Drag to move">✥ Move</button><button class="editor-resize" title="Drag to resize" aria-label="Drag to resize">↘</button>';
  root.append(overlay);
  let open = false, picking = false, selected = null, drag = null, suppressClick = false, frame = 0;
  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify(edits)); } catch {}
    window.dispatchEvent(new Event('rami-design-changed'));
  }
  function apply() {
    let css = '';
    for (const [selector, p] of Object.entries(edits)) {
      if (!p || selector.length > 1500) continue;
      try { document.querySelector(selector); } catch { continue; }
      const rules = [];
      const x = clamp(Number(p.x) || 0, -2000, 2000), y = clamp(Number(p.y) || 0, -2000, 2000);
      const size = clamp(Number(p.size) || 100, 50, 200);
      if (x || y) rules.push(`translate: ${x}px ${y}px !important`);
      if (size !== 100) rules.push(`scale: ${size / 100} !important`);
      if (Number.isFinite(p.rotate) && p.rotate) rules.push(`rotate: ${clamp(p.rotate, -45, 45)}deg !important`);
      if (Number.isFinite(p.brightness) && p.brightness !== 100) rules.push(`filter: brightness(${clamp(p.brightness, 30, 180)}%) !important`);
      if (Number.isFinite(p.opacity) && p.opacity !== 100) rules.push(`opacity: ${clamp(p.opacity, 20, 100) / 100} !important`);
      if (validColor(p.bg)) {
        rules.push(`background-color: ${p.bg} !important`);
        // Preserve card artwork when changing the card's surrounding color.
        if (!/card|deck-stack|fan-card|pilecard/i.test(selector)) rules.push('background-image: none !important');
      }
      if (validColor(p.text)) rules.push(`color: ${p.text} !important`);
      if (validColor(p.border)) rules.push(`border-color: ${p.border} !important`);
      if (rules.length) css += `${selector} { ${rules.join('; ')}; }\n`;
      if (validColor(p.text) && !/card/i.test(selector)) css += `:is(${selector}) * { color: ${p.text} !important; }\n`;
    }
    style.textContent = css + pickRule;
  }
  function current() { return selected ? (edits[selected.selector] ||= initial()) : null; }
  function anchor() {
    if (!selected) return null;
    if (selected.anchor?.isConnected) return selected.anchor;
    try {
      if (selected.anchor?.matches('.handcard[data-id]')) {
        const card = document.querySelector(`.handcard[data-id="${CSS.escape(selected.anchor.dataset.id)}"]`);
        if (card) return card;
      }
      return document.querySelector(selected.selector);
    } catch { return null; }
  }
  function position() {
    cancelAnimationFrame(frame);
    const el = anchor();
    const rect = el?.getBoundingClientRect();
    overlay.hidden = !open || !rect || !rect.width || !rect.height;
    if (!overlay.hidden) Object.assign(overlay.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
    if (open && selected) frame = requestAnimationFrame(position);
  }
  function sync() {
    $('picked-name').textContent = selected ? `Selected · ${selected.name}` : 'Nothing selected';
    $('picked-controls').hidden = !selected;
    $('pick-element').textContent = picking ? 'Finish picking' : 'Pick element';
    $('pick-element').setAttribute('aria-pressed', String(picking));
    document.body.classList.toggle('rami-picking', open && picking);
    if (selected) {
      const p = current(), computed = anchor() && getComputedStyle(anchor());
      $('picked-bg').value = p.bg || colorHex(computed?.backgroundColor, '#17342a');
      $('picked-text').value = p.text || colorHex(computed?.color, '#f4f2e9');
      $('picked-border').value = p.border || colorHex(computed?.borderColor, '#8cdec0');
      $('picked-size').value = p.size || 100;
      $('picked-size-val').textContent = (p.size || 100) + '%';
      for (const [prop, fallback, unit] of [['brightness', 100, '%'], ['opacity', 100, '%'], ['rotate', 0, '°']]) {
        $('picked-' + prop).value = p[prop] ?? fallback;
        $('picked-' + prop + '-val').textContent = (p[prop] ?? fallback) + unit;
      }
      $('picked-x').value = p.x || 0;
      $('picked-y').value = p.y || 0;
    }
    position();
  }
  function select(item) { selected = item; sync(); }
  function setPicking(value) {
    picking = value;
    $('panel').hidden = value || !open;
    $('pick-bar').hidden = !value || !open;
    sync();
  }
  $('pick-bar').onclick = () => setPicking(false);
  $('pick-element').onclick = () => setPicking(!picking);
  $('pick-man3a').onclick = () => { select({ name: 'Man3a counter', selector: '.counter', anchor: document.querySelector('.counter') }); setPicking(false); };
  $('pick-cards').onclick = () => { select({ name: 'Table cards', selector: allCards, anchor: document.querySelector(allCards) }); setPicking(false); };
  for (const [id, prop] of [['picked-bg', 'bg'], ['picked-text', 'text'], ['picked-border', 'border']]) {
    $(id).oninput = e => { if (current()) { current()[prop] = e.target.value; apply(); persist(); } };
  }
  $('picked-size').oninput = e => {
    if (!current()) return;
    current().size = +e.target.value; $('picked-size-val').textContent = e.target.value + '%'; apply(); persist();
  };
  for (const [prop, unit] of [['brightness', '%'], ['opacity', '%'], ['rotate', '°'], ['x', ''], ['y', '']]) {
    $('picked-' + prop).oninput = e => {
      if (!current() || e.target.value === '') return;
      current()[prop] = Number(e.target.value);
      if (unit) $('picked-' + prop + '-val').textContent = e.target.value + unit;
      apply(); persist();
    };
  }
  $('reset-picked').onclick = () => { if (selected) delete edits[selected.selector]; apply(); persist(); sync(); };
  function resetAll() { edits = {}; apply(); persist(); selected = null; picking = false; sync(); }
  $('reset-editor').onclick = resetAll;
  function begin(e, mode) {
    if (!selected || e.button !== 0) return;
    const el = anchor();
    if (!el) return;
    const rect = el.getBoundingClientRect(), p = current();
    const stageScale = el.closest('.stage') ? (window.__rami?.geom?.L?.s || 1) : 1;
    drag = { mode, id: e.pointerId, x: e.clientX, y: e.clientY, ox: p.x || 0, oy: p.y || 0,
      size: p.size || 100, width: Math.max(rect.width, 20), height: Math.max(rect.height, 20), stageScale };
    e.preventDefault(); e.stopImmediatePropagation();
  }
  overlay.querySelector('.editor-move').addEventListener('pointerdown', e => begin(e, 'move'));
  overlay.querySelector('.editor-resize').addEventListener('pointerdown', e => begin(e, 'resize'));
  document.addEventListener('pointerdown', e => {
    if (!open || !picking || e.composedPath().includes(host) || e.button !== 0 || !(e.target instanceof Element)) return;
    const item = describe(e.target);
    if (!item) return;
    select(item); suppressClick = true; begin(e, 'move');
  }, true);
  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const p = current(), dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.mode === 'move') {
      p.x = Math.round(clamp(drag.ox + dx / drag.stageScale, -2000, 2000));
      p.y = Math.round(clamp(drag.oy + dy / drag.stageScale, -2000, 2000));
    } else {
      const ratio = 1 + (dx * drag.width + dy * drag.height) / (drag.width ** 2 + drag.height ** 2);
      p.size = Math.round(clamp(drag.size * ratio, 50, 200));
      $('picked-size').value = p.size; $('picked-size-val').textContent = p.size + '%';
    }
    apply();
  }, { capture: true, passive: false });
  function end(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null; persist();
    if (picking) setPicking(false);
    if (suppressClick) setTimeout(() => { suppressClick = false; }, 0);
  }
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  document.addEventListener('click', e => {
    if (suppressClick && !e.composedPath().includes(host)) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; }
  }, true);
  apply();
  function setEdits(values) {
    const next = {};
    if (values && typeof values === 'object') for (const [selector, item] of Object.entries(values).slice(0, 200)) {
      if (!item || selector.length > 1500) continue;
      try { document.querySelector(selector); } catch { continue; }
      const clean = initial();
      for (const [prop, min, max] of [['x', -2000, 2000], ['y', -2000, 2000], ['size', 50, 200], ['brightness', 30, 180], ['opacity', 20, 100], ['rotate', -45, 45]]) {
        if (Number.isFinite(item[prop])) clean[prop] = clamp(item[prop], min, max);
      }
      for (const prop of ['bg', 'text', 'border']) if (validColor(item[prop])) clean[prop] = item[prop];
      next[selector] = clean;
    }
    edits = next; selected = null; apply(); persist(); sync();
  }
  return {
    setOpen(value) { open = value; if (!value) { picking = false; drag = null; $('pick-bar').hidden = true; } sync(); },
    resetAll, getEdits: () => structuredClone(edits), setEdits,
    getCSS: () => style.textContent.replace(pickRule, ''),
    restorePrevious() {
      try {
        const previous = JSON.parse(localStorage.getItem('rami:seat-layout:previous') || 'null');
        if (!previous) return false;
        setEdits(previous); return true;
      } catch { return false; }
    },
  };
}
