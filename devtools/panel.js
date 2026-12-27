import { installVisualEditor } from './editor.js';

const groups = {
  'Game background': '.frame-bg',
  'Player plates': '.chip',
  'Player · you': '.chip[data-seat="0"]',
  'Player · right': '.chip[data-seat="1"]',
  'Player · across': '.chip[data-seat="2"]',
  'Player · left': '.chip[data-seat="3"]',
  'Turn clock': '.timer',
  'Turn actions': '.turn-actions',
  'Chat': '.chat.dual-chat',
  'Scores': '.scores-paper',
  'Man3a counter': '.counter',
  'Man3a space 1': '.man3a-slot[data-slot="0"]',
  'Man3a space 2': '.man3a-slot[data-slot="1"]',
  'Man3a space 3': '.man3a-slot[data-slot="2"]',
  'Man3a space 4': '.man3a-slot[data-slot="3"]',
  'Meld spaces · right': '.opponent-meld-spaces[data-owner="1"]',
  'Meld spaces · across': '.opponent-meld-spaces[data-owner="2"]',
  'Meld spaces · left': '.opponent-meld-spaces[data-owner="3"]',
  'Opponent hand · right': '.opponent-hand-1',
  'Opponent hand · across': '.opponent-hand-2',
  'Opponent hand · left': '.opponent-hand-3',
  'Ser9a status': '.ser9a-badge',
  'Card requests': '.ser9a-ask-banner, .air-show',
  'Table toolbar': '.table-controls',
  'Hand cards': '.handcard',
  'Meld areas': '.meldzone, .meldslot',
  'Deck': '.deck-stack',
  'Center pile': '.center-pile',
  'Center cards': '.center-pile .pilecard',
  'Game menu': '.door-panel, .menu-left',
  'Dialogs': '.pause-card, .pop-card, .audio-panel',
  'Website header': '.site-head',
  'Website hero': '.hero-copy, .hero-art',
  'Website cards': '.mode-card, .try-panel, .invite-door, .faq details',
};
const defaults = () => ({ brightness: 100, opacity: 100, x: 0, y: 0, scale: 100, rotate: 0, visible: true });
const limits = { brightness: [25, 180], opacity: [10, 100], x: [-100, 100], y: [-100, 100], scale: [75, 125], rotate: [-180, 180] };
const clamp = (n, a, b, fallback) => Number.isFinite(Number(n)) ? Math.min(b, Math.max(a, Number(n))) : fallback;
function readVisuals(saved = {}) {
  const result = { brightness: clamp(saved.brightness ?? 100, 25, 180, 100), accent: '#9ce6c9', outlines: saved.outlines === true, groups: {} };
  if (/^#[0-9a-f]{6}$/i.test(saved.accent)) result.accent = saved.accent;
  for (const name of Object.keys(groups)) {
    const item = saved.groups?.[name] || {};
    const p = defaults();
    for (const [prop, [min, max]] of Object.entries(limits)) p[prop] = clamp(item[prop] ?? p[prop], min, max, p[prop]);
    p.visible = item.visible !== false;
    result.groups[name] = p;
  }
  return result;
}
let prefs = readVisuals(window.__rami?.savedDesign?.config?.visuals || {});

const style = document.createElement('style');
style.id = 'rami-dev-overrides';
document.head.append(style);
function applyVisuals() {
  let css = `:root { --ui-accent: ${prefs.accent}; --mint-action: ${prefs.accent}; }\n`;
  if (prefs.brightness !== 100) css += `#hero, body > .site-head, body > main, body > footer, body > section { filter: brightness(${prefs.brightness}%); }\n`;
  css += `.m-btn.brass, .turn-action-row:not(.secondary) button:not(:disabled), .btn.primary, .btn-brass { background-color: ${prefs.accent} !important; border-color: ${prefs.accent} !important; background-image: none !important; }\n`;
  for (const [name, selector] of Object.entries(groups)) {
    const p = prefs.groups[name];
    const rules = [];
    if (p.brightness !== 100) rules.push(`filter: brightness(${p.brightness}%) !important`);
    if (p.opacity !== 100) rules.push(`opacity: ${p.opacity / 100} !important`);
    if (!p.visible) rules.push('visibility: hidden !important');
    if (p.x || p.y) rules.push(`translate: ${p.x}px ${p.y}px`);
    if (p.scale !== 100) rules.push(`scale: ${p.scale / 100}`);
    if (p.rotate) rules.push(`rotate: ${p.rotate}deg !important`);
    if (rules.length) css += `:is(${selector}) { ${rules.join('; ')}; }\n`;
    if (prefs.outlines) css += `:is(${selector}) { outline: 1px dashed ${prefs.accent} !important; }\n`;
  }
  style.textContent = css;
}
applyVisuals();

const host = document.createElement('div');
host.id = 'rami-devtools';
Object.assign(host.style, { position: 'fixed', inset: '0', zIndex: '2147483647', pointerEvents: 'none' });
document.body.append(host);
const root = host.attachShadow({ mode: 'open' });
root.innerHTML = `<link rel="stylesheet" href="${window.RAMI_HOSTED_DEVTOOLS ? new URL('./panel.css', import.meta.url).href : '/__dev/panel.css'}">
  <button class="launcher" id="launch" aria-expanded="false">⚙ Dev tools</button>
  <button class="pick-bar" id="pick-bar" hidden>Click an element · Cancel</button>
  <aside class="panel" id="panel" hidden aria-label="Developer tools">
    <header><div><h2>Developer tools</h2><p class="sub">Local development only · Ctrl + Shift + D</p></div><button id="close" aria-label="Close developer tools">✕</button></header>
    <nav role="tablist"><button data-tab="visual" role="tab" aria-selected="true">Visuals</button><button data-tab="layout" role="tab" aria-selected="false">Layout</button><button data-tab="rules" role="tab" aria-selected="false">Rules</button><button data-tab="state" role="tab" aria-selected="false">State</button><button data-tab="errors" role="tab" aria-selected="false">Errors <span id="error-count">0</span></button></nav>
    <main>
      <div data-page="visual">
        <section><h3>Click editor</h3><p class="sub">Pick an element, then drag it or adjust its controls. Project auto-save shares changes with local tables.</p>
          <div class="row"><button class="primary" id="pick-element">Pick element</button><button id="pick-man3a">Man3a</button><button id="pick-cards">Cards</button></div>
          <p class="sub" id="picked-name">Nothing selected</p>
          <div id="picked-controls" hidden>
            <label>Background <input type="color" id="picked-bg"></label>
            <label>Text color <input type="color" id="picked-text"></label>
            <label>Border color <input type="color" id="picked-border"></label>
            <label class="range">Size <output id="picked-size-val"></output><input type="range" id="picked-size" min="50" max="200"></label>
            <label class="range">Brightness <output id="picked-brightness-val"></output><input type="range" id="picked-brightness" min="30" max="180"></label>
            <label class="range">Opacity <output id="picked-opacity-val"></output><input type="range" id="picked-opacity" min="20" max="100"></label>
            <label class="range">Rotation <output id="picked-rotate-val"></output><input type="range" id="picked-rotate" min="-180" max="180"></label>
            <label>Horizontal offset <input type="number" id="picked-x" min="-2000" max="2000"></label>
            <label>Vertical offset <input type="number" id="picked-y" min="-2000" max="2000"></label>
            <div class="row"><button id="reset-picked">Reset selection</button><button id="reset-editor">Reset editor changes</button></div>
          </div>
        </section>
        <section><h3>Global appearance</h3>
          <label class="range">Brightness <output id="global-val"></output><input id="global" type="range" min="25" max="180"></label>
          <label>Accent color <input type="color" id="accent"></label>
          <label>Show panel outlines <input type="checkbox" id="outlines"></label>
        </section>
        <section><h3>Individual panels</h3><select id="group" aria-label="Panel to edit"></select>
          <label>Visible <input type="checkbox" id="visible"></label>
          <div id="group-ranges"></div>
          <div class="row"><button id="reset-group">Reset panel</button><button id="reset-visual">Reset visuals</button></div>
        </section>
        <section><h3>Save or share settings</h3><p class="sub">Copy the settings below to keep a backup or send your design changes.</p>
          <textarea id="visual-config" rows="5" aria-label="Visual settings JSON" placeholder="Export settings or paste a backup"></textarea>
          <div class="row"><button id="export-visual">Export to text</button><button id="import-visual">Import text</button></div>
          <div class="row"><button class="primary" id="save-project">Save to project code</button></div>
          <label>Auto-save to project <input type="checkbox" id="auto-save-project" checked></label>
          <p class="sub">Writes the current appearance and layout to app/table-design.css and app/table-design.js on this computer.</p>
          <p class="sub" id="config-status" role="status"></p>
        </section>
      </div>
      <div data-page="layout" hidden>
        <section><h3>Table layout</h3><p class="sub">Adjust card spacing and size live. Save to project code to share the layout.</p>
          <div class="row"><button data-layout-preset="compact">Compact</button><button data-layout-preset="spacious">Spacious</button><button data-layout-preset="default">Reset</button></div>
        </section>
        <section><h3>Man3a spaces</h3><div id="slot-layout"></div></section>
        <section><h3>Opponent hands</h3><div id="back-layout"></div></section>
        <section><h3>Your hand</h3><div id="hand-layout"></div></section>
        <p class="sub" id="layout-status" role="status"></p>
      </div>
      <div data-page="rules" hidden>
        <section><h3>Local match settings</h3><p class="sub">Saved for the next local match. Restart to apply mode and opening settings.</p>
          <label>Ser9a mode <input type="checkbox" id="ser9a"></label>
          <label>Frich every round <input type="checkbox" id="frich" checked disabled></label>
          <label>Turn seconds <input type="number" id="think" min="10" max="120" step="5"></label>
          <label>Opening score <input type="number" id="man3a" min="30" max="150"></label>
          <label>Match target <select id="target"></select></label>
          <div class="row"><button class="primary" id="restart">Start / restart local match</button><button id="rule-reset">Defaults</button></div>
        </section>
        <section><h3>Current local game</h3><p class="sub">Changes here affect the current match.</p>
          <label>Clock seconds <input type="number" id="clock" min="1" max="600" value="45"></label><button data-act="clock">Set clock</button>
          <label>Current opening score <input type="number" id="need" min="1" max="500" value="71"></label><button data-act="need">Set opening score</button>
          <label>Seat <select id="seat"><option value="0">You</option><option value="1">Right</option><option value="2">Across</option><option value="3">Left</option></select></label>
          <label>Score <input type="number" id="score" min="0" max="99999" value="0"></label><button data-act="score">Set score</button>
          <div class="row"><button data-act="pause">Pause / resume</button><button data-act="deal">Finish deal</button><button data-act="auto">Auto-play my turn</button><button data-act="next">Next round</button></div>
        </section>
        <p class="sub" id="rule-status" role="status"></p>
      </div>
      <div data-page="state" hidden><section><h3>Game state</h3><p class="sub">Online games show public information only. Full local state may include hidden cards.</p>
        <label>Full local state <input type="checkbox" id="full-state"></label><pre id="state-json"></pre>
      </section></div>
      <div data-page="errors" hidden><section><h3>Browser errors</h3><button id="clear-errors">Clear log</button><div id="error-list"></div></section></div>
    </main>
    <footer>Local development · Saves update project files</footer>
  </aside>`;
const $ = id => root.getElementById(id);
if (window.RAMI_HOSTED_DEVTOOLS) {
  $('save-project').textContent = 'Export project files';
  $('auto-save-project').checked = false;
  $('auto-save-project').disabled = true;
  $('save-project').parentElement.nextElementSibling.querySelector('input')?.setAttribute('disabled', '');
  const note = $('auto-save-project').parentElement.nextElementSibling;
  if (note) note.textContent = 'Download both design files and commit them to publish changes.';
  root.querySelector('footer').textContent = 'Hosted developer mode · Export changes to publish';
}
const editor = installVisualEditor(root, host);
// In the editor, rebuild saved styles from the editable settings.
if (window.__rami?.savedDesign) {
  const savedSheet = document.querySelector('link[href="table-design.css"]');
  if (savedSheet) savedSheet.disabled = true;
}
let tab = 'visual';
let opened = false;
function open(value) {
  opened = value;
  editor.setOpen(value);
  $('panel').hidden = !value;
  $('launch').hidden = value;
  $('launch').setAttribute('aria-expanded', String(value));
  if (value) { syncRules(); refreshState(); refreshErrors(); $('close').focus(); }
  else $('launch').focus();
}
$('launch').onclick = () => open(true);
$('close').onclick = () => open(false);
root.addEventListener('keydown', e => { if (!(e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd')) e.stopPropagation(); });
window.addEventListener('keydown', e => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); e.stopPropagation(); open(!opened); }
  else if (opened && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); open(false); }
}, true);
for (const btn of root.querySelectorAll('[data-tab]')) btn.onclick = () => {
  tab = btn.dataset.tab;
  for (const b of root.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b === btn));
  for (const p of root.querySelectorAll('[data-page]')) p.hidden = p.dataset.page !== tab;
  if (tab === 'state') refreshState();
  if (tab === 'errors') refreshErrors();
  if (tab === 'layout') syncLayout();
};
$('global').value = prefs.brightness;
$('global-val').textContent = prefs.brightness + '%';
$('accent').value = prefs.accent;
$('outlines').checked = prefs.outlines;
$('global').oninput = e => { prefs.brightness = +e.target.value; $('global-val').textContent = prefs.brightness + '%'; update(); };
$('accent').oninput = e => { prefs.accent = e.target.value; update(); };
$('outlines').onchange = e => { prefs.outlines = e.target.checked; update(); };
function update() { applyVisuals(); queueProjectSave(); }
for (const name of Object.keys(groups)) $('group').add(new Option(name, name));
const labels = { brightness: 'Brightness', opacity: 'Opacity', x: 'Horizontal offset', y: 'Vertical offset', scale: 'Size', rotate: 'Rotation' };
function syncGroup() {
  const p = prefs.groups[$('group').value];
  $('visible').checked = p.visible;
  $('group-ranges').innerHTML = '';
  for (const [prop, [min, max]] of Object.entries(limits)) {
    const label = document.createElement('label');
    label.className = 'range';
    const unit = prop === 'rotate' ? '°' : prop === 'x' || prop === 'y' ? 'px' : '%';
    label.innerHTML = `${labels[prop]} <output>${p[prop]}${unit}</output><input type="range" min="${min}" max="${max}" value="${p[prop]}" aria-label="${labels[prop]}">`;
    label.querySelector('input').oninput = e => { p[prop] = +e.target.value; label.querySelector('output').textContent = p[prop] + unit; update(); };
    $('group-ranges').append(label);
  }
}
$('group').onchange = syncGroup;
$('visible').onchange = e => { prefs.groups[$('group').value].visible = e.target.checked; update(); };
$('reset-group').onclick = () => { prefs.groups[$('group').value] = defaults(); syncGroup(); update(); };
$('reset-visual').onclick = () => {
  editor.resetAll();
  prefs = { brightness: 100, accent: '#9ce6c9', outlines: false, groups: Object.fromEntries(Object.keys(groups).map(n => [n, defaults()])) };
  $('global').value = 100; $('global-val').textContent = '100%'; $('accent').value = prefs.accent; $('outlines').checked = false;
  syncGroup(); update();
};
syncGroup();

