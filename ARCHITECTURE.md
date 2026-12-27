# PHASE 1 — ASSESSMENT OF THE EXISTING PROJECT

Date: 2026-12-21. Target folder: `D:/TunisianRami`.

## 1. What exists

Two standalone HTML files. Each is a complete prototype (about 500 KB, mostly two embedded
base64 images):

| File | Layout | Rules | Features |
|---|---|---|---|
| `original/Rami_el_Houma_v1_portrait.html` | Portrait, `#app` max 430 px | v1 | Menu, vote, game, bots, profile, settings, tutorial text |
| `original/Rami_el_Houma_Landscape_v2.html` | Landscape (portrait shows "rotate phone" screen) | v2 | Same + extra CSS polish, `firstDiscard` flag |

There is no framework, no build step, no package manager, no server, no tests, no native
project (no Android / iOS), no git history in the workspace. The other files in the current
workspace (`playlist.py`, `run.cmd`) are not part of the game.

## 2. Architecture of the HTML files

- **One global mutable state object `G`**:
  `goal`, `score[4]`, `dealer`, `h[4]` (all four hands), `deck`, `pile`, `melds[]`, `open[4]`,
  `need`, `turn`, `drawn`, `took`, `over`; v2 adds `firstDiscard`.
  All four hands live in the browser memory of one client.
- **Rendering**: `draw(msg)` rebuilds the whole game screen with `innerHTML` on each action.
  The second `<script>` block in each file replaces `menu`, `vote`, `settle`, `draw`, `deal`
  to add profile, settings, cups and new-card animations.
- **Rule functions** (top of the first script):
  `img(c,w)` sprite mapping, `pts(r)` card points, `meld(a)` meld check + value,
  `solve(h,exact)` best meld split (bitmask search), `deal()`, `refill()`, `put()`,
  `lay()`, `add(i)`, `toss()`, `end(p,c)`, `win(p,c)`, `settle(w,j)`, `bot()`, `vote()`.
- **Card rendering**: one JPEG sprite atlas (1232 x 1280, 6 rows x 10 columns) cropped by
  `background-position` with tables `X`, `W`, `Y`, `H`. Two identical sprite sheets and one
  identical red Bondin tapis image are embedded in both files.
- **Persistence**: `localStorage` only (`cups`, `st` = games/wins/rounds, `calm` animations toggle).
- **Bots**: `bot()` uses `solve()` to open at Man3a, lay melds, add to melds, then throws the
  least useful card. Bots never steal the pile and always choose "centre" with a closing Joker.
- **Unbuilt menu entries**: Private room, Friends, Leaderboard show "Needs an online server. Not built yet."
- **Orientation**: v1 is portrait, v2 is landscape-first (contradicts the request "Portrait ONLY").

## 3. Assets extracted

- `assets/cards-spritesheet.jpeg` — card faces + 2 Joker designs (from the embedded atlas).
- `assets/tapis-mat.jpeg` — red Bondin tapis used as the felt background.
- `assets/reference/card-back-bondin.webp` — supplied card back reference (not used by the HTML files).
- `assets/reference/cards-grid.webp` — supplied card grid reference.
- `assets/reference/tapis-sketch.png` — supplied portrait screen sketch ("Kaf" hand strip).

## 4. Rule inconsistencies found (v1 vs v2)

1. Player who did not open: **100** (v1) vs **Kaf sum** (v2) in `settle`.
2. Next Man3a: **value laid + 1** (v1) vs **current need + 1** (v2) in `lay` / `bot`.
3. Man3a across rounds: **resets to 71** (v1) vs **kept** (v2) in `deal`.
4. Jarey's first action: v2 blocks draw/lay/add and forces a throw; v1 only skips the draw.
5. Farcha: the code treats every "empty hand" closing as Farcha. The request describes a
   special high-value opening; no threshold exists in the code.
6. Landscape v2 layout contradicts the requested portrait-only orientation.

See `RULEBOOK.md` section 16 for the questions linked to each point.

## 5. What is worth keeping

- The 108-card model, the exact deal procedure and the `meld` / `solve` rules.
- The card sprite atlas and its crop tables; the Bondin tapis background.
- The seat layout (bottom/right/top/left), felt + gold trim, the target vote screen,
  the big PLAY button, the "✕" X-mark display, the card-back / hand drag idea.

## 6. What must change for the request

- Move rules out of the HTML into the pure engine (`engine/`), single rule config.
- Server-authoritative multiplayer: never send other players' hands to the client (the
  current `G.h` exposes all hands in client memory). Add private rooms, codes, voting,
  reconnection. Node server with WebSocket is the smallest fit; no service is required yet.
