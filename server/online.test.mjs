import assert from 'node:assert/strict';

const BASE = process.env.RAMI_WS || 'ws://127.0.0.1:4175/ws';
const HTTP_BASE = BASE.replace(/^ws/, 'http').replace(/\/ws\/?$/, '');

class Client {
  constructor(label) {
    this.label = label;
    this.ws = new WebSocket(BASE);
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      this.queue.push(msg);
      this.flush();
    });
    this.openP = new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', (e) => rej(new Error(label + ' ws error')));
    });
    this.ws.addEventListener('close', () => { this.closed = true; });
  }
  async open() { await this.openP; return this; }
  flush() {
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      const idx = this.queue.findIndex(w.pred);
      if (idx >= 0) {
        const [msg] = this.queue.splice(idx, 1);
        clearTimeout(w.timer);
        this.waiters.splice(i, 1);
        i--;
        w.resolve(msg);
      }
    }
  }
  waitFor(pred, timeout = 8000, label = 'message') {
    const idx = this.queue.findIndex(pred);
    if (idx >= 0) return Promise.resolve(this.queue.splice(idx, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      w.timer = setTimeout(() => {
        const at = this.waiters.indexOf(w);
        if (at >= 0) this.waiters.splice(at, 1);
        reject(new Error(`${this.label}: timeout waiting for ${label}; queued=${this.queue.map((m) => m.type + ':' + (m.event?.kind || m.code || '')).join(',')}`));
      }, timeout);
      this.waiters.push(w);
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  action(action, fields = {}) { this.send({ type: 'action', action, ...fields }); }
  close() { try { this.ws.close(); } catch {} }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function createRoom(name, goal = 601) {
  const c = await new Client(name).open();
  c.send({ type: 'create', name, goal });
  const lobby = await c.waitFor((m) => m.type === 'lobby', 5000, 'create lobby');
  assert.equal(lobby.room.seat, 0);
  assert.equal(lobby.room.host, true);
  assert.ok(lobby.room.code && lobby.room.code.length === 4);
  assert.ok(lobby.room.token && lobby.room.token.length === 24);
  return { c, code: lobby.room.code, token: lobby.room.token, lobby };
}

async function joinRoom(code, name, token = '') {
  const c = await new Client(name).open();
  c.send({ type: 'join', room: code, name, token });
  return c;
}

async function startAndReadStates(clients) {
  const host = clients[0];
  host.send({ type: 'start', goal: 601 });
  const states = await Promise.all(clients.map((c) => c.waitFor((m) => m.type === 'state' && m.event?.kind === 'start', 6000, 'start state')));
  return states;
}

function checkPrivacy(msg, humanCount) {
  const s = msg.state;
  assert.equal(s.hands[1].length, 0, 'other hand hidden');
  assert.equal(s.hands[2].length, 0, 'other hand hidden');
  assert.equal(s.hands[3].length, 0, 'other hand hidden');
  assert.equal(s.stock.length, 0, 'stock hidden');
  assert.equal(s.handCounts.length, 4);
  assert.equal(typeof s.stockCount, 'number');
  assert.equal(s.handCounts.reduce((a, b) => a + b, 0) + s.stockCount + s.pile.length + s.melds.reduce((a, m) => a + m.cards.length, 0), 108, 'card conservation');
  if (s.deal != null) throw new Error('deal should be null online');
}

// ---------- 2 humans + 2 bots ----------
{
  const { c: a, code, token: hostToken } = await createRoom('Aya');
  const b = await joinRoom(code, 'Bilal');
  const lobbies = await Promise.all([
    a.waitFor((m) => m.type === 'lobby' && m.room.seats.filter(Boolean).length === 2, 5000, 'lobby 2 humans'),
    b.waitFor((m) => m.type === 'lobby' && m.room.seats.filter(Boolean).length === 2, 5000, 'lobby 2 humans'),
  ]);
  assert.equal(lobbies[1].room.seat, 1);
  assert.equal(lobbies[1].room.host, false);
  assert.equal(lobbies[1].room.token.length, 24);
  // non-host cannot start
  b.send({ type: 'start' });
  const err = await b.waitFor((m) => m.type === 'error', 3000, 'not_host error');
  assert.equal(err.code, 'not_host');

  const states = await startAndReadStates([a, b]);
  for (const st of states) checkPrivacy(st, 2);
  assert.equal(states[0].room.seats.filter((x) => x.isBot).length, 2, 'two bots fill the table');
  assert.equal(states[0].state.phase, 'frich', 'round one opens with frich');
  assert.equal(states[0].state.frich, true);
  assert.equal(states[0].state.goal, 601);
  assert.equal(states[0].state.round, 1);
  assert.equal(states[0].state.stockCount, 51);
  assert.deepEqual(states[0].names.slice(1, 3), ['Bilal', 'Am Salah']);
  // each sees own hand as 15 or 14, exactly one seat has 15
  const dealerLocal = states[0].state.dealer;
  const dealerLocalB = states[1].state.dealer;
  assert.equal((dealerLocalB + 1) % 4, dealerLocal, 'rotated dealer');
  assert.equal(states[0].state.hands[0].length, dealerLocal === 0 ? 15 : 14);
  assert.equal(states[1].state.hands[0].length, dealerLocalB === 0 ? 15 : 14);
  // secrets not leaked in events / states
  const raw = JSON.stringify(states[0]);
  assert.ok(!raw.includes('"stock":[') || states[0].state.stock.length === 0);

  // frich: both humans say no -> play starts
  a.action('frich', { vote: false });
  const playB = b.waitFor((m) => m.type === 'state' && m.state.phase === 'play', 5000, 'phase play');
  const playStateB = await playB;
  checkPrivacy(playStateB, 2);
  assert.equal(playStateB.state.jareyFirst, true);
  const aPlay = await a.waitFor((m) => m.type === 'state' && m.state.phase === 'play', 5000, 'phase play A');
  // The dealer is random. Pick the human whose local view shows another turn.
  const offTurnClient = aPlay.state.turn !== 0 ? a : b;
  offTurnClient.action('draw');
  const outErr = await offTurnClient.waitFor((m) => m.type === 'error' && m.code === 'not_your_turn', 3000, 'out of turn error');
  assert.equal(outErr.code, 'not_your_turn');

  // Play a few turns: when it is our turn, draw and throw first normal card (or throw if jarey first)
  const clients = [a, b];
  // frich vote by A ("no") resolves the vote immediately; the error from B's
  // late vote is expected and ignored.
  const cur = [aPlay, playStateB];
  let steps = 0;
  const started = Date.now();
  while (steps < 8 && Date.now() - started < 15000) {
    // Drain queued state broadcasts, keeping the latest for each client.
    for (let i = 0; i < 2; i++) {
      const q = clients[i].queue;
      let lastIdx = -1;
      for (let k = 0; k < q.length; k++) if (q[k].type === 'state') lastIdx = k;
      if (lastIdx >= 0) {
        cur[i] = q[lastIdx];
        for (let k = q.length - 1; k >= 0; k--) if (q[k].type === 'state') q.splice(k, 1);
      }
    }
    let acted = false;
    for (let i = 0; i < 2; i++) {
      const msg = cur[i];
      if (!msg) continue;
      const s = msg.state;
      if (s.phase !== 'play' || s.turn !== 0 || s.over || s.jokerPlan) continue;
      const client = clients[i];
      const normal = s.hands[0].find((c) => !c.j);
      if (!normal) {
        client.action('pass');
        await sleep(120);
        steps++;
        acted = true;
        break;
      }
      if (!s.jareyFirst && !s.drawn) {
        client.action('draw');
        const after = await client.waitFor((m) => m.type === 'state' && m.event?.kind === 'draw' && m.event?.seat === 0, 4000, 'draw result');
        checkPrivacy(after, 2);
        assert.equal(after.state.hands[0].length, s.hands[0].length + 1, 'drew one card');
        assert.ok(after.state.hands[0].some((c) => c.id === after.event.card.id), 'draw event has own card');
        cur[i] = after;
        const normal2 = after.state.hands[0].find((c) => !c.j);
        client.action('throw', { cardId: normal2.id });
        const thrown = await client.waitFor((m) => m.type === 'state' && m.event?.kind === 'throw' && m.event?.seat === 0, 4000, 'throw result');
        assert.equal(thrown.state.pile[thrown.state.pile.length - 1].id, normal2.id);
        cur[i] = thrown;
        steps++;
        acted = true;
        break;
      } else {
        client.action('throw', { cardId: normal.id });
        const thrown = await client.waitFor((m) => m.type === 'state' && m.event?.kind === 'throw' && m.event?.seat === 0, 4000, 'jarey throw result');
        assert.equal(thrown.state.pile[thrown.state.pile.length - 1].id, normal.id);
        cur[i] = thrown;
        steps++;
        acted = true;
        break;
      }
    }
    if (!acted) await sleep(60);
  }
  assert.ok(steps >= 2, `played at least two human turns (got ${steps})`);
  // Verify rival never received draw card in event for non-actor
  for (const list of [a.queue, b.queue]) {
    for (const m of list) {
      if (m.type === 'state' && m.event?.kind === 'draw' && m.event?.seat !== 0) {
        assert.equal(m.event.card, undefined, 'rival draw event hides the card');
      }
    }
  }
  // Out-of-turn refusal is covered deterministically at the start of play above.

  // Reconnect with token keeps seat and hand
  const curA = await a.waitFor((m) => m.type === 'state', 4000, 'state before reconnect').catch(() => null);
  b.close();
  await sleep(200);
  const b2 = await joinRoom(code, 'Bilal', lobbies[1].room.token);
  const reconLobby = await b2.waitFor((m) => m.type === 'lobby', 5000, 'reconnect lobby');
  assert.equal(reconLobby.room.seat, 1, 'token restores the same seat');
  const reconState = await b2.waitFor((m) => m.type === 'state', 5000, 'reconnect state');
  assert.equal(reconState.room.seat, 1);
  assert.equal(reconState.state.hands[1].length, 0);
  assert.equal(reconState.state.handCounts[0], reconState.state.hands[0].length);

  // Spectator joins a started room -> spectator payload with hidden hands
  const spec = await joinRoom(code, 'Watcher');
  const specMsg = await spec.waitFor((m) => m.type === 'spectator', 5000, 'spectator payload');
  assert.equal(specMsg.room.seat, -1);
  assert.equal(specMsg.room.spectator, true);
  assert.equal(specMsg.state.hands.every((h) => h.length === 0), true, 'spectator sees no hands');
  assert.equal(specMsg.names[0], 'Aya', 'spectator sees real names');
  assert.equal(specMsg.state.handCounts.reduce((x, y) => x + y, 0) > 0, true);
  // spectator cannot act
  spec.action('draw');
  const specErr = await spec.waitFor((m) => m.type === 'error', 3000, 'spectator error');
  assert.equal(specErr.code, 'spectator');

  // A fresh join to a started room becomes a spectator too
  const late = await joinRoom(code, 'Late');
  const lateSpec = await late.waitFor((m) => m.type === 'spectator', 5000, 'late spectator');
  assert.equal(lateSpec.room.seat, -1);

  // Leave turns seat into bot without killing the table
  b2.action('reaction', { idx: 1 });
  const rx = await a.waitFor((m) => m.type === 'reaction' && m.idx === 1, 3000, 'reaction');
  assert.equal(rx.seat, 1, 'reaction seat is local seat offset');
  // Cleanup
  for (const x of [a, b2, spec, late]) x.close();
  console.log('PASS: 2 humans + 2 bots, frich, turns, privacy, reconnect, spectator, reaction');
  await sleep(250);
}

// ---------- 4 humans, full table, 5th spectator ----------
{
  const { c: host, code } = await createRoom('Host');
  const clients = [host];
  const tokens = [];
  for (const nm of ['P2', 'P3', 'P4']) {
    const c = await joinRoom(code, nm);
    const lob = await c.waitFor((m) => m.type === 'lobby' && m.room.seat === clients.length, 5000, 'join lobby ' + nm);
    tokens.push(lob.room.token);
    clients.push(c);
  }
  const states = await startAndReadStates(clients);
  for (const st of states) {
    checkPrivacy(st, 4);
    assert.equal(st.room.seats.filter((x) => x.isBot).length, 0, '4 humans: no bots');
    assert.equal(st.room.seats.filter((x) => !x.isBot).length, 4);
  }
  // Each human's own hand sizes: one 15, three 14
  const totalHands = states.reduce((acc, st) => acc + st.state.hands[0].length, 0);
  assert.equal(totalHands, 15 + 14 + 14 + 14, 'all 57 dealt cards across the 4 humans');
  // dealer is same actual seat => rotated local dealer
  const actualDealer = states[0].state.dealer;
  for (let i = 0; i < 4; i++) {
    assert.equal((i + states[i].state.dealer) % 4, actualDealer);
    assert.equal(states[i].state.hands[0].length, states[i].state.dealer === 0 ? 15 : 14);
  }
  const fifth = await joinRoom(code, 'Fifth');
  const spo = await fifth.waitFor((m) => m.type === 'spectator', 5000, 'fifth spectator');
  assert.equal(spo.room.seat, -1);
  for (const c of [...clients, fifth]) c.close();
  console.log('PASS: 4 humans, no bots, 5th is spectator');
  await sleep(250);
}

// ---------- 3 humans + 1 bot ----------
{
  const { c: host, code } = await createRoom('H1');
  const c2 = await joinRoom(code, 'H2');
  await c2.waitFor((m) => m.type === 'lobby' && m.room.seats.filter(Boolean).length === 2, 5000, 'lobby 2');
  const c3 = await joinRoom(code, 'H3');
  await c3.waitFor((m) => m.type === 'lobby' && m.room.seats.filter(Boolean).length === 3, 5000, 'lobby 3');
  const states = await startAndReadStates([host, c2, c3]);
  for (const st of states) {
    checkPrivacy(st, 3);
    assert.equal(st.room.seats.filter((x) => x.isBot).length, 1);
    assert.equal(st.room.seats.filter((x) => !x.isBot).length, 3);
  }
  for (const c of [host, c2, c3]) c.close();
  console.log('PASS: 3 humans + 1 bot');
  await sleep(250);
}

// ---------- bad join + health ----------
{
  const bad = await joinRoom('ZZZZ', 'Nobody');
  const err = await bad.waitFor((m) => m.type === 'error', 4000, 'no_room');
  assert.equal(err.code, 'no_room');
  bad.close();
  const res = await fetch(`${HTTP_BASE}/api/health`);
  const health = await res.json();
  assert.equal(health.ok, true);
  console.log('PASS: no_room error + health', health);
}

// ---------- centerPenalty: +50 immediate, repeatable, keeps turn/drawn/hand ----------
{
  const { c: a, code } = await createRoom('Penalty');
  a.send({ type: 'start', goal: 601 });
  const start = await a.waitFor((m) => m.type === 'state' && m.event?.kind === 'start', 6000, 'penalty start');
  assert.ok(Array.isArray(start.chat), 'start payload includes chat history array');
  a.action('frich', { vote: false });
  const playStart = await a.waitFor((m) => m.type === 'state' && m.state.phase === 'play', 5000, 'penalty play');
  // Bots may hold the turn first; wait until it is the human's turn.
  let turnState = playStart.state.turn === 0 && !playStart.state.over && !playStart.state.jokerPlan
    ? playStart
    : await a.waitFor(
        (m) => m.type === 'state' && m.state.phase === 'play' && !m.state.over && !m.state.jokerPlan && m.state.turn === 0,
        15000,
        'human turn for centerPenalty'
      );
  // El Jarey must throw first. On the next turn, draw before testing placement.
  if (turnState.state.jareyFirst) {
    const card = turnState.state.hands[0].find(c => !c.j);
    a.action('throw', { cardId: card.id });
    await a.waitFor(m => m.type === 'state' && m.event?.kind === 'throw' && m.event?.seat === 0, 5000, 'first throw');
    turnState = await a.waitFor(
      m => m.type === 'state' && m.state.phase === 'play' && !m.state.over && !m.state.jokerPlan && m.state.turn === 0,
      20000, 'next human turn'
    );
  }
  if (!turnState.state.drawn) {
    a.action('draw');
    turnState = await a.waitFor(m => m.type === 'state' && m.event?.kind === 'draw' && m.event?.seat === 0, 5000, 'draw before penalty');
  }
  const beforeHand = turnState.state.hands[0].map((c) => c.id).sort((x, y) => x - y);
  const beforeScore = turnState.state.scores[0];
  const beforeDrawn = turnState.state.drawn;

  a.action('centerPenalty');
  const p1 = await a.waitFor(
    (m) => m.type === 'state' && m.event?.kind === 'centerPenalty' && m.event?.seat === 0,
    4000,
    'centerPenalty 1'
  );
  assert.equal(p1.event.penalty, 50);
  assert.equal(p1.state.scores[0], beforeScore + 50);
  assert.equal(p1.state.turn, 0, 'turn unchanged by centerPenalty');
  assert.equal(p1.state.drawn, beforeDrawn, 'drawn unchanged by centerPenalty');
  assert.deepEqual(p1.state.hands[0].map((c) => c.id).sort((x, y) => x - y), beforeHand, 'hand unchanged');
  assert.equal(p1.state.hands[0].length, beforeHand.length);

  a.action('centerPenalty');
  const p2 = await a.waitFor(
    (m) => m.type === 'state' && m.event?.kind === 'centerPenalty' && m.event?.seat === 0,
    4000,
    'centerPenalty 2'
  );
  assert.equal(p2.event.penalty, 50);
  assert.equal(p2.state.scores[0], beforeScore + 100);
  assert.equal(p2.state.turn, 0);
  assert.equal(p2.state.drawn, beforeDrawn);
  assert.deepEqual(p2.state.hands[0].map((c) => c.id).sort((x, y) => x - y), beforeHand, 'hand still unchanged');
  assert.equal(p2.state.deadline, p1.state.deadline, 'deadline preserved by centerPenalty');
  a.close();
  console.log('PASS: centerPenalty +50 repeatable, keeps turn/drawn/hand');
  await sleep(250);
}

// ---------- chat: seated/spectator broadcast, rotation, history on reconnect/join ----------
{
  const { c: a, code, token: tokenA } = await createRoom('Aya');
  const b = await joinRoom(code, 'Bilal');
  const lobbies = await Promise.all([
    a.waitFor((m) => m.type === 'lobby' && m.room.seats.filter(Boolean).length === 2, 5000, 'chat lobby A'),
    b.waitFor((m) => m.type === 'lobby' && m.room.seats.filter(Boolean).length === 2, 5000, 'chat lobby B'),
  ]);
  const tokenB = lobbies[1].room.token;
  assert.ok(Array.isArray(lobbies[0].chat), 'lobby payload includes chat array');
  const startStates = await startAndReadStates([a, b]);
  assert.ok(Array.isArray(startStates[0].chat), 'state payload includes chat array');

  const spec = await joinRoom(code, 'Watcher');
  const specStart = await spec.waitFor((m) => m.type === 'spectator', 5000, 'chat spectator payload');
  assert.ok(Array.isArray(specStart.chat), 'spectator payload includes chat array');
  assert.equal(specStart.chat.length, 0);

  // Seated sender Aya -> Aya "You" seat 0; Bilal sees local seat 3; spectator sees actual seat 0.
  a.send({ type: 'chat', text: '  salam  ' });
  const [cA1, cB1, cS1] = await Promise.all([
    a.waitFor((m) => m.type === 'chat' && m.text === 'salam', 4000, 'chat A1'),
    b.waitFor((m) => m.type === 'chat' && m.text === 'salam', 4000, 'chat B1'),
    spec.waitFor((m) => m.type === 'chat' && m.text === 'salam', 4000, 'chat S1'),
  ]);
  assert.equal(cA1.seat, 0);
  assert.equal(cA1.name, 'You');
  assert.equal(typeof cA1.ts, 'number');
  assert.equal(cB1.seat, 3);
  assert.equal(cB1.name, 'Aya');
  assert.equal(cS1.seat, 0);
  assert.equal(cS1.name, 'Aya');
  await sleep(80);
  assert.equal(a.queue.filter((m) => m.type === 'state').length, 0, 'chat does not emit state');
  assert.equal(b.queue.filter((m) => m.type === 'state').length, 0, 'chat does not emit state');

  // Seated sender Bilal -> Aya sees seat 1; Bilal "You" seat 0; spectator actual seat 1.
  b.send({ type: 'chat', text: 'bonjour' });
  const [cA2, cB2, cS2] = await Promise.all([
    a.waitFor((m) => m.type === 'chat' && m.text === 'bonjour', 4000, 'chat A2'),
    b.waitFor((m) => m.type === 'chat' && m.text === 'bonjour', 4000, 'chat B2'),
    spec.waitFor((m) => m.type === 'chat' && m.text === 'bonjour', 4000, 'chat S2'),
  ]);
  assert.equal(cA2.seat, 1);
  assert.equal(cA2.name, 'Bilal');
  assert.equal(cB2.seat, 0);
  assert.equal(cB2.name, 'You');
  assert.equal(cS2.seat, 1);
  assert.equal(cS2.name, 'Bilal');

  // Spectator sender -> seat -1, real spectator name for everyone.
  spec.send({ type: 'chat', text: '\u0007hi all\u0001' });
  const [cA3, cB3, cS3] = await Promise.all([
    a.waitFor((m) => m.type === 'chat' && m.text === 'hi all', 4000, 'chat A3'),
    b.waitFor((m) => m.type === 'chat' && m.text === 'hi all', 4000, 'chat B3'),
    spec.waitFor((m) => m.type === 'chat' && m.text === 'hi all', 4000, 'chat S3'),
  ]);
  for (const m of [cA3, cB3, cS3]) {
    assert.equal(m.seat, -1);
    assert.equal(m.name, 'Watcher');
    assert.equal(m.text, 'hi all');
  }

  // Reconnect Bilal with token: lobby and state payloads carry rotated history.
  b.close();
  await sleep(200);
  const b2 = await joinRoom(code, 'Bilal', tokenB);
  const reconLobby = await b2.waitFor((m) => m.type === 'lobby', 5000, 'chat reconnect lobby');
  assert.equal(reconLobby.room.seat, 1);
  assert.equal(reconLobby.chat.length, 3);
  assert.deepEqual(reconLobby.chat.map((x) => [x.seat, x.name, x.text]), [
    [3, 'Aya', 'salam'],
    [0, 'You', 'bonjour'],
    [-1, 'Watcher', 'hi all'],
  ]);
  const reconState = await b2.waitFor((m) => m.type === 'state', 5000, 'chat reconnect state');
  assert.deepEqual(reconState.chat.map((x) => [x.seat, x.name, x.text]), [
    [3, 'Aya', 'salam'],
    [0, 'You', 'bonjour'],
    [-1, 'Watcher', 'hi all'],
  ]);

  // A fresh spectator join gets the stored history with actual seats and real names.
  const late = await joinRoom(code, 'Late');
  const lateSpec = await late.waitFor((m) => m.type === 'spectator', 5000, 'chat late spectator');
  assert.deepEqual(lateSpec.chat.map((x) => [x.seat, x.name, x.text]), [
    [0, 'Aya', 'salam'],
    [1, 'Bilal', 'bonjour'],
    [-1, 'Watcher', 'hi all'],
  ]);

  for (const x of [a, b2, spec, late]) x.close();
  console.log('PASS: chat broadcast, seat rotation, spectator sender, reconnect/join history');
  await sleep(250);
}
// ---------- Ser9a online: settings propagation, private whispers, bot replies ----------
let onlineSer9aAvailable = false;
{
  const a = await new Client('Hoda').open();
  a.send({ type: 'create', name: 'Hoda', goal: 1001, thinkSeconds: 20, man3a: 95, frichEveryRound: false, ser9a: true });
  const lobbyA = await a.waitFor((m) => m.type === 'lobby', 5000, 'settings create lobby');
  assert.equal(lobbyA.room.goal, 1001);
  assert.equal(lobbyA.room.thinkSeconds, 20);
  assert.equal(lobbyA.room.man3a, 95);
  if (!lobbyA.room.ser9a) {
    assert.equal(lobbyA.room.frichEveryRound, true, 'public rooms always offer Frich');
    a.close();
    console.log('SKIP: online Ser9a is disabled on this server; Classic remains available');
  } else {
  onlineSer9aAvailable = true;
  assert.equal(lobbyA.room.frichEveryRound, false);
  assert.equal(lobbyA.room.ser9a, true);
  const code = lobbyA.room.code;
  const b = await joinRoom(code, 'Bilal');
  const lobbyB = await b.waitFor((m) => m.type === 'lobby' && m.room.seat === 1, 5000, 'settings join lobby');
  for (const k of ['goal', 'thinkSeconds', 'man3a', 'frichEveryRound', 'ser9a']) {
    assert.equal(lobbyB.room[k], lobbyA.room[k], 'join sees room setting ' + k);
  }

  b.send({ type: 'setSettings', thinkSeconds: 30 });
  const hostErr = await b.waitFor((m) => m.type === 'error' && m.code === 'not_host', 3000, 'guest cannot set settings');
  assert.equal(hostErr.code, 'not_host');

  const upA = a.waitFor((m) => m.type === 'lobby' && m.room.thinkSeconds === 30, 4000, 'settings update A');
  const upB = b.waitFor((m) => m.type === 'lobby' && m.room.thinkSeconds === 30, 4000, 'settings update B');
  a.send({ type: 'setGoal', goal: 601, thinkSeconds: 30, man3a: 88 });
  const [ua, ub] = await Promise.all([upA, upB]);
  assert.equal(ua.room.goal, 601);
  assert.equal(ub.room.man3a, 88);
  assert.equal(ub.room.ser9a, true, 'omitted settings stay as they were');
  assert.equal(ub.room.frichEveryRound, false);

  a.send({ type: 'start', goal: 601, thinkSeconds: 15, man3a: 88, frichEveryRound: false, ser9a: true });
  const [sa, sb] = await Promise.all([
    a.waitFor((m) => m.type === 'state' && m.event?.kind === 'start', 6000, 'settings start A'),
    b.waitFor((m) => m.type === 'state' && m.event?.kind === 'start', 6000, 'settings start B'),
  ]);
  for (const st of [sa, sb]) {
    checkPrivacy(st, 2);
    assert.equal(st.state.phase, 'play', 'frichEveryRound false starts in play');
    assert.equal(st.state.frich, false);
    assert.equal(st.state.ser9a, true);
    assert.equal(st.state.need, 88);
    assert.equal(st.state.initialNeed, 88);
    assert.equal(st.state.goal, 601);
    assert.equal(st.state.timerTotal, 15);
    const left = st.state.deadline - st.now;
    assert.ok(left > 3000 && left <= 15500, `clock armed to 15s (left=${left})`);
    assert.equal(st.room.thinkSeconds, 15);
    assert.equal(st.room.man3a, 88);
    assert.equal(st.room.frichEveryRound, false);
    assert.equal(st.room.ser9a, true);
  }

  const spec = await joinRoom(code, 'Watcher');
  const spec0 = await spec.waitFor((m) => m.type === 'spectator' && m.state, 5000, 'ser9a spec initial');
  assert.equal(spec0.room.ser9a, true);
  assert.equal(spec0.room.thinkSeconds, 15);
  assert.equal(spec0.room.man3a, 88);
  assert.equal(spec0.room.frichEveryRound, false);
  assert.equal(spec0.state.hands.every((h) => h.length === 0), true, 'spectator sees no hands');

  // Private whisper to the human neighbour: visible only to Hoda and Bilal.
  a.send({ type: 'chat', text: 'do you have 7♥', to: 1 });
  const [wA, wB] = await Promise.all([
    a.waitFor((m) => m.type === 'chat' && m.private && m.text === 'do you have 7♥', 3000, 'whisper A'),
    b.waitFor((m) => m.type === 'chat' && m.private && m.text === 'do you have 7♥', 3000, 'whisper B'),
  ]);
  assert.equal(wA.seat, 0);
  assert.equal(wA.to, 1);
  assert.equal(wA.name, 'You');
  assert.equal(wB.seat, 3);
  assert.equal(wB.to, 0);
  assert.equal(wB.name, 'Hoda');
  await sleep(120);
  assert.equal(spec.queue.filter((m) => m.type === 'chat').length, 0, 'spectator never sees private whispers');
  assert.equal(a.queue.filter((m) => m.type === 'chat' && m.private && m.seat === 3).length, 0, 'no bot chatter yet');

  // Whisper to a bot neighbour: it answers honestly, then hands over a random card.
  a.send({ type: 'chat', text: '7♥', to: 3 });
  const botAns = await a.waitFor(
    (m) => m.type === 'chat' && m.private && m.seat === 3 && /^(Yes, I have 7♥|No, I do not have 7♥)/.test(m.text),
    3000,
    'bot question answer'
  );
  assert.equal(botAns.to, 0);
  assert.equal(botAns.name, 'Khalti Zohra');
  a.send({ type: 'chat', text: 'give random', to: 3 });
  const botGive = await a.waitFor(
    (m) => m.type === 'chat' && m.private && m.seat === 3 && /^Here is /.test(m.text),
    3000,
    'bot give reply'
  );
  assert.equal(botGive.to, 0);
  const hostGiveState = await a.waitFor(
    (m) => m.type === 'state' && m.event?.kind === 'ser9a-give' && m.event?.seat === 3 && m.event?.to === 0,
    4000,
    'bot give state'
  );
  assert.ok(hostGiveState.event.card, 'recipient sees the given card');
  assert.ok(hostGiveState.state.hands[0].some((c) => c.id === hostGiveState.event.card.id), 'card landed in hand');
  assert.ok(hostGiveState.state.handCounts[0] >= 15);
  // Private whispers show up only in the history of involved seats.
  assert.ok(hostGiveState.chat.some((c) => c.private && c.text === 'do you have 7♥'), 'sender history has whisper');
  assert.ok(hostGiveState.chat.some((c) => c.private && /^Here is /.test(c.text)), 'sender history has bot reply');
  const bilalState = await b.waitFor(
    (m) => m.type === 'state' && m.event?.kind === 'ser9a-give' && m.event?.to === 3,
    4000,
    'bilal sees give event without card'
  );
  assert.equal('card' in bilalState.event, false, 'uninvolved human does not see given card');
  assert.ok(bilalState.chat.some((c) => c.private && c.text === 'do you have 7♥'), 'target history has whisper');
  assert.equal(bilalState.chat.some((c) => c.private && /^Here is /.test(c.text)), false, 'bot whisper hidden from other seat');
  const specGive = await spec.waitFor(
    (m) => m.type === 'spectator' && m.event?.kind === 'ser9a-give',
    4000,
    'spectator give event'
  );
  assert.equal('card' in specGive.event, false);
  assert.equal((specGive.chat || []).some((c) => c.private), false, 'spectator history hides whispers');

  // Non-neighbour and spectator whispers are refused.
  a.send({ type: 'chat', text: 'hi', to: 2 });
  const notN = await a.waitFor((m) => m.type === 'error' && m.code === 'not_neighbor', 3000, 'whisper not neighbour');
  assert.equal(notN.code, 'not_neighbor');
  spec.send({ type: 'chat', text: 'hi', to: 1 });
  const spErr = await spec.waitFor((m) => m.type === 'error' && m.code === 'spectator', 3000, 'spec whisper');
  assert.equal(spErr.code, 'spectator');

  for (const x of [a, b, spec]) x.close();
  console.log('PASS: online settings & clocks, private neighbour whispers, bot replies/gives');
  await sleep(250);
  }
}

// ---------- Ser9a online: 4 humans, steal deck/pile/neighbour, give, throw after steal, Deuxième ----------
if (onlineSer9aAvailable) {
  const opts = { goal: 601, thinkSeconds: 120, man3a: 71, frichEveryRound: false, ser9a: true };
  const host = await new Client('H0').open();
  host.send({ type: 'create', name: 'H0', ...opts });
  const lob0 = await host.waitFor((m) => m.type === 'lobby', 5000, '4h ser9a create');
  const code = lob0.room.code;
  const clients = [host];
  for (const nm of ['H1', 'H2', 'H3']) {
    const c = await joinRoom(code, nm);
    const lob = await c.waitFor((m) => m.type === 'lobby' && m.room.seat === clients.length, 5000, '4h ser9a join ' + nm);
    assert.equal(lob.room.ser9a, true);
    clients.push(c);
  }
  host.send({ type: 'start', ...opts });
  const startStates = await Promise.all(
    clients.map((c) => c.waitFor((m) => m.type === 'state' && m.event?.kind === 'start', 6000, '4h ser9a start'))
  );
  let cur = startStates.slice();
  for (const st of startStates) {
    checkPrivacy(st, 4);
    assert.equal(st.state.phase, 'play');
    assert.equal(st.state.frich, false);
    assert.equal(st.state.ser9a, true);
    assert.equal(st.state.need, 71);
    assert.equal(st.state.timerTotal, 120);
    assert.equal(st.room.ser9a, true);
  }
  const J = startStates.findIndex((st) => st.state.dealer === 0);
  assert.ok(J >= 0, 'dealer found');
  assert.equal(startStates[J].state.turn, 0);
  assert.equal(startStates[J].state.hands[0].length, 15);
  for (let i = 0; i < 4; i++) if (i !== J) assert.equal(startStates[i].state.hands[0].length, 14);
  const loc = (viewer, actual) => (actual - viewer + 4) % 4;
  const allStates = async (kind) => {
    const msgs = await Promise.all(
      clients.map((c, i) => c.waitFor((m) => m.type === 'state' && m.event?.kind === kind, 5000, `4h ${kind} seat${i}`))
    );
    for (let i = 0; i < 4; i++) cur[i] = msgs[i];
    return msgs;
  };

  const spec = await joinRoom(code, 'Watch');
  const spec0 = await spec.waitFor((m) => m.type === 'spectator' && m.state, 5000, '4h spec');
  assert.equal(spec0.state.hands.every((h) => h.length === 0), true);
  assert.equal(spec0.room.ser9a, true);
  assert.equal(spec0.room.thinkSeconds, 120);
  assert.equal(spec0.room.frichEveryRound, false);

  // Private whisper between actual seats 0 and 1 (neighbours); nobody else sees it.
  clients[0].send({ type: 'chat', text: 'do you have A♥', to: 1 });
  const [w0, w1] = await Promise.all([
    clients[0].waitFor((m) => m.type === 'chat' && m.private && m.text === 'do you have A♥', 3000, '4h whisper sender'),
    clients[1].waitFor((m) => m.type === 'chat' && m.private && m.text === 'do you have A♥', 3000, '4h whisper target'),
  ]);
  assert.equal(w0.seat, 0);
  assert.equal(w0.to, 1);
  assert.equal(w0.name, 'You');
  assert.equal(w1.seat, 3);
  assert.equal(w1.to, 0);
  assert.equal(w1.name, 'H0');
  const [askW0, askW1] = await Promise.all([
    clients[0].waitFor((m) => m.type === 'ser9a_ask' && m.role === 'asker', 3000, '4h whisper ask sender'),
    clients[1].waitFor((m) => m.type === 'ser9a_ask' && m.role === 'target', 3000, '4h whisper ask target'),
  ]);
  assert.equal(askW0.askId, askW1.askId);
  assert.equal(askW0.card.label, 'A♥');
  assert.equal(askW0.card.r, 1);
  assert.equal(askW0.card.s, 0);
  await sleep(120);
  for (const i of [2, 3]) {
    assert.equal(clients[i].queue.filter((m) => m.type === 'chat' && m.private).length, 0, 'other seats do not receive whisper');
  }
  assert.equal(spec.queue.filter((m) => m.type === 'chat').length, 0, 'spectator does not receive whisper');
  clients[0].send({ type: 'chat', text: 'hi', to: 2 });
  const nn = await clients[0].waitFor((m) => m.type === 'error' && m.code === 'not_neighbor', 3000, '4h whisper opposite');
  assert.equal(nn.code, 'not_neighbor');
  spec.send({ type: 'chat', text: 'hi', to: 1 });
  const spErr = await spec.waitFor((m) => m.type === 'error' && m.code === 'spectator', 3000, '4h spec whisper');
  assert.equal(spErr.code, 'spectator');

  // El Jarey throws first (normal jarey-first throw, no draw).
  const jNormal = startStates[J].state.hands[0].find((c) => !c.j);
  clients[J].action('throw', { cardId: jNormal.id });
  let msgs = await allStates('throw');
  for (let i = 0; i < 4; i++) {
    assert.equal(msgs[i].event.seat, loc(i, J));
    assert.equal(msgs[i].event.card.id, jNormal.id);
    assert.equal(msgs[i].state.pile.at(-1).id, jNormal.id);
    assert.equal(msgs[i].state.turn, loc(i, (J + 1) % 4));
    // The whisper only appears in the history of the two seats involved.
    const priv = msgs[i].chat.filter((c) => c.private);
    if (i === 0) {
      assert.equal(priv.length, 1);
      assert.equal(priv[0].text, 'do you have A♥');
      assert.equal(priv[0].seat, 0);
      assert.equal(priv[0].to, 1);
    } else if (i === 1) {
      assert.equal(priv.length, 1);
      assert.equal(priv[0].seat, 3);
      assert.equal(priv[0].to, 0);
    } else {
      assert.equal(priv.length, 0, 'uninvolved history has no whisper');
    }
  }
  assert.equal(msgs[J].state.hands[0].length, 14);

  // Out-of-turn steals are limited to one per round per seat.
  const S2 = (J + 2) % 4;
  const beforeS2Hand = cur[S2].state.hands[0].length;
  const deadlineBefore = cur[S2].state.deadline;
  clients[S2].action('ser9a-steal-deck');
  msgs = await allStates('ser9a-deck');
  for (let i = 0; i < 4; i++) {
    const ev = msgs[i].event;
    assert.equal(ev.seat, loc(i, S2));
    if (i === S2) {
      assert.ok(ev.card, 'thief sees the stolen card');
      assert.equal(msgs[i].state.hands[0].length, beforeS2Hand + 1);
      assert.ok(msgs[i].state.hands[0].some((c) => c.id === ev.card.id));
      assert.equal(msgs[i].state.ser9aStole, 0);
      assert.equal(msgs[i].state.ser9aOut[0], 1, 'out-of-turn steal counted once');
    } else {
      assert.equal('card' in ev, false, 'deck steal hides card from other seats');
      assert.equal(msgs[i].state.handCounts[loc(i, S2)], beforeS2Hand + 1);
    }
    assert.equal(msgs[i].state.turn, loc(i, (J + 1) % 4), 'steal keeps the turn');
    assert.equal(msgs[i].state.deadline, deadlineBefore, 'steal keeps the turn clock');
  }
  clients[S2].action('ser9a-steal-deck');
  const limitErr = await clients[S2].waitFor((m) => m.type === 'error' && m.code === 'ser9a_limit', 3000, 'second out-of-turn steal');
  assert.equal(limitErr.code, 'ser9a_limit');
  const capS2 = cur[S2].state.handMax[0];
  assert.ok([18, 19].includes(capS2), 'cap is 18 or 19');
  // A steal never lets you throw out of turn.
  const s2Throw = cur[S2].state.hands[0].find((c) => !c.j);
  clients[S2].action('ser9a-throw', { cardId: s2Throw.id });
  const offTurn = await clients[S2].waitFor((m) => m.type === 'error' && m.code === 'not_your_turn', 3000, 'no out-of-turn throw');
  assert.equal(offTurn.code, 'not_your_turn');

  // A player cannot vote to kick themselves.
  clients[0].action('vote_kick', { target: 0 });
  const kickErr = await clients[0].waitFor((m) => m.type === 'error' && m.code === 'bad_seat', 3000, 'self kick blocked');
  assert.equal(kickErr.code, 'bad_seat');

  // On your turn one steal counts as the draw; a second steal is refused, then throw.
  const T = (J + 1) % 4;
  const tBefore = cur[T].state.hands[0].length;
  const jSeenByT = cur[T].state.handCounts[loc(T, J)];
  clients[T].action('ser9a-steal-neighbor', { from: loc(T, J) });
  msgs = await allStates('ser9a-neighbor');
  for (let i = 0; i < 4; i++) {
    const ev = msgs[i].event;
    assert.equal(ev.seat, loc(i, T));
    assert.equal(ev.from, loc(i, J));
    if (i === T || i === J) assert.ok(ev.card, 'actor and victim see the stolen card');
    else assert.equal('card' in ev, false, 'other seats do not see the stolen card');
    assert.equal(msgs[i].state.handCounts[loc(i, T)], tBefore + 1);
    assert.equal(msgs[i].state.handCounts[loc(i, J)], jSeenByT - 1);
  }
  assert.ok(msgs[T].state.msg.startsWith('You took '), msgs[T].state.msg);
  assert.ok(msgs[J].state.msg.includes('from your hand'), msgs[J].state.msg);
  assert.equal(msgs[T].state.drawn, true, 'own-turn neighbour steal counts as the draw');
  assert.notEqual(msgs[T].state.ser9aStole, 0, 'neighbour steal does not mark a deck steal');
  assert.equal(msgs[T].state.ser9aOut[0], 0, 'own-turn steal is not an out-of-turn steal');
  clients[T].action('ser9a-steal-pile');
  const twice = await clients[T].waitFor((m) => m.type === 'error' && m.code === 'already_drew', 3000, 'second steal in the same turn');
  assert.equal(twice.code, 'already_drew');
  // The reported bug: after stealing from your neighbour on your turn you can throw.
  const tThrow = cur[T].state.hands[0].find((c) => !c.j);
  clients[T].action('throw', { cardId: tThrow.id });
  msgs = await allStates('throw');
  assert.equal(msgs[T].state.turn, loc(T, (T + 1) % 4));
  assert.equal(msgs[T].state.pile.at(-1).id, tThrow.id);
  assert.equal(msgs[T].state.hands[0].length, tBefore, '14 -> 15 steal -> 14 throw');
  assert.equal(msgs[T].state.scores[0], 0, 'no centre +50 on a normal throw');

  // Any other seat can take the latest thrown card once, out of turn; no throw license.
  const K = (J + 3) % 4;
  const pileTop = cur[K].state.pile.at(-1);
  const pileLenBefore = cur[K].state.pile.length;
  const kBefore = cur[K].state.hands[0].length;
  clients[K].action('ser9a-steal-pile');
  msgs = await allStates('ser9a-pile');
  for (let i = 0; i < 4; i++) {
    const ev = msgs[i].event;
    assert.equal(ev.seat, loc(i, K));
    if (i === K) {
      assert.equal(ev.card.id, pileTop.id, 'pile thief sees the card');
      assert.equal(msgs[i].state.hands[0].length, kBefore + 1);
      assert.notEqual(msgs[i].state.ser9aStole, 0, 'pile steal does not mark a deck steal');
    } else {
      assert.equal('card' in ev, false);
      assert.equal(msgs[i].state.handCounts[loc(i, K)], kBefore + 1);
    }
    assert.equal(msgs[i].state.pile.length, pileLenBefore - 1);
  }
  assert.equal(msgs[K].state.pile.some((c) => c.id === pileTop.id), false, 'top pile card removed');
  clients[K].action('ser9a-throw', { cardId: cur[K].state.hands[0].find((c) => !c.j).id });
  const pileNoThrow = await clients[K].waitFor((m) => m.type === 'error' && m.code === 'not_your_turn', 3000, 'pile steal gives no license');
  assert.equal(pileNoThrow.code, 'not_your_turn');

  // Giving a card to a neighbour (actor and recipient see it).
  const U = S2;
  const giveCard = cur[U].state.hands[0].find((c) => !c.j);
  const uBefore = cur[U].state.hands[0].length;
  const kBeforeGive = cur[K].state.hands[0].length;
  clients[U].action('ser9a-give', { to: loc(U, K), cardId: giveCard.id });
  msgs = await allStates('ser9a-give');
  for (let i = 0; i < 4; i++) {
    const ev = msgs[i].event;
    assert.equal(ev.seat, loc(i, U));
    assert.equal(ev.to, loc(i, K));
    if (i === U || i === K) assert.equal(ev.card.id, giveCard.id);
    else assert.equal('card' in ev, false);
    assert.equal(msgs[i].state.handCounts[loc(i, U)], uBefore - 1);
    assert.equal(msgs[i].state.handCounts[loc(i, K)], kBeforeGive + 1);
  }
  assert.ok(msgs[K].state.hands[0].some((c) => c.id === giveCard.id));
  clients[U].action('ser9a-give', { to: 2, cardId: msgs[U].state.hands[0].find((c) => !c.j).id });
  const giveNotN = await clients[U].waitFor((m) => m.type === 'error' && m.code === 'not_neighbor', 3000, 'give opposite');
  assert.equal(giveNotN.code, 'not_neighbor');
  const giveAllCard = cur[U].state.hands[0].find((c) => !c.j);
  clients[U].action('give_all', { to: 2, card: { s: giveAllCard.s, r: giveAllCard.r } });
  const giveAllNotN = await clients[U].waitFor((m) => m.type === 'error' && m.code === 'not_neighbor', 3000, 'give_all opposite');
  assert.equal(giveAllNotN.code, 'not_neighbor');

  // Show the asked card in the air: target shows, asker declines, then accepts.
  const askerP = T;
  const giverQ = J;
  const shownCard = cur[giverQ].state.hands[0].find((c) => !c.j);
  // Ask/give/show are neighbour-only in Ser9a, including direct actions.
  clients[askerP].action('ser9a_ask', { to: 2, card: { s: shownCard.s, r: shownCard.r } });
  const askNotN = await clients[askerP].waitFor((m) => m.type === 'error' && m.code === 'not_neighbor', 3000, 'ask opposite');
  assert.equal(askNotN.code, 'not_neighbor');
  clients[giverQ].action('ser9a_show', { to: 2, card: { s: shownCard.s, r: shownCard.r }, cardId: shownCard.id });
  const showNotN = await clients[giverQ].waitFor((m) => m.type === 'error' && m.code === 'not_neighbor', 3000, 'show opposite');
  assert.equal(showNotN.code, 'not_neighbor');
  // A card question typed in direct chat produces exactly ONE private ask.
  const suitChars = ['♥', '♦', '♣', '♠'];
  const rankChars = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  const askText = `do you have ${rankChars[shownCard.r] || shownCard.r}${suitChars[shownCard.s]}`;
  clients[askerP].send({ type: 'chat', channel: 'direct', to: loc(askerP, giverQ), text: askText });
  const [askP, askQ] = await Promise.all([
    clients[askerP].waitFor((m) => m.type === 'ser9a_ask' && m.role === 'asker', 3000, 'ask seen by asker'),
    clients[giverQ].waitFor((m) => m.type === 'ser9a_ask' && m.role === 'target', 3000, 'ask seen by target'),
  ]);
  await sleep(120);
  assert.equal(clients[askerP].queue.filter((m) => m.type === 'ser9a_ask').length, 0, 'asker receives one ask only');
  assert.equal(clients[giverQ].queue.filter((m) => m.type === 'ser9a_ask').length, 0, 'target receives one ask only');
  assert.ok(askQ.canGiveAll, 'the target holds the asked card');
  assert.equal(askP.canGiveAll, false);
  clients[giverQ].action('ser9a_show', { askId: askQ.askId, to: loc(giverQ, askerP), cardId: shownCard.id });
  const [showP, showQ] = await Promise.all([
    clients[askerP].waitFor((m) => m.type === 'ser9a_show', 3000, 'show seen by asker'),
    clients[giverQ].waitFor((m) => m.type === 'ser9a_show', 3000, 'show seen by giver'),
  ]);
  assert.equal(showP.card.r, shownCard.r);
  assert.equal(showP.card.s, shownCard.s);
  assert.equal(showP.cardId, shownCard.id);
  assert.equal(showQ.cardId, shownCard.id);
  assert.equal(showP.from, loc(askerP, giverQ));
  assert.equal(showP.to, 0);
  assert.equal(showQ.from, 0);
  assert.equal(showQ.to, loc(giverQ, askerP));
  await sleep(120);
  for (let i = 0; i < 4; i++) {
    if (i === askerP || i === giverQ) continue;
    assert.equal(clients[i].queue.some((m) => m.type === 'ser9a_show'), false, 'other seats never see the shown card');
  }
  assert.equal(spec.queue.some((m) => m.type === 'ser9a_show'), false, 'spectator never sees the shown card');
  // Take back: the card returns to the giver's hand, nobody gets it.
  clients[giverQ].action('ser9a_show_cancel', {});
  const [cancelP, cancelQ] = await Promise.all([
    clients[askerP].waitFor((m) => m.type === 'ser9a_show_cancel', 3000, 'cancel seen by asker'),
    clients[giverQ].waitFor((m) => m.type === 'ser9a_show_cancel', 3000, 'cancel seen by giver'),
  ]);
  assert.equal(cancelP.from, loc(askerP, giverQ));
  assert.equal(cancelQ.from, 0);
  assert.equal(cur[giverQ].state.hands[0].some((c) => c.id === shownCard.id), true, 'card stayed in the giver hand');
  // Show again and accept: the shown card slides out of the air to the asker.
  clients[giverQ].action('ser9a_show', { askId: askQ.askId, to: loc(giverQ, askerP), cardId: shownCard.id });
  await Promise.all([
    clients[askerP].waitFor((m) => m.type === 'ser9a_show', 3000, 'show 2 asker'),
    clients[giverQ].waitFor((m) => m.type === 'ser9a_show', 3000, 'show 2 giver'),
  ]);
  const pBeforeAccept = cur[askerP].state.hands[0].length;
  const qBeforeAccept = cur[giverQ].state.hands[0].length;
  clients[askerP].action('ser9a_show_accept', {});
  msgs = await allStates('ser9a-give');
  for (let i = 0; i < 4; i++) {
    const ev = msgs[i].event;
    assert.equal(ev.seat, loc(i, giverQ));
    assert.equal(ev.to, loc(i, askerP));
    assert.ok(ev.count >= 1);
    assert.equal(msgs[i].state.handCounts[loc(i, askerP)], pBeforeAccept + ev.count);
    assert.equal(msgs[i].state.handCounts[loc(i, giverQ)], qBeforeAccept - ev.count);
  }
  assert.ok(cur[askerP].state.hands[0].some((c) => c.id === shownCard.id), 'shown card landed in the asker hand');

  // Deuxième: throwing a card while holding its twin announces it to everyone.
  const findTwin = (seat) => {
    const hand = cur[seat].state.hands[0].filter((c) => !c.j);
    for (let x = 0; x < hand.length; x++) {
      for (let y = x + 1; y < hand.length; y++) {
        if (hand[x].s === hand[y].s && hand[x].r === hand[y].r) return hand[x];
      }
    }
    return null;
  };
  let deuxDone = false;
  for (let step = 0; step < 10 && !deuxDone; step++) {
    if (cur[0].state.phase !== 'play' || cur[0].state.over) break;
    const turn = cur[0].state.turn; // host view: local seat numbers equal actual seats
    if (!cur[turn].state.drawn) {
      clients[turn].action('draw');
      await allStates('draw');
    }
    const twin = findTwin(turn);
    const pick = twin || cur[turn].state.hands[0].find((c) => !c.j);
    if (!pick) break;
    clients[turn].action('throw', { cardId: pick.id });
    if (twin) {
      const deuxMsgs = await Promise.all(
        clients.map((c, i) => c.waitFor((m) => m.type === 'state' && m.event?.kind === 'throw' && m.event?.card?.id === pick.id, 5000, 'deux throw ' + i))
      );
      for (let i = 0; i < 4; i++) {
        assert.equal(deuxMsgs[i].event.deuxieme, true, 'Deuxième announced');
        assert.equal(deuxMsgs[i].state.deuxieme, true, 'thrown card locked');
        assert.equal(deuxMsgs[i].state.pile.at(-1).id, pick.id);
      }
      for (let i = 0; i < 4; i++) cur[i] = deuxMsgs[i];
      deuxDone = true;
    } else {
      msgs = await allStates('throw');
      assert.equal(msgs[0].event.card.id, pick.id);
    }
  }
  assert.ok(deuxDone, 'a seat threw a card while holding its twin (Deuxième)');

  // Spectators never saw a hand or a private steal/give card.
  const specMsgs = spec.queue.filter((m) => m.type === 'spectator' && m.state);
  assert.ok(specMsgs.length >= 4);
  for (const m of specMsgs) {
    assert.equal(m.state.hands.every((h) => h.length === 0), true, 'spectator hands stay hidden');
    if (m.event && ['ser9a-deck', 'ser9a-pile', 'ser9a-neighbor', 'ser9a-give'].includes(m.event.kind)) {
      assert.equal('card' in m.event, false, 'spectator hides ' + m.event.kind + ' card');
    }
  }
  assert.equal(specMsgs.some((m) => (m.chat || []).some((c) => c.private)), false, 'spectator history hides whispers');

  // Two distinct voters eject a player and all seated clients receive the verdict.
  const target = 3;
  clients[0].action('vote_kick', { target: loc(0, target) });
  await clients[0].waitFor((m) => m.type === 'kick_vote_update' || m.type === 'player_kicked', 3000, 'first kick vote');
  clients[1].action('vote_kick', { target: loc(1, target) });
  const verdicts = await Promise.all(clients.map((c) =>
    c.waitFor((m) => m.type === 'player_kicked', 3000, 'kick verdict')));
  assert.ok(verdicts.every((v) => typeof v.wasCheating === 'boolean'));

  for (const c of [...clients, spec]) c.close();
  console.log('PASS: 4-human online Ser9a rules, private give, two-vote kick, Deuxième');
  await sleep(250);
}
console.log('ALL ONLINE WS TESTS PASSED');
