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
        reject(new Error(`${this.label}: timeout waiting for ${label}; queued=${this.queue.map((m) => m.type + ':' + (m.event?.kind || '')).join(',')}`));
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
  // Deterministic out-of-turn refusal: seat 0 (El Jarey) must throw first, so
  // seat 1 cannot draw yet. Earlier the check raced the bots after a throw.
  b.action('draw');
  const outErr = await b.waitFor((m) => m.type === 'error' && m.code === 'not_your_turn', 3000, 'out of turn error');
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
  await a.waitFor((m) => m.type === 'state' && m.state.phase === 'play', 5000, 'penalty play');
  // Bots may hold the turn first; wait until it is the human's turn.
  let turnState = await a.waitFor(
    (m) => m.type === 'state' && m.state.phase === 'play' && !m.state.over && !m.state.jokerPlan && m.state.turn === 0,
    15000,
    'human turn for centerPenalty'
  );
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
console.log('ALL ONLINE WS TESTS PASSED');