const api = () => window.__rami;
const layoutFields = [
  ['slotCardWidth', 'Card size', 'px', 'slot-layout'],
  ['slotOverlap', 'Card overlap', 'px', 'slot-layout'],
  ['slotGap', 'Space between slots', 'px', 'slot-layout'],
  ['backWidth', 'Card-back size', 'px', 'back-layout'],
  ['backSpread', 'Fan spread', 'px', 'back-layout'],
  ['handSpread', 'Fan spread', '%', 'hand-layout'],
  ['handLift', 'Fan curve', '%', 'hand-layout'],
];
function syncLayout() {
  const a = api();
  if (!a?.tableLayout) {
    $('layout-status').textContent = 'Open the local game page to edit the table layout.';
    return;
  }
  const values = a.tableLayout, limits = a.tableLayoutLimits;
  for (const id of ['slot-layout', 'back-layout', 'hand-layout']) $(id).innerHTML = '';
  for (const [key, label, unit, parent] of layoutFields) {
    const [min, max] = limits[key];
    const row = document.createElement('label');
    row.className = 'range';
    row.innerHTML = `${label} <output>${values[key]}${unit}</output><input type="range" min="${min}" max="${max}" value="${values[key]}" aria-label="${label}">`;
    row.querySelector('input').oninput = e => {
      const result = a.setTableLayout({ [key]: +e.target.value });
      row.querySelector('output').textContent = result[key] + unit;
      $('layout-status').textContent = 'Changes queued for project save.';
      queueProjectSave();
    };
    $(parent).append(row);
  }
  $('layout-status').textContent = 'Changes apply to the local table immediately.';
}
for (const btn of root.querySelectorAll('[data-layout-preset]')) btn.onclick = () => {
  const a = api();
  if (!a?.tableLayoutDefaults) return;
  const presets = {
    default: {},
    compact: { slotCardWidth: 56, slotOverlap: 18, slotGap: 6, backWidth: 34, backSpread: 90, handSpread: 80, handLift: 70 },
    spacious: { slotCardWidth: 76, slotOverlap: 12, slotGap: 20, backWidth: 50, backSpread: 165, handSpread: 125, handLift: 120 },
  };
  a.setTableLayout({ ...a.tableLayoutDefaults, ...presets[btn.dataset.layoutPreset] });
  queueProjectSave();
  syncLayout();
  $('layout-status').textContent = 'Layout preset saved.';
};
window.addEventListener('rami-dev-ready', () => { if (tab === 'layout') syncLayout(); });
const clientId = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
let projectTimer = 0, projectSaving = false, projectAgain = false;
try { $('auto-save-project').checked = localStorage.getItem('rami:auto-save-project') !== 'off'; } catch {}
function queueProjectSave() {
  if (window.RAMI_HOSTED_DEVTOOLS) return;
  if (!$('auto-save-project').checked || !api()?.tableLayout) return;
  clearTimeout(projectTimer);
  projectTimer = setTimeout(() => saveProject(true), 900);
}
$('auto-save-project').onchange = () => {
  try { localStorage.setItem('rami:auto-save-project', $('auto-save-project').checked ? 'on' : 'off'); } catch {}
  clearTimeout(projectTimer);
  if ($('auto-save-project').checked) queueProjectSave();
};
window.addEventListener('rami-design-changed', queueProjectSave);
async function saveProject(automatic = false) {
  const layout = api()?.tableLayout;
  if (!layout) { $('config-status').textContent = 'Open the local game page first.'; return; }
  if (projectSaving) { projectAgain = true; return; }
  projectSaving = true;
  $('save-project').disabled = true;
  try {
    const css = (document.getElementById('rami-dev-overrides')?.textContent || '') + '\n' + editor.getCSS();
    if (window.RAMI_HOSTED_DEVTOOLS) {
      const config = { layout, config: { visuals: prefs, editor: editor.getEdits() } };
      const files = [
        ['table-design.css', '/* Saved by Dev tools. */\n' + css + '\n'],
        ['table-design.js', '// Saved by Dev tools.\nexport default ' + JSON.stringify(config, null, 2) + ';\n'],
      ];
      const status = $('config-status');
      status.replaceChildren(document.createTextNode('Download both files into app/ and commit to publish. '));
      for (const [name, content] of files) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
        link.download = name;
        link.textContent = 'Download ' + name;
        link.style.cssText = 'display:block;color:#a6e8ca;margin-top:6px';
        status.append(link);
      }
      return;
    }
    const response = await fetch('/__dev/save-design', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ css, layout, clientId, config: { visuals: prefs, editor: editor.getEdits() } }),
    });
    if (!response.ok) throw new Error();
    $('config-status').textContent = automatic ? 'Auto-saved to project code.' : 'Saved to project code. Commit the two design files to publish.';
  } catch { $('config-status').textContent = 'Could not save. Restart the local development server with the latest code.'; }
  finally {
    projectSaving = false;
    $('save-project').disabled = false;
    if (projectAgain) { projectAgain = false; queueProjectSave(); }
  }
}
$('save-project').onclick = () => { clearTimeout(projectTimer); saveProject(); };
$('export-visual').onclick = () => {
  $('visual-config').value = JSON.stringify({ version: 1, visuals: prefs, editor: editor.getEdits(), layout: api()?.tableLayout }, null, 2);
  $('visual-config').select();
  $('config-status').textContent = 'Settings ready to copy.';
};
$('import-visual').onclick = () => {
  try {
    const data = JSON.parse($('visual-config').value);
    if (data?.version !== 1 || !data.visuals || typeof data.visuals !== 'object') throw new Error();
    const v = data.visuals;
    const next = { brightness: clamp(v.brightness, 25, 180, 100), accent: '#9ce6c9', outlines: v.outlines === true, groups: {} };
    if (/^#[0-9a-f]{6}$/i.test(v.accent)) next.accent = v.accent;
    for (const name of Object.keys(groups)) {
      const src = v.groups?.[name] || {};
      const p = defaults();
      for (const [prop, [min, max]] of Object.entries(limits)) p[prop] = clamp(src[prop] ?? p[prop], min, max, p[prop]);
      p.visible = src.visible !== false;
      next.groups[name] = p;
    }
    prefs = next;
    editor.setEdits(data.editor);
    if (data.layout && api()?.tableLayoutDefaults) api().setTableLayout({ ...api().tableLayoutDefaults, ...data.layout });
    $('global').value = prefs.brightness; $('global-val').textContent = prefs.brightness + '%';
    $('accent').value = prefs.accent; $('outlines').checked = prefs.outlines;
    syncGroup(); update();
    $('config-status').textContent = 'Settings imported and saved.';
  } catch { $('config-status').textContent = 'Could not import. Paste a valid exported settings file.'; }
};
function syncRules() {
  const a = api();
  if (!a) { $('rule-status').textContent = 'Open the game page to edit local rules.'; return; }
  const s = a.settings;
  $('ser9a').checked = s.ser9a; $('frich').checked = s.frichEveryRound;
  $('think').value = s.thinkSeconds; $('man3a').value = s.man3a;
  if (!$('target').options.length) for (const t of a.targets) $('target').add(new Option(String(t), String(t)));
  $('target').value = String(a.G?.goal || a.targets[0]);
  $('clock').value = a.G?.timerTotal || s.thinkSeconds;
  $('need').value = a.G?.need || s.man3a;
  $('score').value = a.G?.scores?.[+$('seat').value] || 0;
  $('rule-status').textContent = a.onlineMode ? 'Online room: server rules are read-only.' : '';
}
function saveRules() {
  const ok = api()?.setSettings({ ser9a: $('ser9a').checked, frichEveryRound: $('frich').checked,
    thinkSeconds: $('think').value, man3a: $('man3a').value });
  $('rule-status').textContent = ok ? 'Settings saved for the next local match.' : 'Local rules are unavailable here.';
  if (!ok) syncRules();
}
for (const id of ['ser9a', 'think', 'man3a']) $(id).onchange = saveRules;
$('seat').onchange = () => { $('score').value = api()?.G?.scores?.[+$('seat').value] || 0; };
$('restart').onclick = () => {
  const ok = api()?.devAction('restart', +$('target').value);
  $('rule-status').textContent = ok ? 'Local match started.' : 'Cannot restart an online room.';
  refreshState();
};
$('rule-reset').onclick = () => { api()?.devAction('defaults'); syncRules(); };
for (const btn of root.querySelectorAll('[data-act]')) btn.onclick = () => {
  const action = btn.dataset.act;
  const value = action === 'score' ? { seat: +$('seat').value, score: $('score').value } : action === 'clock' || action === 'need' ? $(action).value : undefined;
  const ok = api()?.devAction(action, value);
  $('rule-status').textContent = ok ? 'Action applied.' : 'Action unavailable in this state.';
  refreshState();
};
function refreshState() {
  const a = api(), g = a?.G;
  let data = { page: a ? 'game menu' : 'website or game unavailable' };
  if (g) {
    data = { mode: a.onlineMode ? 'online' : 'local', phase: g.phase, round: g.round, turn: g.turn,
      dealer: g.dealer, ser9a: g.ser9a, need: g.need, drawn: g.drawn, paused: a.paused,
      scores: g.scores, handCounts: g.handCounts || g.hands?.map(h => h.length),
      stock: g.stockCount ?? g.stock?.length, pile: g.pile?.length, ser9aOut: g.ser9aOut };
    if ($('full-state').checked && !a.onlineMode) data = g;
  }
  try { $('state-json').textContent = JSON.stringify(data, null, 2); } catch { $('state-json').textContent = 'State could not be serialized.'; }
}
function refreshErrors() {
  const errors = window.__ramiDevErrors || [];
  $('error-count').textContent = errors.length;
  $('error-list').replaceChildren();
  if (!errors.length) { const p = document.createElement('p'); p.className = 'sub'; p.textContent = 'No errors captured.'; $('error-list').append(p); }
  for (const e of [...errors].reverse()) {
    const item = document.createElement('section'); item.className = 'error';
    const title = document.createElement('b'); title.textContent = `${e.time} · ${e.kind}`;
    const detail = document.createElement('pre'); detail.textContent = e.message + (e.detail ? '\n' + e.detail : '');
    item.append(title, detail); $('error-list').append(item);
  }
}
window.addEventListener('rami-dev-error', () => { $('error-count').textContent = window.__ramiDevErrors.length; if (tab === 'errors') refreshErrors(); });
$('clear-errors').onclick = () => { window.__ramiDevErrors.length = 0; refreshErrors(); };
setInterval(() => { if (opened && tab === 'state') refreshState(); }, 1000);
refreshErrors();

// Keep other open local tables in sync with the project files.
if (window.RAMI_DEVTOOLS === true && window.EventSource && window.__rami?.savedDesign) {
  const events = new EventSource('/__dev/design-events');
  events.onmessage = event => {
    try {
      const data = JSON.parse(event.data);
      if (data.clientId === clientId) return;
      clearTimeout(projectTimer);
      prefs = readVisuals(data.config?.visuals || {});
      editor.setEdits(data.config?.editor, { silent: true });
      if (data.layout) api()?.setTableLayout(data.layout);
      applyVisuals();
      $('global').value = prefs.brightness;
      $('global-val').textContent = prefs.brightness + '%';
      $('accent').value = prefs.accent;
      $('outlines').checked = prefs.outlines;
      syncGroup();
      if (tab === 'layout') syncLayout();
      $('config-status').textContent = 'Updated from the shared project.';
    } catch {}
  };
}
