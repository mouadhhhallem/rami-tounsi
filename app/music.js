// Tunisian Rami — table music and café ambience.
//
// Uses the official YouTube IFrame Player API (no scraping, no downloaded
// copyrighted audio). Two hidden players:
//   - the Ramadan nights playlist (shared table music, kept low in the mix)
//   - a looping café ambience bed
//
// Everything is local and resilient: if YouTube is offline, blocked or the
// embed refuses a video, the table keeps working and the UI shows a quiet
// fallback status. Volumes and on/off switches are stored on this device only.

const PLAYLIST_ID = 'PL5ZRpvrSsJGAIzc38dVIJ5spMWwzabVNr';
const START_VIDEO_ID = 'xl8Yhx79I_Y';
const AMBIENCE_VIDEO_ID = 'cVgCfgXJC2k';
const STORE_KEY = 'rami-music-v1';
const API_TIMEOUT_MS = 6500;
const MAX_ERRORS = 4;

// Music sits low under the table cues; the room tone sits lower still.
const DEFAULTS = {
  musicOn: true,
  ambienceOn: true,
  musicVol: 26,
  ambienceVol: 13,
};

function clampVol(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function readSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    return {
      musicOn: raw.musicOn !== false,
      ambienceOn: raw.ambienceOn !== false,
      musicVol: clampVol(raw.musicVol, DEFAULTS.musicVol),
      ambienceVol: clampVol(raw.ambienceVol, DEFAULTS.ambienceVol),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {}
}

let settings = readSettings();
let muted = false;
let gesture = false;
let apiStatus = 'idle'; // idle | loading | ready | unavailable
let failure = '';
let apiPromise = null;
let apiScript = null;
let musicPlayer = null;
let ambiencePlayer = null;
let musicReady = false;
let ambienceReady = false;
let musicState = -1; // YouTube player state: -1, 0, 1, 2, 3, 5
let ambienceState = -1;
let title = '';
let errorCount = 0;
let skipCount = 0;
let titleTimer = null;
const listeners = new Set();

export function snapshot() {
  return {
    apiStatus,
    failure,
    musicReady,
    ambienceReady,
    musicOn: settings.musicOn,
    ambienceOn: settings.ambienceOn,
    musicVol: settings.musicVol,
    ambienceVol: settings.ambienceVol,
    muted,
    title,
    musicState,
    ambienceState,
    canSkip: apiStatus === 'ready' && !!musicPlayer && settings.musicOn && !muted,
    skipCount,
  };
}

function emit() {
  const snap = snapshot();
  for (const fn of [...listeners]) {
    try {
      fn(snap);
    } catch {}
  }
}

function getContainer(id) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.className = 'yt-audio';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
  }
  return el;
}

function ensureApi() {
  if (window.YT && window.YT.Player) {
    apiStatus = 'ready';
    return Promise.resolve(window.YT);
  }
  if (apiPromise) return apiPromise;
  apiStatus = 'loading';
  failure = '';
  emit();
  apiPromise = new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (ok, err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (ok) {
        apiStatus = 'ready';
        failure = '';
        resolve(window.YT);
      } else {
        apiStatus = 'unavailable';
        failure = err instanceof Error ? err.message : 'YouTube is unavailable';
        apiPromise = null;
        if (apiScript && apiScript.parentNode) {
          try {
            apiScript.parentNode.removeChild(apiScript);
          } catch {}
        }
        apiScript = null;
        reject(err instanceof Error ? err : new Error(failure));
      }
      emit();
    };
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function onYouTubeIframeAPIReady() {
      try {
        if (typeof prevReady === 'function') prevReady();
      } catch {}
      if (window.YT && window.YT.Player) finish(true);
    };
    try {
      apiScript = document.createElement('script');
      apiScript.src = 'https://www.youtube.com/iframe_api';
      apiScript.async = true;
      apiScript.onerror = () => finish(false, new Error('YouTube is offline or blocked'));
      document.head.appendChild(apiScript);
    } catch (err) {
      finish(false, err);
      return;
    }
    timer = setTimeout(() => finish(false, new Error('YouTube did not answer')), API_TIMEOUT_MS);
  });
  return apiPromise;
}

