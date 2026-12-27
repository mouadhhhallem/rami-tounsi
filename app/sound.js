// Synthesized table sounds (Web Audio API). No audio files: every cue is built
// from oscillators and filtered noise, sent through a shared room reverb and a
// master compressor so it stays warm and never clips.
//
// The cues are short on purpose: the YouTube playlist and café ambience carry
// the room, while these mark touches, throws, melds and Farcha.

let ctx = null;
let master = null;
let reverb = null;
let enabled = true;
const noiseCache = new Map();

try {
  if (localStorage.getItem('rami-sound') === '0') enabled = false;
} catch {}

const MASTER_LEVEL = 0.66;

export function unlock() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 20;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      master = ctx.createGain();
      master.gain.value = enabled ? MASTER_LEVEL : 0;
      master.connect(comp);
      comp.connect(ctx.destination);
      reverb = ctx.createConvolver();
      reverb.buffer = makeImpulse(0.65, 2.8);
      const wet = ctx.createGain();
      wet.gain.value = 0.22;
      reverb.connect(wet);
      wet.connect(master);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  } catch {}
}

function makeImpulse(dur, decay) {
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      d[i] = (Math.random() * 2 - 1) * (1 - t) * (1 - t) * (1 - t) * (i < 500 ? i / 500 : 1);
    }
  }
  return buf;
}

function getNoise(dur) {
  const key = Math.round(dur * 20) / 20;
  if (noiseCache.has(key)) return noiseCache.get(key);
  const len = Math.max(1, Math.floor(ctx.sampleRate * (key + 0.1)));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  noiseCache.set(key, buf);
  return buf;
}

// One dry + reverb bus for a sound event, with optional pan.
function bus(pan = 0, send = 0.12, vol = 1) {
  const g = ctx.createGain();
  g.gain.value = vol;
  let tail = g;
  if (ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p);
    tail = p;
  }
  tail.connect(master);
  if (send > 0 && reverb) {
    const s = ctx.createGain();
    s.gain.value = send;
    tail.connect(s);
    s.connect(reverb);
  }
  setTimeout(() => { try { g.disconnect(); if (tail !== g) tail.disconnect(); } catch {} }, 7000);
  return g;
}

function tone(b, { f, f2 = f, type = 'sine', at = 0, dur = 0.25, a = 0.004, gain = 0.15, lp = 0, hp = 0 }) {
  const t0 = ctx.currentTime + at;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (f2 !== f) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + dur);
  let node = o;
  if (lp) {
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = lp;
    node.connect(flt);
    node = flt;
  }
  if (hp) {
    const flt = ctx.createBiquadFilter();
    flt.type = 'highpass';
    flt.frequency.value = hp;
    node.connect(flt);
    node = flt;
  }
  node.connect(g);
  g.connect(b);
  o.start(t0);
  o.stop(t0 + a + dur + 0.08);
  o.onended = () => { o.disconnect(); g.disconnect(); };
}