- Portrait-only shell, reusable design system, i18n (AR / TN / FR / EN), tutorial,
  profiles, leaderboard, accessibility, animated card components.
- Automated tests for each confirmed rule (first set already in `engine/rami-engine.test.js`).

## 7. Proposed target structure (D:/TunisianRami)

```
engine/        pure rules + tests (exists: reference extraction)
server/        authoritative rooms + WebSocket (phase 7)
app/           mobile UI (phase 4-6)
assets/        cards, tapis, backs, reference images (exists)
RULEBOOK.md    confirmed / unconfirmed / implemented / tested (exists)
ARCHITECTURE.md
```

Phase 2 (rulebook confirmation) is the next step. Work on phases 3-9 waits for the answers
in `RULEBOOK.md` section 16.

---

# PHASE 7 — ONLINE ARCHITECTURE (implemented)

Date: 2026-12-23. Status: implemented in `server/` (Rust + Axum WebSocket) and
`app/game.js` (browser client). Accountless, link-based rooms.

## 1. Process and routes

`tunisian-rami-server` is a single Axum 0.7 process that serves both HTTP and WebSocket:

| Route | Purpose |
|---|---|
| `GET /api/health` | `{ "ok": true, "rooms": N }` liveness probe |
| `GET /ws` | WebSocket upgrade, JSON text frames, one connection per visitor |
| everything else | static files from the repo root via `tower-http` `ServeDir` |

Environment: `PORT` (default `4175`), `RAMI_STATIC` (serve a different directory; default
is the repo root relative to the working directory). `server/dev-server.mjs` remains the
static-only dev server on port `4174` and does **not** proxy `/ws`.

Rooms live entirely in memory (`HashMap<String, Room>` behind a `Mutex`). Room codes are
four characters from an unambiguous alphabet (`A-Z` without `I`/`O`, plus `2-9`), seat
tokens are 24 random hex characters. Rooms without any connected human are removed by
the background cleanup loop once they have been idle for six hours.

## 2. Room and seat model

- A room has up to four seats (`0..3`), a `host` seat, a goal (601/1001/1201/1501), a
  `started` flag, a list of spectator connections, and an optional `GameState`.
- `create` seats the caller in seat 0 as host and returns a private `token`.
- `join` with `room` + `name` (+ optional `token`):
  - valid token → reattaches the connection to the original seat and returns `lobby`
    followed by the current state/spectator payload;
  - room not started and a free seat → takes the lowest free seat;
  - room not started and full, or room already started → becomes a spectator (`seat -1`).
- A player who leaves an in-progress match is converted to a bot seat so the table keeps
  moving; if the host leaves, host status is promoted to another human seat. A bot seat
  that wins and owes a Joker gift is resolved automatically.

## 3. Authoritative rules

`server/src/rules/cards.rs` is a direct port of the pure JS engine (meld checks, solver,
Farcha, settlement, Kaf, X marks) and `server/src/rules/table.rs` ports the stateful
turn/round adapter (deal, El Jarey first throw, take-latest, Deuxième lock, el-carta
reshuffle, multi-owner melds/add, Farcha closure, Joker gift plan, match champion).
`server/src/rules/tests.rs` holds 22 rule tests mirroring the JS suite; `npm test` still
runs the 47 JS tests.

The server validates every action in `apply_action` and rejects illegal ones with a
structured `{ "type": "error", "code", "message" }`:

- `draw` — draw from el carta (refilling from the thrown pile when empty), once per turn.
- `take` — take the latest thrown card only when it enables Man3a/Farcha; locked by
  Deuxième when the thrower kept the identical twin.
- `stage { ids }` — lay a Man3a (>= 71 and > previous Man3a) or Farcha from 14/15 cards;
  Farcha melds may be laid partially with the closing card reserved.
- `add { meldIndex, ids }` — add cards to any player's meld where they fit (opened
  players only).
- `throw { cardId }` — throw a card (random normal card on the 45-second timeout, after
  drawing if needed; never the smart bot choice).
- `centerPenalty` — a placement attempted in the centre: cards are refused and the seat
  takes +50 immediately (repeatable, turn and drawn state kept).
- `pass` — only valid in the play phase, on your turn, with only Jokers left.
- `frich { vote }` — round-1 frich vote (unanimous yes cancels the round for a fresh deal).
- `gift { kind }` — Farcha winner hands leftover Jokers to a seat or to the centre.
- `nextRound`, `newMatch { goal? }` (host), `reaction { idx }`.
- `chat { text }` (top-level message, not an action) — seated players and spectators;
  the server trims it, keeps the last 80 messages and broadcasts it with rotated seats
  (own messages shown as "You" to seated players).