function wantsMusic() {
  return gesture && !muted && settings.musicOn;
}

function wantsAmbience() {
  return gesture && !muted && settings.ambienceOn;
}

function applyMusicVolume() {
  if (!musicPlayer || typeof musicPlayer.setVolume !== 'function') return;
  try {
    musicPlayer.setVolume(muted ? 0 : settings.musicVol);
  } catch {}
}

function applyAmbienceVolume() {
  if (!ambiencePlayer || typeof ambiencePlayer.setVolume !== 'function') return;
  try {
    ambiencePlayer.setVolume(muted ? 0 : settings.ambienceVol);
  } catch {}
}

function safePlayerState(player) {
  try {
    return typeof player.getPlayerState === 'function' ? player.getPlayerState() : -1;
  } catch {
    return -1;
  }
}

function applyMusicPlayback() {
  if (!musicPlayer || !musicReady) return;
  try {
    if (wantsMusic()) {
      if (safePlayerState(musicPlayer) !== 1) musicPlayer.playVideo();
    } else {
      musicPlayer.pauseVideo();
    }
  } catch {}
}

function applyAmbiencePlayback() {
  if (!ambiencePlayer || !ambienceReady) return;
  try {
    if (wantsAmbience()) {
      if (safePlayerState(ambiencePlayer) !== 1) ambiencePlayer.playVideo();
    } else {
      ambiencePlayer.pauseVideo();
    }
  } catch {}
}

function refreshTitle() {
  if (titleTimer) clearTimeout(titleTimer);
  titleTimer = setTimeout(() => {
    titleTimer = null;
    if (!musicPlayer || !musicReady) return;
    try {
      const data = typeof musicPlayer.getVideoData === 'function' ? musicPlayer.getVideoData() : null;
      if (data && data.title) {
        title = String(data.title).slice(0, 120);
        emit();
      }
    } catch {}
  }, 700);
}

function onMusicState(ev) {
  const state = ev && typeof ev.data === 'number' ? ev.data : safePlayerState(musicPlayer);
  musicState = state;
  if (state === 1) {
    errorCount = 0;
    refreshTitle();
  }
  emit();
}

function onMusicError() {
  errorCount += 1;
  if (errorCount > MAX_ERRORS) {
    apiStatus = 'unavailable';
    failure = 'YouTube refused the playlist embed';
    emit();
    return;
  }
  // Embedding can be disabled for a single video; try the next one.
  try {
    if (musicPlayer && typeof musicPlayer.nextVideo === 'function') {
      musicPlayer.nextVideo();
      if (wantsMusic()) musicPlayer.playVideo();
    }
  } catch {}
  emit();
}

function onAmbienceState(ev) {
  const state = ev && typeof ev.data === 'number' ? ev.data : safePlayerState(ambiencePlayer);
  ambienceState = state;
  if (state === 0) {
    // Loop the single café video even if the iframe ignores the loop flag.
    try {
      ambiencePlayer.seekTo(0, true);
      if (wantsAmbience()) ambiencePlayer.playVideo();
    } catch {}
  } else if (state === 1) {
    errorCount = 0;
  }
  emit();
}

function onAmbienceError() {
  // Ambience is optional: if it is blocked, keep the playlist and move on.
  ambienceState = -1;
  emit();
}

function createPlayers(YT) {
  if (!musicPlayer) {
    const musicEl = getContainer('yt-music');
    musicPlayer = new YT.Player(musicEl, {
      width: 200,
      height: 120,
      videoId: START_VIDEO_ID,
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        modestbranding: 1,
        rel: 0,
        playsinline: 1,
        listType: 'playlist',
        list: PLAYLIST_ID,
        origin: location.origin,
      },
      events: {
        onReady: () => {
          musicReady = true;
          applyMusicVolume();
          applyMusicPlayback();
          emit();
        },
        onStateChange: onMusicState,
        onError: onMusicError,
      },
    });
  }
  if (!ambiencePlayer) {
    const ambienceEl = getContainer('yt-ambience');
    ambiencePlayer = new YT.Player(ambienceEl, {
      width: 200,
      height: 120,
      videoId: AMBIENCE_VIDEO_ID,
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        modestbranding: 1,
        rel: 0,
        playsinline: 1,
        loop: 1,
        playlist: AMBIENCE_VIDEO_ID,
        origin: location.origin,
      },
      events: {
        onReady: () => {
          ambienceReady = true;
          applyAmbienceVolume();
          applyAmbiencePlayback();
          emit();
        },
        onStateChange: onAmbienceState,
        onError: onAmbienceError,
      },
    });
  }
}