function noise(b, { at = 0, dur = 0.1, gain = 0.12, type = 'bandpass', f = 1200, f2 = null, q = 1, a = 0.003 }) {
  const t0 = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = getNoise(dur);
  const flt = ctx.createBiquadFilter();
  flt.type = type;
  flt.frequency.setValueAtTime(f, t0);
  flt.Q.value = q;
  if (f2) flt.frequency.exponentialRampToValueAtTime(Math.max(40, f2), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(flt);
  flt.connect(g);
  g.connect(b);
  const off = Math.random() * 0.04;
  src.start(t0, off);
  src.stop(t0 + dur + 0.06);
  src.onended = () => { src.disconnect(); flt.disconnect(); g.disconnect(); };
}

// A small wooden/felt thump for cards landing.
function thump(b, at = 0, gain = 0.12, f = 140) {
  tone(b, { at, f, f2: f * 0.44, dur: 0.1, gain, a: 0.002 });
  noise(b, { at, dur: 0.07, gain: gain * 0.5, type: 'lowpass', f: 520, q: 0.55, a: 0.002 });
}

// Soft plucked-string voice (oud-ish triangle + filtered saw).
function pluck(b, f, at = 0, dur = 0.42, gain = 0.07) {
  tone(b, { at, f, dur, gain, type: 'triangle', a: 0.006 });
  tone(b, { at, f: f * 2.003, dur: dur * 0.55, gain: gain * 0.28, type: 'sine', a: 0.008 });
  tone(b, { at, f: f * 0.5, dur: dur * 0.7, gain: gain * 0.2, type: 'sine', a: 0.012 });
}

const rnd = (a, b) => a + Math.random() * (b - a);

function play(fn) {
  return (...args) => {
    if (!enabled) return;
    try {
      if (!ctx) unlock();
      if (!ctx || !master) return;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      fn(...args);
    } catch {}
  };
}

// ---------- Foley (cards, felt, wood) ----------

const shuffle = play(() => {
  const b = bus(0, 0.18);
  noise(b, { dur: 0.32, gain: 0.045, type: 'bandpass', f: 760, f2: 2300, q: 0.6, a: 0.08 });
  for (let i = 0; i < 22; i++) {
    const pan = i % 2 ? 0.26 : -0.26;
    const bb = bus(pan, 0.07, 1);
    noise(bb, {
      at: 0.14 + i * 0.024 + rnd(0, 0.005),
      dur: 0.036,
      gain: rnd(0.04, 0.078),
      type: 'bandpass',
      f: rnd(1700, 3700),
      q: 1.6,
      a: 0.002,
    });
  }
  thump(b, 0.68, 0.11, 118);
  noise(b, { at: 0.67, dur: 0.09, gain: 0.07, type: 'lowpass', f: 700, q: 0.5, a: 0.002 });
});

const deal = play((pan = 0, v = 1) => {
  const b = bus(pan, 0.06);
  noise(b, { dur: 0.09, gain: 0.045 * v, type: 'bandpass', f: rnd(1850, 2750), f2: 620, q: 0.9, a: 0.004 });
  noise(b, { at: 0.055, dur: 0.024, gain: 0.018 * v, type: 'highpass', f: 2400, q: 0.7, a: 0.001 });
});

const pick = play(() => {
  const b = bus(0, 0.05);
  noise(b, { dur: 0.045, gain: 0.032, type: 'highpass', f: 1750, q: 0.55, a: 0.002 });
  tone(b, { f: 520, f2: 380, dur: 0.035, gain: 0.024, type: 'triangle', a: 0.001 });
});

const drop = play((pan = 0) => {
  const b = bus(pan, 0.12);
  thump(b, 0, 0.13, 146);
  noise(b, { dur: 0.07, gain: 0.05, type: 'lowpass', f: 480, q: 0.6, a: 0.002 });
});

const playCard = play((pan = 0) => {
  // crisp felt slide + woody snap down
  const b = bus(pan, 0.14);
  noise(b, { dur: 0.085, gain: 0.07, type: 'bandpass', f: 2400, f2: 650, q: 0.8, a: 0.004 });
  noise(b, { at: 0.078, dur: 0.048, gain: 0.055, type: 'highpass', f: 2100, q: 0.75, a: 0.001 });
  thump(b, 0.078, 0.11, 145);
});

const drawCard = play((pan = 0.3) => {
  const b = bus(pan, 0.09);
  noise(b, { dur: 0.14, gain: 0.068, type: 'bandpass', f: 2250, f2: 720, q: 1.0, a: 0.014 });
  noise(b, { at: 0.12, dur: 0.032, gain: 0.04, type: 'highpass', f: 2650, q: 0.65, a: 0.001 });
  tone(b, { at: 0.12, f: 680, f2: 960, dur: 0.065, gain: 0.028, type: 'triangle', a: 0.002 });
});

// Taking the latest thrown card: a clear two-note "I picked it up" cue.
const take = play(() => {
  const b = bus(0, 0.1);
  noise(b, { dur: 0.13, gain: 0.05, type: 'bandpass', f: 2100, f2: 900, q: 0.9, a: 0.012 });
  pluck(b, 587.33, 0.02, 0.2, 0.05);
  pluck(b, 880, 0.12, 0.26, 0.05);
});

const select = play(() => {
  const b = bus(0, 0.08);
  noise(b, { dur: 0.028, gain: 0.036, type: 'bandpass', f: 2950, q: 1.2, a: 0.001 });
  tone(b, { f: 740, f2: 960, dur: 0.065, gain: 0.04, type: 'triangle', a: 0.002 });
});

const deselect = play(() => {
  const b = bus(0, 0.06);
  tone(b, { f: 640, f2: 470, dur: 0.065, gain: 0.036, type: 'triangle', a: 0.002 });
  noise(b, { dur: 0.022, gain: 0.02, type: 'bandpass', f: 1900, q: 1, a: 0.001 });
});

const tick = play((urgent = false) => {
  const b = bus(0, 0.05);
  tone(b, { f: urgent ? 1620 : 1200, f2: urgent ? 1220 : 920, dur: 0.045, gain: urgent ? 0.045 : 0.025, a: 0.001, type: 'triangle' });
  noise(b, { dur: 0.018, gain: 0.03, type: 'highpass', f: 2700, q: 0.6, a: 0.001 });
});

const click = play(() => {
  const b = bus(0, 0.05);
  noise(b, { dur: 0.022, gain: 0.045, type: 'bandpass', f: 2700, q: 1.1, a: 0.001 });
  tone(b, { f: 680, f2: 430, dur: 0.04, gain: 0.045, a: 0.001 });
});

const error = play(() => {
  const b = bus(0, 0.06);
  tone(b, { f: 196, f2: 132, dur: 0.13, gain: 0.09, a: 0.004, type: 'triangle' });
  tone(b, { at: 0.13, f: 164, f2: 104, dur: 0.17, gain: 0.075, a: 0.004, type: 'triangle' });
  noise(b, { at: 0.01, dur: 0.05, gain: 0.02, type: 'lowpass', f: 420, q: 0.6, a: 0.002 });
});

// ---------- Game cues (D-minor / Hijaz-leaning plucks) ----------

const turn = play(() => {
  const b = bus(0, 0.3);
  pluck(b, 293.66, 0, 0.48, 0.068);
  pluck(b, 440, 0.08, 0.52, 0.075);
  pluck(b, 587.33, 0.17, 0.68, 0.078);
  tone(b, { at: 0.17, f: 1174.66, dur: 0.4, gain: 0.025, a: 0.008 });
});

const botTurn = play((pan = 0) => {
  const b = bus(pan, 0.22);
  pluck(b, 440, 0, 0.26, 0.038);
  pluck(b, 369.99, 0.08, 0.3, 0.032);
});

const meld = play(() => {
  const b = bus(0, 0.28);
  thump(b, 0, 0.13, 128);
  noise(b, { dur: 0.08, gain: 0.065, type: 'bandpass', f: 1650, f2: 720, q: 1.1, a: 0.002 });
  [440, 523.25, 659.25, 880].forEach((f, i) => {
    pluck(b, f, i * 0.05, 0.34, 0.062);
    tone(b, { at: i * 0.05, f: f * 2, dur: 0.16, gain: 0.02, a: 0.008 });
  });
});

const steal = play((pan = 0) => {
  const b = bus(pan, 0.14);
  noise(b, { dur: 0.13, gain: 0.095, type: 'bandpass', f: 3400, f2: 920, q: 1.35, a: 0.004 });
  tone(b, { f: 980, f2: 390, dur: 0.12, gain: 0.05, type: 'triangle', a: 0.003 });
  noise(b, { at: 0.05, dur: 0.04, gain: 0.05, type: 'highpass', f: 2800, q: 0.8, a: 0.001 });
});

const giveZip = play((pan = 0) => {
  const b = bus(pan, 0.12);
  noise(b, { dur: 0.14, gain: 0.1, type: 'bandpass', f: 1100, f2: 4200, q: 1.8, a: 0.003 });
  tone(b, { f: 560, f2: 1480, dur: 0.11, gain: 0.055, type: 'sine', a: 0.002 });
  tone(b, { at: 0.06, f: 1760, f2: 1320, dur: 0.09, gain: 0.032, type: 'triangle', a: 0.002 });
});

const whisper = play(() => {
  const b = bus(0, 0.24);
  tone(b, { f: 880, f2: 1046.5, dur: 0.09, gain: 0.055, type: 'sine', a: 0.004 });
  tone(b, { at: 0.075, f: 1318.5, dur: 0.2, gain: 0.05, type: 'triangle', a: 0.005 });
});

const voteAlarm = play(() => {
  const b = bus(0, 0.34);
  thump(b, 0, 0.16, 98);
  tone(b, { f: 523.25, f2: 493.88, dur: 0.18, gain: 0.095, type: 'sawtooth', lp: 1100, a: 0.008 });
  tone(b, { at: 0.18, f: 415.3, f2: 392, dur: 0.26, gain: 0.09, type: 'sawtooth', lp: 980, a: 0.008 });
  noise(b, { at: 0, dur: 0.14, gain: 0.04, type: 'highpass', f: 2200, q: 0.7, a: 0.004 });
});

const eject = play((wasCheating = false) => {
  const b = bus(0, 0.48);
  // Deep airlock thud + swoosh
  thump(b, 0, 0.24, 72);
  noise(b, { dur: 0.55, gain: 0.11, type: 'bandpass', f: 1600, f2: 260, q: 0.85, a: 0.02 });
  tone(b, { at: 0.02, f: 160, f2: 42, dur: 0.65, gain: 0.16, type: 'sine', a: 0.01 });
  // Dramatic reveal sting
  if (wasCheating) {
    // Impostor brassy dissonant hit
    tone(b, { at: 0.68, f: 146.83, dur: 0.9, gain: 0.13, type: 'sawtooth', lp: 640, a: 0.015 });
    tone(b, { at: 0.68, f: 155.56, dur: 0.9, gain: 0.1, type: 'sawtooth', lp: 720, a: 0.015 });
    tone(b, { at: 0.7, f: 587.33, f2: 554.37, dur: 0.7, gain: 0.075, type: 'triangle', a: 0.01 });
    thump(b, 0.68, 0.2, 68);
  } else {
    // Clean / innocent cool chord
    pluck(b, 293.66, 0.68, 0.85, 0.08);
    pluck(b, 440, 0.78, 0.85, 0.08);
    pluck(b, 659.25, 0.88, 1.0, 0.075);
    tone(b, { at: 0.88, f: 1318.5, dur: 0.7, gain: 0.03, a: 0.02 });
  }
});

const victory = play(() => {
  const b = bus(0, 0.45);
  thump(b, 0, 0.16, 108);
  const seq = [
    [293.66, 0],
    [369.99, 0.09],
    [440, 0.18],
    [587.33, 0.27],
    [739.99, 0.37],
    [880, 0.48],
    [1174.66, 0.6],
  ];
  seq.forEach(([f, at]) => {
    pluck(b, f, at, 0.62, 0.085);
    tone(b, { at, f: f * 2, dur: 0.3, gain: 0.024, a: 0.006 });
  });
  [293.66, 440, 587.33, 880].forEach((f) => tone(b, { at: 0.6, f, dur: 1.1, gain: 0.032, type: 'triangle', a: 0.02 }));
});

const man3a = play(() => {
  const b = bus(0, 0.36);
  thump(b, 0, 0.09, 96);
  pluck(b, 146.83, 0, 0.8, 0.05);
  [293.66, 349.23, 440, 587.33, 698.46, 880].forEach((f, i) => {
    pluck(b, f, 0.06 + i * 0.075, 0.46, 0.062);
  });
  [1174.66, 1396.91].forEach((f, i) => tone(b, { at: 0.56 + i * 0.09, f, dur: 0.72, gain: 0.022, a: 0.012 }));
  noise(b, { at: 0.56, dur: 0.36, gain: 0.022, type: 'highpass', f: 5200, q: 0.7, a: 0.02 });
});

const joker = play(() => {
  const b = bus(0, 0.32);
  [1046.5, 1318.51, 1567.98, 2093].forEach((f, i) => {
    tone(b, { at: i * 0.055, f, dur: 0.28, gain: 0.04, a: 0.003 });
    tone(b, { at: i * 0.055, f: f * 1.5, dur: 0.16, gain: 0.012, a: 0.004 });
  });
});

const farcha = play(() => {
  const b = bus(0, 0.42);
  const notes = [
    [293.66, 0],
    [349.23, 0.09],
    [440, 0.18],
    [587.33, 0.27],
    [698.46, 0.37],
    [880, 0.48],
  ];
  thump(b, 0, 0.1, 92);
  notes.forEach(([f, at]) => {
    pluck(b, f, at, 0.58, 0.078);
    tone(b, { at, f: f * 2.002, dur: 0.32, gain: 0.022, a: 0.006 });
  });
  [146.83, 293.66, 440, 587.33].forEach((f) => pluck(b, f, 0.46, 1.25, 0.06));
  tone(b, { at: 0.5, f: 1760, dur: 0.9, gain: 0.026, a: 0.012 });
  tone(b, { at: 0.62, f: 2349.32, dur: 0.95, gain: 0.02, a: 0.012 });
  noise(b, { at: 0.48, dur: 0.7, gain: 0.024, type: 'highpass', f: 5800, q: 0.6, a: 0.04 });
});

const lose = play(() => {
  const b = bus(0, 0.28);
  [440, 392, 329.63, 293.66].forEach((f, i) => pluck(b, f, i * 0.14, 0.55, 0.052));
});

// ---------- Reactions and UI extras ----------

const reactionSounds = {
  nice(b) {
    [783.99, 1046.5].forEach((f, i) => pluck(b, f, i * 0.08, 0.28, 0.06));
    tone(b, { at: 0.08, f: 2093, dur: 0.22, gain: 0.02, a: 0.006 });
  },
  laugh(b) {
    for (let i = 0; i < 5; i++) {
      const f = 560 - i * 34;
      tone(b, { at: i * 0.1, f, f2: f * 0.8, dur: 0.085, gain: 0.052, type: 'triangle' });
      tone(b, { at: i * 0.1, f: f * 2, f2: f * 1.55, dur: 0.07, gain: 0.015, type: 'sawtooth', lp: 1400 });
    }
  },
  wow(b) {
    noise(b, { dur: 0.28, gain: 0.055, type: 'bandpass', f: 480, f2: 1900, q: 1.1, a: 0.055 });
    tone(b, { f: 320, f2: 760, dur: 0.26, gain: 0.045, a: 0.05 });
  },
  fire(b) {
    noise(b, { dur: 0.42, gain: 0.04, type: 'bandpass', f: 280, f2: 900, q: 0.7, a: 0.08 });
    for (let i = 0; i < 12; i++) {
      noise(b, { at: rnd(0.03, 0.56), dur: 0.018, gain: rnd(0.032, 0.07), type: 'highpass', f: rnd(2200, 4200), q: 0.7, a: 0.001 });
    }
  },
  clap(b) {
    for (let i = 0; i < 6; i++) {
      noise(b, { at: 0.04 + i * 0.068 + rnd(0, 0.016), dur: 0.03, gain: 0.078 - i * 0.008, type: 'bandpass', f: rnd(950, 1250), q: 1.2, a: 0.001 });
    }
  },
  sad(b) {
    tone(b, { f: 440, f2: 330, dur: 0.4, gain: 0.05, type: 'triangle' });
    tone(b, { at: 0.38, f: 330, f2: 216, dur: 0.55, gain: 0.05, type: 'triangle' });
  },
};

const reaction = play((kind = 'nice', pan = 0) => {
  const b = bus(pan, 0.24);
  (reactionSounds[kind] || reactionSounds.nice)(b);
});

const skip = play(() => {
  const b = bus(0, 0.16);
  noise(b, { dur: 0.07, gain: 0.04, type: 'bandpass', f: 1800, f2: 3200, q: 1.2, a: 0.003 });
  tone(b, { at: 0.04, f: 880, f2: 1174.66, dur: 0.12, gain: 0.04, type: 'triangle', a: 0.003 });
});

export const sound = {
  unlock,
  get enabled() {
    return enabled;
  },
  toggle() {
    enabled = !enabled;
    try {
      localStorage.setItem('rami-sound', enabled ? '1' : '0');
    } catch {}
    if (master && ctx) master.gain.setTargetAtTime(enabled ? MASTER_LEVEL : 0, ctx.currentTime, 0.02);
    if (enabled) unlock();
    return enabled;
  },
  shuffle,
  deal,
  pick,
  drop,
  play: playCard,
  draw: drawCard,
  take,
  select,
  deselect,
  tick,
  click,
  error,
  turn,
  botTurn,
  meld,
  steal,
  giveZip,
  whisper,
  voteAlarm,
  eject,
  victory,
  man3a,
  joker,
  farcha,
  lose,
  reaction,
  skip,
};