Timers and bots are driven by tokio tasks with an epoch guard so a stale schedule never
fires after the state changes: frich timeout, 45 s human turn timeout (`auto_play`),
bot turns, and the Joker-gift timeout.

## 4. Per-viewer payloads and privacy

The server never sends another player's hand or the stock to a client. `state_payload`
builds a fresh object for each recipient and rotates the table so the recipient is seat 0:

- `hands[0]` is the recipient's real hand; `hands[1..3]` are empty arrays.
- `handCounts[4]` and `stockCount` replace the hidden arrays; `stock` is empty.
- `seats`, `owner`, `turn`, `dealer`, `winner`, `champion`, `scores`, `opened`, `gifts`,
  `add`, `farchaOption`, `jokerPlan`, `event.seat/owner/winner`, and `msg`/names are
  rotated consistently. Meld array order is **not** rotated, so `meldIndex` stays aligned
  for every viewer.
- In `draw` events the drawn card (`event.card`) is stripped for non-actors.
- Spectators receive `{ "type": "spectator", room, names (real labels), state, now }`
  with `seat: -1` and every hand and the stock hidden. They cannot send game actions,
  but they can chat.
- `state.now` lets the browser compute a clock offset; `deadline`/`timerTotal` drive the
  countdown and turn highlight.

The client rotates nothing itself: it adopts the payload with `adoptOnlineState`, keeps
its own hand order where cards remain, runs enter/throw/meld animations from the
per-viewer event, deduplicates repeated broadcasts by state fingerprint, and sends
actions through `sendAction`/`onlineStart`. Reconnect uses `sessionStorage`
(`rami:token:CODE`) with a backoff loop; the display name persists in `localStorage`
(`rami:name`).

## 5. Wire protocol (JSON text frames)

Client → server:

| `type` | Fields | Notes |
|---|---|---|
| `create` | `name`, `goal?` | creates a room, seats as host, replies `lobby` |
| `join` | `room`, `name`, `token?` | seat, reclaim, or spectator |
| `start` | `goal?` | host only, not started |
| `setGoal` | `goal` | host only, before start |
| `leave` | — | leaves seat/room; mid-game → bot takes over |
| `action` | `action`, plus per-action fields | see section 3 |
| `ping` | — | replies `pong` |

Server → client: `lobby` (room snapshot: code, seat, host, token, goal, started, seats),
`state` (rotated game state + `event` + `now`), `spectator`, `reaction` (`seat`, `idx`),
`error` (`code`, `message`), `pong`.

Room snapshot sent to a seat includes `seats[]` with `{ seat, name, isHost, isBot,
connected }`. Bots are labelled Sinek, Am Salah and Khalti Zohra and fill empty seats only
when the host presses start (2 humans + 2 bots, 3 humans + 1 bot, or 4 humans).

## 6. Client flow

- Landing `index.html` / `app/?new=1` → name entry → `create` → waiting room with
  four-character code and share link `…/app/?room=CODE` (Copy button) → host chooses target
  and starts; empty seats are annotated as future bot seats.
- Opening `…/app/?room=CODE` without a token shows the join form (name + prefilled code);
  with a stored token it reconnects immediately. Seated friends see the live seat list
  and wait for the host; once started the room switches to the same fixed 1440×900 table.
- The WebSocket endpoint comes from `app/config.js` (`window.RAMI_CONFIG.wsUrl`); when it
  is empty the client uses same-origin `/ws`. This lets the same static build run directly
  from the Rust server (one origin) or from GitHub Pages with `wsUrl` pointing at a
  deployed Rust server. Unconfigured static copies explain the missing `wsUrl` instead of
  failing silently; solo play needs no server at all.
- During online play the pause menu is a non-pausing table menu, reactions relay to all
  seats (including spectators), and spectators get a watch bar plus the result overlay.
- In-game hand counts (`handCounts`), el carta (`stockCount`), and hidden piles are all
  rendered from the server's sanitised fields (`countFor`, `stockLeft`).

## 7. Tests

- `npm test` — 47 JS engine/adapter tests.
- `npm run test:server` — 22 Rust rule tests.
- `npm run test:online` (`server/online.test.mjs`, requires the Rust server running on
  4175) — multi-client WebSocket integration: 2 humans + 2 bots with frich and real
  draw/throw turns, 3 humans + 1 bot, 4 humans + 5th as spectator, hand/stock/draw-card
  privacy, token reconnect, spectator payload and action rejection, reactions, bad code,
  and `/api/health`.