let starting = false;

function startEngine() {
  if (starting || apiStatus === 'ready' || apiStatus === 'loading') return;
  if (!settings.musicOn && !settings.ambienceOn) return;
  starting = true;
  ensureApi()
    .then((YT) => {
      starting = false;
      createPlayers(YT);
      emit();
    })
    .catch(() => {
      starting = false;
    });
}

export const music = {
  snapshot,
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  // Called from a real pointer/keyboard gesture. Browsers only allow audible
  // playback after one, so the players are only created from here.
  userGesture() {
    gesture = true;
    if (muted) return;
    if (apiStatus === 'idle') startEngine();
    else {
      applyMusicVolume();
      applyAmbienceVolume();
      applyMusicPlayback();
      applyAmbiencePlayback();
    }
  },

  setMuted(next) {
    muted = !!next;
    applyMusicVolume();
    applyAmbienceVolume();
    if (muted) {
      try {
        if (musicPlayer) musicPlayer.pauseVideo();
        if (ambiencePlayer) ambiencePlayer.pauseVideo();
      } catch {}
    } else if (gesture) {
      applyMusicPlayback();
      applyAmbiencePlayback();
    }
    emit();
  },

  toggleMusic(force) {
    settings.musicOn = typeof force === 'boolean' ? force : !settings.musicOn;
    saveSettings();
    if (settings.musicOn) this.userGesture();
    else applyMusicPlayback();
    emit();
    return settings.musicOn;
  },

  toggleAmbience(force) {
    settings.ambienceOn = typeof force === 'boolean' ? force : !settings.ambienceOn;
    saveSettings();
    if (settings.ambienceOn) this.userGesture();
    else applyAmbiencePlayback();
    emit();
    return settings.ambienceOn;
  },

  setMusicVolume(value) {
    settings.musicVol = clampVol(value, DEFAULTS.musicVol);
    saveSettings();
    applyMusicVolume();
    emit();
  },

  setAmbienceVolume(value) {
    settings.ambienceVol = clampVol(value, DEFAULTS.ambienceVol);
    saveSettings();
    applyAmbienceVolume();
    emit();
  },

  // The local player's vote to skip the current song. In this local table the
  // human is the only voter, so the skip happens right away.
  voteSkip() {
    if (apiStatus !== 'ready' || !musicPlayer || !musicReady) return false;
    try {
      if (typeof musicPlayer.nextVideo === 'function') musicPlayer.nextVideo();
      else if (typeof musicPlayer.loadPlaylist === 'function') {
        musicPlayer.loadPlaylist({ list: PLAYLIST_ID, listType: 'playlist', index: 1 });
      }
      skipCount += 1;
      title = '';
      if (wantsMusic()) musicPlayer.playVideo();
      emit();
      return true;
    } catch {
      return false;
    }
  },

  retry() {
    if (apiStatus === 'loading') return;
    if (apiStatus === 'unavailable') {
      apiPromise = null;
      apiStatus = 'idle';
      failure = '';
      musicReady = false;
      ambienceReady = false;
      const kill = (player, id) => {
        if (player && typeof player.destroy === 'function') {
          try {
            player.destroy();
          } catch {}
        }
        const el = document.getElementById(id);
        if (el && el.parentNode) el.parentNode.removeChild(el);
      };
      kill(musicPlayer, 'yt-music');
      kill(ambiencePlayer, 'yt-ambience');
      musicPlayer = null;
      ambiencePlayer = null;
      errorCount = 0;
      emit();
      if (!muted) startEngine();
    }
  },
};

export default music;
